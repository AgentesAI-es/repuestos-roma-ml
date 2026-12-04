import type { APIRoute } from 'astro';
import { getCodigoArticulo } from '../../lib/server/articulo-cache';

/**
 * Códigos de artículo del ERP para las cards de la bandeja:
 * `GET /api/articulos?items=MLA1,MLA2` → `{ "MLA1": "COD123", "MLA2": null }`.
 * Los pide el navegador después de pintar la lista, así el ERP nunca la frena.
 * Un item que falla (o sin vincular) queda en `null`; nunca falla toda la respuesta.
 */
const MAX_ITEMS = 60;
const ITEM_ID = /^[A-Z]{3}\d+$/;

export const GET: APIRoute = async ({ url }) => {
  const crudo = (url.searchParams.get('items') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const items = [...new Set(crudo)];
  if (items.length === 0 || items.some((id) => !ITEM_ID.test(id))) {
    return Response.json({ error: 'items inválido' }, { status: 400 });
  }
  if (items.length > MAX_ITEMS) {
    return Response.json({ error: `Máximo ${MAX_ITEMS} items` }, { status: 400 });
  }
  const resultados = await Promise.allSettled(items.map((id) => getCodigoArticulo(id)));
  const mapa: Record<string, string | null> = {};
  items.forEach((id, i) => {
    const r = resultados[i];
    mapa[id] = r.status === 'fulfilled' ? r.value : null;
  });
  return Response.json(mapa, { headers: { 'Cache-Control': 'private, max-age=60' } });
};
