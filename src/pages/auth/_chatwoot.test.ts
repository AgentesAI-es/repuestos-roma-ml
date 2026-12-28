import { afterEach, expect, test, vi } from 'vitest';

// El login de verdad: POST /auth/chatwoot con el perfil de Chatwoot simulado, y la
// cookie que devuelve tiene que decidir quién es admin.
const cargar = async () => {
  vi.resetModules();
  vi.doMock('astro:env/server', () => ({
    CHATWOOT_URL: 'https://chat.example.com',
    CHATWOOT_ACCOUNT_ID: 3,
    DASHBOARD_USER: 'dueno',
    DASHBOARD_PASSWORD: 'clave',
    SESSION_SECRET: 'secreto-test',
  }));
  return { ruta: await import('./chatwoot'), auth: await import('../../lib/auth') };
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.doUnmock('astro:env/server');
});

const entrar = async (role: string) => {
  const { ruta, auth } = await cargar();
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ id: 7, name: 'Ana', accounts: [{ id: 3, role }], role: 'administrator' }));
  const request = new Request('https://panel.example.com/auth/chatwoot', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ api_access_token: 'tok' }),
  });
  const res = (await ruta.POST({ request } as Parameters<typeof ruta.POST>[0])) as Response;
  const cookie = res.headers.get('Set-Cookie')!.split(';')[0]!.split('=').slice(1).join('=');
  return { res, auth, cookie, sinAuth: new Request('https://panel.example.com/') };
};

test('login de un administrator: la cookie emitida lo deja ver las estadísticas', async () => {
  const { res, auth, cookie, sinAuth } = await entrar('administrator');
  expect(res.status).toBe(204);
  expect(await auth.readSession(cookie)).toMatchObject({ id: 7, name: 'Ana', rol: 'administrator' });
  expect(await auth.esAdmin(sinAuth, cookie)).toBe(true);
});

test('login de un agente: la cookie emitida no es admin (aunque el rol de la cuenta activa diga administrator)', async () => {
  const { res, auth, cookie, sinAuth } = await entrar('agent');
  expect(res.status).toBe(204);
  expect(await auth.readSession(cookie)).toMatchObject({ id: 7, name: 'Ana', rol: 'agent' });
  expect(await auth.esAdmin(sinAuth, cookie)).toBe(false);
});
