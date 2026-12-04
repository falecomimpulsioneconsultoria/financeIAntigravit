import React, { useEffect, useState } from 'react';
import { Button } from './ui/Button';
import { McpApiKey, mcpKeyService } from '../services/mcpKeyService';

interface McpKeysTabProps {
  userId: string;
}

export const McpKeysTab: React.FC<McpKeysTabProps> = ({ userId }) => {
  const [keys, setKeys] = useState<McpApiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newKeyName, setNewKeyName] = useState('');
  const [newlyCreatedUrl, setNewlyCreatedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const mcpBaseUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/mcp`
      : 'https://financesia.com.br/mcp';

  const loadKeys = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const list = await mcpKeyService.listKeys(userId);
      setKeys(list);
    } catch (err: any) {
      setErrorMsg(
        err?.message ||
          'Não foi possível carregar suas conexões MCP.',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadKeys();
  }, [userId]);

  const handleCopy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      alert('Não foi possível copiar automaticamente. Selecione e copie manualmente.');
    }
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setErrorMsg('');
    try {
      const { key, plaintextKey } = await mcpKeyService.createKey(
        userId,
        newKeyName || 'Minha IA (MCP)',
      );
      setKeys((prev) => [key, ...prev]);
      setNewlyCreatedUrl(`${mcpBaseUrl}?api_key=${plaintextKey}`);
      setNewKeyName('');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao gerar link de conexão MCP.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (id: string) => {
    if (!window.confirm('Revogar este acesso? A inteligência artificial conectada com este link perderá o acesso imediatamente.')) {
      return;
    }
    try {
      await mcpKeyService.revokeKey(userId, id);
      setKeys((prev) =>
        prev.map((k) => (k.id === id ? { ...k, isActive: false } : k)),
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao revogar acesso.');
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Excluir permanentemente este registro?')) {
      return;
    }
    try {
      await mcpKeyService.deleteKey(userId, id);
      setKeys((prev) => prev.filter((k) => k.id !== id));
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao excluir registro.');
    }
  };

  const formatDate = (iso?: string | null) => {
    if (!iso) return 'Nunca utilizada';
    return new Date(iso).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h3 className="text-lg font-bold text-gray-900">Conectar IA (MCP)</h3>
        <p className="text-sm text-gray-500 mt-1">
          Conecte o Finances AI ao <strong>Gemini</strong>, <strong>Claude</strong>,{' '}
          <strong>ChatGPT</strong>, <strong>Cursor</strong> ou qualquer outra inteligência
          artificial compatível com MCP usando um link único e seguro da sua conta.
        </p>
      </div>

      {errorMsg && (
        <div className="p-4 bg-red-50 text-red-700 text-sm rounded-xl border border-red-100">
          {errorMsg}
        </div>
      )}

      {/* Step-by-step connection guide */}
      <div className="p-5 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
        <h4 className="text-sm font-bold text-slate-800">
          Como conectar sua Inteligência Artificial
        </h4>
        <ol className="space-y-2 text-sm text-slate-600 list-decimal list-inside">
          <li>
            Dê um nome abaixo (ex: <em>Gemini</em>) e clique em{' '}
            <strong className="text-slate-800">Gerar Link de Conexão</strong>.
          </li>
          <li>
            Clique em <strong className="text-slate-800">Copiar Link</strong> — ele já vem completo
            com sua chave pessoal embutida.
          </li>
          <li>
            Abra o aplicativo da sua Inteligência Artificial (como Gemini, Claude, ChatGPT ou
            Cursor) e procure a opção de adicionar um{' '}
            <strong className="text-slate-800">Servidor MCP</strong> (geralmente em{' '}
            <em>Configurações</em>, <em>Integrações</em> ou <em>Conectores</em>).
          </li>
          <li>
            Cole o <strong className="text-slate-800">link completo</strong> no campo de URL do
            servidor e salve.
          </li>
        </ol>
      </div>

      {/* Create Connection Link Form */}
      <form
        onSubmit={handleCreateKey}
        className="p-5 bg-white rounded-xl border border-gray-200 space-y-3"
      >
        <label className="block text-sm font-semibold text-gray-800">
          Nova conexão MCP
        </label>
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={newKeyName}
            onChange={(e) => setNewKeyName(e.target.value)}
            placeholder="Ex: Gemini Pessoal, Claude, Cursor..."
            className="flex-1 px-4 py-2.5 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <Button type="submit" disabled={creating}>
            {creating ? 'Gerando...' : 'Gerar Link de Conexão'}
          </Button>
        </div>
      </form>

      {/* Newly Created Connection URL (single item, shown once) */}
      {newlyCreatedUrl && (
        <div className="p-5 bg-emerald-50 border border-emerald-200 rounded-xl space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h4 className="text-sm font-bold text-emerald-900">
                Link de conexão gerado! Copie e cole na sua IA agora.
              </h4>
              <p className="text-xs text-emerald-800 mt-0.5">
                Por segurança, este link completo é exibido apenas uma vez. Se perder, basta gerar
                outro.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setNewlyCreatedUrl(null)}
              className="text-xs text-emerald-700 hover:text-emerald-900 font-medium"
            >
              Fechar
            </button>
          </div>

          <div className="flex items-center gap-2">
            <code className="flex-1 px-3 py-2.5 bg-white border border-emerald-200 rounded-lg text-xs font-mono text-gray-800 break-all">
              {newlyCreatedUrl}
            </code>
            <button
              type="button"
              onClick={() => handleCopy(newlyCreatedUrl)}
              className="px-4 py-2.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors flex-shrink-0"
            >
              {copied ? 'Copiado!' : 'Copiar Link'}
            </button>
          </div>
        </div>
      )}

      {/* Existing Connections List */}
      <div className="space-y-3">
        <h4 className="text-sm font-bold text-gray-800">Suas conexões ativas</h4>
        {loading ? (
          <p className="text-sm text-gray-500">Carregando conexões...</p>
        ) : keys.length === 0 ? (
          <div className="p-6 text-center bg-gray-50 rounded-xl border border-dashed border-gray-200 text-sm text-gray-500">
            Nenhuma conexão gerada ainda. Clique em <strong>Gerar Link de Conexão</strong> acima
            para conectar sua IA.
          </div>
        ) : (
          <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl overflow-hidden">
            {keys.map((k) => (
              <div
                key={k.id}
                className="p-4 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-sm text-gray-900">{k.name}</span>
                    <span
                      className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                        k.isActive
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-gray-100 text-gray-500 border border-gray-200'
                      }`}
                    >
                      {k.isActive ? 'Ativa' : 'Revogada'}
                    </span>
                  </div>
                  <div className="text-xs text-gray-500 flex flex-wrap gap-x-4 gap-y-1">
                    <span className="font-mono">{k.keyPrefix}</span>
                    <span>Criada em: {formatDate(k.createdAt)}</span>
                    <span>Último uso: {formatDate(k.lastUsedAt)}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  {k.isActive && (
                    <button
                      type="button"
                      onClick={() => handleRevoke(k.id)}
                      className="px-3 py-1.5 text-xs font-medium text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors"
                    >
                      Revogar
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDelete(k.id)}
                    className="px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors"
                  >
                    Excluir
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
