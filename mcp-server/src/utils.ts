export interface ToolTextResponse {
  [key: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

export function okResponse(data: unknown, message?: string): ToolTextResponse {
  const payload =
    message !== undefined
      ? { ok: true, message, data }
      : { ok: true, data };
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
  };
}

const INTERNAL_ERROR_PATTERNS = [
  /postgres/i,
  /pgrst/i,
  /relation\s+"/i,
  /column\s+"/i,
  /violates\s+/i,
  /syntax error at or near/i,
  /permission denied for/i,
  /duplicate key value/i,
];

export function errorResponse(
  error: unknown,
  code = 'OPERATION_FAILED',
): ToolTextResponse {
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Erro inesperado ao executar operação.';

  logStderr('ERROR', `[${code}] ${rawMessage}`);

  const isInternalDetails =
    code === 'INTERNAL_ERROR' ||
    INTERNAL_ERROR_PATTERNS.some((pattern) => pattern.test(rawMessage));

  const safeMessage = isInternalDetails
    ? 'Erro interno ao processar a operação.'
    : rawMessage;

  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify({ ok: false, code, error: safeMessage }, null, 2),
      },
    ],
  };
}

export function requireDestructiveConfirmation(
  confirm: boolean | undefined,
  actionDescription: string,
): ToolTextResponse | null {
  if (confirm === true) return null;

  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            ok: false,
            code: 'CONFIRMATION_REQUIRED',
            error: `Operação destrutiva bloqueada por segurança: ${actionDescription}. Confirme com o usuário e chame novamente passando confirm: true.`,
          },
          null,
          2,
        ),
      },
    ],
  };
}

export function logStderr(level: 'INFO' | 'WARN' | 'ERROR', message: string): void {
  // Always log to stderr so stdout remains clean for MCP Stdio JSON-RPC frames
  console.error(`[finances-ai-mcp][${level}] ${message}`);
}
