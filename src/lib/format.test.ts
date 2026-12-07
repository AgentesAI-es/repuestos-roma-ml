import { describe, expect, it } from 'vitest';
import { daysAgoDay, formatTotal, rangoDeParametros, timeAgo } from './format';

describe('daysAgoDay', () => {
  it('returns the Argentine calendar day N days before now', () => {
    // 2026-12-03 12:00 AR
    expect(daysAgoDay(15, Date.parse('2026-12-03T15:00:00Z'))).toBe('2026-11-18');
  });

  it('uses Argentine time, not UTC, late at night', () => {
    // 2026-12-03 23:30 AR is already 2026-12-04 in UTC
    expect(daysAgoDay(15, Date.parse('2026-12-04T02:30:00Z'))).toBe('2026-11-18');
  });

  it('returns today for 0', () => {
    expect(daysAgoDay(0, Date.parse('2026-12-03T15:00:00Z'))).toBe('2026-12-03');
  });
});

describe('timeAgo', () => {
  const now = Date.parse('2026-12-07T15:00:00Z');
  const ago = (ms: number) => timeAgo(new Date(now - ms).toISOString(), now);
  const MIN = 60_000;
  const H = 60 * MIN;
  const D = 24 * H;

  it('counts whole elapsed units, never rounding up', () => {
    expect(ago(59 * 1000)).toBe('recién');
    expect(ago(59.9 * MIN)).toBe('hace 59 min');
    expect(ago(90 * MIN)).toBe('hace 1 h');
    expect(ago(23.9 * H)).toBe('hace 23 h');
    expect(ago(36 * H)).toBe('hace 1 d');
    expect(ago(84 * D + 23 * H)).toBe('hace 84 d');
  });

  it('uses the question time with its own offset and nanosecond fraction from ML', () => {
    // 11:30:31 at -04:00 is 15:30:31Z: 30 min short of 84 days before 15:00Z, and just past it at 15:31Z.
    expect(timeAgo('2026-09-14T11:30:31.453914092-04:00', now)).toBe('hace 83 d');
    expect(timeAgo('2026-09-14T11:30:31.453914092-04:00', Date.parse('2026-12-07T15:31:00Z'))).toBe('hace 84 d');
  });

  it('returns empty for a missing or invalid date', () => {
    expect(timeAgo(null, now)).toBe('');
    expect(timeAgo('no es fecha', now)).toBe('');
  });
});

describe('rangoDeParametros', () => {
  const ahora = Date.parse('2026-12-03T15:00:00Z');
  const rango = (qs: string) => rangoDeParametros(new URLSearchParams(qs), ahora);

  it('sin from: los últimos 15 días', () => {
    expect(rango('')).toEqual({ from: '2026-11-18', to: '' });
  });

  it('from vacío ("Quitar fechas") es sin filtro', () => {
    expect(rango('from=&to=')).toEqual({ from: '', to: '' });
  });

  it('respeta from y to de la URL', () => {
    expect(rango('from=2026-11-01&to=2026-11-10')).toEqual({ from: '2026-11-01', to: '2026-11-10' });
  });
});

describe('formatTotal', () => {
  it('separa miles y agrega "+" cuando el total es parcial', () => {
    expect(formatTotal(16358)).toBe('16.358');
    expect(formatTotal(1050, true)).toBe('1.050+');
    expect(formatTotal(0, false)).toBe('0');
  });

  it('sin número muestra "—"', () => {
    expect(formatTotal(null)).toBe('—');
    expect(formatTotal(null, true)).toBe('—');
  });
});
