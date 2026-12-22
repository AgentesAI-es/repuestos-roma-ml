import { describe, expect, test } from 'vitest';
import type { Clasificacion, Motivo } from './clasificacion';
import { arbolDeCards, BANDA_MIN, completarDias, diasDecision, diasUtilizables, formatDuracion, formatPct, META, MIN_MUESTRA, pendientesPorDia, resultadoRevisadas, resumir, resumirMarca, veredicto, type FilaResultado } from './estadisticas';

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

const f = (dia: string, clasificacion: Clasificacion | null, n: number, revisionPedida: boolean | null = null, motivo: Motivo | null = null): FilaResultado => ({
  dia, clasificacion, motivo, revisionPedida, n,
});

describe('diasUtilizables', () => {
  const dias = ['2026-03-02', '2026-03-03', '2026-03-04'];

  test('% sobre las clasificadas; utilizable = aprobada, forma, retoque (sin complemento); sin clasificar no entra', () => {
    const [d] = diasUtilizables(
      [f('2026-03-02', 'aprobada', 6, false), f('2026-03-02', 'retoque_menor', 2, true), f('2026-03-02', 'complemento', 1, false), f('2026-03-02', 'contenido', 1, null), f('2026-03-02', null, 50, false)],
      dias,
    );
    expect(d).toMatchObject({ dia: '2026-03-02', clasificadas: 10, utilizables: 8, clasificadasListas: 7, utilizablesListas: 6 });
    expect(d!.pctUtilizable).toBe(80);
    expect(d!.pctUtilizableListas).toBeCloseTo((6 / 7) * 100);
  });

  test('un punto por cada día dado, en ese orden; los días sin clasificadas son huecos (% null)', () => {
    const r = diasUtilizables([f('2026-03-04', 'forma', 1, false), f('2026-03-02', 'aprobada', 1, false)], dias);
    expect(r.map((d) => [d.dia, d.pctUtilizable])).toEqual([['2026-03-02', 100], ['2026-03-03', null], ['2026-03-04', 100]]);
    expect(r[1]).toMatchObject({ clasificadas: 0, pctUtilizableListas: null });
  });

  test('denominador 0 en las marcadas lista: ese % es null aunque haya otras', () => {
    const [d] = diasUtilizables([f('2026-03-02', 'aprobada', 4, true)], dias);
    expect(d).toMatchObject({ pctUtilizable: 100, pctUtilizableListas: null });
  });

  test('las filas de días que no están en la lista no entran', () => {
    const r = diasUtilizables([f('2026-03-01', 'aprobada', 9, false)], dias);
    expect(r.every((d) => d.clasificadas === 0)).toBe(true);
  });

  test('sin días: lista vacía', () => {
    expect(diasUtilizables([f('2026-03-02', 'aprobada', 1)], [])).toEqual([]);
  });
});

describe('veredicto', () => {
  const dia = (d: string, n: number, utiles: number) => ({
    dia: d, clasificadas: n, utilizables: utiles, clasificadasListas: n, utilizablesListas: utiles,
    pctUtilizable: n ? (utiles / n) * 100 : null, pctUtilizableListas: n ? (utiles / n) * 100 : null,
  });

  test('constantes: meta 90, banda desde 85, muestra mínima 30', () => {
    expect([META, BANDA_MIN, MIN_MUESTRA]).toEqual([90, 85, 30]);
  });
  test('suma todo el rango: ≥ 90 % con n ≥ 30 entre varios días: Listo (justo 90 y justo 30)', () => {
    const v = veredicto([dia('2026-03-02', 10, 10), dia('2026-03-03', 0, 0), dia('2026-03-04', 20, 17)]);
    expect(v).toMatchObject({ estado: 'listo', desde: '2026-03-02', hasta: '2026-03-04', pct: 90, n: 30, brecha: null });
  });
  test('89,9 % con n suficiente: Todavía no, con la brecha', () => {
    const v = veredicto([dia('2026-03-02', 1000, 899)]);
    expect(v.estado).toBe('todavia_no');
    expect(v.brecha).toBeCloseTo(0.1);
  });
  test('n < 30 en el rango aunque sea 100 %: Sin datos suficientes; con el rango nombrado', () => {
    expect(veredicto([dia('2026-03-02', 15, 15), dia('2026-03-03', 14, 14)])).toMatchObject({ estado: 'sin_datos', desde: '2026-03-02', hasta: '2026-03-03', n: 29, pct: 100, brecha: null });
  });
  test('días sueltos con poca muestra suman: 3 días de 10 alcanzan', () => {
    expect(veredicto([dia('2026-03-02', 10, 10), dia('2026-03-03', 10, 10), dia('2026-03-04', 10, 10)]).estado).toBe('listo');
  });
  test('sin días: Sin datos suficientes, sin rango', () => {
    expect(veredicto([])).toEqual({ estado: 'sin_datos', desde: null, hasta: null, pct: null, n: 0, brecha: null });
  });
});

describe('arbolDeCards', () => {
  // 10 revisadas: 4 aprobadas + 6 editadas. Marca: 6 "No" (false), 3 "Sí" (true), 1 sin marca (+ 1 sin clasificar sin marca).
  const filas = [
    f('2026-03-02', 'aprobada', 4, false),
    f('2026-03-02', 'forma', 1, false),
    f('2026-03-02', 'contenido', 2, true),
    f('2026-03-02', 'retoque_menor', 1, true),
    f('2026-03-03', 'complemento', 1, false),
    f('2026-03-03', null, 1, null),
  ];
  const t = arbolDeCards(filas, { aprobadas: 4, editadas: 6, pendientes: 5 });

  test('Todas = Pendientes + Revisadas, cada % sobre Todas', () => {
    expect(t.todas).toBe(15);
    expect(t.pendientes).toEqual({ n: 5, pct: (5 / 15) * 100 });
    expect(t.revisadas).toEqual({ n: 10, pct: (10 / 15) * 100 });
  });

  test('No + Sí + sin marca = Revisadas; % de las Revisadas', () => {
    const { no, si, sinMarca } = t.revision;
    expect([no.n, si.n, sinMarca]).toEqual([6, 3, 1]);
    expect(no.n + si.n + sinMarca).toBe(t.revisadas.n);
    expect(no.pct).toBeCloseTo(60);
    expect(si.pct).toBeCloseTo(30);
  });

  test('cada nodo de marca se divide en utilizables / no utilizables sobre sus clasificadas', () => {
    const { no, si } = t.revision;
    expect(no.division).toMatchObject({ total: 6, clasificadas: 6, sinClasificar: 0, utilizables: 5, noUtilizables: 1 });
    expect(no.division.pctUtilizables).toBeCloseTo((5 / 6) * 100);
    expect(no.division.pctNoUtilizables).toBeCloseTo((1 / 6) * 100);
    expect(si.division).toMatchObject({ total: 3, clasificadas: 3, utilizables: 1, noUtilizables: 2 });
    expect(si.division.pctUtilizables! + si.division.pctNoUtilizables!).toBeCloseTo(100);
  });

  test('Aprobadas + Editadas = Revisadas; Editadas se divide solo entre las clasificadas', () => {
    const { aprobadas, editadas } = t.aprobacion;
    expect(aprobadas.n + editadas.n).toBe(10);
    expect(aprobadas.pct).toBeCloseTo(40);
    expect(editadas.pct).toBeCloseTo(60);
    expect(aprobadas.division).toMatchObject({ total: 4, utilizables: 4, noUtilizables: 0, pctUtilizables: 100, pctNoUtilizables: 0 });
    // editadas: forma 1 + retoque 1 utilizables; complemento 1 + contenido 3 no; 1 sin clasificar
    expect(editadas.division).toMatchObject({ total: 6, clasificadas: 5, sinClasificar: 1, utilizables: 2, noUtilizables: 3 });
    expect(editadas.division.pctUtilizables).toBeCloseTo(40);
  });

  test('filas sin clasificar: total = clasificadas + sin clasificar y no entran en los %', () => {
    const d = arbolDeCards([f('2026-03-02', null, 4, true), f('2026-03-02', 'aprobada', 2, true)], { aprobadas: 2, editadas: 4, pendientes: 0 }).revision.si.division;
    expect(d).toMatchObject({ total: 6, clasificadas: 2, sinClasificar: 4, utilizables: 2, pctUtilizables: 100 });
  });

  test('denominadores en 0: los % son null (no 0 ni NaN)', () => {
    const v = arbolDeCards([], { aprobadas: 0, editadas: 0, pendientes: 0 });
    expect(v.todas).toBe(0);
    expect(v.pendientes.pct).toBeNull();
    expect(v.revisadas.pct).toBeNull();
    expect(v.revision.no).toMatchObject({ n: 0, pct: null });
    expect(v.revision.no.division).toMatchObject({ total: 0, pctUtilizables: null, pctNoUtilizables: null });
    expect(v.aprobacion.aprobadas.division.pctUtilizables).toBeNull();
    expect(v.aprobacion.editadas.division.pctNoUtilizables).toBeNull();
  });

  test('solo pendientes: Revisadas 0 (0 % de Todas), sus % internos null', () => {
    const v = arbolDeCards([], { aprobadas: 0, editadas: 0, pendientes: 3 });
    expect(v.pendientes).toEqual({ n: 3, pct: 100 });
    expect(v.revisadas).toEqual({ n: 0, pct: 0 });
    expect(v.revision.si.pct).toBeNull();
  });
});

describe('diasDecision', () => {
  const dias = ['2026-03-02', '2026-03-03', '2026-03-04'];

  test('solo revisión = No (false) clasificadas: n, utilizables, no utilizables y % por día', () => {
    const [d] = diasDecision(
      [f('2026-03-02', 'aprobada', 3, false), f('2026-03-02', 'contenido', 1, false), f('2026-03-02', 'aprobada', 9, true), f('2026-03-02', 'aprobada', 9, null), f('2026-03-02', null, 5, false)],
      dias,
    );
    expect(d).toMatchObject({ dia: '2026-03-02', n: 4, utilizables: 3, noUtilizables: 1, pctUtilizables: 75, pctNoUtilizables: 25 });
  });

  test('un elemento por día dado, en orden; los días sin datos tienen n 0 y % null', () => {
    const r = diasDecision([f('2026-03-04', 'forma', 2, false)], dias);
    expect(r.map((d) => [d.dia, d.n, d.pctUtilizables, d.pctNoUtilizables])).toEqual([
      ['2026-03-02', 0, null, null],
      ['2026-03-03', 0, null, null],
      ['2026-03-04', 2, 100, 0],
    ]);
  });

  test('los % de cada día suman 100', () => {
    const [d] = diasDecision([f('2026-03-02', 'aprobada', 1, false), f('2026-03-02', 'complemento', 2, false)], dias);
    expect(d!.pctUtilizables! + d!.pctNoUtilizables!).toBeCloseTo(100);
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
    expect(r.noUtilizables).toBe(5);
    expect(r.pctNoUtilizables).toBeCloseTo((5 / 11) * 100);
    expect(r.categorias[0]!.pct).toBeCloseTo((4 / 11) * 100);
    expect(r.sinClasificar).toBe(7);
    expect(r.conMotivo).toBe(5);
    expect(r.motivos.find((m) => m.motivo === 'detalle_util')).toMatchObject({ n: 4, pct: 80 });
    expect(r.motivos.find((m) => m.motivo === 'falto_pedir_dato')).toMatchObject({ n: 1, pct: 20 });
    expect(r.motivos).toHaveLength(5);
  });
  test('sin filas: ceros y % null', () => {
    const r = resultadoRevisadas([]);
    expect(r).toMatchObject({ clasificadas: 0, utilizables: 0, noUtilizables: 0, pctUtilizables: null, pctNoUtilizables: null, sinClasificar: 0, conMotivo: 0 });
    expect(r.categorias.every((c) => c.n === 0 && c.pct === null)).toBe(true);
    expect(r.motivos.every((m) => m.n === 0 && m.pct === null)).toBe(true);
  });
});
