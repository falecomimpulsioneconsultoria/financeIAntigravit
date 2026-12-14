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
- `list_accounts` — Lista contas, ícones bancários e saldo consolidado
- `create_account` — Cria conta (`CHECKING`, `INVESTMENT`, `CASH`) com ícone opcional de banco brasileiro
- `update_account` — Atualiza nome, cor, tipo ou ícone de banco (saldo gerenciado por trigger do banco)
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

### Contatos & Saldo por Pessoa
- `list_contacts` — Lista com busca textual e filtros por rótulo/tipo/status
- `create_contact` — Cadastra contato com validação de duplicidade (CPF/CNPJ, e-mail, telefone)
- `update_contact` — Atualiza contato
- `delete_contact` — Exclui contato *(exige `confirm: true`)*
- `get_contact_balances` — Consulta o saldo financeiro por pessoa (reembolsos de cartão de terceiros, valores a receber, contas a pagar e saldo líquido)

### Lançamentos, Tags e Sugestões
- `list_transactions` — Lista com filtros avançados (período, tipo, status, conta, categoria, contato, cartão, fatura, patrimônio, despesas fixas `onlyFixedExpenses`, reembolsos de terceiros, tag, busca) e totais
- `create_transaction` — Cria lançamento único, parcelado (`INSTALLMENT`) ou fixo 12 meses (`FIXED`), com vínculo opcional a bem patrimonial (`assetId`)
- `update_transaction` — Atualiza lançamento (incluindo vínculo patrimonial)
- `settle_transaction` — Dá baixa (`PAID`) em um lançamento pendente e sincroniza quitação patrimonial
- `delete_transaction` — Exclui um ou mais lançamentos *(exige `confirm: true`)*
- `manage_tags` — Lista, renomeia ou exclui tags *(exclusão exige `confirm: true`)*
- `manage_description_suggestions` — Lista, adiciona ou exclui sugestões rápidas

### Cartões de Crédito & Faturas
- `list_credit_cards` — Lista cartões com limite utilizado/disponível, melhor dia de compra, fatura atual e próxima fatura
- `get_credit_card_invoice` — Detalha uma fatura (itens, gastos próprios vs. terceiros, rateios e pagamentos)
- `create_credit_card` — Cadastra cartão de crédito (bandeira, últimos 4 dígitos, limite, fechamento, vencimento, conta padrão)
- `update_credit_card` — Atualiza dados do cartão
- `delete_credit_card` — Exclui cartão *(exige `confirm: true`)*
- `create_credit_card_purchase` — Lança compra à vista, parcelada ou fixa no cartão com alocação automática na fatura e rateio opcional para terceiros (`FULL`, `THIRD_PARTY`, `MIXED`)
- `pay_credit_card_invoice` — Registra pagamento total/parcial da fatura e quita itens quando liquidada
- `delete_credit_card_invoice_payment` — Estorna pagamento de fatura e reabre itens se necessário *(exige `confirm: true`)*

### Gestão de Patrimônio & Bens
- `list_assets` — Lista bens e ativos patrimoniais com cálculo de valorização, dívida vinculada e patrimônio líquido
- `get_wealth_summary` — Relatório patrimonial consolidado (patrimônio bruto/líquido, liquidez, categorias e cronograma de dívidas 12 meses)
- `create_asset` — Cadastra bem com avaliação inicial e plano opcional de parcelas/pagamentos futuros
- `update_asset` — Atualiza dados do bem ou registra venda (`status=SOLD`)
- `record_asset_valuation` — Registra nova avaliação de valor de mercado no histórico do bem
- `add_asset_future_payments` — Adiciona parcelas de financiamento ou pagamentos customizados (entrada, balão, aporte)
- `delete_asset` — Exclui bem patrimonial e opcionalmente parcelas pendentes *(exige `confirm: true`)*

### Empréstimos
- `list_loans` — Lista empréstimos com resumo calculado em tempo real (atraso, multa, juros, renovação e quitação total)
- `create_loan` — Cria empréstimo com opção de lançar no fluxo de caixa
- `simulate_loan_payment` — Simula pagamento (juros, amortização ou quitação) sem gravar
- `register_loan_payment` — Registra pagamento, atualiza saldo/vencimento e opcionalmente lança receita
- `delete_loan` — Exclui empréstimo *(exige `confirm: true`)*

### Notificações, Alertas e Resumo
- `get_notifications_and_alerts` — Central de alertas: contas vencidas, vencimentos próximos, faturas de cartão vencidas/a vencer, empréstimos em atraso/a vencer, orçamentos >= 80% e saldos negativos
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
  - `finances://credit-cards`
  - `finances://assets`
  - `finances://contacts/balances`
- **Prompts**:
  - `daily_briefing`
  - `cashflow_audit`
  - `loan_collection_report`
  - `credit_card_invoice_review`
  - `wealth_report`
