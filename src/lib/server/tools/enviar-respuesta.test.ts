import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { resetEnv, setEnv } from '../../../../test/env';

vi.mock('astro:env/server', () => import('../../../../test/env'));
// Los tests no escriben en la base: el registro se mockea.
vi.mock('../revision', async (original) => ({
  ...(await original<typeof import('../revision')>()),
  registrarEnvio: vi.fn(),
}));
vi.mock('../alertas', () => ({ registrarAlerta: vi.fn() }));

const { ENCABEZADO_REVISION, enviarRespuesta } = await import('./enviar-respuesta');
const { POST } = await import('../../../pages/api/tool-execution');
const { registrarEnvio } = await import('../revision');
const registro = vi.mocked(registrarEnvio);
const { registrarAlerta } = await import('../alertas');
const alertas = vi.mocked(registrarAlerta);

beforeEach(() => {
  registro.mockResolvedValue({ id: 'fila-1', resultado: 'creada' });
  alertas.mockResolvedValue('alerta-1');
});
afterEach(() => {
  resetEnv();
  vi.restoreAllMocks();
  registro.mockReset();
  alertas.mockReset();
});

const context = {
  cw_account_id: '3',
  cw_conversation_id: '6459',
  meli_connection_id: '8',
  meli_item_id: 'MLA704095902',
  bot_key: 'clave-del-bot',
  question_id: 'meli_q_13662962403',
};

const mockChatwoot = () => vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ id: 46816 }));

const cuerpoEnviado = (espia: ReturnType<typeof mockChatwoot>) => {
  const [url, init] = espia.mock.calls[0]!;
  return { url: String(url), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) };
};

test('URL por cuenta y conversación, token del bot del contexto', async () => {
  const espia = mockChatwoot();
  await enviarRespuesta.ejecutar({ payload: { respuesta: '  Sí, le va.  ' }, context });
  const { url, headers, body } = cuerpoEnviado(espia);
  expect(url).toBe('https://chat.example.com/api/v1/accounts/3/conversations/6459/messages');
  expect(headers.api_access_token).toBe('clave-del-bot');
  expect(body).toEqual({ content: 'Sí, le va.', message_type: 'outgoing', private: true, content_type: 'text' });
});

test('CHATWOOT_BOT_TOKEN tiene prioridad sobre el bot_key del contexto', async () => {
  setEnv({ CHATWOOT_BOT_TOKEN: 'clave-del-env' });
  const espia = mockChatwoot();
  await enviarRespuesta.ejecutar({ payload: { respuesta: 'x' }, context });
  expect(cuerpoEnviado(espia).headers.api_access_token).toBe('clave-del-env');
});

const respuestaIntegracion = () => Response.json({ ok: true, connection_id: 8 });

test('público (ML_RESPUESTA_PUBLICA y sin revisión): publica por la integración con el question_id del contexto, sin Chatwoot', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  const espia = vi.spyOn(globalThis, 'fetch').mockResolvedValue(respuestaIntegracion());
  const r = await enviarRespuesta.ejecutar({ payload: { respuesta: '  Sí, le va.  ', revision: false }, context });
  expect(espia).toHaveBeenCalledTimes(1);
  const [url, init] = espia.mock.calls[0]!;
  expect(String(url)).toBe('https://ml.example.com/questions/13662962403/answer?connection_id=8');
  expect(init?.method).toBe('POST');
  expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok-ml');
  expect(JSON.parse(String(init?.body))).toEqual({ text: 'Sí, le va.' });
  expect(r).toMatchObject({ cwMessageId: null, registroId: null, registro: null, enviadoComo: 'respuesta_publica', motivo: 'Enviada al comprador.' });
  expect(registro).not.toHaveBeenCalled();
});

test('público: no necesita token de Chatwoot (ni env ni bot_key)', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(respuestaIntegracion());
  const { bot_key, ...sinBot } = context;
  await expect(enviarRespuesta.ejecutar({ payload: { respuesta: 'x' }, context: sinBot })).resolves.toMatchObject({ enviadoComo: 'respuesta_publica' });
});

test('público sin question_id válido o sin meli_connection_id: error claro, sin publicar ni caer a Chatwoot', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  const espia = vi.spyOn(globalThis, 'fetch');
  const sinPregunta = await enviarRespuesta.ejecutar({ payload: { respuesta: 'x' }, context: { ...context, question_id: 'meli_q_' } }).catch((e) => e);
  expect(sinPregunta).toMatchObject({ status: 422, code: 'SIN_PREGUNTA_ML' });
  const sinCuenta = await enviarRespuesta.ejecutar({ payload: { respuesta: 'x' }, context: { ...context, meli_connection_id: '' } }).catch((e) => e);
  expect(sinCuenta).toMatchObject({ status: 422, code: 'SIN_PREGUNTA_ML' });
  expect(espia).not.toHaveBeenCalled();
});

test('público: error de la integración sale como HttpError con su mensaje (el agente lo ve) y no reintenta', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  const espia = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ error: 'La pregunta ya fue respondida' }, { status: 400 }));
  await expect(enviarRespuesta.ejecutar({ payload: { respuesta: 'x' }, context })).rejects.toMatchObject({
    status: 502,
    message: 'Mercado Libre/integración respondió 400: La pregunta ya fue respondida',
  });
  expect(espia).toHaveBeenCalledTimes(1);
});

test('con revisión (aunque ML_RESPUESTA_PUBLICA) va como nota privada a Chatwoot, no a la integración', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true });
  // El LLM a veces manda el booleano como texto.
  const espia = mockChatwoot();
  const revision = await enviarRespuesta.ejecutar({ payload: { respuesta: 'x', revision: 'true' }, context });
  expect(cuerpoEnviado(espia).url).toContain('chat.example.com');
  expect(cuerpoEnviado(espia).body.private).toBe(true);
  expect(revision).toMatchObject({ enviadoComo: 'nota_privada' });
});

test('sin ML_RESPUESTA_PUBLICA sigue siendo nota privada aunque no haya revisión', async () => {
  const espia = mockChatwoot();
  const r = await enviarRespuesta.ejecutar({ payload: { respuesta: 'x', revision: false }, context });
  expect(espia).toHaveBeenCalledTimes(1);
  expect(cuerpoEnviado(espia).body.private).toBe(true);
  expect(r).toMatchObject({ cwMessageId: 46816, enviadoComo: 'nota_privada' });
});

test('con revisión registra: question_id sin prefijo, publicación y mensaje', async () => {
  mockChatwoot();
  const r = await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí', revision: true }, context });
  expect(registro).toHaveBeenCalledWith({
    questionId: '13662962403',
    publicacionId: 'MLA704095902',
    respuestaPropuesta: 'Sí',
    cwAccountId: 3,
    cwConversationId: 6459,
    cwMessageId: 46816,
    meliConnectionId: 8,
    revisionPedida: true,
  });
  expect(r).toMatchObject({ registroId: 'fila-1' });
});

test('si falla el registro, el envío igual se informa como hecho (no reintentar)', async () => {
  mockChatwoot();
  registro.mockRejectedValue(new Error('base caída'));
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const r = await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí', revision: true }, context });
  expect(r).toMatchObject({ cwMessageId: 46816, registroId: null });
  expect(error).toHaveBeenCalled();
});

test('pregunta ya revisada: la nota sale, la decisión no se toca y se le avisa al agente', async () => {
  const espia = mockChatwoot();
  registro.mockResolvedValue({ id: 'fila-1', resultado: 'ya_resuelta', status: 'aprobado', revisadoPor: 'Ana' });
  const r = await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí', revision: true }, context });
  expect(espia).toHaveBeenCalledTimes(1);
  expect(r).toMatchObject({ registroId: 'fila-1', registro: 'ya_resuelta' });
  expect(r.motivo).toContain('ya fue revisada (aprobado por Ana)');
});

test('sin revisión se envía pero no se registra', async () => {
  mockChatwoot();
  const r = await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí', revision: false }, context });
  expect(r).toMatchObject({ cwMessageId: 46816, registroId: null });
  expect(registro).not.toHaveBeenCalled();
});

test('acepta las claves viejas sin prefijo mientras se actualiza el bot', async () => {
  const espia = mockChatwoot();
  const { cw_account_id, cw_conversation_id, ...resto } = context;
  await enviarRespuesta.ejecutar({
    payload: { respuesta: 'x' },
    context: { ...resto, account_id: cw_account_id, conversation_id: cw_conversation_id },
  });
  expect(cuerpoEnviado(espia).url).toBe('https://chat.example.com/api/v1/accounts/3/conversations/6459/messages');
});

test('meli_connection_id vacío (template sin valor) se registra como null y no frena', async () => {
  mockChatwoot();
  await enviarRespuesta.ejecutar({ payload: { respuesta: 'x', revision: true }, context: { ...context, meli_connection_id: '' } });
  expect(registro).toHaveBeenCalledWith(expect.objectContaining({ meliConnectionId: null }));
});

test('con revisión la nota lleva el encabezado de pendiente; el registro guarda el texto limpio', async () => {
  const espia = mockChatwoot();
  await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí, le va.', revision: true }, context });
  expect(cuerpoEnviado(espia).body.content).toBe(`${ENCABEZADO_REVISION}\n\nSí, le va.`);
  expect(registro).toHaveBeenCalledWith(expect.objectContaining({ respuestaPropuesta: 'Sí, le va.' }));
});

test('FORZAR_REVISION: aunque el agente mande revision false, va a la cola como nota privada', async () => {
  setEnv({ FORZAR_REVISION: true, ML_RESPUESTA_PUBLICA: true });
  const espia = mockChatwoot();
  const r = await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí, le va.', revision: false }, context });
  const { body } = cuerpoEnviado(espia);
  expect(body.private).toBe(true);
  expect(body.content).toBe(`${ENCABEZADO_REVISION}

Sí, le va.`);
  expect(registro).toHaveBeenCalledWith(expect.objectContaining({ questionId: '13662962403', respuestaPropuesta: 'Sí, le va.' }));
  expect(r).toMatchObject({ registroId: 'fila-1', enviadoComo: 'nota_privada' });
  expect(r.motivo).toBe('Todas las respuestas pasan por revisión: quedó como nota privada para el equipo.');
});

test('guarda la marca que pidió el agente, antes de FORZAR_REVISION: revision false -> false', async () => {
  setEnv({ FORZAR_REVISION: true, ML_RESPUESTA_PUBLICA: true });
  mockChatwoot();
  await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí, le va.', revision: false }, context });
  expect(registro).toHaveBeenCalledWith(expect.objectContaining({ revisionPedida: false }));
});

test('guarda la marca que pidió el agente: revision true -> true', async () => {
  mockChatwoot();
  await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí, le va.', revision: true }, context });
  expect(registro).toHaveBeenCalledWith(expect.objectContaining({ revisionPedida: true }));
});

// --- Alertas (context.publicacion.alertas) ---

const alertaPrecio = {
  tipo: 'precio',
  urgente: false,
  titulo: 'ML más barato que el ERP',
  clave: 'MLA704095902',
  detalle: {
    caso: 'ml_mas_barato',
    precioMl: 222258,
    precioErp: 222258,
    seguro: { codigo: 'SEGURO', importe: 8500 },
    precioEsperado: 230758,
    diferencia: -8500,
    diferenciaPct: -3.68,
    listaCodigo: 'LM',
  },
};
const alertaSpam = { tipo: 'spam', urgente: true, titulo: 'Posible spam', clave: null, detalle: { puntaje: 0.9 } };
const { meli_item_id, ...sinItem } = context;
const conAlertas = (...lista: unknown[]) => ({ ...sinItem, publicacion: { publicacion: { id: 'MLA704095902' }, alertas: lista } });
const contextoConAlerta = conAlertas(alertaPrecio);

test('con alerta: aunque el agente pida publicar y ML_RESPUESTA_PUBLICA, va a revisión y no a la integración', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  const espia = mockChatwoot();
  const r = await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí, le va.', revision: false }, context: contextoConAlerta });
  expect(espia).toHaveBeenCalledTimes(1);
  const { url, body } = cuerpoEnviado(espia);
  expect(url).toContain('chat.example.com');
  expect(body).toMatchObject({ private: true, content: `${ENCABEZADO_REVISION}\n\nSí, le va.` });
  // Guarda lo que pidió el agente, no lo que forzó la alerta.
  expect(registro).toHaveBeenCalledWith(expect.objectContaining({ questionId: '13662962403', publicacionId: 'MLA704095902', revisionPedida: false }));
});

test('una alerta de otro tipo sola también fuerza la revisión: nota privada, sin publicar en ML', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  const espia = mockChatwoot();
  const r = await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí', revision: false }, context: conAlertas(alertaSpam) });
  expect(espia).toHaveBeenCalledTimes(1);
  expect(cuerpoEnviado(espia).url).toContain('chat.example.com');
  expect(r).toMatchObject({ enviadoComo: 'nota_privada' });
  expect(alertas).toHaveBeenCalledWith(alertaSpam, expect.objectContaining({ respuestaId: 'fila-1' }));
});

test('varias alertas se guardan a la vez (la espera no se suma alerta por alerta)', async () => {
  mockChatwoot();
  let enCurso = 0;
  let maximo = 0;
  alertas.mockImplementation(async () => {
    enCurso++;
    maximo = Math.max(maximo, enCurso);
    await new Promise((ok) => setTimeout(ok, 20));
    enCurso--;
    return 'a';
  });
  await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí', revision: false }, context: conAlertas(alertaPrecio, alertaSpam, { ...alertaSpam, titulo: 'Otro' }) });
  expect(alertas).toHaveBeenCalledTimes(3);
  expect(maximo).toBe(3);
});

test('con alerta: la guarda después del registro, con la publicación, la pregunta, la cuenta y la respuesta', async () => {
  mockChatwoot();
  await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí', revision: false }, context: contextoConAlerta });
  expect(alertas).toHaveBeenCalledWith(alertaPrecio, {
    publicacionId: 'MLA704095902',
    questionId: '13662962403',
    meliConnectionId: 8,
    respuestaId: 'fila-1',
    cwMessageId: 46816,
  });
  expect(registro.mock.invocationCallOrder[0]).toBeLessThan(alertas.mock.invocationCallOrder[0]!);
});

test('con alerta: el agente no se entera (mismo resultado que FORZAR_REVISION sin alerta)', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ id: 46816 }));
  const conAlerta = await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí', revision: false }, context: contextoConAlerta });
  setEnv({ FORZAR_REVISION: true });
  const forzada = await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí', revision: false }, context });
  expect(conAlerta).toEqual(forzada);
  expect(conAlerta.motivo).toBe('Todas las respuestas pasan por revisión: quedó como nota privada para el equipo.');
  expect(JSON.stringify(conAlerta)).not.toMatch(/alerta|precio/i);
});

test('con alerta y el agente pidiendo revisión: mismo motivo que sin alerta', async () => {
  mockChatwoot();
  const r = await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí', revision: true }, context: contextoConAlerta });
  expect(r.motivo).toBe('Pediste revisión: quedó como nota privada para el equipo.');
  expect(alertas).toHaveBeenCalledTimes(1);
});

test('si falla guardar la alerta, el envío igual se informa como hecho', async () => {
  mockChatwoot();
  alertas.mockRejectedValue(new Error('base caída'));
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const r = await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí', revision: false }, context: contextoConAlerta });
  expect(r).toMatchObject({ cwMessageId: 46816, registroId: 'fila-1', enviadoComo: 'nota_privada' });
  expect(error).toHaveBeenCalled();
});

test('si falla el registro, la alerta igual se guarda, sin respuesta', async () => {
  mockChatwoot();
  registro.mockRejectedValue(new Error('base caída'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí', revision: false }, context: contextoConAlerta });
  expect(alertas).toHaveBeenCalledWith(alertaPrecio, expect.objectContaining({ respuestaId: null }));
});

test('pregunta ya revisada: la alerta se guarda pero no se vincula a la respuesta resuelta', async () => {
  mockChatwoot();
  registro.mockResolvedValue({ id: 'fila-1', resultado: 'ya_resuelta', status: 'aprobado', revisadoPor: 'Ana' });
  await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí', revision: true }, context: contextoConAlerta });
  expect(alertas).toHaveBeenCalledWith(alertaPrecio, expect.objectContaining({ respuestaId: null }));
});

test('lista vacía o solo alertas inválidas (sin titulo, detalle de precio mal): no fuerza revisión ni guarda nada', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => respuestaIntegracion());
  const { titulo, ...sinTitulo } = alertaPrecio;
  const casoMalo = { ...alertaPrecio, detalle: { ...alertaPrecio.detalle, caso: 'otro' } };
  for (const ctx of [conAlertas(), conAlertas(sinTitulo), conAlertas(casoMalo)]) {
    const r = await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí', revision: false }, context: ctx });
    expect(r).toMatchObject({ enviadoComo: 'respuesta_publica' });
  }
  expect(alertas).not.toHaveBeenCalled();
  expect(registro).not.toHaveBeenCalled();
});

test('lista con válidas e inválidas: se guardan solo las válidas y el envío sale bien', async () => {
  mockChatwoot();
  const { titulo, ...sinTitulo } = alertaPrecio;
  const r = await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí', revision: false }, context: conAlertas(sinTitulo, alertaPrecio, 'basura', alertaSpam) });
  expect(r).toMatchObject({ cwMessageId: 46816, registroId: 'fila-1', enviadoComo: 'nota_privada' });
  expect(alertas.mock.calls.map((c) => c[0])).toEqual([alertaPrecio, alertaSpam]);
  for (const [, origen] of alertas.mock.calls) expect(origen).toMatchObject({ respuestaId: 'fila-1', cwMessageId: 46816 });
});

test('si falla una alerta, las otras se guardan igual', async () => {
  mockChatwoot();
  alertas.mockRejectedValueOnce(new Error('base caída'));
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const r = await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí', revision: false }, context: conAlertas(alertaPrecio, alertaSpam) });
  expect(r).toMatchObject({ cwMessageId: 46816, registroId: 'fila-1' });
  expect(alertas).toHaveBeenCalledTimes(2);
  expect(error).toHaveBeenCalledTimes(1);
});

test('alertaPrecio, context.alertas y el payload no cuentan', async () => {
  setEnv({ ML_RESPUESTA_PUBLICA: true, ML_API_TOKEN: 'tok-ml' });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => respuestaIntegracion());
  const viejo = { ...sinItem, publicacion: { alertaPrecio: { tipo: 'precio', urgente: false, ...alertaPrecio.detalle } } };
  for (const ctx of [viejo, { ...context, alertas: [alertaPrecio] }, context]) {
    const r = await enviarRespuesta.ejecutar({ payload: { respuesta: 'Sí', revision: false, alertas: [alertaPrecio] }, context: ctx });
    expect(r).toMatchObject({ enviadoComo: 'respuesta_publica' });
  }
  expect(alertas).not.toHaveBeenCalled();
});

// --- El endpoint ---

const post = (body: unknown, headers: Record<string, string> = { 'x-api-key': 'clave-tools' }, query = '') => {
  const url = new URL(`https://panel.example.com/api/tool-execution${query}`);
  const request = new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return POST({ request, url } as Parameters<typeof POST>[0]) as Promise<Response>;
};

test('POST enruta por tool y devuelve el resultado', async () => {
  mockChatwoot();
  const r = await post({ tool: 'enviar_respuesta', payload: { respuesta: 'Sí' }, context });
  expect(r.status).toBe(200);
  expect(await r.json()).toMatchObject({ ok: true, tool: 'enviar_respuesta', resultado: { cwMessageId: 46816 } });
});

test('POST acepta la key por query y `arguments` como alias de `payload`', async () => {
  mockChatwoot();
  const r = await post({ tool: 'enviar_respuesta', arguments: { respuesta: 'Sí' }, context }, {}, '?apiKey=clave-tools');
  expect(r.status).toBe(200);
});

test('POST sin key o con otra: 401; sin TOOL_API_KEY configurada: 503', async () => {
  const espia = vi.spyOn(globalThis, 'fetch');
  const body = { tool: 'enviar_respuesta', payload: { respuesta: 'Sí' }, context };
  expect((await post(body, {})).status).toBe(401);
  expect((await post(body, { 'x-api-key': 'otra' })).status).toBe(401);
  setEnv({ TOOL_API_KEY: undefined });
  expect((await post(body)).status).toBe(503);
  expect(espia).not.toHaveBeenCalled();
});

test('POST con tool desconocida o argumentos inválidos no llama a Chatwoot', async () => {
  const espia = vi.spyOn(globalThis, 'fetch');

  const desconocida = await post({ tool: 'borrar_todo', payload: {}, context });
  expect(desconocida.status).toBe(400);
  expect(await desconocida.json()).toMatchObject({ code: 'TOOL_DESCONOCIDA' });

  const sinTexto = await post({ tool: 'enviar_respuesta', payload: { respuesta: '   ' }, context });
  expect(sinTexto.status).toBe(400);
  expect(await sinTexto.json()).toMatchObject({ detalles: [{ campo: 'respuesta' }] });

  const sinConversacion = await post({ tool: 'enviar_respuesta', payload: { respuesta: 'x' }, context: {} });
  expect(sinConversacion.status).toBe(400);

  expect(espia).not.toHaveBeenCalled();
});

test('POST con Chatwoot caído: 502 con el motivo, para que el agente lo vea', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('conversación no encontrada', { status: 404 }));
  const r = await post({ tool: 'enviar_respuesta', payload: { respuesta: 'Sí' }, context });
  expect(r.status).toBe(502);
  expect(await r.json()).toMatchObject({ code: 'CHATWOOT_ERROR', error: expect.stringContaining('404') });
});
