import { beforeEach, describe, expect, it, vi } from 'vitest';

const filas = vi.hoisted(() => ({ value: [] as { id: number; questionId: string | null }[] }));
const ml = vi.hoisted(() => ({ estados: {} as Record<string, string | Error>, llamadas: [] as unknown[] }));

vi.mock('./server/db', () => ({ dbConfigurada: () => true }));
vi.mock('./server/revision-db', () => ({
  listarRespuestas: vi.fn(async () => ({
    total: filas.value.length,
    filas: filas.value.map((f) => ({ ...f, creadoEn: new Date(0), revisadoEn: null })),
  })),
}));
vi.mock('./server/ml-cache', () => ({
  getQuestionCacheada: vi.fn(async (id: string, connection: number, opciones?: { forzar?: boolean }) => {
    ml.llamadas.push([id, connection, opciones]);
    const estado = ml.estados[id];
    if (estado instanceof Error) throw estado;
    return { question: { id: Number(id), status: estado }, publication: null };
  }),
}));

const { countPending } = await import('./agent-responses');

describe('countPending', () => {
  beforeEach(() => {
    ml.llamadas = [];
  });

  it('no cuenta las pendientes que ML ya marca respondidas', async () => {
    filas.value = [{ id: 1, questionId: '1' }, { id: 2, questionId: '2' }, { id: 3, questionId: '3' }];
    ml.estados = { '1': 'UNANSWERED', '2': 'ANSWERED', '3': 'UNANSWERED' };
    expect(await countPending(7)).toBe(2);
  });

  it('es cero si todas las pendientes ya se respondieron en ML', async () => {
    filas.value = [{ id: 1, questionId: '1' }];
    ml.estados = { '1': 'ANSWERED' };
    expect(await countPending(7)).toBe(0);
  });

  it('si ML falla para una, la cuenta igual (no se sabe si se respondió)', async () => {
    filas.value = [{ id: 1, questionId: '1' }, { id: 2, questionId: '2' }];
    ml.estados = { '1': new Error('ML caído'), '2': 'ANSWERED' };
    expect(await countPending(7)).toBe(1);
  });

  it('no cuenta las pendientes que ML tiene en otro estado (cerrada, eliminada, en revisión): no se listan', async () => {
    filas.value = ['1', '2', '3', '4'].map((q) => ({ id: Number(q), questionId: q }));
    ml.estados = { '1': 'UNANSWERED', '2': 'CLOSED_UNANSWERED', '3': 'DELETED', '4': 'UNDER_REVIEW' };
    expect(await countPending(7)).toBe(1);
  });

  it('pasa la cuenta y forzar al caché de ML', async () => {
    filas.value = [{ id: 1, questionId: '1' }];
    ml.estados = { '1': 'UNANSWERED' };
    await countPending(7, { forzar: true });
    expect(ml.llamadas).toEqual([['1', 7, { forzar: true }]]);
  });
});

describe('countPending con rango', () => {
  const fechas: Record<string, string> = {
    '1': '2026-11-10T12:00:00.000-03:00',
    '2': '2026-11-20T12:00:00.000-03:00',
    '3': '2026-11-25T12:00:00.000-03:00',
    '4': '2026-11-22T12:00:00.000-03:00',
  };

  beforeEach(async () => {
    const { getQuestionCacheada } = await import('./server/ml-cache');
    vi.mocked(getQuestionCacheada).mockImplementation((async (id: string) => {
      const estado = ml.estados[id];
      if (estado instanceof Error) throw estado;
      return { question: { id: Number(id), status: estado, date_created: fechas[id] }, publication: null };
    }) as never);
    filas.value = ['1', '2', '3', '4'].map((q) => ({ id: Number(q), questionId: q }));
    ml.estados = { '1': 'UNANSWERED', '2': 'UNANSWERED', '3': 'UNANSWERED', '4': 'ANSWERED' };
  });

  it('cuenta solo las pendientes cuya fecha cae en el rango (y no respondidas en ML)', async () => {
    expect(await countPending(7, { desde: '2026-11-15T03:00:00.000Z', hasta: '2026-11-30T02:59:59.999Z' })).toBe(2);
    expect(await countPending(7, { desde: '2026-11-21T03:00:00.000Z' })).toBe(1);
    expect(await countPending(7, { hasta: '2026-11-15T03:00:00.000Z' })).toBe(1);
  });

  it('con rango, tampoco cuenta las que ML tiene en otro estado', async () => {
    ml.estados = { ...ml.estados, '2': 'CLOSED_UNANSWERED' };
    expect(await countPending(7, { desde: '2026-11-15T03:00:00.000Z' })).toBe(1);
  });

  it('sin rango cuenta todas (comportamiento anterior)', async () => {
    expect(await countPending(7)).toBe(3);
    expect(await countPending(7, { forzar: true })).toBe(3);
  });

  it('con rango, una cuyo detalle falló queda afuera (no se sabe su fecha)', async () => {
    ml.estados = { ...ml.estados, '2': new Error('ML caído') };
    expect(await countPending(7, { desde: '2026-11-15T03:00:00.000Z' })).toBe(1);
  });
});
