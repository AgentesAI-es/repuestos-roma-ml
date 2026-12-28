import { beforeEach, expect, test, vi } from 'vitest';
import { HttpError } from '../../lib/server/errors';
import type { FilaAlerta } from '../../lib/server/alertas-db';

vi.mock('astro:env/server', () => import('../../../test/env'));
vi.mock('../../lib/server/alertas', () => ({ cerrarAlerta: vi.fn() }));
vi.mock('../../lib/server/pedido', async () => ({
  ...(await import('../../lib/server/ruta-local')),
  SESSION_COOKIE: 'sesion',
  usuarioDelPedido: vi.fn(async () => 'Ana'),
}));

const { POST } = await import('./alertas');
const cerrarAlerta = vi.mocked((await import('../../lib/server/alertas')).cerrarAlerta);

const enviar = (campos: Record<string, string>) => {
  const body = new FormData();
  for (const [k, v] of Object.entries(campos)) body.set(k, v);
  const request = new Request('http://localhost/api/alertas', { method: 'POST', body });
  const redirect = (url: string, status: number) => new Response(null, { status, headers: { Location: url } });
  return POST({ request, redirect, cookies: { get: () => undefined } } as unknown as Parameters<typeof POST>[0]) as Promise<Response>;
};

beforeEach(() => {
  cerrarAlerta.mockReset();
  vi.restoreAllMocks();
});

test('resolver: cierra con el usuario y vuelve a la lista con ?alerta=', async () => {
  cerrarAlerta.mockResolvedValue({ status: 'resuelta' } as FilaAlerta);
  const r = await enviar({ id: 'a1', accion: 'resuelta', volver: '/alertas?status=pendiente&alerta_error=viejo' });
  expect(cerrarAlerta).toHaveBeenCalledWith('a1', 'resuelta', 'Ana');
  expect(r.status).toBe(303);
  expect(r.headers.get('Location')).toBe('/alertas?status=pendiente&alerta=resuelta');
});

test('descartar también; sin volver, a /alertas', async () => {
  cerrarAlerta.mockResolvedValue({ status: 'descartada' } as FilaAlerta);
  const r = await enviar({ id: 'a1', accion: 'descartada' });
  expect(cerrarAlerta).toHaveBeenCalledWith('a1', 'descartada', 'Ana');
  expect(r.headers.get('Location')).toBe('/alertas?alerta=descartada');
});

test('acción desconocida o sin id: no cierra nada', async () => {
  for (const campos of [{ id: 'a1', accion: 'borrar' }, { id: '', accion: 'resuelta' }]) {
    const r = await enviar(campos);
    expect(r.headers.get('Location')).toBe(`/alertas?alerta_error=${encodeURIComponent('Pedido inválido.').replace(/%20/g, '+')}`);
  }
  expect(cerrarAlerta).not.toHaveBeenCalled();
});

test('volver externo no se sigue (solo rutas locales)', async () => {
  cerrarAlerta.mockResolvedValue({ status: 'resuelta' } as FilaAlerta);
  const r = await enviar({ id: 'a1', accion: 'resuelta', volver: 'https://evil.example.com/x' });
  expect(r.headers.get('Location')).toBe('/alertas?alerta=resuelta');
});

test('ya cerrada: el mensaje del HttpError vuelve a la lista', async () => {
  cerrarAlerta.mockImplementation(async () => {
    throw new HttpError(409, 'La alerta ya estaba resuelta por Beto.', 'YA_CERRADA');
  });
  const r = await enviar({ id: 'a1', accion: 'descartada', volver: '/alertas' });
  const u = new URL(r.headers.get('Location')!, 'http://x');
  expect(u.searchParams.get('alerta_error')).toBe('La alerta ya estaba resuelta por Beto.');
});
