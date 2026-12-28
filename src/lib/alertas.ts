/**
 * Alertas que manda Repuestos Roma API en el contexto de la publicación.
 *
 * Hoy hay un solo tipo: `precio` (el precio en Mercado Libre no coincide con
 * el esperado del ERP). La API decide cuándo alertar (umbral incluido): si
 * `context.publicacion.alertaPrecio` viene, hay alerta; null o ausente, no.
 * HM-ML no recalcula nada, ni `urgente`.
 *
 * Se lee del contexto, nunca del payload del agente: el LLM no la ve ni copia
 * sus números. Una alerta inválida cuenta como ausente: nunca frena el envío.
 */
import { z } from 'astro/zod';
import { formatPrice } from './format';

export type TipoAlerta = 'precio';
export type StatusAlerta = 'pendiente' | 'resuelta' | 'descartada';
export const STATUS_ALERTA: StatusAlerta[] = ['pendiente', 'resuelta', 'descartada'];

// z.number() ya rechaza NaN e Infinity.
const importe = z.number();

const AlertaPrecioSchema = z.object({
  tipo: z.literal('precio'),
  caso: z.enum(['ml_mas_caro', 'ml_mas_barato']),
  urgente: z.boolean(),
  precioMl: importe,
  precioErp: importe,
  seguro: z.object({ codigo: z.string(), importe }).nullable(),
  precioEsperado: importe,
  /** precioMl - precioEsperado. */
  diferencia: importe,
  /** Sobre precioEsperado, 2 decimales. */
  diferenciaPct: importe,
  listaCodigo: z.string(),
});

export type AlertaPrecio = z.infer<typeof AlertaPrecioSchema>;

/** `context.publicacion.alertaPrecio` validada, o null (ausente, null o inválida). */
export function leerAlertaPrecio(context: Record<string, unknown>): AlertaPrecio | null {
  let publicacion = context.publicacion;
  if (typeof publicacion === 'string') {
    try {
      publicacion = JSON.parse(publicacion);
    } catch {
      return null;
    }
  }
  if (!publicacion || typeof publicacion !== 'object') return null;
  const valor = (publicacion as { alertaPrecio?: unknown }).alertaPrecio;
  if (valor == null) return null;
  const r = AlertaPrecioSchema.safeParse(valor);
  return r.success ? r.data : null;
}

const DetalleParcialSchema = z.object(
  Object.fromEntries(Object.entries(AlertaPrecioSchema.shape).map(([k, v]) => [k, (v as z.ZodType).optional().catch(undefined)])),
);

/** El `detalle` guardado, para mostrar: cada campo que falte o esté mal queda afuera. */
export function leerDetalle(detalle: unknown): Partial<AlertaPrecio> {
  const r = DetalleParcialSchema.safeParse(detalle);
  return r.success ? (r.data as Partial<AlertaPrecio>) : {};
}

const conDecimales = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2 });

/** Pesos; `formatPrice` redondea, así que con decimales se muestran los dos. */
export function formatImporte(n: number | undefined): string {
  if (n === undefined) return '—';
  return Number.isInteger(n) ? formatPrice(n, 'ARS') : conDecimales.format(n);
}

const signo = (n: number) => (n > 0 ? '+' : n < 0 ? '-' : '');

export function formatDiferencia(n: number | undefined): string {
  return n === undefined ? '—' : `${signo(n)}${formatImporte(Math.abs(n))}`;
}

export function formatDiferenciaPct(n: number | undefined): string {
  return n === undefined ? '—' : `${signo(n)}${Math.abs(n).toLocaleString('es-AR', { maximumFractionDigits: 2 })} %`;
}

export const ETIQUETA_CASO: Record<AlertaPrecio['caso'], string> = {
  ml_mas_caro: 'ML más caro',
  ml_mas_barato: 'ML más barato',
};

export const ETIQUETA_STATUS_ALERTA: Record<StatusAlerta, string> = {
  pendiente: 'Pendientes',
  resuelta: 'Resueltas',
  descartada: 'Descartadas',
};
