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

export type TipoAlerta = 'precio';
export type StatusAlerta = 'pendiente' | 'resuelta' | 'descartada';
export const STATUS_ALERTA: StatusAlerta[] = ['pendiente', 'resuelta', 'descartada'];

const importe = z.number().finite();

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

export const ETIQUETA_CASO: Record<AlertaPrecio['caso'], string> = {
  ml_mas_caro: 'ML más caro',
  ml_mas_barato: 'ML más barato',
};

export const ETIQUETA_STATUS_ALERTA: Record<StatusAlerta, string> = {
  pendiente: 'Pendientes',
  resuelta: 'Resueltas',
  descartada: 'Descartadas',
};
