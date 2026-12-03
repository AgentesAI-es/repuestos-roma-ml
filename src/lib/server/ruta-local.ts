/**
 * Solo rutas de este sitio (`/…`, no `//otro.com`): nada de redirecciones afuera.
 * Se valida la ruta ya normalizada: `/.//otro.com` se vuelve `//otro.com` al
 * pasar por `URL`, y el navegador la leería como otro sitio.
 */
export function rutaLocal(valor: string): string | null {
  if (!/^\/(?![/\\])/.test(valor)) return null;
  const u = new URL(valor, 'http://local');
  if (u.origin !== 'http://local' || /^\/[/\\]/.test(u.pathname)) return null;
  return `${u.pathname}${u.search}`;
}
