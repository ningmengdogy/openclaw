/**
 * Global Compaction Request Handler
 *
 * Allows plugins to request compaction for active sessions.
 * Handlers are registered by the embedded runner when a session starts,
 * and removed when it ends. Each handler captures the full session context
 * needed to invoke compactEmbeddedPiSession with customInstructions.
 */

export type CompactionRequestParams = {
  customInstructions?: string;
};

export type CompactionRequestResult = {
  ok: boolean;
  error?: string;
};

export type CompactionRequestHandler = (
  params: CompactionRequestParams,
) => Promise<CompactionRequestResult>;

const handlers = new Map<string, CompactionRequestHandler>();

/**
 * Register a compaction request handler for a session.
 * Called by the embedded runner when a run starts.
 */
export function setCompactionRequestHandler(
  sessionId: string,
  handler: CompactionRequestHandler,
): void {
  handlers.set(sessionId, handler);
}

/**
 * Remove the compaction request handler for a session.
 * Called by the embedded runner when a run ends.
 */
export function clearCompactionRequestHandler(sessionId: string): void {
  handlers.delete(sessionId);
}

/**
 * Execute a compaction request for a session.
 * Returns null if no handler is registered (no active run).
 */
export async function executeCompactionRequest(
  sessionId: string,
  params: CompactionRequestParams,
): Promise<CompactionRequestResult> {
  const handler = handlers.get(sessionId);
  if (!handler) {
    return { ok: false, error: "No active session for compaction" };
  }
  return handler(params);
}
