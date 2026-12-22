/**
 * Las estadísticas de revisión, sin base: completan los días y calculan los
 * totales a partir de lo que devuelve `server/estadisticas.ts`.
 */

import { CLASIFICACIONES, esUtilizable, MOTIVOS, type Clasificacion, type Motivo } from './clasificacion';

/** Las respuestas del agente revisadas un día (hora AR). */
export interface RevisionesDia {
  /** "YYYY-MM-DD" */
  dia: string;
  /** Aprobadas tal cual las propuso el agente. */
  aprobadas: number;
  /** Corregidas por una persona antes de enviarse. */
  editadas: number;
  /** Propuestas sin revisar, puestas en el día en que el agente las propuso. */
  pendientes: number;
}

/** Lo que sale de la base por día de revisión: todavía sin pendientes. */
export type DiaRevisado = Omit<RevisionesDia, 'pendientes'>;

export interface ResumenRevisiones {
  total: number;
  aprobadas: number;
  editadas: number;
  /** % del total aprobado tal cual; null sin revisiones. */
  pctAprobadas: number | null;
  /** % del total que hubo que corregir; null sin revisiones. */
  pctEditadas: number | null;
}

export interface ResumenMarca {
  /** Marcadas por el agente como lista para publicar (`revision_pedida = false`). */
  lista: number;
  /** Marcadas por el agente para revisar (`revision_pedida = true`). */
  aRevisar: number;
  /** Con marca conocida: las filas sin dato (null) no cuentan. */
  conMarca: number;
  /** % de las que tienen marca; null si ninguna. */
  pctLista: number | null;
  pctARevisar: number | null;
}

/** Los % de la marca del agente sobre las revisadas que tienen marca. */
export function resumirMarca({ lista, aRevisar }: { lista: number; aRevisar: number }): ResumenMarca {
  const conMarca = lista + aRevisar;
  return {
    lista,
    aRevisar,
    conMarca,
    pctLista: conMarca ? (lista / conMarca) * 100 : null,
    pctARevisar: conMarca ? (aRevisar / conMarca) * 100 : null,
  };
}

const DIA_MS = 86_400_000;
const aFecha = (dia: string) => Date.UTC(+dia.slice(0, 4), +dia.slice(5, 7) - 1, +dia.slice(8, 10));
const aDia = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const MS_AR = 3 * 3_600_000;

/**
 * Cuántas propuestas pendientes hay por día AR (UTC-3 fijo, como `dayToIso`) de
 * `creado_en`, solo las que caen entre Desde y Hasta ("YYYY-MM-DD", vacío = sin límite).
 * Ordenado por día; las fechas ilegibles se ignoran.
 */
export function pendientesPorDia(creadoEn: string[], rango: { desde: string; hasta: string }): { dia: string; pendientes: number }[] {
  const porDia = new Map<string, number>();
  for (const iso of creadoEn) {
    const t = Date.parse(iso);
    if (Number.isNaN(t)) continue;
    const dia = aDia(t - MS_AR);
    if ((rango.desde && dia < rango.desde) || (rango.hasta && dia > rango.hasta)) continue;
    porDia.set(dia, (porDia.get(dia) ?? 0) + 1);
  }
  return [...porDia].map(([dia, pendientes]) => ({ dia, pendientes })).sort((x, y) => (x.dia < y.dia ? -1 : 1));
}

/**
 * Un elemento por día, de Desde a Hasta, con los días sin datos en 0: el
 * gráfico muestra los huecos en vez de pegar días distintos. Sin Hasta llega
 * hasta `hoy`; sin Desde ("Quitar fechas") arranca en el primer día con datos,
 * revisados o pendientes.
 */
export function completarDias(
  filas: DiaRevisado[],
  rango: { desde: string; hasta: string; hoy: string },
  pendientes: { dia: string; pendientes: number }[] = [],
): RevisionesDia[] {
  const inicio = rango.desde || [filas[0]?.dia, pendientes[0]?.dia].filter((d): d is string => !!d).sort()[0];
  if (!inicio) return [];
  const fin = rango.hasta || rango.hoy;
  const porDia = new Map(filas.map((f) => [f.dia, f]));
  const pendDia = new Map(pendientes.map((p) => [p.dia, p.pendientes]));
  const dias: RevisionesDia[] = [];
  for (let t = aFecha(inicio); t <= aFecha(fin); t += DIA_MS) {
    const dia = aDia(t);
    const r = porDia.get(dia);
    dias.push({ dia, aprobadas: r?.aprobadas ?? 0, editadas: r?.editadas ?? 0, pendientes: pendDia.get(dia) ?? 0 });
  }
  return dias;
}

/** Totales de lo revisado: las pendientes no cuentan. */
export function resumir(dias: DiaRevisado[]): ResumenRevisiones {
  const aprobadas = dias.reduce((n, d) => n + d.aprobadas, 0);
  const editadas = dias.reduce((n, d) => n + d.editadas, 0);
  const total = aprobadas + editadas;
  return {
    total,
    aprobadas,
    editadas,
    pctAprobadas: total ? (aprobadas / total) * 100 : null,
    pctEditadas: total ? (editadas / total) * 100 : null,
  };
}

/** Una duración para leer: "< 1 min", "45 min", "2 h 15 min", "1 d 2 h"; "—" si no hay. */
export function formatDuracion(ms: number | null): string {
  if (ms == null) return '—';
  const min = Math.floor(ms / 60_000);
  if (min < 1) return '< 1 min';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}

/** Un % para leer: es-AR, máximo 1 decimal y " %" ("12,5 %"); "—" si no hay (null). */
export function formatPct(pct: number | null): string {
  return pct == null ? '—' : `${new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 }).format(pct)} %`;
}

// ---------------------------------------------------------------------------
// ¿Listo para publicación directa? Utilizables por día y resultado de las revisadas.
// ---------------------------------------------------------------------------

/** Meta (%): utilizables entre las respuestas que el agente marcó "lista para publicar". */
export const META = 90;
/** Piso de la banda objetivo del informe (85–90 %): es solo referencia visual, no habilita nada. */
export const BANDA_MIN = 85;
/** Mínimo de respuestas marcadas "lista" en el rango para dar un veredicto. */
export const MIN_MUESTRA = 30;

/** Una fila del agregado: cuántas revisadas hay por día, clasificación, motivo y marca. */
export interface FilaResultado {
  /** Día de revisión (hora AR), "YYYY-MM-DD". */
  dia: string;
  clasificacion: Clasificacion | null;
  motivo: Motivo | null;
  /** false = el agente la marcó "Lista para publicar"; true = "A revisar"; null = sin dato. */
  revisionPedida: boolean | null;
  n: number;
}

export interface DiaUtilizable {
  /** "YYYY-MM-DD" */
  dia: string;
  /** Revisadas clasificadas (las sin clasificar no entran en ningún %). */
  clasificadas: number;
  utilizables: number;
  /** Lo mismo, solo las que el agente marcó "lista". */
  clasificadasListas: number;
  utilizablesListas: number;
  /** null con denominador 0. */
  pctUtilizable: number | null;
  pctUtilizableListas: number | null;
}

export interface ResultadoRevisadas {
  /** Con los 5 conteos y los totales del rango; los % son sobre las clasificadas. */
  categorias: { clasificacion: Clasificacion; n: number; pct: number | null }[];
  clasificadas: number;
  /** Aprobada + forma + retoque menor. */
  utilizables: number;
  pctUtilizables: number | null;
  /** Complemento + contenido. */
  noUtilizables: number;
  pctNoUtilizables: number | null;
  sinClasificar: number;
  /** % sobre las filas que tienen motivo. */
  motivos: { motivo: Motivo; n: number; pct: number | null }[];
  conMotivo: number;
}

const pct = (n: number, d: number) => (d ? (n / d) * 100 : null);

/** Un grupo de respuestas partido en utilizables / no utilizables; los % son sobre las clasificadas del grupo. */
export interface DivisionUtilizable {
  /** Todas las del grupo, clasificadas o no. */
  total: number;
  clasificadas: number;
  sinClasificar: number;
  utilizables: number;
  noUtilizables: number;
  pctUtilizables: number | null;
  pctNoUtilizables: number | null;
}

/** Un nodo del árbol: su cantidad, su % del nivel de arriba (null con denominador 0) y su división. */
export interface NodoArbol {
  n: number;
  pct: number | null;
  division: DivisionUtilizable;
}

export interface ArbolDeCards {
  todas: number;
  /** % de Todas. */
  pendientes: { n: number; pct: number | null };
  revisadas: { n: number; pct: number | null };
  revision: {
    /** Revisión = No: el agente la marcó "Lista para publicar" (`revision_pedida = false`). % de las Revisadas. */
    no: NodoArbol;
    /** Revisión = Sí: el agente la marcó "A revisar" (`true`). */
    si: NodoArbol;
    /** Revisadas sin marca del agente (anteriores a la marca): no están ni en No ni en Sí. */
    sinMarca: number;
  };
  aprobacion: {
    /** % de las Revisadas. Siempre utilizables. */
    aprobadas: NodoArbol;
    /** % de las Revisadas; se divide entre las editadas clasificadas. */
    editadas: NodoArbol;
  };
}

function dividir(total: number, utilizables: number, noUtilizables: number): DivisionUtilizable {
  const clasificadas = utilizables + noUtilizables;
  return {
    total,
    clasificadas,
    sinClasificar: Math.max(0, total - clasificadas),
    utilizables,
    noUtilizables,
    pctUtilizables: pct(utilizables, clasificadas),
    pctNoUtilizables: pct(noUtilizables, clasificadas),
  };
}

/**
 * El árbol de cards: Todas = Pendientes + Revisadas; las Revisadas se reparten por la marca del
 * agente (No = lista / Sí = a revisar, más las sin marca) y por aprobación (aprobadas / editadas),
 * cada grupo con su división utilizables / no utilizables. `aprobadas` y `editadas` son los totales
 * por estado de las revisadas; `filas`, el agregado por clasificación y marca (las mismas revisadas).
 * Los % de utilizables son sobre las clasificadas del grupo; las sin clasificar se cuentan aparte.
 */
export function arbolDeCards(filas: FilaResultado[], { aprobadas, editadas, pendientes }: { aprobadas: number; editadas: number; pendientes: number }): ArbolDeCards {
  const revisadas = aprobadas + editadas;
  const todas = pendientes + revisadas;
  const marca = {
    no: { n: 0, util: 0, noUtil: 0 },
    si: { n: 0, util: 0, noUtil: 0 },
  };
  let editUtil = 0;
  let editNoUtil = 0;
  for (const f of filas) {
    const m = f.revisionPedida === false ? marca.no : f.revisionPedida === true ? marca.si : null;
    if (m) m.n += f.n;
    if (!f.clasificacion) continue;
    const util = esUtilizable(f.clasificacion);
    if (m) {
      if (util) m.util += f.n;
      else m.noUtil += f.n;
    }
    // "aprobada" solo sale de las aprobadas; el resto de las clasificaciones, de las editadas.
    if (f.clasificacion !== 'aprobada') {
      if (util) editUtil += f.n;
      else editNoUtil += f.n;
    }
  }
  const nodo = (n: number, division: DivisionUtilizable): NodoArbol => ({ n, pct: pct(n, revisadas), division });
  return {
    todas,
    pendientes: { n: pendientes, pct: pct(pendientes, todas) },
    revisadas: { n: revisadas, pct: pct(revisadas, todas) },
    revision: {
      no: nodo(marca.no.n, dividir(marca.no.n, marca.no.util, marca.no.noUtil)),
      si: nodo(marca.si.n, dividir(marca.si.n, marca.si.util, marca.si.noUtil)),
      sinMarca: Math.max(0, revisadas - marca.no.n - marca.si.n),
    },
    aprobacion: {
      aprobadas: nodo(aprobadas, dividir(aprobadas, aprobadas, 0)),
      editadas: nodo(editadas, dividir(editadas, editUtil, editNoUtil)),
    },
  };
}

/** Un día del gráfico "¿Puede publicar directo?": solo revisión = No (marcadas listas), clasificadas. */
export interface DiaDecision {
  /** "YYYY-MM-DD" */
  dia: string;
  n: number;
  utilizables: number;
  noUtilizables: number;
  /** null con n = 0 (el día se dibuja como "sin datos"). */
  pctUtilizables: number | null;
  pctNoUtilizables: number | null;
}

/**
 * Una barra por cada día de `dias` (los mismos que "Respuestas por día"), en ese orden: de las
 * marcadas listas y clasificadas, utilizables vs no utilizables. Los días sin ninguna quedan en 0 y % null.
 */
export function diasDecision(filas: FilaResultado[], dias: string[]): DiaDecision[] {
  return diasUtilizables(filas, dias).map((d) => ({
    dia: d.dia,
    n: d.clasificadasListas,
    utilizables: d.utilizablesListas,
    noUtilizables: d.clasificadasListas - d.utilizablesListas,
    pctUtilizables: d.pctUtilizableListas,
    pctNoUtilizables: pct(d.clasificadasListas - d.utilizablesListas, d.clasificadasListas),
  }));
}

const diaVacio = (dia: string): DiaUtilizable => ({ dia, clasificadas: 0, utilizables: 0, clasificadasListas: 0, utilizablesListas: 0, pctUtilizable: null, pctUtilizableListas: null });

/**
 * Un elemento por cada día de `dias` ("YYYY-MM-DD", los mismos que muestra "Respuestas por día"),
 * en ese orden. Los días sin revisiones clasificadas quedan con 0 y % null, para que el gráfico
 * muestre el hueco. Las filas de días que no están en la lista no entran.
 */
export function diasUtilizables(filas: FilaResultado[], dias: string[]): DiaUtilizable[] {
  const porDia = new Map(dias.map((d) => [d, diaVacio(d)]));
  for (const f of filas) {
    const d = porDia.get(f.dia);
    if (!d || !f.clasificacion) continue;
    const util = esUtilizable(f.clasificacion);
    d.clasificadas += f.n;
    if (util) d.utilizables += f.n;
    if (f.revisionPedida === false) {
      d.clasificadasListas += f.n;
      if (util) d.utilizablesListas += f.n;
    }
  }
  return dias.map((dia) => {
    const d = porDia.get(dia)!;
    return { ...d, pctUtilizable: pct(d.utilizables, d.clasificadas), pctUtilizableListas: pct(d.utilizablesListas, d.clasificadasListas) };
  });
}

export interface Veredicto {
  estado: 'listo' | 'todavia_no' | 'sin_datos';
  /** Primer y último día evaluados ("YYYY-MM-DD"); null si no hay días. */
  desde: string | null;
  hasta: string | null;
  pct: number | null;
  /** Marcadas "lista" y clasificadas en todo el rango. */
  n: number;
  /** Puntos que faltan para la meta (solo "todavia_no"). */
  brecha: number | null;
}

/**
 * Veredicto sobre todo el rango (los días dados): % utilizables entre las clasificadas que
 * el agente marcó "lista". "Listo" con ≥ META % y al menos MIN_MUESTRA marcadas; con muestra
 * suficiente y menos, "Todavía no" con la brecha; con menos de MIN_MUESTRA, "Sin datos suficientes".
 */
export function veredicto(dias: DiaUtilizable[]): Veredicto {
  const desde = dias[0]?.dia ?? null;
  const hasta = dias[dias.length - 1]?.dia ?? null;
  const n = dias.reduce((a, d) => a + d.clasificadasListas, 0);
  const p = pct(dias.reduce((a, d) => a + d.utilizablesListas, 0), n);
  if (p == null || n < MIN_MUESTRA) return { estado: 'sin_datos', desde, hasta, pct: p, n, brecha: null };
  if (p >= META) return { estado: 'listo', desde, hasta, pct: p, n, brecha: null };
  return { estado: 'todavia_no', desde, hasta, pct: p, n, brecha: META - p };
}

/** Totales del rango por clasificación y motivo (los % de categorías sobre las clasificadas). */
export function resultadoRevisadas(filas: FilaResultado[]): ResultadoRevisadas {
  const porClas = new Map<Clasificacion, number>();
  const porMotivo = new Map<Motivo, number>();
  let sinClasificar = 0;
  for (const f of filas) {
    if (f.clasificacion) porClas.set(f.clasificacion, (porClas.get(f.clasificacion) ?? 0) + f.n);
    else sinClasificar += f.n;
    if (f.motivo) porMotivo.set(f.motivo, (porMotivo.get(f.motivo) ?? 0) + f.n);
  }
  const clasificadas = [...porClas.values()].reduce((a, b) => a + b, 0);
  const utilizables = CLASIFICACIONES.filter(esUtilizable).reduce((a, c) => a + (porClas.get(c) ?? 0), 0);
  const conMotivo = [...porMotivo.values()].reduce((a, b) => a + b, 0);
  return {
    categorias: CLASIFICACIONES.map((c) => ({ clasificacion: c, n: porClas.get(c) ?? 0, pct: pct(porClas.get(c) ?? 0, clasificadas) })),
    clasificadas,
    utilizables,
    pctUtilizables: pct(utilizables, clasificadas),
    noUtilizables: clasificadas - utilizables,
    pctNoUtilizables: pct(clasificadas - utilizables, clasificadas),
    sinClasificar,
    motivos: MOTIVOS.map((m) => ({ motivo: m, n: porMotivo.get(m) ?? 0, pct: pct(porMotivo.get(m) ?? 0, conMotivo) })),
    conMotivo,
  };
}
