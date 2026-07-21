import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestContext {
  /** Correlates every log line, response envelope and downstream call for one request. */
  readonly requestId: string;
  readonly method: string;
  readonly url: string;
  readonly ip?: string;
  readonly userAgent?: string;
  /** Populated by the auth guard once Phase 3 lands. */
  userId?: string;
}

/**
 * Request-scoped state without request-scoped providers.
 *
 * NestJS `Scope.REQUEST` providers force the whole injection chain above them to be
 * instantiated per request, which is a real throughput cost for something as small as
 * a correlation ID. `AsyncLocalStorage` propagates the context through async calls
 * automatically, so a logger buried five layers deep can annotate its output without
 * any caller having to thread an argument through.
 */
const storage = new AsyncLocalStorage<RequestContext>();

export const RequestContextStore = {
  run<T>(context: RequestContext, callback: () => T): T {
    return storage.run(context, callback);
  },

  /** Undefined outside a request — background jobs and bootstrap have no context. */
  get(): RequestContext | undefined {
    return storage.getStore();
  },

  getRequestId(): string | undefined {
    return storage.getStore()?.requestId;
  },

  setUserId(userId: string): void {
    const context = storage.getStore();

    if (context) {
      context.userId = userId;
    }
  },
} as const;
