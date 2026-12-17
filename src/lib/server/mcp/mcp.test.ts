import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { resetEnv, setEnv } from '../../../../test/env';
import type { FilaRevision } from '../revision-db';

vi.mock('astro:env/server', () => import('../../../../test/env'));
vi.mock('../revision-db', () => ({ listarRespuestas: vi.fn(), buscarRespuestas: vi.fn() }));
vi.mock('../ml-cache', () => ({ getQuestionCacheada: vi.fn() }));

const { POST, GET, DELETE } = await import('../../../pages/mcp');
const { listarRespuestas, buscarRespuestas } = await import('../revision-db');
const { getQuestionCacheada } = await import('../ml-cache');
const listar = vi.mocked(listarRespuestas);
const buscar = vi.mocked(buscarRespuestas);
const ml = vi.mocked(getQuestionCacheada);

const fila = (extra: Partial<FilaRevision> = {}): FilaRevision => ({
  id: 'f1',
  creadoEn: new Date('2026-01-01T10:00:00Z'),
  actualizadoEn: null,
  questionId: '111',
  publicacionId: 'MLA1',
  respuestaPropuesta: 'Propuesta del agente',
  respuestaEnviada: 'Texto final',
  status: 'editado',
  cwAccountId: 3,
  cwConversationId: 6,
  cwMessageId: 9,
  meliConnectionId: 8,
  revisadoPor: 'Ana',
  revisadoEn: new Date('2026-01-02T10:00:00Z'),
  ...extra,
});

const detalle = (id: string) =>
  ({
    connection_id: 8,
    seller_id: 1,
    question: { id: Number(id), text: `Pregunta ${id}`, date_created: '2026-01-01T09:00:00Z' },
    item: null,
    publication: { item_id: 'MLA1', title: 'Filtro de aire' },
  }) as never;

beforeEach(() => {
  listar.mockResolvedValue({ total: 0, filas: [] } as never);
  buscar.mockResolvedValue({ total: 0, filas: [] } as never);
  ml.mockImplementation(async (id) => detalle(id));
});
afterEach(() => {
  resetEnv();
  listar.mockReset();
  buscar.mockReset();
  ml.mockReset();
});

const rpc = (body: unknown, key: string | null = 'clave-mcp') =>
  POST({
    request: new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(key === null ? {} : { authorization: `Bearer ${key}` }),
      },
      body: JSON.stringify(body),
    }),
  } as never);

const llamar = async (name: string, args: Record<string, unknown>) => {
  const res = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  expect(res.status).toBe(200);
  return (await res.json()) as {
    result?: { isError?: boolean; content: { text: string }[]; structuredContent?: unknown };
    error?: unknown;
  };
};

test('sin MCP_API_KEY configurada: 503 y no toca la base', async () => {
  setEnv({ MCP_API_KEY: undefined });
  const res = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  expect(res.status).toBe(503);
  expect(listar).not.toHaveBeenCalled();
});

test('key incorrecta o ausente: 401 y no toca la base', async () => {
  for (const key of ['otra', '', null]) {
    const res = await rpc(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'listar_respuestas_revisadas', arguments: {} } },
      key,
    );
    expect(res.status).toBe(401);
  }
  expect(listar).not.toHaveBeenCalled();
});

test('GET y DELETE: 405 (stateless)', async () => {
  expect((await GET({} as never)).status).toBe(405);
  expect((await DELETE({} as never)).status).toBe(405);
});

test('initialize y tools/list: lista las tools', async () => {
  const init = await rpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } },
  });
  expect(init.status).toBe(200);
  const res = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const json = (await res.json()) as { result: { tools: { name: string }[] } };
  expect(json.result.tools.map((t) => t.name).sort()).toEqual([
    'buscar_respuestas_revisadas',
    'listar_respuestas_revisadas',
    'obtener_respuesta_revisada',
  ]);
});

test('listar: items enriquecidos y solo aprobado/editado aunque estado sea "todas"', async () => {
  listar.mockResolvedValue({ total: 1, filas: [fila()] } as never);
  const json = await llamar('listar_respuestas_revisadas', {
    estado: 'todas',
    desde: '2026-01-01',
    hasta: '2026-01-31',
    connection_id: 8,
    limite: 5,
    offset: 2,
  });
  const args = listar.mock.calls[0]![0];
  expect(args.statuses).toEqual(['aprobado', 'editado']);
  expect(args.limite).toBe(5);
  expect(args.offset).toBe(2);
  expect(args.meliConnectionId).toBe(8);
  expect(args.desde).toEqual(new Date('2026-01-01T03:00:00.000Z'));
  expect(args.hasta).toEqual(new Date('2026-02-01T02:59:59.999Z'));
  const out = JSON.parse(json.result!.content[0]!.text);
  expect(out).toEqual({
    total: 1,
    offset: 2,
    items: [
      {
        question_id: '111',
        estado: 'editado',
        pregunta: { texto: 'Pregunta 111', fecha: '2026-01-01T09:00:00Z' },
        publicacion: { id: 'MLA1', titulo: 'Filtro de aire' },
        respuesta_agente: 'Propuesta del agente',
        respuesta_final: 'Texto final',
        editada: true,
        revisado_por: 'Ana',
        revisado_en: '2026-01-02T10:00:00.000Z',
        meli_connection_id: 8,
        clasificacion: null,
        motivo: null,
      },
    ],
  });
  expect(json.result!.structuredContent).toEqual(out);
});

test('listar: estado "aprobado" filtra solo aprobado y el límite default es 20', async () => {
  await llamar('listar_respuestas_revisadas', { estado: 'aprobado' });
  expect(listar.mock.calls[0]![0].statuses).toEqual(['aprobado']);
  expect(listar.mock.calls[0]![0].limite).toBe(20);
});

test('listar: si falla ML en una fila, vuelve con pregunta y publicacion null', async () => {
  listar.mockResolvedValue({
    total: 2,
    filas: [fila({ questionId: '111' }), fila({ questionId: '222', status: 'aprobado' })],
  } as never);
  ml.mockImplementation(async (id) => {
    if (id === '222') throw new Error('ML caído');
    return detalle(id);
  });
  const json = await llamar('listar_respuestas_revisadas', {});
  const items = JSON.parse(json.result!.content[0]!.text).items;
  expect(items[0].pregunta.texto).toBe('Pregunta 111');
  expect(items[1]).toMatchObject({ question_id: '222', pregunta: null, publicacion: null, editada: false });
});

test('listar: limite > 50 se rechaza', async () => {
  const json = await llamar('listar_respuestas_revisadas', { limite: 51 });
  expect(json.result?.isError ?? true).toBe(true);
  expect(listar).not.toHaveBeenCalled();
});

test('obtener: devuelve el item de una revisada', async () => {
  listar.mockResolvedValue({ total: 1, filas: [fila()] } as never);
  const json = await llamar('obtener_respuesta_revisada', { question_id: '111' });
  expect(listar.mock.calls[0]![0]).toMatchObject({ questionIds: ['111'], statuses: ['aprobado', 'editado'] });
  expect(JSON.parse(json.result!.content[0]!.text).question_id).toBe('111');
});

test('clasificación y motivo: salen en listar, obtener y buscar (null si no está clasificada)', async () => {
  const clasificada = fila({ clasificacion: 'complemento', motivo: 'detalle_util' });
  listar.mockResolvedValue({ total: 1, filas: [clasificada] } as never);
  buscar.mockResolvedValue({ total: 1, filas: [clasificada] } as never);
  const l = JSON.parse((await llamar('listar_respuestas_revisadas', {})).result!.content[0]!.text);
  expect(l.items[0]).toMatchObject({ clasificacion: 'complemento', motivo: 'detalle_util' });
  const o = JSON.parse((await llamar('obtener_respuesta_revisada', { question_id: '111' })).result!.content[0]!.text);
  expect(o).toMatchObject({ clasificacion: 'complemento', motivo: 'detalle_util' });
  const b = JSON.parse((await llamar('buscar_respuestas_revisadas', { q: 'texto' })).result!.content[0]!.text);
  expect(b.items[0]).toMatchObject({ clasificacion: 'complemento', motivo: 'detalle_util' });

  listar.mockResolvedValue({ total: 1, filas: [fila({ clasificacion: undefined })] } as never);
  const sin = JSON.parse((await llamar('listar_respuestas_revisadas', {})).result!.content[0]!.text);
  expect(sin.items[0].clasificacion).toBeNull();
  expect(sin.items[0].motivo).toBeNull();
});

test('obtener: pregunta pendiente o inexistente es un error de tool', async () => {
  const json = await llamar('obtener_respuesta_revisada', { question_id: '999' });
  expect(json.result).toMatchObject({ isError: true });
  expect(json.result!.content[0]!.text).toBe('No hay respuesta revisada para esa pregunta');
});

test('obtener: question_id no numérico se rechaza', async () => {
  const json = await llamar('obtener_respuesta_revisada', { question_id: 'abc' });
  expect(json.result?.isError ?? true).toBe(true);
  expect(listar).not.toHaveBeenCalled();
});

test('buscar: reenvía los filtros, devuelve salida liviana y no llama a ML', async () => {
  buscar.mockResolvedValue({
    total: 1,
    filas: [fila({ respuestaPropuesta: 'Tenemos la correa Poly-V', respuestaEnviada: 'Texto final' })],
  } as never);
  const json = await llamar('buscar_respuestas_revisadas', {
    q: 'poly v',
    estado: 'editado',
    desde: '2026-01-01',
    hasta: '2026-01-31',
    fecha_por: 'propuesta',
    revisor: 'Ana',
    connection_id: 8,
    limite: 5,
    offset: 2,
  });
  expect(buscar.mock.calls[0]![0]).toEqual({
    q: 'polyv',
    statuses: ['editado'],
    revisor: 'Ana',
    meliConnectionId: 8,
    desde: new Date('2026-01-01T03:00:00.000Z'),
    hasta: new Date('2026-02-01T02:59:59.999Z'),
    porCreacion: true,
    limite: 5,
    offset: 2,
  });
  const out = JSON.parse(json.result!.content[0]!.text);
  expect(out).toEqual({
    total: 1,
    offset: 2,
    items: [
      {
        question_id: '111',
        estado: 'editado',
        creado_en: '2026-01-01T10:00:00.000Z',
        revisado_en: '2026-01-02T10:00:00.000Z',
        revisado_por: 'Ana',
        meli_connection_id: 8,
        clasificacion: null,
        motivo: null,
        fragmentos: { respuesta_agente: 'Tenemos la correa Poly-V', respuesta_final: null },
      },
    ],
  });
  expect(json.result!.structuredContent).toEqual(out);
  expect(ml).not.toHaveBeenCalled();
});

test('buscar: defaults (todas = aprobado+editado, revisión, límite 20) y nunca pendiente', async () => {
  await llamar('buscar_respuestas_revisadas', { q: 'horario' });
  const args = buscar.mock.calls[0]![0];
  expect(args.statuses).toEqual(['aprobado', 'editado']);
  expect(args.porCreacion).toBe(false);
  expect(args.limite).toBe(20);
  expect(args.offset).toBe(0);
});

test('buscar: q que normaliza a vacío es un error claro y no toca la base', async () => {
  const json = await llamar('buscar_respuestas_revisadas', { q: ' - . ' });
  expect(json.result).toMatchObject({ isError: true });
  expect(json.result!.content[0]!.text).toMatch(/letra o número/);
  expect(buscar).not.toHaveBeenCalled();
});

test('buscar: fecha con formato inválido, límite > 50 o fecha_por desconocido se rechaza', async () => {
  for (const extra of [{ desde: '01/01/2026' }, { hasta: '2026-1-1' }, { limite: 51 }, { fecha_por: 'otra' }]) {
    const json = await llamar('buscar_respuestas_revisadas', { q: 'poly', ...extra });
    expect(json.result?.isError ?? true).toBe(true);
  }
  expect(buscar).not.toHaveBeenCalled();
});
