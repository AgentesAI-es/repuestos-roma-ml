import type { APIRoute } from 'astro';
import { HttpError } from '../../lib/server/errors';
import { SESSION_COOKIE, rutaLocal, usuarioDelPedido } from '../../lib/server/pedido';
import { responderPregunta } from '../../lib/server/responder';

/**
 * El "Responder" de las cards de "Sin responder": una persona escribe la
 * respuesta y, con `ML_RESPUESTA_PUBLICA`, se publica en ML por la integración;
 * sin ella queda como nota privada en la conversación de Chatwoot de la pregunta
 * (ver `responderPregunta`). Recibe el form (sin JS) y vuelve a la lista (`volver`)
 * con `?respuesta=publicada|nota` (ok) o `?respuesta_error=` (mensaje) más `respuesta_q=<id>`
 * para reabrir el form con el borrador.
 */
export const POST: APIRoute = async ({ request, redirect, cookies }) => {
  const form = await request.formData();
  const questionId = String(form.get('question_id') ?? '');
  const connectionId = Number(form.get('connection'));
  const texto = String(form.get('respuesta') ?? '');
  const lista = rutaLocal(String(form.get('volver') ?? '')) ?? '/';

  const volver = (params: Record<string, string>) => {
    const u = new URL(lista, 'http://x');
    for (const k of ['revision', 'revision_error', 'respuesta', 'respuesta_error', 'respuesta_q']) u.searchParams.delete(k);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    return redirect(`${u.pathname}${u.search}`, 303);
  };

  // Si falla, `respuesta_q` le dice a la lista qué form reabrir para devolverle el borrador (que vive en el navegador).
  // Sin `reabrir` (la pregunta no está en Chats Manager), no: desde el panel no se va a poder responder.
  const fallo = (mensaje: string, reabrir = true) =>
    volver({ respuesta_error: mensaje, ...(reabrir && /^\d+$/.test(questionId) ? { respuesta_q: questionId } : {}) });

  if (!questionId || !Number.isInteger(connectionId) || connectionId <= 0) {
    return fallo('Pedido inválido.');
  }

  try {
    const respondidoPor = await usuarioDelPedido(request, cookies.get(SESSION_COOKIE)?.value);
    const { publica } = await responderPregunta({ questionId, connectionId, texto, respondidoPor });
    return volver({ respuesta: publica ? 'publicada' : 'nota' });
  } catch (err) {
    console.error('[responder]', err);
    const mensaje = err instanceof HttpError ? err.message : 'No se pudo enviar la respuesta.';
    return fallo(mensaje, !(err instanceof HttpError && err.code === 'SIN_CONVERSACION'));
  }
};
