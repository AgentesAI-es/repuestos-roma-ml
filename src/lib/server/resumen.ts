import { countPending } from '../agent-responses';
import { countQuestions } from '../ml-api';

/**
 * Conteos de una cuenta para las cards del nav. Tres llamadas en paralelo:
 *
 *   sinResponder  total de ML con status UNANSWERED
 *   respondidas   total de ML con status ANSWERED
 *   pendientes    filas `pendiente` de esa cuenta, sin las que ML ya marca respondidas
 *
 * Cada uno falla por separado (queda `null` y la UI muestra "—").
 *
 * Todos respetan el rango Desde/Hasta de la página (`RangoResumen`).
 *
 * Caché en memoria por cuenta y rango, stale-while-revalidate: el último valor bueno
 * no se borra nunca. El Layout lo pinta en el HTML (`ultimoResumen`, sin
 * esperar), así navegar entre pestañas o cuentas no vuelve a mostrar el
 * esqueleto; el navegador después lo pide a `/api/resumen` (`obtenerResumen`),
 * que solo le pega a ML si pasó el TTL.
 */
export interface Resumen {
  connection: number;
  sinResponder: number | null;
  pendientes: number | null;
  respondidas: number | null;
  /** El total es una cota inferior (la integración cortó en el tope de ML): se muestra "N+". */
  sinResponderParcial: boolean;
  respondidasParcial: boolean;
}

export const RESUMEN_TTL_MS = 60_000;

/** El rango de fechas de los conteos, en ISO (lo que entiende ML). Vacío = sin filtro. */
export interface RangoResumen {
  desde?: string;
  hasta?: string;
}

/** Clave del rango: dos rangos iguales comparten números, uno distinto nunca. */
export function claveRango({ desde, hasta }: RangoResumen = {}): string {
  return `${desde ?? ''}|${hasta ?? ''}`;
}

const claveCuenta = (connection: number, rango?: RangoResumen) => `${connection}|${claveRango(rango)}`;

// Caché por cuenta Y rango: cada rango tiene sus números.
const cache = new Map<string, { at: number; value: Resumen }>();
// Un solo pedido a ML por cuenta y rango a la vez: el refresco de varias pestañas abiertas no se multiplica.
const enCurso = new Map<string, Promise<Resumen>>();

/** El último resumen bueno de la cuenta en ese rango, aunque esté vencido. `null` si nunca se cargó. */
export function ultimoResumen(connection: number, rango?: RangoResumen): Resumen | null {
  return cache.get(claveCuenta(connection, rango))?.value ?? null;
}

/** Vence los resúmenes de la cuenta, de todos los rangos (siguen sirviendo para pintar): el próximo pedido va a ML. */
export function invalidarResumen(connection: number) {
  for (const [clave, hit] of cache) {
    if (clave.startsWith(`${connection}|`)) hit.at = 0;
  }
}

export async function obtenerResumen(connection: number, rango: RangoResumen = {}): Promise<Resumen> {
  const clave = claveCuenta(connection, rango);
  const hit = cache.get(clave);
  if (hit && Date.now() - hit.at < RESUMEN_TTL_MS) return hit.value;

  let pedido = enCurso.get(clave);
  if (!pedido) {
    pedido = cargar(connection, rango, clave).finally(() => enCurso.delete(clave));
    enCurso.set(clave, pedido);
  }
  return pedido;
}

async function cargar(connection: number, rango: RangoResumen, clave: string): Promise<Resumen> {
  const fechas = { from_date: rango.desde, to_date: rango.hasta };
  const [sinResponder, respondidas, pendientes] = await Promise.allSettled([
    countQuestions(connection, 'UNANSWERED', fechas),
    countQuestions(connection, 'ANSWERED', fechas),
    countPending(connection, { desde: rango.desde, hasta: rango.hasta }),
  ]);
  const valor = <T,>(r: PromiseSettledResult<T>) => (r.status === 'fulfilled' ? r.value : null);
  for (const r of [sinResponder, respondidas, pendientes]) {
    if (r.status === 'rejected') console.error('[resumen]', connection, r.reason);
  }

  const value: Resumen = {
    connection,
    sinResponder: valor(sinResponder)?.total ?? null,
    respondidas: valor(respondidas)?.total ?? null,
    pendientes: valor(pendientes),
    sinResponderParcial: valor(sinResponder)?.parcial ?? false,
    respondidasParcial: valor(respondidas)?.parcial ?? false,
  };
  // No se cachea un resultado con fallas: que el próximo intento reintente.
  if (value.sinResponder !== null && value.respondidas !== null) cache.set(clave, { at: Date.now(), value });
  return value;
}
