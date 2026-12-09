import { describe, expect, test } from 'vitest';
import { completarDias, formatDuracion, resumir } from './estadisticas';

const dia = (d: string, aprobadas = 0, editadas = 0) => ({ dia: d, aprobadas, editadas });

describe('completarDias', () => {
  test('los días sin revisiones entre Desde y Hasta quedan en 0, en orden', () => {
    const filas = [dia('2026-03-02', 3, 1), dia('2026-03-04', 0, 2)];
    expect(completarDias(filas, { desde: '2026-03-01', hasta: '2026-03-05', hoy: '2026-03-20' })).toEqual([
      dia('2026-03-01'),
      dia('2026-03-02', 3, 1),
      dia('2026-03-03'),
      dia('2026-03-04', 0, 2),
      dia('2026-03-05'),
    ]);
  });

  test('sin Hasta llega hasta hoy', () => {
    const r = completarDias([], { desde: '2026-03-01', hasta: '', hoy: '2026-03-03' });
    expect(r.map((d) => d.dia)).toEqual(['2026-03-01', '2026-03-02', '2026-03-03']);
  });

  test('sin Desde ("Quitar fechas") arranca en el primer día con revisiones', () => {
    const r = completarDias([dia('2026-02-27', 1)], { desde: '', hasta: '', hoy: '2026-03-01' });
    expect(r).toEqual([dia('2026-02-27', 1), dia('2026-02-28'), dia('2026-03-01')]);
  });

  test('sin Desde y sin revisiones: ningún día', () => {
    expect(completarDias([], { desde: '', hasta: '', hoy: '2026-03-01' })).toEqual([]);
  });

  test('cruza fin de mes y de año', () => {
    const r = completarDias([], { desde: '2025-12-30', hasta: '2026-01-02', hoy: '2026-03-01' });
    expect(r.map((d) => d.dia)).toEqual(['2025-12-30', '2025-12-31', '2026-01-01', '2026-01-02']);
  });

  test('Hasta antes que Desde: ningún día', () => {
    expect(completarDias([], { desde: '2026-03-05', hasta: '2026-03-01', hoy: '2026-03-20' })).toEqual([]);
  });
});

describe('resumir', () => {
  test('totales y % editadas del rango', () => {
    expect(resumir([dia('2026-03-01', 3, 1), dia('2026-03-02', 4, 0)])).toEqual({
      total: 8,
      aprobadas: 7,
      editadas: 1,
      pctEditadas: 12.5,
    });
  });

  test('sin revisiones el % no existe (null, no 0 ni NaN)', () => {
    expect(resumir([dia('2026-03-01')])).toEqual({ total: 0, aprobadas: 0, editadas: 0, pctEditadas: null });
  });
});

describe('formatDuracion', () => {
  test.each([
    [null, '—'],
    [30_000, '< 1 min'],
    [45 * 60_000, '45 min'],
    [2 * 3_600_000, '2 h'],
    [2 * 3_600_000 + 15 * 60_000, '2 h 15 min'],
    [26 * 3_600_000, '1 d 2 h'],
    [3 * 86_400_000, '3 d'],
  ])('%s ms → %s', (ms, texto) => {
    expect(formatDuracion(ms)).toBe(texto);
  });
});
