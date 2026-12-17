import { describe, expect, test } from 'vitest';
import type { Clasificacion, Motivo } from './clasificacion';
import { BANDA_MIN, cambiosEnListas, completarDias, formatDuracion, formatPct, lunesDe, META, MIN_MUESTRA, pendientesPorDia, resultadoRevisadas, resumir, resumirMarca, semanaAR, semanasUtilizables, veredicto, type FilaResultado } from './estadisticas';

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

describe('semanaAR / lunesDe', () => {
  test('domingo 23:30 AR es de la semana que termina; lunes 00:30 AR, de la que empieza', () => {
    // Dom 2026-03-08 23:30 AR = 2026-03-09 02:30 UTC (ya lunes en UTC, pero no en AR).
    expect(semanaAR(new Date('2026-03-08T23:30:00-03:00'))).toBe('2026-03-02');
    expect(semanaAR(new Date('2026-03-09T00:30:00-03:00'))).toBe('2026-03-09');
  });
  test('lunesDe: lunes y domingo', () => {
    expect(lunesDe('2026-03-02')).toBe('2026-03-02');
    expect(lunesDe('2026-03-08')).toBe('2026-03-02');
  });
});

const f = (semana: string, clasificacion: Clasificacion | null, n: number, revisionPedida: boolean | null = null, motivo: Motivo | null = null): FilaResultado => ({
  semana, clasificacion, motivo, revisionPedida, n,
});

describe('semanasUtilizables', () => {
  const rango = { desde: '2026-03-02', hasta: '2026-03-22', hoy: '2026-03-30' };

  test('% sobre las clasificadas; utilizable = aprobada, forma, retoque (sin complemento); sin clasificar no entra', () => {
    const [s] = semanasUtilizables(
      [f('2026-03-02', 'aprobada', 6, false), f('2026-03-02', 'retoque_menor', 2, true), f('2026-03-02', 'complemento', 1, false), f('2026-03-02', 'contenido', 1, null), f('2026-03-02', null, 50, false)],
      rango,
    );
    expect(s).toMatchObject({ clasificadas: 10, utilizables: 8, clasificadasListas: 7, utilizablesListas: 6 });
    expect(s!.pctUtilizable).toBe(80);
    expect(s!.pctUtilizableListas).toBeCloseTo((6 / 7) * 100);
  });

  test('denominador 0: % null (sin marcadas lista, y semana sin datos)', () => {
    const r = semanasUtilizables([f('2026-03-02', 'aprobada', 4, true)], rango);
    expect(r[0]).toMatchObject({ pctUtilizable: 100, pctUtilizableListas: null });
    expect(r[1]).toMatchObject({ semana: '2026-03-09', clasificadas: 0, pctUtilizable: null, pctUtilizableListas: null });
  });

  test('rellena las semanas faltantes entre Desde y Hasta, en orden', () => {
    const r = semanasUtilizables([f('2026-03-02', 'aprobada', 1, false), f('2026-03-16', 'forma', 1, false)], rango);
    expect(r.map((s) => [s.semana, s.pctUtilizable])).toEqual([['2026-03-02', 100], ['2026-03-09', null], ['2026-03-16', 100]]);
  });

  test('sin Desde arranca en la primera semana con datos; sin Hasta llega a la semana de hoy', () => {
    const r = semanasUtilizables([f('2026-03-16', 'aprobada', 1)], { desde: '', hasta: '', hoy: '2026-03-25' });
    expect(r.map((s) => s.semana)).toEqual(['2026-03-16', '2026-03-23']);
  });

  test('sin Desde y sin clasificadas: ninguna semana', () => {
    expect(semanasUtilizables([f('2026-03-02', null, 3)], { desde: '', hasta: '', hoy: '2026-03-25' })).toEqual([]);
  });

  test('Desde a mitad de semana incluye esa semana', () => {
    const r = semanasUtilizables([], { desde: '2026-03-04', hasta: '2026-03-10', hoy: '2026-03-30' });
    expect(r.map((s) => s.semana)).toEqual(['2026-03-02', '2026-03-09']);
  });
});

describe('veredicto', () => {
  const sem = (semana: string, n: number, utiles: number) => ({
    semana, clasificadas: n, utilizables: utiles, clasificadasListas: n, utilizablesListas: utiles,
    pctUtilizable: n ? (utiles / n) * 100 : null, pctUtilizableListas: n ? (utiles / n) * 100 : null,
  });
  const rango = { desde: '', hasta: '', hoy: '2026-03-12' };

  test('constantes: meta 90, banda desde 85, muestra mínima 30', () => {
    expect([META, BANDA_MIN, MIN_MUESTRA]).toEqual([90, 85, 30]);
  });
  test('≥ 90 % con n ≥ 30: Listo (justo 90 y justo 30)', () => {
    expect(veredicto([sem('2026-03-02', 30, 27)], rango)).toMatchObject({ estado: 'listo', semana: '2026-03-02', pct: 90, n: 30, brecha: null });
  });
  test('89,9 % con n suficiente: Todavía no, con la brecha', () => {
    const v = veredicto([sem('2026-03-02', 1000, 899)], rango);
    expect(v.estado).toBe('todavia_no');
    expect(v.brecha).toBeCloseTo(0.1);
  });
  test('n < 30 aunque sea 100 %: Sin datos suficientes', () => {
    expect(veredicto([sem('2026-03-02', 29, 29)], rango)).toMatchObject({ estado: 'sin_datos', semana: '2026-03-02', n: 29 });
  });
  test('la semana en curso no cuenta: se evalúa la última completa', () => {
    // hoy = jueves 2026-03-12: la semana del 9 sigue en curso.
    const v = veredicto([sem('2026-03-02', 40, 40), sem('2026-03-09', 40, 10)], rango);
    expect(v).toMatchObject({ estado: 'listo', semana: '2026-03-02' });
  });
  test('una semana que Desde o Hasta cortan no es completa', () => {
    const semanas = [sem('2026-03-02', 40, 40)];
    expect(veredicto(semanas, { desde: '2026-03-04', hasta: '', hoy: '2026-03-30' }).estado).toBe('sin_datos');
    expect(veredicto(semanas, { desde: '', hasta: '2026-03-06', hoy: '2026-03-30' }).estado).toBe('sin_datos');
    expect(veredicto(semanas, { desde: '2026-03-02', hasta: '2026-03-08', hoy: '2026-03-30' }).estado).toBe('listo');
  });
  test('sin semanas: Sin datos suficientes', () => {
    expect(veredicto([], rango)).toEqual({ estado: 'sin_datos', semana: null, pct: null, n: 0, brecha: null });
  });
});

describe('cambiosEnListas', () => {
  const fila = (clasificacion: FilaResultado['clasificacion'], revisionPedida: boolean | null, n: number): FilaResultado => ({ semana: '2026-03-02', clasificacion, motivo: null, revisionPedida, n });

  test('de las marcadas listas y clasificadas, cuántas tuvieron cambio de contenido (complemento o contenido)', () => {
    const r = cambiosEnListas([
      fila('aprobada', false, 5),
      fila('forma', false, 1),
      fila('retoque_menor', false, 2),
      fila('complemento', false, 3),
      fila('contenido', false, 9),
      { ...fila('contenido', false, 1), semana: '2026-03-09' }, // otra semana: también cuenta
      fila(null, false, 7), // sin clasificar: no entra
      fila('contenido', true, 50), // a revisar: no entra
      fila('contenido', null, 50), // sin marca: no entra
    ]);
    expect(r).toEqual({ clasificadas: 21, conCambio: 13, pct: (13 / 21) * 100 });
  });

  test('sin listas clasificadas: el % no existe (null)', () => {
    expect(cambiosEnListas([fila(null, false, 3), fila('contenido', true, 2)])).toEqual({ clasificadas: 0, conCambio: 0, pct: null });
  });
});

describe('resultadoRevisadas', () => {
  test('conteos por categoría, utilizables y % sobre las clasificadas; sin clasificar aparte', () => {
    const r = resultadoRevisadas([
      f('2026-03-02', 'aprobada', 3), f('2026-03-09', 'aprobada', 1), f('2026-03-02', 'forma', 1), f('2026-03-02', 'retoque_menor', 1),
      f('2026-03-02', 'complemento', 2, null, 'detalle_util'), f('2026-03-02', 'contenido', 2, null, 'detalle_util'),
      f('2026-03-02', 'contenido', 1, null, 'falto_pedir_dato'), f('2026-03-02', null, 7),
    ]);
    expect(r.categorias.map((c) => [c.clasificacion, c.n])).toEqual([['aprobada', 4], ['forma', 1], ['retoque_menor', 1], ['complemento', 2], ['contenido', 3]]);
    expect(r.clasificadas).toBe(11);
    expect(r.utilizables).toBe(6);
    expect(r.pctUtilizables).toBeCloseTo((6 / 11) * 100);
    expect(r.categorias[0]!.pct).toBeCloseTo((4 / 11) * 100);
    expect(r.sinClasificar).toBe(7);
    expect(r.conMotivo).toBe(5);
    expect(r.motivos.find((m) => m.motivo === 'detalle_util')).toMatchObject({ n: 4, pct: 80 });
    expect(r.motivos.find((m) => m.motivo === 'falto_pedir_dato')).toMatchObject({ n: 1, pct: 20 });
    expect(r.motivos).toHaveLength(5);
  });
  test('sin filas: ceros y % null', () => {
    const r = resultadoRevisadas([]);
    expect(r).toMatchObject({ clasificadas: 0, utilizables: 0, pctUtilizables: null, sinClasificar: 0, conMotivo: 0 });
    expect(r.categorias.every((c) => c.n === 0 && c.pct === null)).toBe(true);
    expect(r.motivos.every((m) => m.n === 0 && m.pct === null)).toBe(true);
  });
});
