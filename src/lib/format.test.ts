import { describe, expect, it } from 'vitest';
import { daysAgoDay } from './format';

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
