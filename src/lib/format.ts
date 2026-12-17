const dateFmt = new Intl.DateTimeFormat('es-AR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Argentina/Buenos_Aires',
});

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : dateFmt.format(d);
}

/**
 * Cuánto pasó desde `iso` (la hora de la pregunta en ML, con su offset), en
 * unidades enteras ya cumplidas: 36 h es "hace 1 d", nunca "hace 2 d".
 */
export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '';
  const diff = now - new Date(iso).getTime();
  if (Number.isNaN(diff)) return '';
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'recién';
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} h`;
  return `hace ${Math.floor(h / 24)} d`;
}

const miles = new Intl.NumberFormat('es-AR');

/** Un conteo para mostrar: "1.050", "1.050+" si es una cota inferior, "—" si no hay. */
export function formatTotal(total: number | null | undefined, parcial = false): string {
  if (typeof total !== 'number') return '—';
  return `${miles.format(total)}${parcial ? '+' : ''}`;
}

export function formatPrice(price: number | null | undefined, currency: string | null | undefined): string {
  if (price == null) return '';
  try {
    return new Intl.NumberFormat('es-AR', {
      style: 'currency',
      currency: currency ?? 'ARS',
      maximumFractionDigits: 0,
    }).format(price);
  } catch {
    return `${currency ?? ''} ${price}`;
  }
}

export const ML_STATUS_LABEL: Record<string, string> = {
  UNANSWERED: 'Sin responder',
  ANSWERED: 'Respondida',
  CLOSED_UNANSWERED: 'Cerrada',
  UNDER_REVIEW: 'En revisión',
  BANNED: 'Bloqueada',
  DELETED: 'Eliminada',
  DISABLED: 'Deshabilitada',
};

const arDayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });

/** El día ("YYYY-MM-DD", hora AR) de hace `days` días: el valor de un input date. */
export function daysAgoDay(days: number, now = Date.now()): string {
  return arDayFmt.format(now - days * 86_400_000);
}

/** Convierte "2026-09-01" (input date) a ISO inclusive al inicio/fin del día en hora AR. */
export function dayToIso(day: string | null, end = false): string | undefined {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  return new Date(`${day}T${end ? '23:59:59.999' : '00:00:00.000'}-03:00`).toISOString();
}

/** Días por defecto del filtro Desde cuando la URL no trae `from`. */
export const DEFAULT_DAYS = 15;

/**
 * El rango Desde/Hasta (días `YYYY-MM-DD`) de una URL. Sin `from`, los últimos
 * 15 días; `from=` vacío ("Quitar fechas") es sin filtro. Lo comparten la
 * bandeja y las cards de cuentas, así los números coinciden con la lista.
 */
export function rangoDeParametros(params: URLSearchParams, now = Date.now()): { from: string; to: string } {
  return {
    from: params.has('from') ? (params.get('from') ?? '') : daysAgoDay(DEFAULT_DAYS, now),
    to: params.get('to') ?? '',
  };
}

/** Un día `YYYY-MM-DD` (el valor que viaja en la URL) como "dd/mm/aaaa"; lo que no es un día queda vacío. */
export function diaADdMmAaaa(dia: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dia);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/**
 * Lo que se tipea en un filtro de fecha ("2/12/2026", "02/12/2026") como día
 * `YYYY-MM-DD`. Vacío es "sin fecha" (''); un formato o un día que no existe
 * (31/02, mes 13) es `null`.
 */
export function ddMmAaaaADia(texto: string): string | null {
  const t = texto.trim();
  if (t === '') return '';
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  if (!m) return null;
  const [dia, mes, anio] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const f = new Date(Date.UTC(anio, mes - 1, dia));
  if (f.getUTCFullYear() !== anio || f.getUTCMonth() !== mes - 1 || f.getUTCDate() !== dia) return null;
  return `${m[3]}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}
