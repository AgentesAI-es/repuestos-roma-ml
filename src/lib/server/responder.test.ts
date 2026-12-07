import { afterEach, beforeEach, expect, test, vi, type MockInstance } from 'vitest';
import { resetEnv, setEnv } from '../../../test/env';

vi.mock('astro:env/server', () => import('../../../test/env'));

// La pregunta "de ML": la cambia cada test.
let pregunta: { id: number; item_id: string | null; status: string };
vi.mock('./ml-cache', () => ({
  getQuestionCacheada: vi.fn(async () => ({ question: { ...pregunta }, publication: null })),
}));

const { responderPregunta } = await import('./responder');
const mlCache = await import('./ml-cache');

const QID = '13702876578';
const conv = (id: number) => ({ id, inbox_id: 3, custom_attributes: { meli_item_id: 'MLA1' } });
const entrante = (id: number, sourceId: string | null) => ({ id, message_type: 0, source_id: sourceId });

let fetchMock: MockInstance<typeof fetch>;

/** Respuestas de Chatwoot en el orden en que se piden. */
function chatwoot(...respuestas: Response[]) {
  fetchMock = vi.spyOn(globalThis, 'fetch');
  for (const r of respuestas) fetchMock.mockResolvedValueOnce(r);
}
const lista = (...items: unknown[]) => Response.json({ meta: {}, payload: items });
const llamada = (i: number) => {
  const [url, init] = fetchMock.mock.calls[i] as [URL, RequestInit | undefined];
  return { url: String(url), init: init ?? {}, body: init?.body ? JSON.parse(String(init.body)) : undefined };
};

const pedido = { questionId: QID, connectionId: 8, texto: 'Sí, le va.', respondidoPor: 'Ana' };

beforeEach(() => {
  setEnv({ CHATWOOT_ADMIN_TOKEN: 'user-tok', CHATWOOT_ACCOUNT_ID: 3 });
  pregunta = { id: Number(QID), item_id: 'MLA1', status: 'UNANSWERED' };
});
afterEach(() => {
  resetEnv();
  vi.restoreAllMocks();
});

test('nota privada: encuentra el mensaje meli_q_<id> en las conversaciones de la publicación y responde a ese mensaje', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: false });
  chatwoot(
    lista(conv(10), conv(11)),
    // conv 10: otra pregunta del mismo item
    lista(entrante(500, 'meli_q_99999999999')),
    lista(), // lote más viejo de la conv 10: vacío
    // conv 11: agrupa dos preguntas; la nuestra es el 601
    lista(entrante(600, 'meli_q_13701752127'), entrante(601, `meli_q_${QID}`)),
    Response.json({ id: 700 }),
  );

  const r = await responderPregunta(pedido);

  expect(r).toEqual({ conversationId: 11, publica: false });
  const filtro = llamada(0);
  expect(filtro.url).toBe('https://chat.example.com/api/v1/accounts/3/conversations/filter?page=1');
  expect(filtro.init.method).toBe('POST');
  expect((filtro.init.headers as Record<string, string>).api_access_token).toBe('user-tok');
  expect(filtro.body).toEqual({
    payload: [{ attribute_key: 'meli_item_id', filter_operator: 'equal_to', values: ['MLA1'], query_operator: null }],
  });
  expect(llamada(1).url).toBe('https://chat.example.com/api/v1/accounts/3/conversations/10/messages');
  expect((llamada(1).init.headers as Record<string, string>).api_access_token).toBe('user-tok');
  expect(llamada(2).url).toBe('https://chat.example.com/api/v1/accounts/3/conversations/10/messages?before=500');
  expect(llamada(3).url).toBe('https://chat.example.com/api/v1/accounts/3/conversations/11/messages');
  const envio = llamada(4);
  expect(envio.url).toBe('https://chat.example.com/api/v1/accounts/3/conversations/11/messages');
  expect((envio.init.headers as Record<string, string>).api_access_token).toBe('user-tok');
  expect(envio.body).toEqual({
    content: '✍️ Respuesta de Ana desde el panel (no publicada en Mercado Libre)\n\nSí, le va.',
    message_type: 'outgoing',
    private: true,
    content_type: 'text',
    content_attributes: { in_reply_to: 601, in_reply_to_external_id: `meli_q_${QID}` },
  });
  // La pregunta se pide de nuevo a ML, no del caché.
  expect(mlCache.getQuestionCacheada).toHaveBeenCalledWith(QID, 8, { forzar: true });
});

const respuestaIntegracion = () => Response.json({ ok: true, connection_id: 8 });

test('ML_RESPUESTA_PUBLICA: publica por la integración con el question_id y NO llama a Chatwoot', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  chatwoot(respuestaIntegracion());

  const r = await responderPregunta(pedido);

  expect(r).toEqual({ publica: true });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const { url, init, body } = llamada(0);
  expect(url).toBe(`https://ml.example.com/questions/${QID}/answer?connection_id=8`);
  expect(init.method).toBe('POST');
  expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok-ml');
  expect(body).toEqual({ text: 'Sí, le va.' });
  expect(url).not.toContain('chat.example.com');
  // La pregunta se pide de nuevo a ML, no del caché.
  expect(mlCache.getQuestionCacheada).toHaveBeenCalledWith(QID, 8, { forzar: true });
});

test('ML_RESPUESTA_PUBLICA: no pide CHATWOOT_ADMIN_TOKEN ni CHATWOOT_ACCOUNT_ID', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml', CHATWOOT_ADMIN_TOKEN: undefined, CHATWOOT_ACCOUNT_ID: undefined });
  chatwoot(respuestaIntegracion());
  await expect(responderPregunta(pedido)).resolves.toEqual({ publica: true });
});

test('ML_RESPUESTA_PUBLICA: la pregunta ya respondida en ML no se publica (409)', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  pregunta.status = 'ANSWERED';
  chatwoot();
  await expect(responderPregunta(pedido)).rejects.toMatchObject({ status: 409, code: 'YA_RESPONDIDA' });
  expect(fetchMock).not.toHaveBeenCalled();
});

test('ML_RESPUESTA_PUBLICA: valida texto vacío, largo e id no numérico antes de publicar', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  chatwoot();
  await expect(responderPregunta({ ...pedido, texto: '  ' })).rejects.toMatchObject({ status: 400, code: 'VACIA' });
  await expect(responderPregunta({ ...pedido, texto: 'x'.repeat(2001) })).rejects.toMatchObject({ status: 400, code: 'MUY_LARGA' });
  await expect(responderPregunta({ ...pedido, questionId: 'meli_q_1' })).rejects.toMatchObject({ status: 400, code: 'PEDIDO_INVALIDO' });
  expect(fetchMock).not.toHaveBeenCalled();
});

/** La pregunta como la devuelve GET /questions/{id} de la integración, para verificar después de un error. */
const enML = (status: string, respuesta: string | null = null) =>
  Response.json({ connection_id: 8, question: { id: Number(QID), status, answer: respuesta ? { text: respuesta } : null } });
const posts = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST').length;
const verifico = (i: number) => {
  const { url, init } = llamada(i);
  expect(url).toBe(`https://ml.example.com/questions/${QID}?connection_id=8`);
  expect(init.method ?? 'GET').toBe('GET');
};

test('ML_RESPUESTA_PUBLICA: 400 de la integración (rechazo) sale con su mensaje, sin verificar ni reintentar', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  chatwoot(Response.json({ error: 'La pregunta ya fue respondida' }, { status: 400 }));
  await expect(responderPregunta(pedido)).rejects.toMatchObject({
    status: 502,
    code: 'ML_ERROR',
    message: 'Mercado Libre/integración respondió 400: La pregunta ya fue respondida',
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('ML_RESPUESTA_PUBLICA: 401 y ML la sigue mostrando sin responder = sesión vencida, no se publicó', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  chatwoot(Response.json({ error: 'Sin sesión', login_url: 'https://ml.example.com/login' }, { status: 401 }), enML('UNANSWERED'));
  const err = await responderPregunta(pedido).catch((e) => e);
  expect(err).toMatchObject({ status: 502, code: 'ML_SESION_VENCIDA' });
  expect(err.message).toBe('La sesión de Mercado Libre de esta cuenta venció: hay que volver a autorizarla (https://ml.example.com/login). No se publicó nada.');
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(posts()).toBe(1);
  verifico(1);
});

test('ML_RESPUESTA_PUBLICA: 401 y tampoco se puede verificar = sesión vencida, sin afirmar que no se publicó', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  chatwoot(
    Response.json({ error: 'Sin sesión', login_url: 'https://ml.example.com/login' }, { status: 401 }),
    Response.json({ error: 'Sin sesión' }, { status: 401 }),
  );
  const err = await responderPregunta(pedido).catch((e) => e);
  expect(err).toMatchObject({ status: 502, code: 'ML_SESION_VENCIDA' });
  expect(err.message).toBe(
    'La sesión de Mercado Libre de esta cuenta venció: hay que volver a autorizarla (https://ml.example.com/login). No se pudo confirmar si se publicó: verificá en Mercado Libre antes de volver a intentar.',
  );
  expect(posts()).toBe(1);
});

test('ML_RESPUESTA_PUBLICA: error después de publicar (ML ya la muestra con este texto) cuenta como publicada', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  chatwoot(Response.json({ error: 'Mercado Libre respondió 500' }, { status: 502 }), enML('ANSWERED', ' Sí, le va. '));
  await expect(responderPregunta(pedido)).resolves.toEqual({ publica: true });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(posts()).toBe(1);
  verifico(1);
});

test('ML_RESPUESTA_PUBLICA: error y ML la muestra respondida con otro texto = ya respondida (409)', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  chatwoot(Response.json({ error: 'upstream falló' }, { status: 500 }), enML('ANSWERED', 'Otra respuesta'));
  await expect(responderPregunta(pedido)).rejects.toMatchObject({
    status: 409,
    code: 'YA_RESPONDIDA',
    message: 'Mercado Libre muestra la pregunta respondida con otro texto: revisala en Mercado Libre.',
  });
  expect(posts()).toBe(1);
});

test('ML_RESPUESTA_PUBLICA: error y ML la sigue mostrando sin responder = no se publicó, con el mensaje de la integración', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  chatwoot(Response.json({ error: 'Not found' }, { status: 404 }), enML('UNANSWERED'));
  await expect(responderPregunta(pedido)).rejects.toMatchObject({
    status: 502,
    code: 'ML_ERROR',
    message: 'Mercado Libre/integración respondió 404: Not found. No se publicó.',
  });
  expect(posts()).toBe(1);
  verifico(1);
});

test('ML_RESPUESTA_PUBLICA: 5xx y ML la muestra sin responder = sigue incierto (el POST pudo seguir en curso)', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  chatwoot(Response.json({ error: 'Gateway Timeout' }, { status: 504 }), enML('UNANSWERED'));
  const err = await responderPregunta(pedido).catch((e) => e);
  expect(err).toMatchObject({ status: 504, code: 'ML_RESULTADO_INCIERTO' });
  expect(err.message).toBe(
    'Mercado Libre/integración respondió 504: Gateway Timeout. No se sabe si se publicó: verificá en Mercado Libre antes de volver a intentar.',
  );
  expect(posts()).toBe(1);
});

test('ML_RESPUESTA_PUBLICA: timeout y ML la muestra sin responder = sigue incierto', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'))
    .mockResolvedValueOnce(enML('UNANSWERED'));
  const err = await responderPregunta(pedido).catch((e) => e);
  expect(err).toMatchObject({ status: 504, code: 'ML_RESULTADO_INCIERTO' });
  expect(err.message).toContain('Verificá en Mercado Libre antes de volver a intentar');
  expect(posts()).toBe(1);
});

test('ML_RESPUESTA_PUBLICA: timeout y ML ya la muestra con este texto = publicada', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'))
    .mockResolvedValueOnce(enML('ANSWERED', 'Sí, le va.'));
  await expect(responderPregunta(pedido)).resolves.toEqual({ publica: true });
  expect(posts()).toBe(1);
});

test('ML_RESPUESTA_PUBLICA: 401 y ML ya la muestra con este texto = publicada (falló la relectura de la integración)', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  chatwoot(Response.json({ error: 'Sin sesión' }, { status: 401 }), enML('ANSWERED', 'Sí, le va.'));
  await expect(responderPregunta(pedido)).resolves.toEqual({ publica: true });
  expect(posts()).toBe(1);
});

test('ML_RESPUESTA_PUBLICA: 401 y ML la muestra respondida con otro texto = ya respondida (409)', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  chatwoot(Response.json({ error: 'Sin sesión' }, { status: 401 }), enML('ANSWERED', 'Otra'));
  await expect(responderPregunta(pedido)).rejects.toMatchObject({ status: 409, code: 'YA_RESPONDIDA' });
  expect(posts()).toBe(1);
});

test('ML_RESPUESTA_PUBLICA: 404 y no se puede verificar = resultado incierto', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  chatwoot(Response.json({ error: 'Not found' }, { status: 404 }), Response.json({ error: 'caída' }, { status: 500 }));
  const err = await responderPregunta(pedido).catch((e) => e);
  expect(err).toMatchObject({ status: 504, code: 'ML_RESULTADO_INCIERTO' });
  expect(err.message).toBe(
    'Mercado Libre/integración respondió 404: Not found. No se sabe si se publicó: verificá en Mercado Libre antes de volver a intentar.',
  );
  expect(posts()).toBe(1);
});

test('ML_RESPUESTA_PUBLICA: timeout y no se puede verificar = resultado incierto, sin reenviar', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
  const err = await responderPregunta(pedido).catch((e) => e);
  expect(err).toMatchObject({ status: 504, code: 'ML_RESULTADO_INCIERTO' });
  expect(err.message).toContain('Verificá en Mercado Libre antes de volver a intentar');
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(posts()).toBe(1);
});

test('ML_RESPUESTA_PUBLICA: 5xx y no se puede verificar = resultado incierto con el mensaje de la integración', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  chatwoot(Response.json({ error: 'Gateway Timeout' }, { status: 504 }), Response.json({ error: 'caída' }, { status: 500 }));
  const err = await responderPregunta(pedido).catch((e) => e);
  expect(err).toMatchObject({ status: 504, code: 'ML_RESULTADO_INCIERTO' });
  expect(err.message).toBe(
    'Mercado Libre/integración respondió 504: Gateway Timeout. No se sabe si se publicó: verificá en Mercado Libre antes de volver a intentar.',
  );
  expect(posts()).toBe(1);
});

test('un source_id que solo contiene los dígitos (respuesta, otro id) no cuenta como la pregunta', async () => {
  chatwoot(
    lista(conv(10)),
    lista(
      entrante(1, `meli_q_${QID}_answer`),
      entrante(2, `meli_q_1${QID}`),
      { id: 3, message_type: 1, source_id: `meli_q_${QID}` }, // saliente, no la pregunta
      entrante(4, QID),
    ),
    lista(), // lote más viejo de la conv 10: vacío
    lista(),
  );
  await expect(responderPregunta(pedido)).rejects.toMatchObject({ status: 404, code: 'SIN_CONVERSACION' });
  // Filtro, mensajes de la 10 (+ lote más viejo vacío), página 2 del filtro vacía: nada enviado.
  expect(fetchMock).toHaveBeenCalledTimes(4);
  expect(fetchMock.mock.calls.every(([, init]) => (init as RequestInit | undefined)?.method !== 'POST' || String(fetchMock.mock.calls[0][0]).includes('/filter'))).toBe(true);
});

test('sigue con las páginas del filtro hasta encontrarla', async () => {
  chatwoot(
    lista(conv(10)),
    lista(entrante(1, 'meli_q_1')),
    lista(), // lote más viejo de la conv 10: vacío
    lista(conv(12)),
    lista(entrante(2, `meli_q_${QID}`)),
    Response.json({ id: 9 }),
  );
  expect((await responderPregunta(pedido)).conversationId).toBe(12);
  expect(llamada(3).url).toContain('/filter?page=2');
});

test('si la pregunta está en un lote más viejo de mensajes, pide el anterior con before=<id menor> y responde ahí', async () => {
  chatwoot(
    lista(conv(10)),
    // lote reciente: solo actividad posterior, sin la pregunta
    lista(entrante(900, 'meli_q_555'), entrante(850, 'meli_q_444')),
    // lote más viejo: acá está
    lista(entrante(300, 'meli_q_333'), entrante(301, `meli_q_${QID}`)),
    Response.json({ id: 9 }),
  );
  const r = await responderPregunta(pedido);
  expect(r.conversationId).toBe(10);
  expect(llamada(2).url).toBe('https://chat.example.com/api/v1/accounts/3/conversations/10/messages?before=850');
  const envio = llamada(3);
  expect(envio.url).toBe('https://chat.example.com/api/v1/accounts/3/conversations/10/messages');
  expect(envio.init.method).toBe('POST');
  expect(envio.body.content_attributes).toEqual({ in_reply_to: 301, in_reply_to_external_id: `meli_q_${QID}` });
});

test('sin ML_RESPUESTA_PUBLICA deja una nota privada con quién respondió, igual atada a la pregunta', async () => {
  chatwoot(lista(conv(11)), lista(entrante(601, `meli_q_${QID}`)), Response.json({ id: 700 }));

  const r = await responderPregunta(pedido);

  expect(r.publica).toBe(false);
  const { body } = llamada(2);
  expect(body.private).toBe(true);
  expect(body.content).toBe('✍️ Respuesta de Ana desde el panel (no publicada en Mercado Libre)\n\nSí, le va.');
  expect(body.content_attributes).toEqual({ in_reply_to: 601, in_reply_to_external_id: `meli_q_${QID}` });
});

test('no busca conversaciones si la pregunta ya no está sin responder en ML', async () => {
  pregunta.status = 'ANSWERED';
  chatwoot();
  await expect(responderPregunta(pedido)).rejects.toMatchObject({ status: 409, code: 'YA_RESPONDIDA' });
  expect(fetchMock).not.toHaveBeenCalled();
});

test('sin publicación en la pregunta no busca y no envía', async () => {
  pregunta.item_id = null;
  chatwoot();
  await expect(responderPregunta(pedido)).rejects.toMatchObject({
    status: 404,
    code: 'SIN_CONVERSACION',
    message: 'Esta pregunta no está en Chats Manager (puede ser anterior a la integración): respondela desde Mercado Libre.',
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

test('valida el texto, el token y la cuenta antes de llamar a Chatwoot', async () => {
  chatwoot();
  await expect(responderPregunta({ ...pedido, texto: '   ' })).rejects.toMatchObject({ status: 400, code: 'VACIA' });
  await expect(responderPregunta({ ...pedido, texto: 'x'.repeat(2001) })).rejects.toMatchObject({ status: 400, code: 'MUY_LARGA' });
  setEnv({ CHATWOOT_ADMIN_TOKEN: undefined, CHATWOOT_BOT_TOKEN: 'bot' });
  await expect(responderPregunta(pedido)).rejects.toMatchObject({ status: 500, code: 'CHATWOOT_SIN_TOKEN_ADMIN' });
  setEnv({ CHATWOOT_ADMIN_TOKEN: 'user-tok', CHATWOOT_ACCOUNT_ID: undefined });
  await expect(responderPregunta(pedido)).rejects.toMatchObject({ status: 500, code: 'CHATWOOT_SIN_CUENTA' });
  expect(fetchMock).not.toHaveBeenCalled();
});

test('un error de Chatwoot al buscar sale como 502 y no envía nada', async () => {
  chatwoot(lista(conv(10)), new Response('nope', { status: 401 }));
  await expect(responderPregunta(pedido)).rejects.toMatchObject({ status: 502, code: 'CHATWOOT_ERROR' });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
