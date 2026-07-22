import { inspect } from 'node:util';

import { type WinstonModuleOptions } from 'nest-winston';
import { addColors, config as winstonConfig, format, transports } from 'winston';

import { RequestContextStore } from '@common/context/request-context';

// `format.colorize` looks colours up in a global registry that winston does not
// populate on our behalf. Without this, logging at a level outside the colorizer's
// built-in set (`http`, used for access logs) throws inside the formatter and takes
// the process down — a logging call must never be able to crash the server.
addColors(winstonConfig.npm.colors);

/** Values that must never reach a log sink, matched case-insensitively by key. */
const REDACTED_KEYS = new Set([
  'password',
  'newpassword',
  'currentpassword',
  'confirmpassword',
  'token',
  'accesstoken',
  'refreshtoken',
  'authorization',
  'cookie',
  'secret',
  'apikey',
  'creditcard',
]);

const REDACTED = '[REDACTED]';

/**
 * Recursively masks sensitive fields.
 *
 * Logging a whole DTO is the normal way credentials leak into log storage, so the
 * redaction happens in the formatter rather than relying on every call site to
 * remember. Depth-limited to keep a cyclic or deeply nested object from stalling
 * the event loop.
 */
function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || typeof value !== 'object') {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redact(item, depth + 1));
  }

  const result: Record<string, unknown> = {};

  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    result[key] = REDACTED_KEYS.has(key.toLowerCase()) ? REDACTED : redact(nested, depth + 1);
  }

  return result;
}

/** Attaches the correlation ID from async context to every log entry. */
const withRequestContext = format((info) => {
  const context = RequestContextStore.get();

  if (context) {
    info.requestId = context.requestId;

    if (context.userId) {
      info.userId = context.userId;
    }
  }

  return info;
});

/**
 * Redacts the log entry in place.
 *
 * Mutating rather than rebuilding is load-bearing, not a style choice: winston tracks
 * the level and raw message on the info object under symbol keys (`Symbol(level)`,
 * `Symbol(message)`). Rebuilding the object from `Object.entries` silently drops
 * them, and the colorizer then looks the level up as `undefined` and throws — turning
 * every log call into a crash. Nested values may safely be replaced with new objects
 * because only the top-level entry carries the symbols.
 */
const redactSensitive = format((info) => {
  for (const key of Object.keys(info)) {
    const value: unknown = info[key];

    info[key] = REDACTED_KEYS.has(key.toLowerCase()) ? REDACTED : redact(value);
  }

  return info;
});

/** Machine-readable single-line JSON, ready for ingestion by a log aggregator. */
const productionFormat = format.combine(
  withRequestContext(),
  redactSensitive(),
  format.timestamp(),
  format.errors({ stack: true }),
  format.json(),
);

/** Human-readable, colourised, one request per line. */
const developmentFormat = format.combine(
  withRequestContext(),
  redactSensitive(),
  format.timestamp({ format: 'HH:mm:ss.SSS' }),
  format.errors({ stack: true }),
  format.colorize({ all: false, level: true }),
  format.printf((info) => {
    const { timestamp, level, message, context, requestId, stack, ...rest } = info;

    const scope = typeof context === 'string' ? ` [${context}]` : '';
    const trace = typeof requestId === 'string' ? ` (${requestId.slice(0, 8)})` : '';

    // Winston tracks level, raw message and splat under symbol keys on the same
    // object. Spreading `info` carries them into `rest`, and inspecting that prints
    // `Symbol(level)` and `Symbol(splat)` on every line — noise that buries the
    // metadata a reader actually wants. Only string keys are shown.
    const meta = Object.fromEntries(
      Object.entries(rest).filter(([key]) => key !== 'service' && key !== 'timestamp'),
    );

    const extra =
      Object.keys(meta).length > 0 ? ` ${inspect(meta, { depth: 3, colors: true })}` : '';
    const error = typeof stack === 'string' ? `\n${stack}` : '';

    return `${String(timestamp)} ${level}${scope}${trace} ${String(message)}${extra}${error}`;
  }),
);

export function buildWinstonOptions(options: {
  level: string;
  isProduction: boolean;
  isTest: boolean;
  appName: string;
}): WinstonModuleOptions {
  return {
    level: options.level,
    defaultMeta: { service: options.appName },
    format: options.isProduction ? productionFormat : developmentFormat,
    transports: [
      new transports.Console({
        // Test runs stay quiet; assertion output is the signal there, logs are noise.
        silent: options.isTest,
        handleExceptions: true,
        handleRejections: true,
      }),
    ],
    exitOnError: false,
  };
}
