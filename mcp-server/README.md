# Finances AI — Servidor MCP

Servidor **Model Context Protocol (MCP)** em TypeScript para manipular todos os módulos operacionais do **Finances AI** diretamente por assistentes de IA (Antigravity, Claude Desktop, Cursor, Windsurf ou clientes remotos).

## Arquitetura

- **Transporte Híbrido**:
  - **Stdio** (padrão): ideal para uso local em IDEs e clientes desktop.
  - **Streamable HTTP** (`--http` ou `MCP_TRANSPORT=http`): servidor Express em `/mcp` (com endpoint `/health` e proteção opcional por `Bearer` token).
- **Autenticação Híbrida no Supabase**:
  1. **E-mail + Senha (`MCP_USER_EMAIL` + `MCP_USER_PASSWORD`)** *(Recomendado)*: autentica via Supabase Auth, respeitando 100% das políticas RLS e resolvendo automaticamente `owner_id` para contas de equipe.
  2. **Service Role (`SUPABASE_SERVICE_ROLE_KEY` + `MCP_USER_ID`)** *(Fallback)*: útil para automações ou acesso administrativo (também aceita `userId` por chamada).
- **Trava de Segurança**: todas as operações de exclusão (`delete_*` e remoção de tags/sugestões) exigem `confirm: true`.

---

## Instalação e Build

```bash
cd mcp-server
npm install
npm run build
```

Copie `.env.example` para `.env` e preencha suas credenciais:

```bash
cp .env.example .env
```

> O servidor também lê automaticamente `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` do `.env` da raiz do projeto, caso não sejam definidos em `mcp-server/.env`.

---

## Como Conectar

### 1. Modo Local (Stdio — Antigravity, Claude Desktop, Cursor)

Adicione ao arquivo de configuração MCP do seu cliente:

```json
{
  "mcpServers": {
    "finances-ai": {
      "command": "node",
      "args": [
        "C:/Users/MyDeLL/Downloads/finances-ai---gestor-completo/mcp-server/dist/index.js"
      ],
      "env": {
        "SUPABASE_URL": "https://SEU-PROJETO.supabase.co",
        "SUPABASE_ANON_KEY": "SUA-ANON-KEY",
        "MCP_USER_EMAIL": "seu-email@exemplo.com",
        "MCP_USER_PASSWORD": "sua-senha"
      }
    }
  }
}
```

### 2. Modo Remoto (Streamable HTTP)

```bash
npm run start:http
# ou com variáveis:
MCP_TRANSPORT=http MCP_HTTP_PORT=3333 MCP_HTTP_API_KEY=meu-token npm start
```

- Endpoint MCP: `POST http://127.0.0.1:3333/mcp`
- Healthcheck: `GET http://127.0.0.1:3333/health`
- Se `MCP_HTTP_API_KEY` estiver definido, envie o header `Authorization: Bearer <token>`.

---

## Catálogo de Ferramentas (Tools)

### Contas Bancárias
- `list_accounts` — Lista contas e saldo consolidado
- `create_account` — Cria conta (`CHECKING`, `INVESTMENT`, `CASH`)
- `update_account` — Atualiza nome, cor ou tipo (saldo gerenciado por trigger do banco)
- `delete_account` — Exclui conta *(exige `confirm: true`)*

### Categorias & Orçamentos
- `list_categories` — Lista categorias, subcategorias, DRE e limites mensais
- `create_category` — Cria categoria/subcategoria com DRE e `budgetLimit`
- `update_category` — Atualiza categoria
- `delete_category` — Exclui categoria *(exige `confirm: true`)*

### Formas de Pagamento
- `list_payment_methods` — Lista formas de pagamento
- `create_payment_method` — Cria forma de pagamento
- `delete_payment_method` — Exclui forma de pagamento *(exige `confirm: true`)*

### Contatos (Clientes, Fornecedores, Banqueiros, etc.)
- `list_contacts` — Lista com busca textual e filtros por rótulo/tipo/status
- `create_contact` — Cadastra contato com validação de duplicidade (CPF/CNPJ, e-mail, telefone)
- `update_contact` — Atualiza contato
- `delete_contact` — Exclui contato *(exige `confirm: true`)*

### Lançamentos, Tags e Sugestões
- `list_transactions` — Lista com filtros avançados (período, tipo, status, conta, categoria, contato, tag, busca) e totais
- `create_transaction` — Cria lançamento único, parcelado (`INSTALLMENT`) ou fixo 12 meses (`FIXED`)
- `update_transaction` — Atualiza lançamento
- `settle_transaction` — Dá baixa (`PAID`) em um lançamento pendente
- `delete_transaction` — Exclui um ou mais lançamentos *(exige `confirm: true`)*
- `manage_tags` — Lista, renomeia ou exclui tags *(exclusão exige `confirm: true`)*
- `manage_description_suggestions` — Lista, adiciona ou exclui sugestões rápidas

### Empréstimos
- `list_loans` — Lista empréstimos com resumo calculado em tempo real (atraso, multa, juros, renovação e quitação)
- `create_loan` — Cria empréstimo com opção de lançar no fluxo de caixa
- `simulate_loan_payment` — Simula pagamento (juros, amortização ou quitação) sem gravar
- `register_loan_payment` — Registra pagamento, atualiza saldo/vencimento e opcionalmente lança receita
- `delete_loan` — Exclui empréstimo *(exige `confirm: true`)*

### Notificações, Alertas e Resumo
- `get_notifications_and_alerts` — Central de alertas: contas vencidas, vencimentos próximos, empréstimos em atraso/a vencer, orçamentos >= 80% e saldos negativos
- `get_financial_summary` — Resumo consolidado (saldo atual, realizado, pendente e projetado)
- `get_auth_status` — Diagnóstico de conexão e modo de autenticação ativo

---

## Resources & Prompts

- **Resources**:
  - `finances://overview`
  - `finances://accounts`
  - `finances://categories`
  - `finances://alerts`
  - `finances://loans/active`
- **Prompts**:
  - `daily_briefing`
  - `cashflow_audit`
  - `loan_collection_report`
