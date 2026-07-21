import { createLogger, type Logger, type transports } from 'winston';
import Transport from 'winston-transport';

import { buildWinstonOptions } from './winston.config';

/** Captures fully formatted output so assertions run against what a sink would receive. */
class CaptureTransport extends Transport {
  readonly lines: string[] = [];

  override log(info: Record<symbol, unknown>, next: () => void): void {
    this.lines.push(String(info[Symbol.for('message')]));
    next();
  }
}

function loggerWith(capture: CaptureTransport, isProduction: boolean): Logger {
  const options = buildWinstonOptions({
    level: 'debug',
    isProduction,
    isTest: false,
    appName: 'test',
  });

  return createLogger({ ...options, transports: [capture] });
}

describe('buildWinstonOptions', () => {
  describe('development format', () => {
    it('formats every npm level without throwing', () => {
      // Regression: rebuilding the info object in the redaction formatter dropped
      // winston's symbol keys, so the colorizer threw on every single log call.
      const capture = new CaptureTransport();
      const logger = loggerWith(capture, false);

      for (const level of ['error', 'warn', 'info', 'http', 'debug', 'verbose']) {
        expect(() => logger.log(level, `message at ${level}`)).not.toThrow();
      }

      expect(capture.lines).toHaveLength(6);
      expect(capture.lines.join('\n')).toContain('message at http');
    });

    it('preserves the level symbol through the format chain', () => {
      const capture = new CaptureTransport();

      loggerWith(capture, false).info('hello');

      expect(capture.lines[0]).toContain('hello');
    });
  });

  describe('redaction', () => {
    it('masks sensitive top-level fields', () => {
      const capture = new CaptureTransport();

      loggerWith(capture, true).info('login attempt', { password: 'hunter2', email: 'a@b.com' });

      const line = capture.lines[0] ?? '';

      expect(line).not.toContain('hunter2');
      expect(line).toContain('[REDACTED]');
      expect(line).toContain('a@b.com');
    });

    it('masks sensitive fields nested inside objects', () => {
      const capture = new CaptureTransport();

      loggerWith(capture, true).info('request', {
        body: { user: { name: 'Sam', refreshToken: 'secret-token-value' } },
      });

      const line = capture.lines[0] ?? '';

      expect(line).not.toContain('secret-token-value');
      expect(line).toContain('Sam');
    });

    it('masks sensitive fields inside arrays', () => {
      const capture = new CaptureTransport();

      loggerWith(capture, true).info('batch', { items: [{ apiKey: 'leaked-key' }] });

      expect(capture.lines[0] ?? '').not.toContain('leaked-key');
    });

    it('matches keys case-insensitively', () => {
      const capture = new CaptureTransport();

      loggerWith(capture, true).info('headers', { Authorization: 'Bearer abc.def' });

      expect(capture.lines[0] ?? '').not.toContain('Bearer abc.def');
    });

    it('emits parseable JSON in production', () => {
      const capture = new CaptureTransport();

      loggerWith(capture, true).info('structured', { statusCode: 200 });

      const parsed = JSON.parse(capture.lines[0] ?? '{}') as Record<string, unknown>;

      expect(parsed.message).toBe('structured');
      expect(parsed.statusCode).toBe(200);
      expect(parsed.level).toBe('info');
    });
  });

  it('silences console output under test', () => {
    const options = buildWinstonOptions({
      level: 'debug',
      isProduction: false,
      isTest: true,
      appName: 'test',
    });

    const consoleTransport = (options.transports as transports.ConsoleTransportInstance[])[0];

    expect(consoleTransport?.silent).toBe(true);
  });
});
