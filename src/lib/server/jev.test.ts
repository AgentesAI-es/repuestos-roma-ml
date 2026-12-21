import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { resetEnv, setEnv } from '../../../test/env';

vi.mock('astro:env/server', () => import('../../../test/env'));

const { JevError, clasificarConJev, urlDeDecisiones } = await import('./jev');

const entrada = {
  pregunta: '¿Le va al Golf 94?',
  respuestaAgente: 'Sí, le va.',
  respuestaFinal: 'Sí, le va. Además tenemos stock en la sucursal.',
};

const choice = (c: string, extra: Record<string, unknown> = {}) => ({ type: 'choice', choice: c, ...extra });
const ok = (resultado: unknown = choice('complemento', { confidence: 0.91 }), motivo: unknown = choice('detalle_util', { confidence: 0.4 }), extra = {}) =>
  Response.json({
    id: 'dec_1',
    model: 'typesafe/jev-1.16',
    provider: 'typesafe',
    answers: { resultado, motivo },
    usage: { cost: 0.0001 },
    ...extra,
  });

beforeEach(() => setEnv({ OPENROUTER_API_KEY: 'sk-or-secreta' }));
afterEach(() => {
  resetEnv();
  vi.restoreAllMocks();
});

test('pega a /api/v1/decisions con la clave, el modelo configurado y las dos preguntas', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok());
  await clasificarConJev(entrada);

  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = fetch.mock.calls[0]!;
  expect(String(url)).toBe('https://openrouter.ai/api/v1/decisions');
  expect(init?.method).toBe('POST');
  const headers = new Headers(init?.headers);
  expect(headers.get('authorization')).toBe('Bearer sk-or-secreta');
  expect(headers.get('content-type')).toBe('application/json');
  expect(init?.signal).toBeInstanceOf(AbortSignal);

  const body = JSON.parse(String(init?.body));
  expect(Object.keys(body).sort()).toEqual(['model', 'questions', 'state']);
  expect(body.model).toBe('typesafe/jev-1.16');
  expect(body.state).toEqual({
    pregunta: '¿Le va al Golf 94?',
    respuesta_agente: 'Sí, le va.',
    respuesta_final: 'Sí, le va. Además tenemos stock en la sucursal.',
  });
  expect(Object.keys(body.questions).sort()).toEqual(['motivo', 'resultado']);
  expect(body.questions.resultado).toMatchObject({ type: 'choice' });
  expect(body.questions.resultado.criteria).toEqual({
    complemento: 'La respuesta del agente era correcta y el asesor solo agregó información útil',
    contenido: 'El asesor cambió o corrigió el contenido de la respuesta del agente',
  });
  expect(body.questions.motivo).toMatchObject({ type: 'choice' });
  expect(Object.keys(body.questions.motivo.criteria)).toEqual(['pidio_dato_innecesario', 'falto_pedir_dato', 'stock_publicacion_tecnica']);
  expect(body.questions.motivo.criteria).toEqual({
    pidio_dato_innecesario:
      'El agente pidió año, versión o chasis y el asesor, por experiencia, pudo responder directo',
    falto_pedir_dato: 'Hacía falta pedir un dato que el agente no pidió',
    stock_publicacion_tecnica: 'Stock, otra publicación sugerida, aclaraciones técnicas o posventa',
  });
});

test('URL, modelo y timeout salen de la configuración; la barra final de la URL se ignora', async () => {
  setEnv({ OPENROUTER_URL: 'https://proxy.example.com/', JEV_MODEL: 'typesafe/jev-latest', OPENROUTER_TIMEOUT_MS: 1234 });
  expect(urlDeDecisiones()).toBe('https://proxy.example.com/api/v1/decisions');
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok());
  await clasificarConJev(entrada);
  expect(String(fetch.mock.calls[0]![0])).toBe('https://proxy.example.com/api/v1/decisions');
  expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body)).model).toBe('typesafe/jev-latest');
  expect(timeout).toHaveBeenCalledWith(1234);
});

test('sin pregunta del comprador: state.pregunta va en null', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok());
  await clasificarConJev({ ...entrada, pregunta: null });
  expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body)).state.pregunta).toBeNull();
});

test('devuelve la clase, el motivo, la confianza del resultado y el modelo que respondió', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    ok(choice('contenido', { confidence: 0.91 }), choice('falto_pedir_dato', { confidence: 0.2 }), { model: 'typesafe/jev-1.17' }),
  );
  expect(await clasificarConJev(entrada)).toEqual({
    clasificacion: 'contenido',
    motivo: 'falto_pedir_dato',
    confianza: 0.91,
    modelo: 'typesafe/jev-1.17',
  });
});

test('complemento: el motivo es detalle_util por regla, diga lo que diga el motivo de Jev', async () => {
  for (const motivo of [choice('stock_publicacion_tecnica', { confidence: 0.9 }), choice('inventado'), { type: 'refusal' }, undefined]) {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(ok(choice('complemento', { confidence: 0.8 }), motivo));
    expect(await clasificarConJev(entrada)).toEqual({
      clasificacion: 'complemento',
      motivo: 'detalle_util',
      confianza: 0.8,
      modelo: 'typesafe/jev-1.16',
    });
  }
});

test('contenido: el motivo es el de Jev; dato_marcado y detalle_util no son válidos', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(ok(choice('contenido', { confidence: 0.7 }), choice('stock_publicacion_tecnica')));
  expect(await clasificarConJev(entrada)).toMatchObject({ clasificacion: 'contenido', motivo: 'stock_publicacion_tecnica' });
  for (const invalido of ['detalle_util', 'dato_marcado']) {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(ok(choice('contenido'), choice(invalido)));
    expect(await clasificarConJev(entrada), invalido).toBeNull();
  }
});

test('sin `model` en la respuesta se guarda el JEV_MODEL configurado; sin confidence, null', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(choice('complemento'), choice('detalle_util'), { model: undefined }));
  expect(await clasificarConJev(entrada)).toEqual({
    clasificacion: 'complemento',
    motivo: 'detalle_util',
    confianza: null,
    modelo: 'typesafe/jev-1.16',
  });
});

test('refusal, clave ausente, tipo inesperado u opción desconocida: no respondió (null), nunca adivina', async () => {
  const casos: [string, Response][] = [
    ['refusal en resultado', ok({ type: 'refusal' })],
    ['contenido con refusal en motivo', ok(choice('contenido'), { type: 'refusal' })],
    ['contenido sin motivo', Response.json({ answers: { resultado: choice('contenido', { confidence: 0.9 }) } })],
    ['tipo inesperado', ok({ type: 'score', score: 3 })],
    ['sin type', ok({ choice: 'complemento', confidence: 0.9 })],
    ['resultado fuera de las opciones', ok(choice('otra', { confidence: 0.9 }))],
    ['contenido con motivo fuera de las opciones', ok(choice('contenido'), choice('inventado'))],
    ['answers vacío', Response.json({ answers: {} })],
  ];
  for (const [nombre, respuesta] of casos) {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(respuesta);
    expect(await clasificarConJev(entrada), nombre).toBeNull();
  }
});

test('sin OPENROUTER_API_KEY: error tipado y no llama', async () => {
  setEnv({ OPENROUTER_API_KEY: undefined });
  const fetch = vi.spyOn(globalThis, 'fetch');
  await expect(clasificarConJev(entrada)).rejects.toBeInstanceOf(JevError);
  expect(fetch).not.toHaveBeenCalled();
});

test('respuesta no 2xx: error tipado sin la clave en el mensaje', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('quota', { status: 402 }));
  const err = await clasificarConJev(entrada).catch((e) => e);
  expect(err).toBeInstanceOf(JevError);
  expect(err.message).toContain('402');
  expect(err.message).not.toContain('sk-or-secreta');
});

test('respuesta no 2xx: el mensaje trae el cuerpo recortado, sin la clave aunque el cuerpo la repita', async () => {
  const cuerpo = '{"error":{"message":"Model typesafe/jev-1.6 does not exist","code":400}}';
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(cuerpo, { status: 400 }));
  const err = await clasificarConJev(entrada).catch((e) => e);
  expect(err).toBeInstanceOf(JevError);
  expect(err.message).toBe(`Jev: HTTP 400 ${cuerpo}`);

  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(`clave sk-or-secreta ${'x'.repeat(1000)}`, { status: 401 }));
  const largo = await clasificarConJev(entrada).catch((e) => e);
  expect(largo.message).not.toContain('sk-or-secreta');
  expect(largo.message).toContain('clave *** xxx');
  expect(largo.message.length).toBeLessThanOrEqual('Jev: HTTP 401 '.length + 301);
});

test('JEV_MODEL y OPENROUTER_URL se usan sin espacios alrededor', async () => {
  setEnv({ JEV_MODEL: ' typesafe/jev-1.16 ', OPENROUTER_URL: ' https://openrouter.ai/ ' });
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ answers: { resultado: choice('contenido'), motivo: choice('falto_pedir_dato') } }));
  const r = await clasificarConJev(entrada);
  const [url, init] = fetch.mock.calls[0]!;
  expect(String(url)).toBe('https://openrouter.ai/api/v1/decisions');
  expect(JSON.parse(String(init?.body)).model).toBe('typesafe/jev-1.16');
  expect(r?.modelo).toBe('typesafe/jev-1.16');
});

test('cuerpo que no es JSON ni objeto: error tipado', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('no es json', { status: 200 }));
  await expect(clasificarConJev(entrada)).rejects.toBeInstanceOf(JevError);
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({}));
  await expect(clasificarConJev(entrada)).rejects.toBeInstanceOf(JevError);
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(null));
  await expect(clasificarConJev(entrada)).rejects.toBeInstanceOf(JevError);
});

test('fallo de red o timeout: error tipado', async () => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('timeout', 'TimeoutError'));
  await expect(clasificarConJev(entrada)).rejects.toBeInstanceOf(JevError);
});
