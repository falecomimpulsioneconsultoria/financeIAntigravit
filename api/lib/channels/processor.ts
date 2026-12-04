import crypto from 'node:crypto';
import { GoogleGenAI, Type } from '@google/genai';
import { z } from 'zod';
import { resolveGeminiApiKey } from './aiKeyResolver.js';
import { getServiceSupabase } from './supabaseAdmin.js';
import type {
  IncomingChannelMessage,
  OutgoingChannelReply,
  PendingTransactionPayload,
} from './types.js';

const AiExtractionSchema = z.object({
  intent: z.enum(['CREATE_TRANSACTION', 'QUERY_SUMMARY', 'UNKNOWN']),
  description: z.string().optional().nullable(),
  amount: z.number().positive().optional().nullable(),
  type: z.enum(['INCOME', 'EXPENSE']).optional().nullable(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable(),
  status: z.enum(['PAID', 'PENDING']).optional().nullable(),
  categoryId: z.string().optional().nullable(),
  accountId: z.string().optional().nullable(),
  paymentMethodId: z.string().optional().nullable(),
  observation: z.string().optional().nullable(),
  summaryPeriod: z.enum(['TODAY', 'MONTH']).optional().nullable(),
  clarificationMessage: z.string().optional().nullable(),
});

type AiExtraction = z.infer<typeof AiExtractionSchema>;

interface ChannelRow {
  id: string;
  user_id: string;
  provider: 'telegram' | 'whatsapp';
  external_chat_id: string | null;
  external_username: string | null;
  is_active: boolean;
}

function formatBRL(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value);
}

function formatDateBR(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function getTodayIsoBrazil(): string {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(now);
}

function buildHelpReply(isLinked: boolean): OutgoingChannelReply {
  if (!isLinked) {
    return {
      text: [
        '👋 Olá! Eu sou o assistente do *Finances AI*.',
        '',
        'Para conectar sua conta:',
        '1. Abra o *Finances AI* → *Configurações* → *Canais (Telegram/WhatsApp)*.',
        '2. Clique em *Gerar código de vinculação*.',
        '3. Envie aqui: `/vincular CODIGO`',
      ].join('\n'),
    };
  }

  return {
    text: [
      '🤖 *Assistente Finances AI — Como usar:*',
      '',
      'Você pode me enviar:',
      '• 💬 *Texto:* _"Almoço 45,90 no Pix"_ ou _"Recebi 1500 de freela"_',
      '• 🎙️ *Áudio:* grave uma mensagem de voz descrevendo o gasto ou ganho',
      '• 🖼️ *Foto:* foto de cupom fiscal ou comprovante',
      '• 📄 *PDF:* comprovante bancário, Pix ou boleto em PDF',
      '• 📊 *Consultas:* _"Quanto gastei esse mês?"_ ou `/resumo`',
      '',
      'Antes de salvar qualquer lançamento, sempre mostro o *resumo* para você confirmar.',
    ].join('\n'),
  };
}

function buildTransactionSummaryMessage(
  payload: PendingTransactionPayload,
  pendingId: string,
): OutgoingChannelReply {
  const typeLabel = payload.type === 'INCOME' ? '🟢 Receita' : '🔴 Despesa';
  const statusLabel = payload.status === 'PAID' ? 'Pago' : 'Pendente';

  const lines = [
    '📝 *Resumo do lançamento — confirme para salvar:*',
    '',
    `• *Tipo:* ${typeLabel}`,
    `• *Descrição:* ${payload.description}`,
    `• *Valor:* ${formatBRL(payload.amount)}`,
    `• *Data:* ${formatDateBR(payload.date)}`,
    `• *Categoria:* ${payload.categoryName}`,
    `• *Conta:* ${payload.accountName}`,
  ];

  if (payload.paymentMethodName) {
    lines.push(`• *Forma de pagamento:* ${payload.paymentMethodName}`);
  }
  lines.push(`• *Status:* ${statusLabel}`);
  if (payload.observation) {
    lines.push(`• *Obs.:* ${payload.observation}`);
  }
  lines.push('', 'Deseja salvar no *Finances AI*? _(Toque nos botões abaixo ou responda "sim" / "não")_');

  return {
    text: lines.join('\n'),
    buttons: [
      { label: '✅ Confirmar e Salvar', action: `confirm:${pendingId}` },
      { label: '❌ Cancelar', action: `cancel:${pendingId}` },
    ],
  };
}

async function resolveEffectiveFinancialUserId(userId: string): Promise<string> {
  const supabase = getServiceSupabase();
  const { data: profile } = await supabase
    .from('profiles')
    .select('owner_id')
    .eq('id', userId)
    .maybeSingle();

  const ownerId = (profile as { owner_id?: string | null } | null)?.owner_id;
  return ownerId || userId;
}

async function handleLinkCommand(
  incoming: IncomingChannelMessage,
  rawCode: string,
): Promise<OutgoingChannelReply> {
  const code = rawCode.trim().toUpperCase();
  if (!code || code.length < 4) {
    return {
      text: '⚠️ Informe o código gerado nas configurações. Exemplo: `/vincular 482910`',
    };
  }

  const supabase = getServiceSupabase();
  const nowIso = new Date().toISOString();

  const { data: channel, error } = await supabase
    .from('messaging_channels')
    .select('id, user_id, linking_code_expires_at')
    .eq('provider', incoming.provider)
    .eq('linking_code', code)
    .maybeSingle();

  if (error || !channel) {
    return {
      text: '❌ Código de vinculação não encontrado. Gere um novo código em *Configurações → Canais* no Finances AI.',
    };
  }

  if (
    channel.linking_code_expires_at &&
    new Date(channel.linking_code_expires_at).toISOString() < nowIso
  ) {
    return {
      text: '⏳ Esse código expirou. Gere um novo código em *Configurações → Canais* no Finances AI.',
    };
  }

  // Desvincula este chat de qualquer outro registro antigo do mesmo provider
  await supabase
    .from('messaging_channels')
    .update({
      external_chat_id: null,
      is_active: false,
      updated_at: nowIso,
    })
    .eq('provider', incoming.provider)
    .eq('external_chat_id', incoming.externalChatId)
    .neq('id', channel.id);

  const { error: updateError } = await supabase
    .from('messaging_channels')
    .update({
      external_chat_id: incoming.externalChatId,
      external_username: incoming.externalUsername || null,
      linking_code: null,
      linking_code_expires_at: null,
      is_active: true,
      last_interaction_at: nowIso,
      updated_at: nowIso,
    })
    .eq('id', channel.id);

  if (updateError) {
    return {
      text: '❌ Não foi possível concluir a vinculação agora. Tente novamente em instantes.',
    };
  }

  await supabase.from('messaging_logs').insert([
    {
      channel_id: channel.id,
      user_id: channel.user_id,
      provider: incoming.provider,
      message_type: 'command',
      intent: 'LINK_CHANNEL',
      summary: `Canal ${incoming.provider} vinculado (${incoming.externalUsername || incoming.externalChatId})`,
    },
  ]);

  return {
    text: [
      '✅ *Conta vinculada com sucesso ao Finances AI!*',
      '',
      'Agora você já pode enviar *texto*, *áudio*, *foto* ou *PDF* de comprovantes.',
      'Sempre vou mostrar um resumo e pedir sua confirmação antes de salvar.',
    ].join('\n'),
  };
}

async function handleConfirmPendingAction(
  channel: ChannelRow,
  pendingId: string,
): Promise<OutgoingChannelReply> {
  const supabase = getServiceSupabase();
  const nowIso = new Date().toISOString();

  const { data: pending, error } = await supabase
    .from('messaging_pending_actions')
    .select('id, user_id, payload, status, expires_at')
    .eq('id', pendingId)
    .eq('channel_id', channel.id)
    .maybeSingle();

  if (error || !pending) {
    return { text: '⚠️ Rascunho não encontrado.' };
  }

  if (pending.status === 'CONFIRMED') {
    return { text: 'ℹ️ Este lançamento já foi salvo anteriormente.' };
  }

  if (pending.status === 'CANCELLED') {
    return { text: 'ℹ️ Este lançamento já havia sido cancelado.' };
  }

  if (pending.expires_at && new Date(pending.expires_at).toISOString() < nowIso) {
    await supabase
      .from('messaging_pending_actions')
      .update({ status: 'EXPIRED', resolved_at: nowIso })
      .eq('id', pending.id);
    return {
      text: '⏳ Este resumo expirou (limite de 15 minutos). Envie a mensagem novamente se ainda quiser registrar.',
    };
  }

  const payload = pending.payload as PendingTransactionPayload;
  const effectiveUserId = await resolveEffectiveFinancialUserId(channel.user_id);
  const transactionId = crypto.randomUUID();

  const { error: insertError } = await supabase.from('transactions').insert([
    {
      id: transactionId,
      user_id: effectiveUserId,
      description: payload.description,
      amount: payload.amount,
      date: payload.date,
      payment_date: payload.status === 'PAID' ? payload.date : null,
      type: payload.type,
      status: payload.status,
      category_id: payload.categoryId,
      account_id: payload.accountId,
      payment_method_id: payload.paymentMethodId,
      observation:
        payload.observation ||
        `Registrado via ${channel.provider === 'telegram' ? 'Telegram' : 'WhatsApp'}`,
    },
  ]);

  if (insertError) {
    return {
      text: `❌ Erro ao salvar no banco de dados: ${insertError.message}`,
    };
  }

  await supabase
    .from('messaging_pending_actions')
    .update({ status: 'CONFIRMED', resolved_at: nowIso })
    .eq('id', pending.id);

  await supabase.from('messaging_logs').insert([
    {
      channel_id: channel.id,
      user_id: channel.user_id,
      provider: channel.provider,
      message_type: payload.sourceMessageType || 'text',
      intent: 'CREATE_TRANSACTION_CONFIRMED',
      transaction_id: transactionId,
      summary: `${payload.type} ${formatBRL(payload.amount)} - ${payload.description}`,
    },
  ]);

  return {
    text: [
      '✅ *Lançamento salvo no Finances AI!*',
      '',
      `• *${payload.description}* — *${formatBRL(payload.amount)}*`,
      `• ${payload.categoryName} | ${payload.accountName} | ${formatDateBR(payload.date)}`,
    ].join('\n'),
  };
}

async function handleCancelPendingAction(
  channel: ChannelRow,
  pendingId: string,
): Promise<OutgoingChannelReply> {
  const supabase = getServiceSupabase();
  const nowIso = new Date().toISOString();

  const { data: pending } = await supabase
    .from('messaging_pending_actions')
    .select('id, status')
    .eq('id', pendingId)
    .eq('channel_id', channel.id)
    .maybeSingle();

  if (!pending) {
    return { text: '⚠️ Rascunho não encontrado.' };
  }

  if (pending.status !== 'PENDING') {
    return { text: 'ℹ️ Esta solicitação já foi encerrada.' };
  }

  await supabase
    .from('messaging_pending_actions')
    .update({ status: 'CANCELLED', resolved_at: nowIso })
    .eq('id', pending.id);

  return {
    text: '❌ *Lançamento cancelado.* Nada foi gravado no Finances AI.',
  };
}

async function handleQuerySummary(
  channel: ChannelRow,
  period: 'TODAY' | 'MONTH',
): Promise<OutgoingChannelReply> {
  const supabase = getServiceSupabase();
  const effectiveUserId = await resolveEffectiveFinancialUserId(channel.user_id);
  const todayIso = getTodayIsoBrazil();
  const startIso = period === 'TODAY' ? todayIso : `${todayIso.slice(0, 7)}-01`;

  const [{ data: transactions }, { data: accounts }] = await Promise.all([
    supabase
      .from('transactions')
      .select('amount, type, status, date')
      .eq('user_id', effectiveUserId)
      .gte('date', startIso)
      .lte('date', todayIso),
    supabase
      .from('accounts')
      .select('name, balance')
      .eq('user_id', effectiveUserId),
  ]);

  let totalIncome = 0;
  let totalExpense = 0;
  let pendingExpense = 0;

  for (const tx of transactions || []) {
    const amount = Number(tx.amount) || 0;
    if (tx.type === 'INCOME') {
      totalIncome += amount;
    } else if (tx.type === 'EXPENSE') {
      totalExpense += amount;
      if (tx.status === 'PENDING') pendingExpense += amount;
    }
  }

  const net = totalIncome - totalExpense;
  const periodTitle = period === 'TODAY' ? 'Hoje' : 'Mês atual';

  const lines = [
    `📊 *Resumo Financeiro (${periodTitle}):*`,
    '',
    `• 🟢 *Receitas:* ${formatBRL(totalIncome)}`,
    `• 🔴 *Despesas:* ${formatBRL(totalExpense)}`,
    `• ⚖️ *Saldo do período:* ${formatBRL(net)}`,
  ];

  if (pendingExpense > 0) {
    lines.push(`• ⏳ *Despesas pendentes:* ${formatBRL(pendingExpense)}`);
  }

  if (accounts && accounts.length > 0) {
    lines.push('', '🏦 *Contas cadastradas:*');
    for (const acc of accounts.slice(0, 8)) {
      lines.push(`• ${acc.name}: ${formatBRL(Number(acc.balance) || 0)}`);
    }
  }

  await supabase.from('messaging_logs').insert([
    {
      channel_id: channel.id,
      user_id: channel.user_id,
      provider: channel.provider,
      message_type: 'text',
      intent: 'QUERY_SUMMARY',
      summary: `Consulta de resumo (${periodTitle})`,
    },
  ]);

  return { text: lines.join('\n') };
}

async function extractWithGemini(
  apiKey: string,
  incoming: IncomingChannelMessage,
  accounts: Array<{ id: string; name: string; type?: string }>,
  categories: Array<{ id: string; name: string; type: string }>,
  paymentMethods: Array<{ id: string; name: string }>,
): Promise<AiExtraction> {
  const ai = new GoogleGenAI({ apiKey });
  const model = process.env.GEMINI_CHANNEL_MODEL?.trim() || 'gemini-2.5-flash';
  const todayIso = getTodayIsoBrazil();

  const systemInstruction = [
    'Você é o assistente financeiro do Finances AI.',
    `A data atual no Brasil é ${todayIso}.`,
    'Analise a mensagem do usuário (que pode conter texto, áudio, imagem ou PDF de comprovante/boleto/nota fiscal).',
    'Determine se o usuário quer:',
    '1) CREATE_TRANSACTION: registrar uma receita ou despesa.',
    '2) QUERY_SUMMARY: consultar saldo, receitas ou despesas (hoje ou mês).',
    '3) UNKNOWN: não é possível identificar valor/intenção financeira clara (preencha clarificationMessage em português).',
    '',
    'Regras para CREATE_TRANSACTION:',
    '- Extraia amount (número positivo, ex: 45.90), description (curta e clara em português), type ("INCOME" ou "EXPENSE"), date ("YYYY-MM-DD", padrão hoje se não informado), status ("PAID" se já pago/comprovante ou "PENDING" se boleto a vencer/futuro).',
    '- Escolha os IDs mais adequados usando EXCLUSIVAMENTE as listas fornecidas abaixo:',
    `CONTAS: ${JSON.stringify(accounts)}`,
    `CATEGORIAS: ${JSON.stringify(categories)}`,
    `FORMAS_PAGAMENTO: ${JSON.stringify(paymentMethods)}`,
    '- Se nenhuma categoria/forma de pagamento encaixar com certeza, retorne null para o respectivo ID.',
    '- Para accountId, escolha a conta mencionada ou a primeira conta disponível se não especificada.',
  ].join('\n');

  const parts: Array<
    | { text: string }
    | { inlineData: { mimeType: string; data: string } }
  > = [];

  if (incoming.media) {
    parts.push({
      inlineData: {
        mimeType: incoming.media.mimeType,
        data: incoming.media.base64,
      },
    });
  }

  const promptText = incoming.text?.trim()
    ? `Mensagem do usuário: "${incoming.text.trim()}"`
    : 'Analise o arquivo anexo (áudio, imagem ou PDF) e extraia os dados financeiros para lançamento.';

  parts.push({ text: promptText });

  const response = await ai.models.generateContent({
    model,
    contents: [{ role: 'user', parts }],
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          intent: {
            type: Type.STRING,
            enum: ['CREATE_TRANSACTION', 'QUERY_SUMMARY', 'UNKNOWN'],
          },
          description: { type: Type.STRING, nullable: true },
          amount: { type: Type.NUMBER, nullable: true },
          type: { type: Type.STRING, enum: ['INCOME', 'EXPENSE'], nullable: true },
          date: { type: Type.STRING, nullable: true },
          status: { type: Type.STRING, enum: ['PAID', 'PENDING'], nullable: true },
          categoryId: { type: Type.STRING, nullable: true },
          accountId: { type: Type.STRING, nullable: true },
          paymentMethodId: { type: Type.STRING, nullable: true },
          observation: { type: Type.STRING, nullable: true },
          summaryPeriod: {
            type: Type.STRING,
            enum: ['TODAY', 'MONTH'],
            nullable: true,
          },
          clarificationMessage: { type: Type.STRING, nullable: true },
        },
        required: ['intent'],
      },
    },
  });

  const rawText = response.text || '{}';
  const parsed = JSON.parse(rawText);
  return AiExtractionSchema.parse(parsed);
}

export async function processIncomingChannelMessage(
  incoming: IncomingChannelMessage,
): Promise<OutgoingChannelReply> {
  const supabase = getServiceSupabase();
  const trimmedText = (incoming.text || '').trim();

  // 1. Comando de vinculação (/vincular CODIGO ou /start CODIGO)
  const linkMatch = trimmedText.match(/^\/?(?:vincular|start)\s+([A-Za-z0-9]{4,12})$/i);
  if (linkMatch) {
    return handleLinkCommand(incoming, linkMatch[1]);
  }

  // 2. Buscar canal vinculado
  const { data: channelData } = await supabase
    .from('messaging_channels')
    .select('id, user_id, provider, external_chat_id, external_username, is_active')
    .eq('provider', incoming.provider)
    .eq('external_chat_id', incoming.externalChatId)
    .eq('is_active', true)
    .maybeSingle();

  const channel = channelData as ChannelRow | null;

  if (!channel) {
    return buildHelpReply(false);
  }

  // Atualiza timestamp de última interação
  await supabase
    .from('messaging_channels')
    .update({
      last_interaction_at: new Date().toISOString(),
      external_username: incoming.externalUsername || channel.external_username,
    })
    .eq('id', channel.id);

  // 3. Callbacks de botões inline (confirm:<id> / cancel:<id>)
  if (incoming.callbackAction) {
    if (incoming.callbackAction.startsWith('confirm:')) {
      const pendingId = incoming.callbackAction.slice('confirm:'.length);
      return handleConfirmPendingAction(channel, pendingId);
    }
    if (incoming.callbackAction.startsWith('cancel:')) {
      const pendingId = incoming.callbackAction.slice('cancel:'.length);
      return handleCancelPendingAction(channel, pendingId);
    }
  }

  // 4. Comandos básicos
  if (/^\/?(?:start|ajuda|help)$/i.test(trimmedText)) {
    return buildHelpReply(true);
  }

  if (/^\/?resumo$/i.test(trimmedText)) {
    return handleQuerySummary(channel, 'MONTH');
  }

  // 5. Confirmação ou cancelamento por texto ("sim" / "não") para o último rascunho pendente
  if (!incoming.media && trimmedText) {
    const normalized = trimmedText.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const isConfirmText = /^(sim|s|confirmar|confirmo|salvar|ok|pode salvar)$/.test(normalized);
    const isCancelText = /^(nao|n|cancelar|cancela|descartar)$/.test(normalized);

    if (isConfirmText || isCancelText) {
      const { data: latestPending } = await supabase
        .from('messaging_pending_actions')
        .select('id')
        .eq('channel_id', channel.id)
        .eq('status', 'PENDING')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (latestPending) {
        return isConfirmText
          ? handleConfirmPendingAction(channel, latestPending.id)
          : handleCancelPendingAction(channel, latestPending.id);
      }
    }
  }

  // 6. Resolver chave Gemini conforme política (Admin Override -> Plano -> Global -> BYOK)
  const keyResolution = await resolveGeminiApiKey(supabase, channel.user_id);
  if ('userMessage' in keyResolution) {
    return { text: keyResolution.userMessage };
  }

  // 7. Buscar contexto financeiro do usuário (contas, categorias, formas de pagamento)
  const effectiveUserId = await resolveEffectiveFinancialUserId(channel.user_id);
  const [{ data: accounts }, { data: categories }, { data: paymentMethods }] =
    await Promise.all([
      supabase
        .from('accounts')
        .select('id, name, type')
        .eq('user_id', effectiveUserId),
      supabase
        .from('categories')
        .select('id, name, type')
        .eq('user_id', effectiveUserId),
      supabase
        .from('payment_methods')
        .select('id, name')
        .eq('user_id', effectiveUserId),
    ]);

  const accountList = (accounts || []) as Array<{ id: string; name: string; type?: string }>;
  const categoryList = (categories || []) as Array<{ id: string; name: string; type: string }>;
  const paymentMethodList = (paymentMethods || []) as Array<{ id: string; name: string }>;

  // 8. Extrair intenção e dados com Gemini (texto, áudio, imagem ou PDF)
  let extracted: AiExtraction;
  try {
    extracted = await extractWithGemini(
      keyResolution.data.apiKey,
      incoming,
      accountList,
      categoryList,
      paymentMethodList,
    );
  } catch (err: any) {
    const message = err?.message || 'Erro desconhecido';
    if (message.toLowerCase().includes('api key')) {
      return {
        text: '🔑 Sua chave da API Gemini parece inválida ou sem permissão. Verifique em *Configurações → Canais* no Finances AI.',
      };
    }
    return {
      text: '⚠️ Não consegui interpretar essa mensagem agora. Tente enviar novamente com valor e descrição claros.',
    };
  }

  if (extracted.intent === 'QUERY_SUMMARY') {
    return handleQuerySummary(
      channel,
      extracted.summaryPeriod === 'TODAY' ? 'TODAY' : 'MONTH',
    );
  }

  if (
    extracted.intent !== 'CREATE_TRANSACTION' ||
    !extracted.amount ||
    !extracted.description
  ) {
    return {
      text:
        extracted.clarificationMessage ||
        '🤔 Não consegui identificar o valor e a descrição do lançamento. Exemplo: _"Almoço 45 reais no Pix"_ ou envie um áudio, foto ou PDF do comprovante.',
    };
  }

  if (accountList.length === 0) {
    return {
      text: '🏦 Você ainda não possui nenhuma conta bancária/carteira cadastrada no *Finances AI*. Crie pelo menos uma conta no aplicativo antes de lançar por aqui.',
    };
  }

  const matchedAccount =
    accountList.find((a) => a.id === extracted.accountId) || accountList[0];
  const matchedCategory =
    categoryList.find((c) => c.id === extracted.categoryId) || null;
  const matchedPaymentMethod =
    paymentMethodList.find((p) => p.id === extracted.paymentMethodId) || null;

  const pendingPayload: PendingTransactionPayload = {
    description: extracted.description.trim(),
    amount: Number(extracted.amount.toFixed(2)),
    type: extracted.type === 'INCOME' ? 'INCOME' : 'EXPENSE',
    date: extracted.date || getTodayIsoBrazil(),
    status: extracted.status === 'PENDING' ? 'PENDING' : 'PAID',
    categoryId: matchedCategory ? matchedCategory.id : null,
    categoryName: matchedCategory ? matchedCategory.name : 'Sem categoria',
    accountId: matchedAccount.id,
    accountName: matchedAccount.name,
    paymentMethodId: matchedPaymentMethod ? matchedPaymentMethod.id : null,
    paymentMethodName: matchedPaymentMethod ? matchedPaymentMethod.name : null,
    observation: extracted.observation || null,
    sourceMessageType: incoming.messageType,
  };

  // Cancela rascunhos pendentes anteriores do mesmo canal para evitar ambiguidade
  const nowIso = new Date().toISOString();
  await supabase
    .from('messaging_pending_actions')
    .update({ status: 'CANCELLED', resolved_at: nowIso })
    .eq('channel_id', channel.id)
    .eq('status', 'PENDING');

  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const { data: createdPending, error: pendingError } = await supabase
    .from('messaging_pending_actions')
    .insert([
      {
        channel_id: channel.id,
        user_id: channel.user_id,
        action_type: 'CREATE_TRANSACTION',
        payload: pendingPayload,
        status: 'PENDING',
        expires_at: expiresAt,
      },
    ])
    .select('id')
    .single();

  if (pendingError || !createdPending) {
    return {
      text: '❌ Erro ao preparar resumo para confirmação. Tente novamente.',
    };
  }

  return buildTransactionSummaryMessage(pendingPayload, createdPending.id);
}
