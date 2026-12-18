import React, { useEffect, useRef, useState } from 'react';
import { Button } from './ui/Button';
import {
  ChannelAiSettings,
  MessagingChannel,
  messagingChannelService,
} from '../services/messagingChannelService';

interface MessagingChannelsTabProps {
  userId: string;
}

export const MessagingChannelsTab: React.FC<MessagingChannelsTabProps> = ({
  userId,
}) => {
  const [telegramChannel, setTelegramChannel] =
    useState<MessagingChannel | null>(null);
  const [aiSettings, setAiSettings] = useState<ChannelAiSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [generatingCode, setGeneratingCode] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [savingAi, setSavingAi] = useState(false);
  const [copied, setCopied] = useState(false);
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const loadAll = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [channels, settings] = await Promise.all([
        messagingChannelService.listChannels(userId),
        messagingChannelService.getAiSettings().catch(() => null),
      ]);
      setTelegramChannel(
        channels.find((c) => c.provider === 'telegram') || null,
      );
      setAiSettings(settings);
    } catch (err: any) {
      setErrorMsg(
        err?.message || 'Não foi possível carregar as configurações de canais.',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [userId]);

  const handleConnectTelegramOneClick = async () => {
    setGeneratingCode(true);
    setErrorMsg('');
    setSuccessMsg('');

    // Abre a aba antes do await para evitar bloqueio de pop-up pelo navegador
    const botUsername = aiSettings?.telegramBotUsername
      ? aiSettings.telegramBotUsername.replace(/^@/, '')
      : null;
    const popup = botUsername ? window.open('about:blank', '_blank') : null;
    if (popup) {
      popup.opener = null;
    }

    try {
      const updated = await messagingChannelService.generateLinkingCode(
        userId,
        'telegram',
      );
      setTelegramChannel(updated);

      if (botUsername && updated.linkingCode) {
        const deepLink = `https://t.me/${botUsername}?start=${updated.linkingCode}`;
        if (popup) {
          popup.location.href = deepLink;
        } else {
          window.open(deepLink, '_blank', 'noopener,noreferrer');
        }
        setSuccessMsg(
          'Telegram aberto com seu código já embutido! Basta tocar em "Iniciar" (Start) no robô para concluir a conexão automaticamente.',
        );
      } else {
        if (popup) popup.close();
        setSuccessMsg(
          'Código gerado! Envie o comando abaixo no bot do Telegram em até 15 minutos.',
        );
      }
    } catch (err: any) {
      if (popup) popup.close();
      setErrorMsg(err?.message || 'Erro ao conectar com o Telegram.');
    } finally {
      setGeneratingCode(false);
    }
  };

  const handleDisconnectTelegram = async () => {
    if (
      !window.confirm(
        'Desconectar sua conta do Telegram? O bot deixará de registrar lançamentos até você vincular novamente.',
      )
    ) {
      return;
    }
    setDisconnecting(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      await messagingChannelService.disconnectChannel(userId, 'telegram');
      setTelegramChannel((prev) =>
        prev
          ? {
              ...prev,
              isActive: false,
              externalChatId: null,
              externalUsername: null,
              linkingCode: null,
            }
          : null,
      );
      setSuccessMsg('Telegram desconectado com sucesso.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao desconectar Telegram.');
    } finally {
      setDisconnecting(false);
    }
  };

  const handleCopyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      alert('Não foi possível copiar automaticamente. Copie o comando manualmente.');
    }
  };

  const handleChangeAiMode = async (mode: 'PLATFORM' | 'USER_BYOK') => {
    setSavingAi(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const updated = await messagingChannelService.saveAiSettings({
        aiKeyMode: mode,
      });
      setAiSettings((prev) => ({
        ...updated,
        telegramBotUsername: prev?.telegramBotUsername ?? null,
      }));
      setSuccessMsg('Preferência de chave de IA atualizada.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao atualizar modo de IA.');
    } finally {
      setSavingAi(false);
    }
  };

  const handleSaveGeminiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!geminiKeyInput.trim()) return;
    setSavingAi(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const updated = await messagingChannelService.saveAiSettings({
        aiKeyMode: 'USER_BYOK',
        geminiApiKey: geminiKeyInput.trim(),
      });
      setAiSettings((prev) => ({
        ...updated,
        telegramBotUsername: prev?.telegramBotUsername ?? null,
      }));
      setGeminiKeyInput('');
      setSuccessMsg('Chave Gemini salva com criptografia AES-256 no servidor.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao salvar chave Gemini.');
    } finally {
      setSavingAi(false);
    }
  };

  const handleRemoveGeminiKey = async () => {
    if (!window.confirm('Remover sua chave Gemini pessoal cadastrada?')) return;
    setSavingAi(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const updated = await messagingChannelService.saveAiSettings({
        removeKey: true,
      });
      setAiSettings((prev) => ({
        ...updated,
        telegramBotUsername: prev?.telegramBotUsername ?? null,
      }));
      setSuccessMsg('Chave pessoal removida.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao remover chave Gemini.');
    } finally {
      setSavingAi(false);
    }
  };

  const formatDate = (iso?: string | null) => {
    if (!iso) return 'Nenhuma interação registrada';
    return new Date(iso).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const activeCode =
    telegramChannel?.linkingCode &&
    (!telegramChannel.linkingCodeExpiresAt ||
      new Date(telegramChannel.linkingCodeExpiresAt).getTime() > Date.now())
      ? telegramChannel.linkingCode
      : null;

  const linkCommand = activeCode ? `/vincular ${activeCode}` : null;
  const cleanBotUsername = aiSettings?.telegramBotUsername
    ? aiSettings.telegramBotUsername.replace(/^@/, '')
    : null;
  const botUrl = cleanBotUsername ? `https://t.me/${cleanBotUsername}` : null;
  const botDeepLink =
    activeCode && cleanBotUsername
      ? `https://t.me/${cleanBotUsername}?start=${activeCode}`
      : botUrl;

  const effectivePolicy = aiSettings?.effectivePolicy || 'HYBRID';

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h3 className="text-lg font-bold text-gray-900">
          Canais de Mensageria (Telegram &amp; WhatsApp)
        </h3>
        <p className="text-sm text-gray-500 mt-1">
          Envie <strong>textos, áudios, fotos de cupons ou PDFs de comprovantes</strong>{' '}
          diretamente pelo chat. O assistente gera um resumo completo e sempre pede sua
          confirmação antes de registrar no Finances AI.
        </p>
      </div>

      {errorMsg && (
        <div className="p-4 bg-red-50 text-red-700 text-sm rounded-xl border border-red-100">
          {errorMsg}
        </div>
      )}

      {successMsg && (
        <div className="p-4 bg-emerald-50 text-emerald-700 text-sm rounded-xl border border-emerald-100">
          {successMsg}
        </div>
      )}

      {loading ? (
        <div className="p-8 text-center text-sm text-gray-500">
          Carregando canais configurados...
        </div>
      ) : (
        <>
          {/* CARD TELEGRAM */}
          <div className="p-6 bg-white rounded-2xl border border-slate-200 shadow-sm space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center font-bold">
                  <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M9.78 18.65l.28-4.23 7.68-6.92c.34-.31-.07-.46-.52-.19L7.74 13.3 3.64 12c-.88-.25-.89-.86.2-1.3l15.97-6.16c.73-.33 1.43.18 1.15 1.3l-2.72 12.81c-.19.91-.74 1.13-1.5.71L12.6 16.3l-1.99 1.93c-.23.23-.42.42-.83.42z" />
                  </svg>
                </div>
                <div>
                  <h4 className="text-base font-bold text-gray-900">Telegram</h4>
                  <p className="text-xs text-gray-500">
                    Texto, voz, foto de cupom e comprovante em PDF com confirmação
                  </p>
                </div>
              </div>

              <span
                className={`px-3 py-1 rounded-full text-xs font-bold ${
                  telegramChannel?.isActive
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-slate-100 text-slate-600 border border-slate-200'
                }`}
              >
                {telegramChannel?.isActive ? 'Conectado' : 'Não conectado'}
              </span>
            </div>

            {telegramChannel?.isActive ? (
              <div className="p-4 bg-emerald-50/60 border border-emerald-100 rounded-xl flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1 text-sm">
                  <p className="font-semibold text-emerald-900">
                    Conta vinculada:{' '}
                    <span className="font-mono">
                      {telegramChannel.externalUsername ||
                        telegramChannel.externalChatId}
                    </span>
                  </p>
                  <p className="text-xs text-emerald-700">
                    Última interação: {formatDate(telegramChannel.lastInteractionAt)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {botUrl && (
                    <a
                      href={botUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold bg-sky-600 text-white hover:bg-sky-700 transition-colors shadow-sm"
                    >
                      <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M9.78 18.65l.28-4.23 7.68-6.92c.34-.31-.07-.46-.52-.19L7.74 13.3 3.64 12c-.88-.25-.89-.86.2-1.3l15.97-6.16c.73-.33 1.43.18 1.15 1.3l-2.72 12.81c-.19.91-.74 1.13-1.5.71L12.6 16.3l-1.99 1.93c-.23.23-.42.42-.83.42z" />
                      </svg>
                      Abrir Robô no Telegram
                    </a>
                  )}
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={loadAll}
                  >
                    Atualizar status
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    onClick={handleDisconnectTelegram}
                    disabled={disconnecting}
                  >
                    {disconnecting ? 'Desconectando...' : 'Desconectar'}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <ol className="text-sm text-slate-600 list-decimal list-inside space-y-1.5 bg-slate-50 p-4 rounded-xl border border-slate-200">
                  <li>
                    Clique em <strong className="text-slate-800">Conectar com Telegram</strong> abaixo — o código único já vai embutido automaticamente.
                  </li>
                  <li>
                    No Telegram que abrir, toque em <strong className="text-slate-800">Iniciar (Start)</strong> no robô. Sua conta será vinculada na hora!
                  </li>
                </ol>

                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={handleConnectTelegramOneClick}
                    disabled={generatingCode}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold bg-sky-600 text-white hover:bg-sky-700 disabled:opacity-60 transition-colors shadow-sm"
                  >
                    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M9.78 18.65l.28-4.23 7.68-6.92c.34-.31-.07-.46-.52-.19L7.74 13.3 3.64 12c-.88-.25-.89-.86.2-1.3l15.97-6.16c.73-.33 1.43.18 1.15 1.3l-2.72 12.81c-.19.91-.74 1.13-1.5.71L12.6 16.3l-1.99 1.93c-.23.23-.42.42-.83.42z" />
                    </svg>
                    {generatingCode ? 'Abrindo Telegram...' : 'Conectar com Telegram'}
                  </button>
                  <Button type="button" variant="secondary" onClick={loadAll}>
                    Verificar conexão
                  </Button>
                </div>

                {linkCommand && (
                  <div className="p-4 bg-sky-50 border border-sky-200 rounded-xl space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-sky-700">
                          Código alternativo (se preferir enviar manualmente — válido por 15 min)
                        </p>
                        <code className="text-base font-mono font-bold text-sky-950 block mt-1">
                          {linkCommand}
                        </code>
                      </div>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => handleCopyCommand(linkCommand)}
                        >
                          {copied ? 'Copiado!' : 'Copiar comando'}
                        </Button>
                        {botDeepLink && (
                          <a
                            href={botDeepLink}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center px-4 py-2 rounded-xl text-sm font-bold bg-sky-600 text-white hover:bg-sky-700 transition-colors"
                          >
                            Abrir novamente
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* CARD CHAVE DE IA (PLATAFORMA / BYOK / HÍBRIDO) */}
          <div className="p-6 bg-white rounded-2xl border border-slate-200 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-base font-bold text-gray-900">
                  Processamento de IA (Chave Gemini)
                </h4>
                <p className="text-xs text-gray-500 mt-0.5">
                  Define qual chave da API Google Gemini interpreta seus textos, áudios, imagens e PDFs.
                </p>
              </div>
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                {effectivePolicy === 'PLATFORM'
                  ? 'Plano: Chave da Plataforma'
                  : effectivePolicy === 'USER_BYOK'
                    ? 'Plano: Chave Própria (BYOK)'
                    : 'Plano: Híbrido'}
              </span>
            </div>

            {effectivePolicy === 'PLATFORM' ? (
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-600">
                Seu plano atual já inclui o processamento pela{' '}
                <strong className="text-slate-900">chave oficial da plataforma</strong>. Você não
                precisa cadastrar nenhuma chave de API.
              </div>
            ) : (
              <div className="space-y-4">
                {effectivePolicy === 'HYBRID' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={savingAi}
                      onClick={() => handleChangeAiMode('PLATFORM')}
                      className={`p-4 rounded-xl border text-left transition-all ${
                        aiSettings?.userMode !== 'USER_BYOK'
                          ? 'border-blue-500 bg-blue-50/60 ring-1 ring-blue-500'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <p className="text-sm font-bold text-gray-900">
                        Usar chave da plataforma
                      </p>
                      <p className="text-xs text-gray-500 mt-1">
                        Sem configuração adicional; usa a infraestrutura padrão do Finances AI.
                      </p>
                    </button>

                    <button
                      type="button"
                      disabled={savingAi}
                      onClick={() => handleChangeAiMode('USER_BYOK')}
                      className={`p-4 rounded-xl border text-left transition-all ${
                        aiSettings?.userMode === 'USER_BYOK'
                          ? 'border-blue-500 bg-blue-50/60 ring-1 ring-blue-500'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <p className="text-sm font-bold text-gray-900">
                        Usar minha própria chave Gemini (BYOK)
                      </p>
                      <p className="text-xs text-gray-500 mt-1">
                        Consome os tokens da sua conta Google AI Studio, salva com criptografia AES-256.
                      </p>
                    </button>
                  </div>
                )}

                {(effectivePolicy === 'USER_BYOK' ||
                  aiSettings?.userMode === 'USER_BYOK') && (
                  <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
                    {aiSettings?.hasUserKey ? (
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="text-sm">
                          <span className="font-semibold text-slate-800">
                            Chave cadastrada:
                          </span>{' '}
                          <code className="px-2 py-0.5 bg-white border border-slate-200 rounded font-mono text-xs">
                            ••••••••••••{aiSettings.keyLast4}
                          </code>
                        </div>
                        <Button
                          type="button"
                          variant="danger"
                          onClick={handleRemoveGeminiKey}
                          disabled={savingAi}
                        >
                          Remover chave
                        </Button>
                      </div>
                    ) : (
                      <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3">
                        Nenhuma chave Gemini pessoal cadastrada ainda. Cole sua chave do{' '}
                        <strong>Google AI Studio</strong> abaixo para ativar o processamento.
                      </p>
                    )}

                    <form
                      onSubmit={handleSaveGeminiKey}
                      className="flex flex-col sm:flex-row gap-2"
                    >
                      <input
                        type="password"
                        value={geminiKeyInput}
                        onChange={(e) => setGeminiKeyInput(e.target.value)}
                        placeholder={
                          aiSettings?.hasUserKey
                            ? 'Cole uma nova chave para substituir (AIza...)'
                            : 'Cole sua chave Gemini API (AIza...)'
                        }
                        className="flex-1 px-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                      />
                      <Button
                        type="submit"
                        disabled={savingAi || !geminiKeyInput.trim()}
                      >
                        {savingAi ? 'Salvando...' : 'Salvar chave'}
                      </Button>
                    </form>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* CARD WHATSAPP (FASE 2) */}
          <div className="p-6 bg-slate-50 rounded-2xl border border-dashed border-slate-300 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold">
                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"
                  />
                </svg>
              </div>
              <div>
                <h4 className="text-base font-bold text-slate-800">WhatsApp</h4>
                <p className="text-xs text-slate-500">
                  Arquitetura multicanal pronta para conectar Meta Cloud API ou Evolution API reutilizando o mesmo processador.
                </p>
              </div>
            </div>
            <span className="px-3 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200">
              Fase 2 — Em breve
            </span>
          </div>
        </>
      )}
    </div>
  );
};
