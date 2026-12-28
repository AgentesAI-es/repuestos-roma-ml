/**
 * Alertas que manda la API de contexto del cliente en
 * `context.publicacion.alertas`: una lista de
 * `{ tipo, urgente, titulo, clave?, detalle }`. Ausente o `[]`: no hay. La API
 * decide cuándo alertar; HM-ML no recalcula nada, ni `urgente`.
 *
 * Cada una se valida por separado y la inválida se ignora: nunca frena a las
 * otras ni el envío. El `detalle` es libre, salvo en `tipo: 'precio'` (el
 * precio en Mercado Libre no coincide con el esperado del ERP).
 *
 * Se leen del contexto, nunca del payload del agente: el LLM no las ve ni copia
 * sus números.
 */
import { z } from 'astro/zod';
import { formatPrice } from './format';

export type StatusAlerta = 'pendiente' | 'resuelta' | 'descartada';
export const STATUS_ALERTA: StatusAlerta[] = ['pendiente', 'resuelta', 'descartada'];

// z.number() ya rechaza NaN e Infinity.
const importe = z.number();

const DetallePrecioSchema = z.object({
  caso: z.enum(['ml_mas_caro', 'ml_mas_barato']),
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

export type DetallePrecio = z.infer<typeof DetallePrecioSchema>;

const texto = z.string().trim().min(1);

const AlertaSchema = z.object({
  tipo: texto,
  urgente: z.boolean(),
  titulo: texto,
  /** La arma quien manda la alerta; con la misma (tipo, clave) pendiente en la cuenta no se duplica. */
  // Tal cual (sin recortar: dos claves distintas no se mezclan), no en blanco, y
  // acotada: va en un índice único (una clave enorme no puede romper el guardado).
  clave: z.string().max(500).refine((s) => s.trim().length > 0).nullish(),
  detalle: z.record(z.string(), z.unknown()),
});

export interface Alerta {
  tipo: string;
  urgente: boolean;
  titulo: string;
  clave: string | null;
  detalle: Record<string, unknown>;
}

/** Qué campos fallaron, sin los valores (no se vuelca el detalle al log). */
const motivoInvalida = (issues: z.core.$ZodIssue[], prefijo = '') =>
  issues.map((i) => `${prefijo}${i.path.join('.') || '(alerta)'}: ${i.code}`).join(', ');

/**
 * Una alerta inválida se descarta pero deja un `console.error` con el índice, el
 * tipo y el motivo: si no, un error de contrato del cliente haría que la
 * respuesta se publique sin revisión y nadie se entere. Nunca frena el envío.
 */
function leerAlerta(valor: unknown, indice: number): Alerta | null {
  const tipoCrudo = (valor as { tipo?: unknown } | null)?.tipo;
  const tipo = typeof tipoCrudo === 'string' ? tipoCrudo.slice(0, 50) : 'desconocido';
  const descartar = (motivo: string) => {
    console.error(`alertas: ítem ${indice} descartado (tipo ${tipo}): ${motivo}`);
    return null;
  };
  const r = AlertaSchema.safeParse(valor);
  if (!r.success) return descartar(motivoInvalida(r.error.issues));
  let { detalle } = r.data;
  if (r.data.tipo === 'precio') {
    const precio = DetallePrecioSchema.safeParse(detalle);
    if (!precio.success) return descartar(motivoInvalida(precio.error.issues, 'detalle.'));
    detalle = precio.data;
  }
  return { ...r.data, clave: r.data.clave ?? null, detalle };
}

/** Las alertas válidas de `context.publicacion.alertas`. */
export function leerAlertas(context: Record<string, unknown>): Alerta[] {
  let publicacion = context.publicacion;
  if (typeof publicacion === 'string') {
    try {
      publicacion = JSON.parse(publicacion);
    } catch {
      return [];
    }
  }
  const lista = (publicacion as { alertas?: unknown } | null | undefined)?.alertas;
  if (lista == null) return [];
  if (!Array.isArray(lista)) {
    console.error(`alertas: se esperaba una lista y llegó ${typeof lista}; no se lee ninguna`);
    return [];
  }
  return lista.map((valor, i) => leerAlerta(valor, i)).filter((a) => a !== null);
}

const DetalleParcialSchema = z.object(
  Object.fromEntries(Object.entries(DetallePrecioSchema.shape).map(([k, v]) => [k, (v as z.ZodType).optional().catch(undefined)])),
);

/** El `detalle` de precio guardado, para mostrar: cada campo que falte o esté mal queda afuera. */
export function leerDetalle(detalle: unknown): Partial<DetallePrecio> {
  const r = DetalleParcialSchema.safeParse(detalle);
  return r.success ? (r.data as Partial<DetallePrecio>) : {};
}

/** El `detalle` de un tipo sin vista propia, como pares clave / texto. */
export function entradasDetalle(detalle: unknown): [string, string][] {
  if (!detalle || typeof detalle !== 'object' || Array.isArray(detalle)) return [];
  return Object.entries(detalle).map(([k, v]) => [k, v === null ? '—' : typeof v === 'string' ? v : JSON.stringify(v)]);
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

export const ETIQUETA_CASO: Record<DetallePrecio['caso'], string> = {
  ml_mas_caro: 'ML más caro',
  ml_mas_barato: 'ML más barato',
};

export const ETIQUETA_STATUS_ALERTA: Record<StatusAlerta, string> = {
  pendiente: 'Pendientes',
  resuelta: 'Resueltas',
  descartada: 'Descartadas',
};
