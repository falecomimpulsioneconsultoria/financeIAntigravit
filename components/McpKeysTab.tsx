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
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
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
          'Não foi possível carregar suas chaves MCP. Verifique se a tabela mcp_api_keys foi criada no Supabase.',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadKeys();
  }, [userId]);

  const handleCopy = async (value: string, fieldId: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(fieldId);
      setTimeout(() => setCopiedField(null), 2000);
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
        newKeyName || 'Gemini / Assistente IA',
      );
      setKeys((prev) => [key, ...prev]);
      setNewlyCreatedKey(plaintextKey);
      setNewKeyName('');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao gerar chave MCP.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (id: string) => {
    if (!window.confirm('Revogar esta chave? Qualquer assistente usando-a perderá o acesso imediatamente.')) {
      return;
    }
    try {
      await mcpKeyService.revokeKey(userId, id);
      setKeys((prev) =>
        prev.map((k) => (k.id === id ? { ...k, isActive: false } : k)),
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao revogar chave.');
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Excluir permanentemente este registro de chave?')) {
      return;
    }
    try {
      await mcpKeyService.deleteKey(userId, id);
      setKeys((prev) => prev.filter((k) => k.id !== id));
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao excluir chave.');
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
        <h3 className="text-lg font-bold text-gray-900">Conectar IA (Servidor MCP)</h3>
        <p className="text-sm text-gray-500 mt-1">
          O <strong>MCP (Model Context Protocol)</strong> é um padrão aberto. Sua chave pessoal funciona
          em <strong>qualquer inteligência artificial compatível com MCP</strong> — como{' '}
          <strong>Gemini</strong>, <strong>Claude Desktop</strong>, <strong>ChatGPT</strong>,{' '}
          <strong>Cursor</strong>, <strong>Windsurf</strong>, <strong>Antigravity</strong> ou
          automações (n8n, Make) — com isolamento total dos seus dados.
        </p>
      </div>

      {/* Universal AI Compatibility Card */}
      <div className="p-4 bg-blue-50/70 rounded-xl border border-blue-100 space-y-2">
        <div className="flex items-center gap-2 text-blue-900 font-semibold text-sm">
          <svg className="w-4 h-4 text-blue-600 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <span>Compatível com qualquer IA que suporte MCP (Streamable HTTP)</span>
        </div>
        <p className="text-xs text-blue-800 leading-relaxed">
          Cada usuário possui sua própria chave privada. Ao conectar em qualquer assistente, basta
          informar a <strong>URL do servidor</strong> abaixo e autenticar com sua chave via header{' '}
          <code className="px-1.5 py-0.5 bg-white/80 rounded border border-blue-200 font-mono">
            Authorization: Bearer &lt;sua-chave&gt;
          </code>{' '}
          (ou diretamente na URL com{' '}
          <code className="px-1.5 py-0.5 bg-white/80 rounded border border-blue-200 font-mono">
            ?api_key=&lt;sua-chave&gt;
          </code>
          ). Você pode gerar uma chave diferente para cada ferramenta e revogar quando quiser.
        </p>
        <div className="flex flex-wrap gap-1.5 pt-1">
          {['Gemini', 'Claude Desktop', 'ChatGPT', 'Cursor', 'Windsurf', 'Antigravity', 'n8n / Make'].map((tool) => (
            <span
              key={tool}
              className="px-2.5 py-0.5 text-xs font-medium bg-white text-blue-800 border border-blue-200 rounded-full"
            >
              {tool}
            </span>
          ))}
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 bg-red-50 text-red-700 text-sm rounded-xl border border-red-100">
          {errorMsg}
        </div>
      )}

      {/* Endpoint Info */}
      <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            URL do Servidor MCP (Streamable HTTP)
          </p>
          <p className="text-sm font-mono text-slate-800 truncate mt-0.5">{mcpBaseUrl}</p>
        </div>
        <button
          type="button"
          onClick={() => handleCopy(mcpBaseUrl, 'base-url')}
          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 transition-colors flex-shrink-0"
        >
          {copiedField === 'base-url' ? 'Copiado!' : 'Copiar URL'}
        </button>
      </div>

      {/* Create Key Form */}
      <form
        onSubmit={handleCreateKey}
        className="p-5 bg-white rounded-xl border border-gray-200 space-y-3"
      >
        <label className="block text-sm font-semibold text-gray-800">
          Gerar nova chave pessoal MCP
        </label>
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={newKeyName}
            onChange={(e) => setNewKeyName(e.target.value)}
            placeholder="Ex: Gemini Pessoal, Cursor Trabalho..."
            className="flex-1 px-4 py-2.5 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <Button type="submit" disabled={creating}>
            {creating ? 'Gerando...' : 'Gerar Chave MCP'}
          </Button>
        </div>
      </form>

      {/* Newly Created Key Banner (shown only once) */}
      {newlyCreatedKey && (
        <div className="p-5 bg-emerald-50 border border-emerald-200 rounded-xl space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h4 className="text-sm font-bold text-emerald-900">
                Chave gerada com sucesso! Copie e guarde agora.
              </h4>
              <p className="text-xs text-emerald-800 mt-0.5">
                Por segurança, armazenamos apenas o hash criptográfico. Esta chave não será exibida
                novamente.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setNewlyCreatedKey(null)}
              className="text-xs text-emerald-700 hover:text-emerald-900 font-medium"
            >
              Fechar
            </button>
          </div>

          <div className="space-y-2.5">
            <div>
              <span className="text-xs font-semibold text-emerald-900 block mb-1">
                1. Chave / Bearer Token (use em Authorization: Bearer &lt;chave&gt;):
              </span>
              <div className="flex items-center gap-2">
                <code className="flex-1 px-3 py-2 bg-white border border-emerald-200 rounded-lg text-xs font-mono text-gray-800 break-all">
                  {newlyCreatedKey}
                </code>
                <button
                  type="button"
                  onClick={() => handleCopy(newlyCreatedKey, 'new-key')}
                  className="px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 flex-shrink-0"
                >
                  {copiedField === 'new-key' ? 'Copiado!' : 'Copiar'}
                </button>
              </div>
            </div>

            <div>
              <span className="text-xs font-semibold text-emerald-900 block mb-1">
                2. URL direta com chave (para clientes sem campo de Header):
              </span>
              <div className="flex items-center gap-2">
                <code className="flex-1 px-3 py-2 bg-white border border-emerald-200 rounded-lg text-xs font-mono text-gray-800 break-all">
                  {`${mcpBaseUrl}?api_key=${newlyCreatedKey}`}
                </code>
                <button
                  type="button"
                  onClick={() =>
                    handleCopy(`${mcpBaseUrl}?api_key=${newlyCreatedKey}`, 'new-url')
                  }
                  className="px-3 py-2 text-xs font-semibold rounded-lg bg-slate-800 text-white hover:bg-slate-900 flex-shrink-0"
                >
                  {copiedField === 'new-url' ? 'Copiado!' : 'Copiar URL'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Existing Keys List */}
      <div className="space-y-3">
        <h4 className="text-sm font-bold text-gray-800">Suas chaves cadastradas</h4>
        {loading ? (
          <p className="text-sm text-gray-500">Carregando chaves...</p>
        ) : keys.length === 0 ? (
          <div className="p-6 text-center bg-gray-50 rounded-xl border border-dashed border-gray-200 text-sm text-gray-500">
            Nenhuma chave MCP gerada ainda. Crie sua primeira chave acima para conectar um
            assistente de IA.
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
