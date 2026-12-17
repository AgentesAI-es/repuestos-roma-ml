/**
 * Las estadísticas de revisión, sin base: completan los días y calculan los
 * totales a partir de lo que devuelve `server/estadisticas.ts`.
 */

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
