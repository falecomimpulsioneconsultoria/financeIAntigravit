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

export function errorResponse(
  error: unknown,
  code = 'OPERATION_FAILED',
): ToolTextResponse {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Erro inesperado ao executar operação.';

  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify({ ok: false, code, error: message }, null, 2),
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
