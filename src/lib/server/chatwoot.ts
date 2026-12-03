import { CHATWOOT_TIMEOUT_MS, CHATWOOT_URL } from 'astro:env/server';
import { HttpError } from './errors';

export interface MensajeChatwoot {
  accountId: number;
  conversationId: number;
  contenido: string;
  /** Nota privada: la ve el equipo en Chatwoot, no llega al comprador. */
  privado: boolean;
  token: string;
  /** Opcional: p. ej. `in_reply_to` para atar la respuesta a la pregunta. Solo va en el cuerpo si se pasa. */
  contentAttributes?: Record<string, unknown>;
}

/**
 * Crea un mensaje saliente en una conversación de Chatwoot con el token del
 * bot (`api_access_token`).
 *
 * Un fallo de Chatwoot sale como 502 con su status y el principio del cuerpo:
 * el framework se lo pasa al agente, y "401 de Chatwoot" o "404 conversación"
 * se distinguen de un error de este servicio.
 */
export async function enviarMensaje({
  accountId,
  conversationId,
  contenido,
  privado,
  token,
  contentAttributes,
}: MensajeChatwoot): Promise<{ id: number }> {
  const mensaje = await postChatwoot<{ id: number }>(
    `/api/v1/accounts/${accountId}/conversations/${conversationId}/messages`,
    {
      content: contenido,
      message_type: 'outgoing',
      private: privado,
      content_type: 'text',
      ...(contentAttributes ? { content_attributes: contentAttributes } : {}),
    },
    token,
  );
  return { id: mensaje.id };
}

/** Lo que se usa de una conversación de Chatwoot. */
export interface ConversacionChatwoot {
  id: number;
  custom_attributes?: Record<string, unknown> | null;
}

/** Lo que se usa de un mensaje de una conversación. `message_type` 0 = entrante. */
export interface MensajeListado {
  id: number;
  message_type: number;
  source_id?: string | null;
}

/**
 * Un lote de mensajes de una conversación (`GET /conversations/<id>/messages`):
 * los más recientes, o con `antesDe` (`?before=<id>`) los inmediatamente anteriores a ese mensaje.
 */
export async function listarMensajes({
  accountId,
  conversationId,
  token,
  antesDe,
}: {
  accountId: number;
  conversationId: number;
  token: string;
  antesDe?: number;
}): Promise<MensajeListado[]> {
  const r = await getChatwoot<{ payload?: MensajeListado[] }>(
    `/api/v1/accounts/${accountId}/conversations/${conversationId}/messages${antesDe != null ? `?before=${antesDe}` : ''}`,
    token,
  );
  return Array.isArray(r.payload) ? r.payload : [];
}

/**
 * Una página (1, 2, …) de las conversaciones cuyo atributo personalizado
 * `attribute` es igual a `valor` (`POST /conversations/filter`). El atributo
 * tiene que estar definido en la cuenta de Chatwoot.
 */
export async function filtrarConversaciones({
  accountId,
  attribute,
  valor,
  pagina,
  token,
}: {
  accountId: number;
  attribute: string;
  valor: string;
  pagina: number;
  token: string;
}): Promise<ConversacionChatwoot[]> {
  const r = await postChatwoot<{ payload?: ConversacionChatwoot[] }>(
    `/api/v1/accounts/${accountId}/conversations/filter?page=${pagina}`,
    { payload: [{ attribute_key: attribute, filter_operator: 'equal_to', values: [valor], query_operator: null }] },
    token,
  );
  return Array.isArray(r.payload) ? r.payload : [];
}

function postChatwoot<T>(ruta: string, body: unknown, token: string): Promise<T> {
  return pedirChatwoot<T>(ruta, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', api_access_token: token },
    body: JSON.stringify(body),
  });
}

function getChatwoot<T>(ruta: string, token: string): Promise<T> {
  return pedirChatwoot<T>(ruta, { method: 'GET', headers: { api_access_token: token } });
}

/** Timeout y errores comunes a GET y POST: todo fallo sale como 502 `CHATWOOT_ERROR`. */
async function pedirChatwoot<T>(ruta: string, init: RequestInit): Promise<T> {
  if (!CHATWOOT_URL) throw new HttpError(500, 'Falta CHATWOOT_URL', 'CHATWOOT_SIN_URL');
  const url = new URL(ruta, CHATWOOT_URL);

  let r: Response;
  try {
    r = await fetch(url, { ...init, signal: AbortSignal.timeout(CHATWOOT_TIMEOUT_MS) });
  } catch (err) {
    const motivo =
      err instanceof Error && err.name === 'TimeoutError'
        ? `no respondió en ${CHATWOOT_TIMEOUT_MS} ms`
        : `inaccesible: ${err instanceof Error ? err.message : String(err)}`;
    throw new HttpError(502, `Chats Manager ${motivo}`, 'CHATWOOT_ERROR');
  }

  if (!r.ok) {
    const cuerpo = (await r.text()).slice(0, 200);
    throw new HttpError(502, `Chats Manager respondió ${r.status}: ${cuerpo}`, 'CHATWOOT_ERROR');
  }

  return (await r.json()) as T;
}
