import { afterEach, expect, test, vi } from 'vitest';
import type { FilaAlerta } from './alertas-db';

vi.mock('astro:env/server', () => import('../../../test/env'));
vi.mock('./alertas-db', () => ({ guardarAlerta: vi.fn(), alertaPorId: vi.fn(), cerrarPendiente: vi.fn() }));

const repo = await import('./alertas-db');
const { cerrarAlerta, registrarAlerta } = await import('./alertas');

afterEach(() => vi.mocked(repo.guardarAlerta).mockReset());

const fila = (extra: Partial<FilaAlerta> = {}): FilaAlerta => ({
  id: 'a1', creadoEn: new Date(), actualizadoEn: null, tipo: 'precio', status: 'pendiente', urgente: false,
  publicacionId: 'MLA1', questionId: '1', meliConnectionId: 8, detalle: {}, ocurrencias: 1,
  resueltoPor: null, resueltoEn: null, ...extra,
});

const alerta = {
  tipo: 'precio' as const, caso: 'ml_mas_barato' as const, urgente: true, precioMl: 100, precioErp: 1200,
  seguro: null, precioEsperado: 1200, diferencia: -1100, diferenciaPct: -91.67, listaCodigo: 'LM',
};

test('registrarAlerta: guarda tipo, urgente y el detalle tal cual, con el origen', async () => {
  vi.mocked(repo.guardarAlerta).mockResolvedValue({ id: 'a1', creada: true });
  const id = await registrarAlerta(alerta, { publicacionId: 'MLA1', questionId: '1', meliConnectionId: 8, respuestaId: 'r1', cwMessageId: 7 });
  expect(id).toBe('a1');
  expect(repo.guardarAlerta).toHaveBeenCalledWith({
    tipo: 'precio', publicacionId: 'MLA1', questionId: '1', meliConnectionId: 8, urgente: true, detalle: alerta, respuestaId: 'r1', cwMessageId: 7,
  });
});

test('cerrarAlerta: pendiente -> resuelta', async () => {
  vi.mocked(repo.alertaPorId).mockResolvedValue(fila());
  vi.mocked(repo.cerrarPendiente).mockResolvedValue(fila({ status: 'resuelta', resueltoPor: 'Ana' }));
  await expect(cerrarAlerta('a1', 'resuelta', 'Ana')).resolves.toMatchObject({ status: 'resuelta' });
  expect(repo.cerrarPendiente).toHaveBeenCalledWith('a1', { status: 'resuelta', resueltoPor: 'Ana' });
});

test('cerrarAlerta: no existe -> 404', async () => {
  vi.mocked(repo.alertaPorId).mockResolvedValue(null);
  await expect(cerrarAlerta('x', 'resuelta', 'Ana')).rejects.toMatchObject({ status: 404, code: 'NO_EXISTE' });
});

test('cerrarAlerta: ya cerrada (o la cerró otro en el medio) -> 409 con quién', async () => {
  vi.mocked(repo.cerrarPendiente).mockReset();
  vi.mocked(repo.alertaPorId).mockResolvedValue(fila({ status: 'descartada', resueltoPor: 'Beto' }));
  await expect(cerrarAlerta('a1', 'resuelta', 'Ana')).rejects.toMatchObject({
    status: 409, code: 'YA_CERRADA', message: 'La alerta ya estaba descartada por Beto.',
  });
  expect(repo.cerrarPendiente).not.toHaveBeenCalled();

  vi.mocked(repo.alertaPorId).mockResolvedValueOnce(fila()).mockResolvedValueOnce(fila({ status: 'resuelta', resueltoPor: 'Beto' }));
  vi.mocked(repo.cerrarPendiente).mockResolvedValue(null);
  await expect(cerrarAlerta('a1', 'descartada', 'Ana')).rejects.toMatchObject({ status: 409, message: 'La alerta ya estaba resuelta por Beto.' });
});
