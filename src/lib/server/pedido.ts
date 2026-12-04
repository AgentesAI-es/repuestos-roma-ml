import { SESSION_COOKIE, readSession } from '../auth';
export { rutaLocal } from './ruta-local';

/** Quién hizo el pedido: el usuario de la sesión de Chatwoot, o el del Basic Auth del panel. */
export async function usuarioDelPedido(request: Request, cookie: string | undefined): Promise<string> {
  const sesion = await readSession(cookie);
  return sesion?.name || usuarioDelPanel(request);
}

/** Sin sesión de Chatwoot: el usuario del Basic Auth del panel; si el panel no tiene login, "panel". */
function usuarioDelPanel(request: Request): string {
  const [scheme, encoded] = (request.headers.get('authorization') ?? '').split(' ');
  if (scheme !== 'Basic' || !encoded) return 'panel';
  try {
    const decoded = new TextDecoder().decode(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)));
    const sep = decoded.indexOf(':');
    return sep > 0 ? decoded.slice(0, sep) : 'panel';
  } catch {
    return 'panel';
  }
}

export { SESSION_COOKIE };
