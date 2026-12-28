import { afterEach, describe, expect, test, vi } from 'vitest';

// auth.ts calcula chatwootOrigin y basicAuthEnabled al cargar: cada configuración
// se importa de nuevo con su propio `astro:env/server`.
const cargar = async (env: Record<string, unknown>) => {
  vi.resetModules();
  vi.doMock('astro:env/server', () => ({
    CHATWOOT_URL: undefined,
    CHATWOOT_ACCOUNT_ID: undefined,
    DASHBOARD_USER: undefined,
    DASHBOARD_PASSWORD: undefined,
    SESSION_SECRET: 'secreto-test',
    ...env,
  }));
  return import('./auth');
};
const CHATWOOT = { CHATWOOT_URL: 'https://chat.example.com', CHATWOOT_ACCOUNT_ID: 3 };
const BASIC = { DASHBOARD_USER: 'dueno', DASHBOARD_PASSWORD: 'clave' };
const basic = (u: string, p: string) => `Basic ${btoa(`${u}:${p}`)}`;
const pedido = (authorization?: string) => new Request('https://panel.example.com/', { headers: authorization ? { authorization } : {} });
const valorCookie = (setCookie: string) => setCookie.split(';')[0]!.split('=').slice(1).join('=');

afterEach(() => {
  vi.restoreAllMocks();
  vi.doUnmock('astro:env/server');
});

const perfil = (accounts: unknown[], extra: Record<string, unknown> = {}) =>
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ id: 7, name: 'Ana', available_name: 'Ana P', accounts, ...extra }));

describe('verifyChatwootToken: el rol sale de la cuenta configurada', () => {
  test('administrator en la cuenta configurada -> administrator', async () => {
    const auth = await cargar(CHATWOOT);
    perfil([{ id: 9, role: 'agent' }, { id: 3, role: 'administrator' }]);
    expect(await auth.verifyChatwootToken('tok')).toEqual({ id: 7, name: 'Ana P', rol: 'administrator' });
  });

  test('agent en la cuenta configurada -> agent, aunque el rol activo (de otra cuenta) sea administrator', async () => {
    const auth = await cargar(CHATWOOT);
    perfil([{ id: 3, role: 'agent' }, { id: 9, role: 'administrator' }], { role: 'administrator' });
    expect(await auth.verifyChatwootToken('tok')).toEqual({ id: 7, name: 'Ana P', rol: 'agent' });
  });

  test('rol ausente o desconocido -> agent', async () => {
    const auth = await cargar(CHATWOOT);
    perfil([{ id: 3 }]);
    expect((await auth.verifyChatwootToken('tok'))?.rol).toBe('agent');
    perfil([{ id: 3, role: 'superadmin' }]);
    expect((await auth.verifyChatwootToken('tok'))?.rol).toBe('agent');
  });

  test('sin la cuenta configurada sigue sin entrar', async () => {
    const auth = await cargar(CHATWOOT);
    perfil([{ id: 9, role: 'administrator' }]);
    expect(await auth.verifyChatwootToken('tok')).toBeNull();
  });
});

describe('esAdmin', () => {
  test('sesión de Chatwoot: administrator sí, agent no', async () => {
    const auth = await cargar({ ...CHATWOOT, ...BASIC });
    const admin = valorCookie(await auth.sessionCookie({ id: 1, name: 'Ana', rol: 'administrator' }));
    const agente = valorCookie(await auth.sessionCookie({ id: 2, name: 'Beto', rol: 'agent' }));
    expect(await auth.esAdmin(pedido(), admin)).toBe(true);
    expect(await auth.esAdmin(pedido(), agente)).toBe(false);
  });

  test('una sesión vieja, sin rol, cuenta como agente', async () => {
    const auth = await cargar({ ...CHATWOOT, ...BASIC });
    const vieja = valorCookie(await auth.sessionCookie({ id: 3, name: 'Caro' } as never));
    expect(await auth.readSession(vieja)).toMatchObject({ id: 3, name: 'Caro' });
    expect(await auth.esAdmin(pedido(), vieja)).toBe(false);
  });

  test('una cookie adulterada (rol cambiado sin firma válida) no es admin', async () => {
    const auth = await cargar({ ...CHATWOOT, ...BASIC });
    const [payload, firma] = valorCookie(await auth.sessionCookie({ id: 2, name: 'Beto', rol: 'agent' })).split('.');
    const datos = JSON.parse(atob(payload!.replace(/-/g, '+').replace(/_/g, '/')));
    const falsa = btoa(JSON.stringify({ ...datos, rol: 'administrator' })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(await auth.esAdmin(pedido(), `${falsa}.${firma}`)).toBe(false);
  });

  test('Basic Auth del panel (fuera de Chatwoot) es admin; con otra clave no', async () => {
    const auth = await cargar({ ...CHATWOOT, ...BASIC });
    expect(await auth.esAdmin(pedido(basic('dueno', 'clave')), undefined)).toBe(true);
    expect(await auth.esAdmin(pedido(basic('dueno', 'otra')), undefined)).toBe(false);
    expect(await auth.esAdmin(pedido(), undefined)).toBe(false);
  });

  test('sesión de agente + Basic Auth válido: admin (la clave del panel lo prueba)', async () => {
    const auth = await cargar({ ...CHATWOOT, ...BASIC });
    const agente = valorCookie(await auth.sessionCookie({ id: 2, name: 'Beto', rol: 'agent' }));
    expect(await auth.esAdmin(pedido(basic('dueno', 'clave')), agente)).toBe(true);
  });

  test('panel sin ningún acceso configurado (abierto): admin', async () => {
    const auth = await cargar({});
    expect(await auth.esAdmin(pedido(), undefined)).toBe(true);
  });

  test('solo Chatwoot configurado (sin Basic Auth): sin sesión no es admin', async () => {
    const auth = await cargar(CHATWOOT);
    expect(await auth.esAdmin(pedido(basic('dueno', 'clave')), undefined)).toBe(false);
  });
});

describe('esAdmin: intentos de escalar', () => {
  test('solo el string exacto `administrator` es admin', async () => {
    const auth = await cargar(CHATWOOT);
    for (const role of ['Administrator', ['administrator'], 'administrator ']) {
      perfil([{ id: 3, role }]);
      expect((await auth.verifyChatwootToken('tok'))?.rol).toBe('agent');
    }
  });

  test('un nombre con JSON adentro no inyecta el rol', async () => {
    const auth = await cargar(CHATWOOT);
    const cookie = valorCookie(await auth.sessionCookie({ id: 2, name: 'x","rol":"administrator', rol: 'agent' }));
    expect(await auth.esAdmin(pedido(), cookie)).toBe(false);
  });

  test('una cookie de admin firmada con otra clave o vencida no es admin', async () => {
    const otra = await cargar({ ...CHATWOOT, SESSION_SECRET: 'otra-clave' });
    const ajena = valorCookie(await otra.sessionCookie({ id: 1, name: 'Ana', rol: 'administrator' }));
    const auth = await cargar(CHATWOOT);
    expect(await auth.esAdmin(pedido(), ajena)).toBe(false);
    const propia = valorCookie(await auth.sessionCookie({ id: 1, name: 'Ana', rol: 'administrator' }));
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 9 * 60 * 60 * 1000);
    expect(await auth.esAdmin(pedido(), propia)).toBe(false);
  });
});
