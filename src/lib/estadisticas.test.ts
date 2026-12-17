import { describe, expect, test } from 'vitest';
import { completarDias, formatDuracion, formatPct, pendientesPorDia, resumir, resumirMarca } from './estadisticas';

const rev = (d: string, aprobadas = 0, editadas = 0) => ({ dia: d, aprobadas, editadas });
const dia = (d: string, aprobadas = 0, editadas = 0, pendientes = 0) => ({ dia: d, aprobadas, editadas, pendientes });

describe('completarDias', () => {
  test('los días sin revisiones entre Desde y Hasta quedan en 0, en orden', () => {
    const filas = [rev('2026-03-02', 3, 1), rev('2026-03-04', 0, 2)];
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
    const r = completarDias([rev('2026-02-27', 1)], { desde: '', hasta: '', hoy: '2026-03-01' });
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
  test('totales y % aprobadas / editadas del rango', () => {
    expect(resumir([dia('2026-03-01', 3, 1), dia('2026-03-02', 4, 0)])).toEqual({
      total: 8,
      aprobadas: 7,
      editadas: 1,
      pctAprobadas: 87.5,
      pctEditadas: 12.5,
    });
  });

  test('los % se calculan sin redondear (el formato redondea a 1 decimal)', () => {
    const r = resumir([dia('2026-03-01', 2, 1)]);
    expect(r.pctAprobadas).toBeCloseTo(66.6667, 4);
    expect(r.pctEditadas).toBeCloseTo(33.3333, 4);
  });

  test('sin revisiones los % no existen (null, no 0 ni NaN)', () => {
    expect(resumir([dia('2026-03-01')])).toEqual({ total: 0, aprobadas: 0, editadas: 0, pctAprobadas: null, pctEditadas: null });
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

describe('pendientesPorDia', () => {
  const sinRango = { desde: '', hasta: '' };

  test('el día es el AR de creado_en: 01:30 UTC cae al día anterior, 03:00 UTC ya es el siguiente', () => {
    expect(pendientesPorDia(['2026-03-02T01:30:00.000Z', '2026-03-02T02:59:59.999Z', '2026-03-02T03:00:00.000Z'], sinRango)).toEqual([
      { dia: '2026-03-01', pendientes: 2 },
      { dia: '2026-03-02', pendientes: 1 },
    ]);
  });

  test('filtra por Desde y Hasta sobre el día AR, ambos inclusive', () => {
    const f = ['2026-03-01T15:00:00Z', '2026-03-02T15:00:00Z', '2026-03-03T15:00:00Z', '2026-03-04T15:00:00Z'];
    expect(pendientesPorDia(f, { desde: '2026-03-02', hasta: '2026-03-03' }).map((d) => d.dia)).toEqual(['2026-03-02', '2026-03-03']);
    expect(pendientesPorDia(f, { desde: '2026-03-03', hasta: '' }).map((d) => d.dia)).toEqual(['2026-03-03', '2026-03-04']);
  });

  test('ignora fechas ilegibles y ordena', () => {
    expect(pendientesPorDia(['2026-03-05T15:00:00Z', 'x', '2026-03-01T15:00:00Z'], sinRango).map((d) => d.dia)).toEqual(['2026-03-01', '2026-03-05']);
  });
});

describe('pendientes en completarDias y resumir', () => {
  test('se juntan con los días revisados', () => {
    const r = completarDias([rev('2026-03-02', 3, 1)], { desde: '2026-03-01', hasta: '2026-03-03', hoy: '2026-03-20' }, [
      { dia: '2026-03-02', pendientes: 2 },
      { dia: '2026-03-03', pendientes: 1 },
    ]);
    expect(r).toEqual([dia('2026-03-01'), dia('2026-03-02', 3, 1, 2), dia('2026-03-03', 0, 0, 1)]);
  });

  test('sin Desde arranca en el día más temprano, aunque sea de una pendiente', () => {
    const r = completarDias([rev('2026-03-02', 1)], { desde: '', hasta: '', hoy: '2026-03-03' }, [{ dia: '2026-02-28', pendientes: 1 }]);
    expect(r.map((d) => d.dia)).toEqual(['2026-02-28', '2026-03-01', '2026-03-02', '2026-03-03']);
    expect(r[0]).toEqual(dia('2026-02-28', 0, 0, 1));
  });

  test('sin Desde, solo pendientes: arranca en la primera', () => {
    const r = completarDias([], { desde: '', hasta: '', hoy: '2026-03-02' }, [{ dia: '2026-03-01', pendientes: 4 }]);
    expect(r).toEqual([dia('2026-03-01', 0, 0, 4), dia('2026-03-02')]);
  });

  test('resumir deja las pendientes afuera', () => {
    expect(resumir([dia('2026-03-01', 3, 1, 9)])).toEqual({ total: 4, aprobadas: 3, editadas: 1, pctAprobadas: 75, pctEditadas: 25 });
  });
});

describe('formatPct', () => {
  test('es-AR, máximo 1 decimal y " %"', () => {
    expect(formatPct(12.5)).toBe('12,5 %');
    expect(formatPct(100)).toBe('100 %');
    expect(formatPct(0)).toBe('0 %');
  });

  test('redondea a 1 decimal', () => {
    expect(formatPct(200 / 3)).toBe('66,7 %');
    expect(formatPct(100 / 3)).toBe('33,3 %');
  });

  test('sin revisiones (null) es "—"', () => {
    expect(formatPct(null)).toBe('—');
  });
});

describe('resumirMarca', () => {
  test('cuenta las marcadas y calcula el % de lista y de a revisar sobre las que tienen marca', () => {
    expect(resumirMarca({ lista: 226, aRevisar: 64 })).toEqual({
      lista: 226,
      aRevisar: 64,
      conMarca: 290,
      pctLista: (226 / 290) * 100,
      pctARevisar: (64 / 290) * 100,
    });
  });

  test('los dos % suman 100', () => {
    const r = resumirMarca({ lista: 1, aRevisar: 3 });
    expect(r.pctLista).toBe(25);
    expect(r.pctARevisar).toBe(75);
  });

  test('ninguna con marca: los % no existen (null, no 0 ni NaN)', () => {
    expect(resumirMarca({ lista: 0, aRevisar: 0 })).toEqual({ lista: 0, aRevisar: 0, conMarca: 0, pctLista: null, pctARevisar: null });
  });
});
