import React, { useEffect, useRef, useState } from 'react';

interface McpClientGuidesProps {
  mcpBaseUrl: string;
  apiKey?: string | null;
}

interface ClientGuide {
  id: string;
  label: string;
  steps: React.ReactNode[];
  file?: string;
  snippet: string;
  note?: React.ReactNode;
}

const KEY_PLACEHOLDER = 'SUA_CHAVE_AQUI';

const Code: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <code className="px-1.5 py-0.5 bg-white rounded border border-slate-200 text-xs font-mono">
    {children}
  </code>
);

const buildGuides = (url: string, key: string): ClientGuide[] => [
  {
    id: 'claude-desktop',
    label: 'Claude Desktop',
    steps: [
      <>Abra o Claude Desktop → <strong>Settings</strong> → <strong>Developer</strong> → <strong>Edit Config</strong>.</>,
      <>Cole o conteúdo abaixo no arquivo e salve (é necessário ter o Node.js instalado).</>,
      <>Feche o Claude totalmente e abra de novo.</>,
    ],
    file: 'claude_desktop_config.json',
    snippet: JSON.stringify(
      {
        mcpServers: {
          financesia: {
            command: 'npx',
            args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${AUTH_HEADER}'],
            env: { AUTH_HEADER: `Bearer ${key}` },
          },
        },
      },
      null,
      2,
    ),
    note: (
      <>
        O Claude Desktop usa a ponte <Code>mcp-remote</Code> para enviar o cabeçalho com a chave.
        Mantenha o valor do cabeçalho em <Code>env</Code> para evitar problemas com espaços no Windows.
      </>
    ),
  },
  {
    id: 'claude-code',
    label: 'Claude Code',
    steps: [
      <>No terminal, execute o comando abaixo.</>,
      <>Confira com <Code>claude mcp list</Code>. No chat, use <Code>/mcp</Code> para ver as ferramentas.</>,
    ],
    file: 'Terminal',
    snippet: `claude mcp add --transport http financesia ${url} --header "Authorization: Bearer ${key}"`,
  },
  {
    id: 'chatgpt',
    label: 'ChatGPT / Codex',
    steps: [
      <>Instale o <strong>Codex</strong> (CLI ou extensão da OpenAI) e abra o arquivo <Code>~/.codex/config.toml</Code>.</>,
      <>Adicione o bloco abaixo e defina a variável de ambiente <Code>FINANCESIA_MCP_KEY</Code> com a sua chave.</>,
      <>Reinicie o Codex e use <Code>/mcp</Code> para confirmar.</>,
    ],
    file: '~/.codex/config.toml',
    snippet: `[mcp_servers.financesia]
url = "${url}"
bearer_token_env_var = "FINANCESIA_MCP_KEY"

# Windows (PowerShell):  setx FINANCESIA_MCP_KEY "${key}"
# macOS/Linux:           export FINANCESIA_MCP_KEY="${key}"`,
    note: (
      <>
        Os conectores do site/app do ChatGPT aceitam apenas OAuth ou nenhuma autenticação, por isso não
        permitem informar a chave. Use o Codex ou a API da OpenAI (ferramenta <Code>mcp</Code> com{' '}
        <Code>headers</Code>).
      </>
    ),
  },
  {
    id: 'gemini',
    label: 'Gemini CLI',
    steps: [
      <>Abra o arquivo <Code>~/.gemini/settings.json</Code> (crie se não existir).</>,
      <>Adicione o bloco abaixo e salve.</>,
      <>Reinicie o Gemini CLI e use <Code>/mcp</Code> para confirmar.</>,
    ],
    file: '~/.gemini/settings.json',
    snippet: JSON.stringify(
      {
        mcpServers: {
          financesia: {
            httpUrl: url,
            headers: { Authorization: `Bearer ${key}` },
          },
        },
      },
      null,
      2,
    ),
  },
  {
    id: 'cursor',
    label: 'Cursor',
    steps: [
      <>Abra <strong>Cursor Settings</strong> → <strong>MCP</strong> → <strong>Add new MCP server</strong> (ou edite <Code>~/.cursor/mcp.json</Code>).</>,
      <>Cole o bloco abaixo e salve. O indicador deve ficar verde.</>,
    ],
    file: '~/.cursor/mcp.json',
    snippet: JSON.stringify(
      {
        mcpServers: {
          financesia: {
            url,
            headers: { Authorization: `Bearer ${key}` },
          },
        },
      },
      null,
      2,
    ),
  },
  {
    id: 'vscode',
    label: 'VS Code',
    steps: [
      <>Crie o arquivo <Code>.vscode/mcp.json</Code> no projeto (ou rode <strong>MCP: Open User Configuration</strong>).</>,
      <>Cole o bloco abaixo, salve e clique em <strong>Start</strong> sobre o servidor.</>,
    ],
    file: '.vscode/mcp.json',
    snippet: JSON.stringify(
      {
        servers: {
          financesia: {
            type: 'http',
            url,
            headers: { Authorization: `Bearer ${key}` },
          },
        },
      },
      null,
      2,
    ),
  },
  {
    id: 'yaml',
    label: 'Outros (YAML)',
    steps: [
      <>Para agentes configurados via <Code>config.yaml</Code>, adicione o bloco abaixo.</>,
      <>Mantenha apenas <strong>uma</strong> entrada apontando para esta URL e recarregue os servidores MCP.</>,
    ],
    file: 'config.yaml',
    snippet: `mcp_servers:
  financesia:
    url: ${url}
    headers:
      Authorization: "Bearer ${key}"`,
  },
];

export const McpClientGuides: React.FC<McpClientGuidesProps> = ({ mcpBaseUrl, apiKey }) => {
  const key = apiKey || KEY_PLACEHOLDER;
  const guides = buildGuides(mcpBaseUrl, key);
  const [activeId, setActiveId] = useState(guides[0].id);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const active = guides.find((g) => g.id === activeId) ?? guides[0];

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(active.snippet);
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      alert('Não foi possível copiar automaticamente. Selecione e copie manualmente.');
    }
  };

  return (
    <div className="p-5 bg-white rounded-xl border border-gray-200 space-y-4">
      <div>
        <h4 className="text-sm font-bold text-gray-800">Configuração por aplicativo</h4>
        <p className="text-xs text-gray-500 mt-0.5">
          {apiKey
            ? 'Código completo já com a sua chave. Escolha o aplicativo, copie e cole.'
            : <>Substitua <Code>{KEY_PLACEHOLDER}</Code> pela chave gerada acima.</>}
        </p>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist">
        {guides.map((g) => (
          <button
            key={g.id}
            type="button"
            role="tab"
            aria-selected={g.id === activeId}
            onClick={() => {
              setActiveId(g.id);
              setCopied(false);
            }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
              g.id === activeId
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
            }`}
          >
            {g.label}
          </button>
        ))}
      </div>

      <ol className="space-y-1.5 text-sm text-slate-600 list-decimal list-inside">
        {active.steps.map((step, i) => (
          <li key={i}>{step}</li>
        ))}
      </ol>

      <div className="rounded-lg border border-slate-200 overflow-hidden">
        <div className="flex items-center justify-between px-3 py-2 bg-slate-100 border-b border-slate-200">
          <span className="text-xs font-mono text-slate-600">{active.file}</span>
          <button
            type="button"
            onClick={handleCopy}
            className="px-3 py-1 text-xs font-semibold rounded-md bg-slate-800 text-white hover:bg-slate-700 transition-colors"
          >
            {copied ? 'Copiado!' : 'Copiar'}
          </button>
        </div>
        <pre className="p-3 bg-slate-900 text-slate-100 text-xs font-mono overflow-x-auto whitespace-pre">
          {active.snippet}
        </pre>
      </div>

      {active.note && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
          {active.note}
        </div>
      )}

      <details className="text-sm text-slate-600">
        <summary className="cursor-pointer font-semibold text-slate-800">
          Problemas comuns
        </summary>
        <ul className="mt-2 space-y-1.5 list-disc list-inside text-xs">
          <li>
            <strong>“Chave MCP ausente”</strong>: o cabeçalho não foi enviado. Confira se o bloco{' '}
            <Code>headers</Code> existe e está preenchido.
          </li>
          <li>
            <strong>“Illegal header name”</strong>: o nome do cabeçalho deve ser apenas{' '}
            <Code>Authorization</Code>; o valor é <Code>Bearer sua_chave</Code>.
          </li>
          <li>
            <strong>“Chave MCP inválida ou revogada”</strong>: gere uma nova chave nesta tela.
          </li>
          <li>
            Use <Code>Bearer</Code> com “B” maiúsculo e um espaço antes da chave. Como alternativa,
            envie a chave no cabeçalho <Code>x-api-key</Code>.
          </li>
          <li>Evite cadastrar o mesmo servidor mais de uma vez no mesmo aplicativo.</li>
        </ul>
      </details>
    </div>
  );
};
