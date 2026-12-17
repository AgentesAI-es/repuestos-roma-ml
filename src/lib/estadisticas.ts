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

/** La marca del agente de las revisadas un día (hora AR). */
export interface MarcaDia {
  /** "YYYY-MM-DD" */
  dia: string;
  /** Marcadas como lista para publicar (`revision_pedida = false`). */
  lista: number;
  /** Marcadas para revisar (`revision_pedida = true`). */
  aRevisar: number;
  /** Sin dato: de antes de que se guardara la marca. */
  sinMarca: number;
}

/** La marca en los mismos días (y orden) que el gráfico por día, con 0 donde no hubo revisadas. */
export function marcaDeLosDias(dias: { dia: string }[], filas: MarcaDia[]): MarcaDia[] {
  const porDia = new Map(filas.map((f) => [f.dia, f]));
  return dias.map(({ dia }) => {
    const f = porDia.get(dia);
    return { dia, lista: f?.lista ?? 0, aRevisar: f?.aRevisar ?? 0, sinMarca: f?.sinMarca ?? 0 };
  });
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
// ¿Listo para publicación directa? Utilizables por semana y resultado de las revisadas.
// ---------------------------------------------------------------------------

/** Meta (%): utilizables entre las respuestas que el agente marcó "lista para publicar". */
export const META = 90;
/** Piso de la banda objetivo del informe (85–90 %): es solo referencia visual, no habilita nada. */
export const BANDA_MIN = 85;
/** Mínimo de respuestas marcadas "lista" en la semana para dar un veredicto. */
export const MIN_MUESTRA = 30;

/** Una fila del agregado: cuántas revisadas hay por semana, clasificación, motivo y marca. */
export interface FilaResultado {
  /** Lunes de la semana (hora AR), "YYYY-MM-DD". */
  semana: string;
  clasificacion: Clasificacion | null;
  motivo: Motivo | null;
  /** false = el agente la marcó "Lista para publicar"; true = "A revisar"; null = sin dato. */
  revisionPedida: boolean | null;
  n: number;
}

export interface SemanaUtilizable {
  /** Lunes, "YYYY-MM-DD". */
  semana: string;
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
  utilizables: number;
  pctUtilizables: number | null;
  sinClasificar: number;
  /** % sobre las filas que tienen motivo. */
  motivos: { motivo: Motivo; n: number; pct: number | null }[];
  conMotivo: number;
}

const pct = (n: number, d: number) => (d ? (n / d) * 100 : null);

/** Lunes de la semana de un día "YYYY-MM-DD". */
export function lunesDe(dia: string): string {
  const ms = aFecha(dia);
  const dow = (new Date(ms).getUTCDay() + 6) % 7; // lunes = 0
  return aDia(ms - dow * DIA_MS);
}

/** El lunes (hora AR, UTC-3 fijo) de la semana de un instante: lo mismo que calcula la consulta. */
export const semanaAR = (instante: Date): string => lunesDe(aDia(instante.getTime() - MS_AR));

/**
 * Una semana por lunes entre Desde y Hasta (sin Desde, desde la primera con datos; sin
 * Hasta, hasta `hoy`). Las semanas sin revisiones quedan con 0 y % null, para que
 * el gráfico muestre el hueco.
 */
export function semanasUtilizables(
  filas: FilaResultado[],
  rango: { desde: string; hasta: string; hoy: string },
): SemanaUtilizable[] {
  const porSemana = new Map<string, SemanaUtilizable>();
  for (const f of filas) {
    if (!f.clasificacion) continue;
    const s =
      porSemana.get(f.semana) ??
      { semana: f.semana, clasificadas: 0, utilizables: 0, clasificadasListas: 0, utilizablesListas: 0, pctUtilizable: null, pctUtilizableListas: null };
    const util = esUtilizable(f.clasificacion);
    s.clasificadas += f.n;
    if (util) s.utilizables += f.n;
    if (f.revisionPedida === false) {
      s.clasificadasListas += f.n;
      if (util) s.utilizablesListas += f.n;
    }
    porSemana.set(f.semana, s);
  }
  const primera = [...porSemana.keys()].sort()[0];
  const inicio = rango.desde ? lunesDe(rango.desde) : primera;
  if (!inicio) return [];
  const fin = lunesDe(rango.hasta || rango.hoy);
  const semanas: SemanaUtilizable[] = [];
  for (let t = aFecha(inicio); t <= aFecha(fin); t += 7 * DIA_MS) {
    const semana = aDia(t);
    const s = porSemana.get(semana) ?? { semana, clasificadas: 0, utilizables: 0, clasificadasListas: 0, utilizablesListas: 0, pctUtilizable: null, pctUtilizableListas: null };
    semanas.push({
      ...s,
      pctUtilizable: pct(s.utilizables, s.clasificadas),
      pctUtilizableListas: pct(s.utilizablesListas, s.clasificadasListas),
    });
  }
  return semanas;
}

export interface Veredicto {
  estado: 'listo' | 'todavia_no' | 'sin_datos';
  /** Lunes de la semana evaluada; null si no hay semana completa. */
  semana: string | null;
  pct: number | null;
  /** Marcadas "lista" en esa semana. */
  n: number;
  /** Puntos que faltan para la meta (solo "todavia_no"). */
  brecha: number | null;
}

/**
 * Veredicto sobre la última semana completa del rango: terminó antes de hoy y cae entera
 * dentro de Desde/Hasta. "Listo" con ≥ META % utilizables entre las marcadas "lista" y al
 * menos MIN_MUESTRA marcadas; con muestra suficiente y menos, "Todavía no" con la brecha;
 * con menos de MIN_MUESTRA (o sin semana completa), "Sin datos suficientes".
 */
export function veredicto(semanas: SemanaUtilizable[], rango: { desde: string; hasta: string; hoy: string }): Veredicto {
  const completa = [...semanas].reverse().find((s) => {
    const domingo = aDia(aFecha(s.semana) + 6 * DIA_MS);
    return domingo < rango.hoy && (!rango.hasta || domingo <= rango.hasta) && (!rango.desde || s.semana >= rango.desde);
  });
  if (!completa) return { estado: 'sin_datos', semana: null, pct: null, n: 0, brecha: null };
  const { clasificadasListas: n, pctUtilizableListas: p } = completa;
  if (p == null || n < MIN_MUESTRA) return { estado: 'sin_datos', semana: completa.semana, pct: p, n, brecha: null };
  if (p >= META) return { estado: 'listo', semana: completa.semana, pct: p, n, brecha: null };
  return { estado: 'todavia_no', semana: completa.semana, pct: p, n, brecha: META - p };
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
    sinClasificar,
    motivos: MOTIVOS.map((m) => ({ motivo: m, n: porMotivo.get(m) ?? 0, pct: pct(porMotivo.get(m) ?? 0, conMotivo) })),
    conMotivo,
  };
}
