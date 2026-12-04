import { beforeEach, expect, test, vi } from 'vitest';

const getArticuloDePublicacion = vi.fn();
vi.mock('./articulo-api', () => ({ getArticuloDePublicacion }));

const { getCodigoArticulo } = await import('./articulo-cache');

const ok = (codigo: string) => ({ estado: 'ok', publicacion: { articulo: { codigo } } });

beforeEach(() => getArticuloDePublicacion.mockReset());

test('ok: devuelve el código y lo cachea', async () => {
  getArticuloDePublicacion.mockResolvedValue(ok('COD1'));
  expect(await getCodigoArticulo('MLA1')).toBe('COD1');
  expect(await getCodigoArticulo('MLA1')).toBe('COD1');
  expect(getArticuloDePublicacion).toHaveBeenCalledTimes(1);
});

test('no_vinculado: null, y también se cachea', async () => {
  getArticuloDePublicacion.mockResolvedValue({ estado: 'no_vinculado' });
  expect(await getCodigoArticulo('MLA2')).toBeNull();
  expect(await getCodigoArticulo('MLA2')).toBeNull();
  expect(getArticuloDePublicacion).toHaveBeenCalledTimes(1);
});

test('error: null y no se cachea (la segunda vez vuelve a pedir)', async () => {
  getArticuloDePublicacion.mockResolvedValueOnce({ estado: 'error', mensaje: 'x' }).mockResolvedValueOnce(ok('COD3'));
  expect(await getCodigoArticulo('MLA3')).toBeNull();
  expect(await getCodigoArticulo('MLA3')).toBe('COD3');
  expect(getArticuloDePublicacion).toHaveBeenCalledTimes(2);
});

test('sin_configurar: null y no se cachea', async () => {
  getArticuloDePublicacion.mockResolvedValue({ estado: 'sin_configurar' });
  expect(await getCodigoArticulo('MLA4')).toBeNull();
  expect(await getCodigoArticulo('MLA4')).toBeNull();
  expect(getArticuloDePublicacion).toHaveBeenCalledTimes(2);
});
