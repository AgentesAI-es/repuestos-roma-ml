import type { APIRoute } from 'astro';
import { HttpError } from '../../lib/server/errors';
import { cerrarAlerta } from '../../lib/server/alertas';
import { SESSION_COOKIE, rutaLocal, usuarioDelPedido } from '../../lib/server/pedido';

const ACCIONES = { resuelta: 'resuelta', descartada: 'descartada' } as const;

/**
 * Cerrar una alerta desde `/alertas`: `accion` = `resuelta` o `descartada`.
 * La cierra una persona (queda quién y cuándo); no toca la respuesta.
 * Vuelve a `volver` (la URL de la lista, solo local) con `?alerta=` (ok) o
 * `?alerta_error=` (mensaje).
 */
export const POST: APIRoute = async ({ request, redirect, cookies }) => {
  const form = await request.formData();
  const id = String(form.get('id') ?? '');
  const accion = ACCIONES[String(form.get('accion') ?? '') as keyof typeof ACCIONES];
  const lista = rutaLocal(String(form.get('volver') ?? '')) || '/alertas';

  const volver = (params: Record<string, string>) => {
    const u = new URL(lista, 'http://x');
    for (const k of ['alerta', 'alerta_error']) u.searchParams.delete(k);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    return redirect(`${u.pathname}${u.search}`, 303);
  };

  if (!id || !accion) return volver({ alerta_error: 'Pedido inválido.' });

  try {
    const usuario = await usuarioDelPedido(request, cookies.get(SESSION_COOKIE)?.value);
    const fila = await cerrarAlerta(id, accion, usuario);
    return volver({ alerta: fila.status });
  } catch (err) {
    console.error('[alertas]', err);
    const mensaje = err instanceof HttpError ? err.message : 'No se pudo cerrar la alerta.';
    return volver({ alerta_error: mensaje });
  }
};
