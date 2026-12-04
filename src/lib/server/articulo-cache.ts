import { crearCache } from './cache';
import { getArticuloDePublicacion } from './articulo-api';

/**
 * Código de artículo del ERP de una publicación, cacheado (ver `cache.ts`).
 * Es lo que muestran las cards de la bandeja, que piden muchas publicaciones
 * juntas: sin caché cada navegación le pegaría al ERP por cada card.
 *
 * Solo se guarda lo definitivo (código, o publicación sin vincular). Un error
 * del ERP o la API sin configurar no se cachean: la próxima vez se reintenta.
 */
type Codigo = { codigo: string | null };

const codigos = crearCache<Codigo>({ fresco: 10 * 60_000, maxViejo: 60 * 60_000, max: 2000 });

export async function getCodigoArticulo(itemId: string): Promise<string | null> {
  const { codigo } = await codigos.obtener(itemId, async () => {
    const r = await getArticuloDePublicacion(itemId);
    if (r.estado === 'ok') return { codigo: r.publicacion.articulo.codigo };
    if (r.estado === 'no_vinculado') return { codigo: null };
    // Se tira para que `crearCache` no guarde nada; se atrapa abajo.
    throw new NoDefinitivo();
  }).catch((err) => {
    if (err instanceof NoDefinitivo) return { codigo: null };
    throw err;
  });
  return codigo;
}

class NoDefinitivo extends Error {}
