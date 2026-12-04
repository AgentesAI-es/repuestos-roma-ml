import { beforeEach, expect, test, vi } from 'vitest';

const getCodigoArticulo = vi.fn();
vi.mock('../../lib/server/articulo-cache', () => ({ getCodigoArticulo }));

const { GET } = await import('./articulos');

const pedir = (items?: string) =>
  GET({ url: new URL(`http://localhost/api/articulos${items == null ? '' : `?items=${items}`}`) } as Parameters<typeof GET>[0]) as Promise<Response>;

beforeEach(() => getCodigoArticulo.mockReset());

test('lista válida: mapa item → código (null si no hay)', async () => {
  getCodigoArticulo.mockImplementation(async (id: string) => (id === 'MLA1' ? 'COD123' : null));
  const res = await pedir('MLA1,MLA2');
  expect(res.status).toBe(200);
  expect(res.headers.get('Cache-Control')).toBe('private, max-age=60');
  expect(await res.json()).toEqual({ MLA1: 'COD123', MLA2: null });
});

test('duplicados: un solo pedido por item', async () => {
  getCodigoArticulo.mockResolvedValue('C');
  await pedir('MLA1,MLA1,MLA2,MLA1');
  expect(getCodigoArticulo).toHaveBeenCalledTimes(2);
});

test('id inválido: 400 y no consulta', async () => {
  const res = await pedir('MLA1,../x');
  expect(res.status).toBe(400);
  expect(getCodigoArticulo).not.toHaveBeenCalled();
});

test('sin items: 400', async () => {
  expect((await pedir()).status).toBe(400);
});

test('más de 60 ids distintos: 400; 60 está bien', async () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `MLA${i + 1}`).join(',');
  getCodigoArticulo.mockResolvedValue(null);
  expect((await pedir(ids(61))).status).toBe(400);
  expect((await pedir(ids(60))).status).toBe(200);
});

test('un item que falla da null y los demás siguen', async () => {
  getCodigoArticulo.mockImplementation(async (id: string) => {
    if (id === 'MLA2') throw new Error('boom');
    return `C-${id}`;
  });
  const res = await pedir('MLA1,MLA2,MLA3');
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ MLA1: 'C-MLA1', MLA2: null, MLA3: 'C-MLA3' });
});
