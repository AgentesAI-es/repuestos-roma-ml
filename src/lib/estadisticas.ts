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
}

export interface ResumenRevisiones {
  total: number;
  aprobadas: number;
  editadas: number;
  /** % del total que hubo que corregir; null sin revisiones. */
  pctEditadas: number | null;
}

const DIA_MS = 86_400_000;
const aFecha = (dia: string) => Date.UTC(+dia.slice(0, 4), +dia.slice(5, 7) - 1, +dia.slice(8, 10));
const aDia = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Un elemento por día, de Desde a Hasta, con los días sin revisiones en 0: el
 * gráfico muestra los huecos en vez de pegar días distintos. Sin Hasta llega
 * hasta `hoy`; sin Desde ("Quitar fechas") arranca en el primer día con datos.
 */
export function completarDias(
  filas: RevisionesDia[],
  rango: { desde: string; hasta: string; hoy: string },
): RevisionesDia[] {
  const inicio = rango.desde || filas[0]?.dia;
  if (!inicio) return [];
  const fin = rango.hasta || rango.hoy;
  const porDia = new Map(filas.map((f) => [f.dia, f]));
  const dias: RevisionesDia[] = [];
  for (let t = aFecha(inicio); t <= aFecha(fin); t += DIA_MS) {
    const dia = aDia(t);
    dias.push(porDia.get(dia) ?? { dia, aprobadas: 0, editadas: 0 });
  }
  return dias;
}

export function resumir(dias: RevisionesDia[]): ResumenRevisiones {
  const aprobadas = dias.reduce((n, d) => n + d.aprobadas, 0);
  const editadas = dias.reduce((n, d) => n + d.editadas, 0);
  const total = aprobadas + editadas;
  return { total, aprobadas, editadas, pctEditadas: total ? (editadas / total) * 100 : null };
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
