const UNIT_SECONDS: Record<string, number> = {
  ms: 0.001,
  s: 1,
  m: 60,
  h: 3600,
  d: 86_400,
  w: 604_800,
  y: 31_536_000,
};

/**
 * Converts a duration string such as `15m` or `7d` into whole seconds.
 *
 * Durations are parsed here rather than handed to `jsonwebtoken` as strings so that
 * the value is a plain number by the time it reaches the signer: the library's string
 * form is typed against an internal `ms` type that does not survive a config
 * boundary, and an unparseable string would otherwise fail at signing time rather
 * than at boot.
 *
 * A bare number is treated as seconds, matching the convention the JWT libraries use.
 */
export function parseDurationToSeconds(value: string): number {
  const match = /^(\d+)(ms|s|m|h|d|w|y)?$/.exec(value.trim());

  if (!match) {
    throw new Error(`Invalid duration '${value}' — expected a form such as '15m', '7d' or '3600'.`);
  }

  const amount = Number(match[1]);
  const unit = match[2] ?? 's';
  const multiplier = UNIT_SECONDS[unit];

  if (multiplier === undefined) {
    throw new Error(`Unknown duration unit '${unit}'.`);
  }

  return Math.floor(amount * multiplier);
}
