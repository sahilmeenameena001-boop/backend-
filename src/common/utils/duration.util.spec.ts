import { parseDurationToSeconds } from './duration.util';

describe('parseDurationToSeconds', () => {
  it.each([
    ['15m', 900],
    ['7d', 604_800],
    ['1h', 3600],
    ['30s', 30],
    ['2w', 1_209_600],
    ['1y', 31_536_000],
    ['500ms', 0],
  ])('parses %s as %i seconds', (input, expected) => {
    expect(parseDurationToSeconds(input)).toBe(expected);
  });

  it('treats a bare number as seconds, matching JWT convention', () => {
    expect(parseDurationToSeconds('3600')).toBe(3600);
  });

  it('tolerates surrounding whitespace', () => {
    expect(parseDurationToSeconds(' 15m ')).toBe(900);
  });

  it.each(['fifteen minutes', '15 m', '-5m', '1.5h', '', 'm', '15x'])('rejects %s', (input) => {
    expect(() => parseDurationToSeconds(input)).toThrow(/Invalid duration/);
  });
});
