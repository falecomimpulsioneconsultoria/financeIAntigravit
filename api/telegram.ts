import { processIncomingChannelMessage } from './lib/channels/processor.js';
import { checkRateLimit, timingSafeEqualStr } from './lib/security.js';
import type {
  ChannelMessageType,
  IncomingChannelMessage,
  IncomingMedia,
  OutgoingChannelReply,
} from './lib/channels/types.js';

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

interface TelegramFileResponse {
  ok: boolean;
  result?: {
    file_id: string;
    file_size?: number;
    file_path?: string;
  };
}

function getBotToken(): string {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN não configurado nas variáveis de ambiente.');
  }
  return token;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function telegramApi(
  method: string,
  payload: Record<string, unknown>,
): Promise<Response> {
  const token = getBotToken();
  return fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

async function sendTelegramReply(
  chatId: string,
  reply: OutgoingChannelReply,
): Promise<void> {
  const replyMarkup =
    reply.buttons && reply.buttons.length > 0
      ? {
          inline_keyboard: [
            reply.buttons.map((btn) => ({
              text: btn.label,
              callback_data: btn.action,
            })),
          ],
        }
      : undefined;

  const res = await telegramApi('sendMessage', {
    chat_id: chatId,
    text: reply.text,
    parse_mode: 'Markdown',
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });

  if (!res.ok) {
    // Fallback sem Markdown caso algum caractere da descrição quebre o parser
    const fallbackRes = await telegramApi('sendMessage', {
      chat_id: chatId,
      text: reply.text.replace(/[*_`]/g, ''),
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
    if (!fallbackRes.ok) {
      const errBody = await fallbackRes.text().catch(() => '');
      console.error('[api/telegram][SEND_FALLBACK_ERROR]', fallbackRes.status, errBody);
    }
  }
}

async function downloadTelegramFileAsBase64(
  fileId: string,
  fallbackMimeType: string,
  fileName?: string,
): Promise<{ ok: true; media: IncomingMedia } | { ok: false; error: string }> {
  const token = getBotToken();
  const infoRes = await fetch(
    `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`,
  );

  if (!infoRes.ok) {
    return { ok: false, error: 'Não foi possível obter o arquivo enviado no Telegram.' };
  }

  const infoJson = (await infoRes.json()) as TelegramFileResponse;
  if (!infoJson.ok || !infoJson.result?.file_path) {
    return { ok: false, error: 'Arquivo não encontrado no Telegram.' };
  }

  if (infoJson.result.file_size && infoJson.result.file_size > MAX_FILE_BYTES) {
    return {
      ok: false,
      error: '⚠️ O arquivo enviado excede o limite de 10 MB. Envie um arquivo menor.',
    };
  }

  const fileUrl = `https://api.telegram.org/file/bot${token}/${infoJson.result.file_path}`;
  const fileRes = await fetch(fileUrl);
  if (!fileRes.ok) {
    return { ok: false, error: 'Falha ao baixar o arquivo do Telegram.' };
  }

  const arrayBuffer = await fileRes.arrayBuffer();
  if (arrayBuffer.byteLength > MAX_FILE_BYTES) {
    return {
      ok: false,
      error: '⚠️ O arquivo enviado excede o limite de 10 MB.',
    };
  }

  const base64 = Buffer.from(arrayBuffer).toString('base64');
  return {
    ok: true,
    media: {
      mimeType: fallbackMimeType,
      base64,
      fileName,
    },
  };
}

export async function GET(): Promise<Response> {
  return jsonResponse({
    ok: true,
    provider: 'telegram',
    configured: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
  });
}

export async function POST(request: Request): Promise<Response> {
  try {
    const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
    if (!expectedSecret) {
      console.error('[api/telegram][CONFIG] TELEGRAM_WEBHOOK_SECRET não configurada.');
      return jsonResponse({ ok: false, error: 'Webhook secret not configured' }, 500);
    }

    const providedSecret =
      request.headers.get('x-telegram-bot-api-secret-token')?.trim() || '';
    if (!providedSecret || !timingSafeEqualStr(providedSecret, expectedSecret)) {
      return jsonResponse({ ok: false, error: 'Unauthorized webhook secret' }, 401);
    }

    const update = (await request.json()) as any;

    // 1. Callback de botões inline (✅ Confirmar / ❌ Cancelar)
    if (update?.callback_query) {
      const cb = update.callback_query;
      const chatId = String(cb.message?.chat?.id ?? cb.from?.id ?? '');
      const username = cb.from?.username
        ? `@${cb.from.username}`
        : cb.from?.first_name || undefined;
      const action = typeof cb.data === 'string' ? cb.data : '';

      if (cb.id) {
        await telegramApi('answerCallbackQuery', {
          callback_query_id: cb.id,
        }).catch(() => {});
      }

      if (!chatId || !action) {
        return jsonResponse({ ok: true });
      }

      const rl = checkRateLimit(`tg:${chatId}`, 30, 60_000);
      if (!rl.allowed) {
        return jsonResponse({ ok: true });
      }

      const reply = await processIncomingChannelMessage({
        provider: 'telegram',
        externalChatId: chatId,
        externalUsername: username,
        messageType: 'command',
        callbackAction: action,
      });

      await sendTelegramReply(chatId, reply);
      return jsonResponse({ ok: true });
    }

    // 2. Mensagem normal (texto, áudio, foto ou PDF)
    const msg = update?.message;
    if (!msg?.chat?.id) {
      return jsonResponse({ ok: true });
    }

    const chatId = String(msg.chat.id);
    const rl = checkRateLimit(`tg:${chatId}`, 30, 60_000);
    if (!rl.allowed) {
      return jsonResponse({ ok: true });
    }
    const username = msg.from?.username
      ? `@${msg.from.username}`
      : msg.from?.first_name || undefined;
    const text: string | undefined = msg.text || msg.caption || undefined;

    let messageType: ChannelMessageType = 'text';
    let media: IncomingMedia | undefined;

    if (msg.voice?.file_id) {
      messageType = 'audio';
      const downloaded = await downloadTelegramFileAsBase64(
        msg.voice.file_id,
        msg.voice.mime_type || 'audio/ogg',
      );
      if ('error' in downloaded) {
        await sendTelegramReply(chatId, { text: downloaded.error });
        return jsonResponse({ ok: true });
      }
      media = downloaded.media;
    } else if (msg.audio?.file_id) {
      messageType = 'audio';
      const downloaded = await downloadTelegramFileAsBase64(
        msg.audio.file_id,
        msg.audio.mime_type || 'audio/mpeg',
        msg.audio.file_name,
      );
      if ('error' in downloaded) {
        await sendTelegramReply(chatId, { text: downloaded.error });
        return jsonResponse({ ok: true });
      }
      media = downloaded.media;
    } else if (Array.isArray(msg.photo) && msg.photo.length > 0) {
      messageType = 'image';
      const largestPhoto = msg.photo[msg.photo.length - 1];
      const downloaded = await downloadTelegramFileAsBase64(
        largestPhoto.file_id,
        'image/jpeg',
      );
      if ('error' in downloaded) {
        await sendTelegramReply(chatId, { text: downloaded.error });
        return jsonResponse({ ok: true });
      }
      media = downloaded.media;
    } else if (msg.document?.file_id) {
      const mime = (msg.document.mime_type || '').toLowerCase();
      if (mime === 'application/pdf') {
        messageType = 'pdf';
      } else if (mime.startsWith('image/')) {
        messageType = 'image';
      } else if (mime.startsWith('audio/')) {
        messageType = 'audio';
      } else {
        await sendTelegramReply(chatId, {
          text: '⚠️ Formato de arquivo não suportado. Envie *texto*, *áudio*, *imagem (JPG/PNG)* ou *PDF* de comprovante.',
        });
        return jsonResponse({ ok: true });
      }

      const downloaded = await downloadTelegramFileAsBase64(
        msg.document.file_id,
        mime,
        msg.document.file_name,
      );
      if ('error' in downloaded) {
        await sendTelegramReply(chatId, { text: downloaded.error });
        return jsonResponse({ ok: true });
      }
      media = downloaded.media;
    } else if (!text) {
      return jsonResponse({ ok: true });
    }

    // Indica "digitando..." enquanto o Gemini analisa
    await telegramApi('sendChatAction', {
      chat_id: chatId,
      action: 'typing',
    }).catch(() => {});

    const incoming: IncomingChannelMessage = {
      provider: 'telegram',
      externalChatId: chatId,
      externalUsername: username,
      text,
      media,
      messageType,
    };

    const reply = await processIncomingChannelMessage(incoming);
    await sendTelegramReply(chatId, reply);

    return jsonResponse({ ok: true });
  } catch (err) {
    console.error(
      '[api/telegram][ERROR]',
      err instanceof Error ? err.message : err,
    );
    // Retorna 200 para evitar loop infinito de reenvios do Telegram em erro não recuperável
    return jsonResponse({ ok: false, error: 'Internal processing error' }, 200);
  }
}
