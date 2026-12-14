import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { FinancesSupabaseManager } from './supabase.js';
import { registerAccountTools } from './tools/accounts.js';
import { registerCategoryTools } from './tools/categories.js';
import { registerPaymentMethodTools } from './tools/paymentMethods.js';
import { registerContactTools } from './tools/contacts.js';
import { registerTransactionTools } from './tools/transactions.js';
import { registerLoanTools } from './tools/loans.js';
import { registerCreditCardTools } from './tools/creditCards.js';
import { registerAssetTools } from './tools/assets.js';
import { registerNotificationAndSummaryTools } from './tools/notifications.js';
import { registerResources } from './resources/index.js';
import { registerPrompts } from './prompts/index.js';

export function createFinancesMcpServer(
  db: FinancesSupabaseManager,
): McpServer {
  const server = new McpServer({
    name: 'finances-ai-mcp-server',
    version: '1.3.0',
  });

  // Tools
  registerAccountTools(server, db);
  registerCategoryTools(server, db);
  registerPaymentMethodTools(server, db);
  registerContactTools(server, db);
  registerTransactionTools(server, db);
  registerLoanTools(server, db);
  registerCreditCardTools(server, db);
  registerAssetTools(server, db);
  registerNotificationAndSummaryTools(server, db);

  // Resources & Prompts
  registerResources(server, db);
  registerPrompts(server);

  return server;
}
