#!/usr/bin/env node
import express from 'express';
import cors from 'cors';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { loadConfig } from './config.js';
import { FinancesSupabaseManager } from './supabase.js';
import { createFinancesMcpServer } from './server.js';
import { logStderr } from './utils.js';

async function startStdioServer(db: FinancesSupabaseManager): Promise<void> {
  const server = createFinancesMcpServer(db);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  logStderr('INFO', 'Servidor MCP Finances AI rodando em modo STDIO.');
}

async function startHttpServer(
  db: FinancesSupabaseManager,
  host: string,
  port: number,
  apiKey?: string,
): Promise<void> {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'finances-ai-mcp-server',
      transport: 'streamable-http',
      timestamp: new Date().toISOString(),
    });
  });

  // Optional Bearer token guard for remote deployments
  app.use('/mcp', (req, res, next) => {
    if (!apiKey) return next();
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';
    if (token !== apiKey) {
      res.status(401).json({
        jsonrpc: '2.0',
        error: { code: -32001, message: 'Unauthorized: invalid or missing Bearer token' },
        id: null,
      });
      return;
    }
    next();
  });

  // Stateless Streamable HTTP handler (fresh server + transport per request)
  app.post('/mcp', async (req, res) => {
    const server = createFinancesMcpServer(db);
    try {
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);

      res.on('close', () => {
        transport.close().catch(() => {});
        server.close().catch(() => {});
      });
    } catch (err) {
      logStderr(
        'ERROR',
        `Erro ao processar requisição MCP HTTP: ${err instanceof Error ? err.message : String(err)}`,
      );
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal server error' },
          id: null,
        });
      }
    }
  });

  app.get('/mcp', (_req, res) => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed. Use POST /mcp.' },
      id: null,
    });
  });

  app.delete('/mcp', (_req, res) => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed in stateless mode.' },
      id: null,
    });
  });

  app.listen(port, host, () => {
    logStderr(
      'INFO',
      `Servidor MCP Finances AI (Streamable HTTP) ouvindo em http://${host}:${port}/mcp`,
    );
  });
}

async function main(): Promise<void> {
  const config = loadConfig();
  const db = new FinancesSupabaseManager(config);

  if (config.transport === 'http') {
    await startHttpServer(db, config.httpHost, config.httpPort, config.httpApiKey);
  } else {
    await startStdioServer(db);
  }
}

main().catch((err) => {
  logStderr(
    'ERROR',
    `Falha fatal ao iniciar servidor MCP: ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exit(1);
});
