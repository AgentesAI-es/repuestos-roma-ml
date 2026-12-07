import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { resetEnv, setEnv } from '../../test/env';

vi.mock('astro:env/server', () => import('../../test/env'));

const { ApiError, answerQuestion } = await import('./ml-api');

beforeEach(() => setEnv({ ML_API_TOKEN: 'tok-ml' }));
afterEach(() => {
  resetEnv();
  vi.restoreAllMocks();
});

test('answerQuestion: POST /questions/<id>/answer?connection_id con { text } y bearer', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ ok: true, connection_id: 8 }));
  const r = await answerQuestion(8, '13702876578', 'Sí, le va.');
  expect(r).toEqual({ ok: true, connection_id: 8 });
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = fetch.mock.calls[0]!;
  expect(String(url)).toBe('https://ml.example.com/questions/13702876578/answer?connection_id=8');
  expect(init?.method).toBe('POST');
  expect(JSON.parse(String(init?.body))).toEqual({ text: 'Sí, le va.' });
  const headers = init?.headers as Record<string, string>;
  expect(headers.Authorization).toBe('Bearer tok-ml');
  expect(headers['Content-Type']).toBe('application/json');
  expect(init?.signal).toBeInstanceOf(AbortSignal);
});

test('answerQuestion: sin ML_API_TOKEN no llama', async () => {
  setEnv({ ML_API_TOKEN: undefined });
  const fetch = vi.spyOn(globalThis, 'fetch');
  await expect(answerQuestion(8, '1', 'x')).rejects.toMatchObject({ status: 500 });
  expect(fetch).not.toHaveBeenCalled();
});

test('answerQuestion: 401 trae el error y el login_url; no reintenta', async () => {
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(Response.json({ error: 'Sin sesión', login_url: 'https://ml.example.com/login' }, { status: 401 }));
  const err: any = await answerQuestion(8, '1', 'x').catch((e) => e);
  expect(err).toBeInstanceOf(ApiError);
  expect(err).toMatchObject({ status: 401, message: 'Sin sesión', body: { login_url: 'https://ml.example.com/login' } });
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('answerQuestion: otro error no 2xx lleva status y el error de la integración; no reintenta', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ error: 'ya respondida' }, { status: 400 }));
  await expect(answerQuestion(8, '1', 'x')).rejects.toMatchObject({ status: 400, message: 'ya respondida' });
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('answerQuestion: timeout o corte de red = resultado incierto, 504 y no reintenta', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
  const err: any = await answerQuestion(8, '1', 'x').catch((e) => e);
  expect(err).toBeInstanceOf(ApiError);
  expect(err.status).toBe(504);
  expect(err.message).toContain('Verificá en Mercado Libre');
  expect(fetch).toHaveBeenCalledTimes(1);
});
