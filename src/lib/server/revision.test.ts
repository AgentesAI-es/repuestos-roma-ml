import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { resetEnv, setEnv } from '../../../test/env';
import type { FilaRevision } from './revision-db';

vi.mock('astro:env/server', () => import('../../../test/env'));

// La base se reemplaza por una fila en memoria: estos tests no escriben filas.
let fila: FilaRevision;
vi.mock('./revision-db', () => ({
  filaPorId: vi.fn(async () => ({ ...fila })),
  tomarPendiente: vi.fn(async (_id: string, c: { status: 'aprobado' | 'editado'; texto: string; revisadoPor: string; revisadoEn: Date }) => {
    if (fila.status !== 'pendiente') return null;
    Object.assign(fila, { status: c.status, respuestaEnviada: c.texto, revisadoPor: c.revisadoPor, revisadoEn: c.revisadoEn });
    return { ...fila };
  }),
  devolverAPendiente: vi.fn(async () => {
    Object.assign(fila, { status: 'pendiente', respuestaEnviada: null, revisadoPor: null, revisadoEn: null });
  }),
}));

// La clasificación va en segundo plano: acá solo se mira que se dispare y que no afecte.
vi.mock('./clasificador', () => ({ clasificarFila: vi.fn(async () => 'reglas') }));

const { decidirRevision, extraerPublicacionId, parsearQuestionId, resolverRevision } = await import('./revision');
const repo = await import('./revision-db');
const { clasificarFila } = await import('./clasificador');

beforeEach(() => {
  fila = {
    id: '00000000-0000-0000-0000-000000000001',
    creadoEn: new Date(),
    actualizadoEn: null,
    questionId: '13662962403',
    publicacionId: 'MLA704095902',
    respuestaPropuesta: 'Sí, le va.',
    respuestaEnviada: null,
    status: 'pendiente',
    cwAccountId: 3,
    cwConversationId: 6459,
    cwMessageId: 1,
    meliConnectionId: 8,
    revisadoPor: null,
    revisadoEn: null,
    revisionPedida: true,
  };
  setEnv({ CHATWOOT_BOT_TOKEN: 'token-del-bot' });
});
afterEach(() => {
  resetEnv();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

test('question_id: se guardan solo los dígitos del source_id de Chatwoot', () => {
  expect(parsearQuestionId('meli_q_13662962403')).toBe('13662962403');
  expect(parsearQuestionId('13662962403')).toBe('13662962403');
  expect(parsearQuestionId(13662962403)).toBe('13662962403');
  expect(parsearQuestionId('meli_q_')).toBe(null);
  expect(parsearQuestionId(undefined)).toBe(null);
  expect(parsearQuestionId({})).toBe(null);
});

test('publicacion_id: meli_item_id, publicacion_id o el contexto anidado', () => {
  expect(extraerPublicacionId({ meli_item_id: 'MLA2' })).toBe('MLA2');
  expect(extraerPublicacionId({ publicacion_id: 'MLA1' })).toBe('MLA1');
  expect(extraerPublicacionId({ publicacion: { publicacion: { id: 'MLA704095902' } } })).toBe('MLA704095902');
  expect(extraerPublicacionId({ publicacion: { publicacion: null } })).toBe(null);
  expect(extraerPublicacionId({})).toBe(null);
});

test('decidirRevision: sin texto o con el mismo, aprobado; con otro, editado', () => {
  expect(decidirRevision('Sí, le va.')).toEqual({ status: 'aprobado', texto: 'Sí, le va.' });
  expect(decidirRevision('Sí, le va.', '   ')).toEqual({ status: 'aprobado', texto: 'Sí, le va.' });
  expect(decidirRevision('Sí, le va.', ' Sí, le va. ')).toEqual({ status: 'aprobado', texto: 'Sí, le va.' });
  expect(decidirRevision('Sí, le va.', 'Sí, le va al Golf 94.')).toEqual({ status: 'editado', texto: 'Sí, le va al Golf 94.' });
});

test('aprobar: guarda la propuesta como enviada y deja una nota privada en la conversación', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ id: 776 }));
  const r = await resolverRevision(fila.id, 'Juan');
  expect(r).toMatchObject({ status: 'aprobado', respuestaEnviada: 'Sí, le va.', revisadoPor: 'Juan' });
  const [url, init] = fetch.mock.calls[0]!;
  expect(String(url)).toBe('https://chat.example.com/api/v1/accounts/3/conversations/6459/messages');
  const body = JSON.parse(String(init?.body));
  expect(body.private).toBe(true);
  expect(body.content).toBe('✅ **Respuesta aprobada por Juan** · la propuesta del agente queda tal cual.\n\nSí, le va.');
});

test('aprobar sin conversación de Chatwoot: se resuelve igual, sin nota', async () => {
  fila.cwConversationId = null;
  const fetch = vi.spyOn(globalThis, 'fetch');
  await expect(resolverRevision(fila.id, 'Juan')).resolves.toMatchObject({ status: 'aprobado' });
  expect(fetch).not.toHaveBeenCalled();
});

test('editar: guarda el texto corregido y deja una nota privada', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ id: 777 }));
  const r = await resolverRevision(fila.id, 'Juan', 'Sí, le va al Golf 94.');
  expect(r).toMatchObject({ status: 'editado', respuestaEnviada: 'Sí, le va al Golf 94.' });
  const body = JSON.parse(String(fetch.mock.calls[0]![1]?.body));
  expect(body.content).toBe('✏️ **Respuesta editada por Juan** · reemplaza la propuesta del agente.\n\nSí, le va al Golf 94.');
});

test('editar con Chatwoot caído: la fila vuelve a pendiente y el error sale como 502', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('nope', { status: 500 }));
  await expect(resolverRevision(fila.id, 'Juan', 'Otro texto')).rejects.toMatchObject({ status: 502 });
  expect(fila).toMatchObject({ status: 'pendiente', respuestaEnviada: null, revisadoPor: null });
});

test('sin CHATWOOT_BOT_TOKEN: falla antes de tocar la fila', async () => {
  setEnv({ CHATWOOT_BOT_TOKEN: undefined });
  await expect(resolverRevision(fila.id, 'Juan')).rejects.toMatchObject({ code: 'CHATWOOT_SIN_TOKEN' });
  expect(repo.tomarPendiente).not.toHaveBeenCalled();
  expect(fila.status).toBe('pendiente');
});

test('ya resuelta: 409 y no la pisa', async () => {
  fila.status = 'editado';
  fila.revisadoPor = 'Ana';
  await expect(resolverRevision(fila.id, 'Juan')).rejects.toMatchObject({ status: 409, code: 'YA_RESUELTA' });
  expect(repo.tomarPendiente).not.toHaveBeenCalled();
});

test('no existe: 404', async () => {
  vi.mocked(repo.filaPorId).mockResolvedValueOnce(null);
  await expect(resolverRevision('x', 'Juan')).rejects.toMatchObject({ status: 404 });
});

// --- Con ML_RESPUESTA_PUBLICA: lo revisado se publica en ML por la integración, por question_id ---

const publicar = () => setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
const ok = () => Response.json({ ok: true, connection_id: 8 });

test('ML_RESPUESTA_PUBLICA: aprobar publica la propuesta por la integración (por question_id) y no toca Chatwoot', async () => {
  publicar();
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok());
  const r = await resolverRevision(fila.id, 'Juan');
  expect(r).toMatchObject({ status: 'aprobado', respuestaEnviada: 'Sí, le va.', revisadoPor: 'Juan' });
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = fetch.mock.calls[0]!;
  expect(String(url)).toBe('https://ml.example.com/questions/13662962403/answer?connection_id=8');
  expect(init?.method).toBe('POST');
  expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok-ml');
  expect(JSON.parse(String(init?.body))).toEqual({ text: 'Sí, le va.' });
});

test('ML_RESPUESTA_PUBLICA: editar publica el texto corregido, sin encabezado', async () => {
  publicar();
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok());
  const r = await resolverRevision(fila.id, 'Juan', 'Sí, le va al Golf 94.');
  expect(r).toMatchObject({ status: 'editado', respuestaEnviada: 'Sí, le va al Golf 94.' });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body))).toEqual({ text: 'Sí, le va al Golf 94.' });
});

test('ML_RESPUESTA_PUBLICA: no requiere CHATWOOT_BOT_TOKEN ni conversación de Chatwoot', async () => {
  publicar();
  setEnv({ CHATWOOT_BOT_TOKEN: undefined });
  fila.cwConversationId = null;
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok());
  await expect(resolverRevision(fila.id, 'Juan')).resolves.toMatchObject({ status: 'aprobado' });
  expect(String(fetch.mock.calls[0]![0])).toContain('/questions/13662962403/answer');
});

test('ML_RESPUESTA_PUBLICA: sin question_id o sin cuenta de ML se rechaza antes de tomar la fila', async () => {
  publicar();
  const fetch = vi.spyOn(globalThis, 'fetch');
  fila.questionId = null;
  await expect(resolverRevision(fila.id, 'Juan')).rejects.toMatchObject({ status: 422, code: 'SIN_PREGUNTA_ML' });
  fila.questionId = '13662962403';
  fila.meliConnectionId = null;
  await expect(resolverRevision(fila.id, 'Juan')).rejects.toMatchObject({ status: 422, code: 'SIN_PREGUNTA_ML' });
  expect(repo.tomarPendiente).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(fila.status).toBe('pendiente');
});

test('ML_RESPUESTA_PUBLICA: si la integración falla, la fila vuelve a pendiente y sale el error con su mensaje', async () => {
  publicar();
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ error: 'La pregunta ya fue respondida' }, { status: 400 }));
  await expect(resolverRevision(fila.id, 'Juan')).rejects.toMatchObject({
    status: 502,
    message: 'Mercado Libre/integración respondió 400: La pregunta ya fue respondida',
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fila).toMatchObject({ status: 'pendiente', respuestaEnviada: null, revisadoPor: null, revisadoEn: null });
});

test('ML_RESPUESTA_PUBLICA: 401 de la integración = sesión vencida; la fila vuelve a pendiente', async () => {
  publicar();
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ error: 'Sin sesión', login_url: 'https://ml.example.com/login' }, { status: 401 }));
  await expect(resolverRevision(fila.id, 'Juan')).rejects.toMatchObject({ status: 502, code: 'ML_SESION_VENCIDA' });
  expect(fila.status).toBe('pendiente');
});

test('ML_RESPUESTA_PUBLICA: timeout = resultado incierto; no se reenvía y la fila vuelve a pendiente', async () => {
  publicar();
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
  const err = await resolverRevision(fila.id, 'Juan').catch((e) => e);
  expect(err).toMatchObject({ code: 'ML_RESULTADO_INCIERTO' });
  expect(err.message).toContain('Verificá en Mercado Libre');
  // Un solo POST; la otra llamada es la verificación (GET), que también falló.
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  expect(fila.status).toBe('pendiente');
});

test('ML_RESPUESTA_PUBLICA: 504 y ML la muestra sin responder = incierto; la fila vuelve a pendiente y hay un solo POST', async () => {
  publicar();
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ error: 'Gateway Timeout' }, { status: 504 }))
    .mockResolvedValueOnce(Response.json({ question: { id: Number(fila.questionId), status: 'UNANSWERED', answer: null } }));
  await expect(resolverRevision(fila.id, 'Juan')).rejects.toMatchObject({ status: 504, code: 'ML_RESULTADO_INCIERTO' });
  expect(fila.status).toBe('pendiente');
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
});

test('ML_RESPUESTA_PUBLICA: error después de publicar (ML ya la muestra con el texto) = la fila queda resuelta, no vuelve a pendiente', async () => {
  publicar();
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ error: 'Mercado Libre respondió 500' }, { status: 502 }))
    .mockResolvedValueOnce(
      Response.json({ question: { id: Number(fila.questionId), status: 'ANSWERED', answer: { text: fila.respuestaPropuesta } } }),
    );
  const r = await resolverRevision(fila.id, 'Juan');
  expect(r.status).toBe('aprobado');
  expect(fila.status).toBe('aprobado');
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
});

test('sin ML_RESPUESTA_PUBLICA no se llama a la integración: solo la nota privada, aunque falte la cuenta de ML', async () => {
  fila.meliConnectionId = null;
  fila.questionId = null;
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ id: 780 }));
  await resolverRevision(fila.id, 'Juan');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(String(fetch.mock.calls[0]![0])).toBe('https://chat.example.com/api/v1/accounts/3/conversations/6459/messages');
});

// --- Marcadores [..] sin completar: no se aprueba ni se envía ---

const MENSAJE_MARCADORES = 'Completá los campos entre corchetes antes de aprobar: [Sí/No], [lado].';

const sinSalida = (fetch: { mock: { calls: unknown[] } }) => {
  expect(repo.tomarPendiente).not.toHaveBeenCalled();
  expect(fetch.mock.calls).toHaveLength(0);
  expect(fila).toMatchObject({ status: 'pendiente', respuestaEnviada: null, revisadoPor: null });
};

test('aprobar tal cual con marcadores en la propuesta: 422, no toma la fila ni publica ni deja nota', async () => {
  publicar();
  fila.respuestaPropuesta = 'Es [Sí/No] y va del [lado].';
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok());
  const err = await resolverRevision(fila.id, 'Juan').catch((e) => e);
  expect(err).toMatchObject({ status: 422, code: 'MARCADORES_SIN_COMPLETAR', message: MENSAJE_MARCADORES });
  sinSalida(fetch);
});

test('sin ML_RESPUESTA_PUBLICA, con marcadores: tampoco deja la nota en Chatwoot', async () => {
  fila.respuestaPropuesta = 'Es [Sí/No] y va del [lado].';
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ id: 1 }));
  await expect(resolverRevision(fila.id, 'Juan')).rejects.toMatchObject({ status: 422, code: 'MARCADORES_SIN_COMPLETAR' });
  sinSalida(fetch);
});

test('editada que todavía tiene marcadores: 422 y la fila queda pendiente', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ id: 1 }));
  const err = await resolverRevision(fila.id, 'Juan', 'Es [Sí/No] y va del [lado].').catch((e) => e);
  expect(err).toMatchObject({ status: 422, code: 'MARCADORES_SIN_COMPLETAR', message: MENSAJE_MARCADORES });
  sinSalida(fetch);
});

test('editada con los marcadores completados: se resuelve como editada', async () => {
  fila.respuestaPropuesta = 'Es [Sí/No] y va del [lado].';
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ id: 1 }));
  await expect(resolverRevision(fila.id, 'Juan', 'Es Sí y va del lado derecho.')).resolves.toMatchObject({
    status: 'editado',
    respuestaEnviada: 'Es Sí y va del lado derecho.',
  });
});

test('un link markdown en la respuesta no bloquea la aprobación', async () => {
  fila.respuestaPropuesta = 'Mirá [la ficha](https://ml.com/x).';
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ id: 1 }));
  await expect(resolverRevision(fila.id, 'Juan')).resolves.toMatchObject({ status: 'aprobado' });
});

test('clasificación: después de resolver se clasifica la fila devuelta, sin esperarla', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ id: 776 }));
  let termina!: () => void;
  vi.mocked(clasificarFila).mockImplementationOnce(() => new Promise((r) => (termina = () => r('reglas'))));
  const r = await resolverRevision(fila.id, 'Juan'); // vuelve aunque la clasificación siga en curso
  expect(r.status).toBe('aprobado');
  await vi.waitFor(() => expect(clasificarFila).toHaveBeenCalledTimes(1));
  expect(vi.mocked(clasificarFila).mock.calls[0]![0]).toMatchObject({ id: fila.id, status: 'aprobado' });
  termina();
});

test('clasificación: si falla (rechaza o tira), resolverRevision igual devuelve la fila', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ id: 776 }));
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(clasificarFila).mockRejectedValueOnce(new Error('Jev caído'));
  expect(await resolverRevision(fila.id, 'Juan')).toMatchObject({ status: 'aprobado' });

  fila.status = 'pendiente';
  vi.mocked(clasificarFila).mockImplementationOnce(() => {
    throw new Error('explotó en sincrónico');
  });
  expect(await resolverRevision(fila.id, 'Juan')).toMatchObject({ status: 'aprobado' });
  await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(2));
});

test('clasificación: si la publicación falla (vuelve a pendiente) no se clasifica', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('boom', { status: 500 }));
  await expect(resolverRevision(fila.id, 'Juan')).rejects.toBeDefined();
  expect(clasificarFila).not.toHaveBeenCalled();
});
