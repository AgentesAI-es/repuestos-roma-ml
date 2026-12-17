import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { resetEnv, setEnv } from '../../../test/env';
import type { FilaRevision } from './revision-db';

vi.mock('astro:env/server', () => import('../../../test/env'));
vi.mock('./revision-db', () => ({
  guardarClasificacion: vi.fn(async () => true),
  filasSinClasificar: vi.fn(async () => []),
  conLockDeBarrido: vi.fn(async (fn: () => Promise<unknown>) => fn()),
}));
vi.mock('./ml-cache', () => ({ getQuestionCacheada: vi.fn() }));
vi.mock('./jev', async (original) => ({
  ...(await original<typeof import('./jev')>()),
  clasificarConJev: vi.fn(),
}));

const { clasificarFila, barrerSinClasificar } = await import('./clasificador');
const repo = await import('./revision-db');
const { getQuestionCacheada } = await import('./ml-cache');
const { clasificarConJev, JevError } = await import('./jev');
const guardar = vi.mocked(repo.guardarClasificacion);
const sinClasificar = vi.mocked(repo.filasSinClasificar);
const lock = vi.mocked(repo.conLockDeBarrido);
const ml = vi.mocked(getQuestionCacheada);
const jev = vi.mocked(clasificarConJev);

let n = 0;
const fila = (extra: Partial<FilaRevision> = {}): FilaRevision => ({
  id: `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`,
  creadoEn: new Date('2026-01-01T10:00:00Z'),
  actualizadoEn: null,
  questionId: '111',
  publicacionId: 'MLA1',
  respuestaPropuesta: 'Sí, le va al Golf 94.',
  respuestaEnviada: 'Sí, le va al Golf 94.',
  status: 'aprobado',
  cwAccountId: 3,
  cwConversationId: 6,
  cwMessageId: 9,
  meliConnectionId: 8,
  revisadoPor: 'Ana',
  revisadoEn: new Date('2026-01-02T10:00:00Z'),
  clasificacion: null,
  motivo: null,
  ...extra,
});
// Una edición que las reglas no resuelven (más de 3 palabras de diferencia).
const editadaGrande = (extra: Partial<FilaRevision> = {}) =>
  fila({
    status: 'editado',
    respuestaPropuesta: 'Sí, le va.',
    respuestaEnviada: 'Sí, le va. Además tenemos stock en la sucursal de Palermo.',
    ...extra,
  });

beforeEach(() => {
  setEnv({ OPENROUTER_API_KEY: 'sk-or-x' });
  ml.mockResolvedValue({ question: { text: '¿Le va al Golf?' } } as never);
  jev.mockResolvedValue({ clasificacion: 'complemento', motivo: 'detalle_util', confianza: 0.87, modelo: 'typesafe/jev-1.16' });
});
afterEach(() => {
  resetEnv();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  guardar.mockResolvedValue(true);
  sinClasificar.mockResolvedValue([]);
  lock.mockImplementation(async (fn) => fn());
});

test('aprobada: reglas, sin modelo ni ML, sin motivo', async () => {
  const f = fila();
  expect(await clasificarFila(f)).toBe('reglas');
  expect(guardar).toHaveBeenCalledWith(f.id, { clasificacion: 'aprobada', motivo: null, confianza: null, modelo: 'reglas' });
  expect(jev).not.toHaveBeenCalled();
  expect(ml).not.toHaveBeenCalled();
});

test('editada solo de forma o con retoque menor: reglas, sin modelo (aunque no haya clave)', async () => {
  setEnv({ OPENROUTER_API_KEY: undefined });
  const forma = fila({ status: 'editado', respuestaEnviada: 'Hola. Sí, le va al Golf 94. Saludos, Repuestos Roma' });
  const retoque = fila({ status: 'editado', respuestaEnviada: 'Sí, le va al Golf 95.' });
  expect(await clasificarFila(forma)).toBe('reglas');
  expect(await clasificarFila(retoque)).toBe('reglas');
  expect(guardar.mock.calls.map((c) => c[1])).toEqual([
    { clasificacion: 'forma', motivo: null, confianza: null, modelo: 'reglas' },
    { clasificacion: 'retoque_menor', motivo: null, confianza: null, modelo: 'reglas' },
  ]);
  expect(jev).not.toHaveBeenCalled();
});

test('propuesta con marcador: contenido / dato_marcado por reglas, sin modelo ni ML (aunque no haya clave)', async () => {
  setEnv({ OPENROUTER_API_KEY: undefined });
  const corta = fila({ status: 'editado', respuestaPropuesta: 'Sí. ¿Es de [Sí/No] aire?', respuestaEnviada: 'Sí. ¿Es de si aire?' });
  const grande = editadaGrande({ respuestaPropuesta: 'Sí, le va. Mide [medida].' });
  expect(await clasificarFila(corta)).toBe('reglas');
  expect(await clasificarFila(grande)).toBe('reglas');
  expect(guardar.mock.calls.map((c) => c[1])).toEqual([
    { clasificacion: 'contenido', motivo: 'dato_marcado', confianza: null, modelo: 'reglas' },
    { clasificacion: 'contenido', motivo: 'dato_marcado', confianza: null, modelo: 'reglas' },
  ]);
  expect(jev).not.toHaveBeenCalled();
  expect(ml).not.toHaveBeenCalled();
});

test('edición grande: pregunta a Jev con el texto del comprador y guarda clase, motivo y confianza', async () => {
  const f = editadaGrande();
  expect(await clasificarFila(f)).toBe('modelo');
  expect(ml).toHaveBeenCalledWith('111', 8);
  expect(jev).toHaveBeenCalledWith({
    pregunta: '¿Le va al Golf?',
    respuestaAgente: f.respuestaPropuesta,
    respuestaFinal: f.respuestaEnviada,
  });
  expect(guardar).toHaveBeenCalledWith(f.id, {
    clasificacion: 'complemento',
    motivo: 'detalle_util',
    confianza: 0.87,
    modelo: 'typesafe/jev-1.16',
  });
});

test('si ML falla, la pregunta va en null y se clasifica igual', async () => {
  ml.mockRejectedValue(new Error('ML caído'));
  await clasificarFila(editadaGrande());
  expect(jev.mock.calls[0]![0].pregunta).toBeNull();
  expect(guardar).toHaveBeenCalledTimes(1);
});

test('sin question_id o cuenta: no consulta ML y pregunta es null', async () => {
  await clasificarFila(editadaGrande({ questionId: null }));
  expect(ml).not.toHaveBeenCalled();
  expect(jev.mock.calls[0]![0].pregunta).toBeNull();
});

test('edición grande sin OPENROUTER_API_KEY: queda sin clasificar y no llama a nadie', async () => {
  setEnv({ OPENROUTER_API_KEY: undefined });
  expect(await clasificarFila(editadaGrande())).toBe('sin_clave');
  expect(jev).not.toHaveBeenCalled();
  expect(ml).not.toHaveBeenCalled();
  expect(guardar).not.toHaveBeenCalled();
});

test('Jev se niega o contesta algo inválido (null): queda sin clasificar y no es un error', async () => {
  jev.mockResolvedValue(null);
  expect(await clasificarFila(editadaGrande())).toBe('sin_respuesta');
  expect(guardar).not.toHaveBeenCalled();
});

test('barrido: los sin respuesta se cuentan aparte y no cortan el barrido', async () => {
  jev.mockResolvedValue(null);
  sinClasificar.mockResolvedValueOnce(Array.from({ length: 7 }, () => editadaGrande())).mockResolvedValue([]);
  const r = await barrerSinClasificar({ tamanoLote: 7 });
  expect(r).toMatchObject({ sinRespuesta: 7, fallos: 0, cortado: false });
});

test('error de Jev: se propaga y no se escribe nada', async () => {
  jev.mockRejectedValue(new JevError('Jev: HTTP 500'));
  await expect(clasificarFila(editadaGrande())).rejects.toBeInstanceOf(JevError);
  expect(guardar).not.toHaveBeenCalled();
});

test('nunca pisa: ya clasificada no se toca, y si otro la clasificó antes no cuenta', async () => {
  expect(await clasificarFila(fila({ clasificacion: 'forma' }))).toBe('ya_clasificada');
  expect(guardar).not.toHaveBeenCalled();
  expect(jev).not.toHaveBeenCalled();

  guardar.mockResolvedValueOnce(false); // el UPDATE ... WHERE clasificacion IS NULL no encontró la fila
  expect(await clasificarFila(fila())).toBe('ya_clasificada');
});

test('pendiente o sin texto enviado: se omite', async () => {
  expect(await clasificarFila(fila({ status: 'pendiente', respuestaEnviada: null }))).toBe('omitida');
  expect(await clasificarFila(fila({ status: 'editado', respuestaEnviada: null }))).toBe('omitida');
  expect(guardar).not.toHaveBeenCalled();
});

// --- barrido ---

test('barrido: clasifica por lotes (las más nuevas primero), cuenta y devuelve el resumen', async () => {
  const lote1 = [fila(), fila({ status: 'editado', respuestaEnviada: 'Sí, le va al Golf 95.' }), editadaGrande()];
  sinClasificar.mockResolvedValueOnce(lote1).mockResolvedValueOnce([]);
  const r = await barrerSinClasificar({ tamanoLote: 3 });
  expect(r).toEqual({ reglas: 2, modelo: 1, sinClave: 0, sinRespuesta: 0, ya: 0, fallos: 0, cortado: false });
  // El segundo pedido sigue donde terminó el primero.
  expect(sinClasificar.mock.calls[1]![1]).toEqual({ revisadoEn: lote1[2]!.revisadoEn, id: lote1[2]!.id });
});

test('barrido: sin clave igual clasifica las determinísticas y deja las del modelo', async () => {
  setEnv({ OPENROUTER_API_KEY: undefined });
  sinClasificar.mockResolvedValueOnce([fila(), editadaGrande()]).mockResolvedValueOnce([]);
  const r = await barrerSinClasificar({ tamanoLote: 2 });
  expect(r).toMatchObject({ reglas: 1, modelo: 0, sinClave: 1, fallos: 0 });
  expect(jev).not.toHaveBeenCalled();
});

test('barrido: corta tras 5 fallos seguidos de Jev', async () => {
  jev.mockRejectedValue(new JevError('Jev: HTTP 500'));
  const filas = Array.from({ length: 10 }, () => editadaGrande());
  sinClasificar.mockResolvedValueOnce(filas).mockResolvedValue([]);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const r = await barrerSinClasificar({ tamanoLote: 10 });
  expect(r).toMatchObject({ cortado: true, modelo: 0 });
  expect(r!.fallos).toBeGreaterThanOrEqual(5);
  expect(r!.fallos).toBeLessThan(10);
  expect(sinClasificar).toHaveBeenCalledTimes(1); // no pide otro lote
});

test('barrido: un éxito corta la racha de fallos', async () => {
  jev
    .mockRejectedValueOnce(new JevError('x'))
    .mockRejectedValueOnce(new JevError('x'))
    .mockResolvedValue({ clasificacion: 'contenido', motivo: 'falto_pedir_dato', confianza: 0.7, modelo: 'typesafe/jev-1.16' });
  sinClasificar.mockResolvedValueOnce(Array.from({ length: 8 }, () => editadaGrande())).mockResolvedValue([]);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const r = await barrerSinClasificar({ tamanoLote: 8 });
  expect(r).toMatchObject({ cortado: false, modelo: 6, fallos: 2 });
});

test('barrido: si otro proceso tiene el lock, no hace nada', async () => {
  lock.mockResolvedValueOnce(null);
  expect(await barrerSinClasificar()).toBeNull();
  expect(sinClasificar).not.toHaveBeenCalled();
});

test('barrido: nunca hay más de 4 filas en vuelo', async () => {
  let activas = 0;
  let maximo = 0;
  jev.mockImplementation(async () => {
    maximo = Math.max(maximo, ++activas);
    await new Promise((r) => setTimeout(r, 5));
    activas--;
    return { clasificacion: 'complemento', motivo: 'detalle_util', confianza: 0.9, modelo: 'typesafe/jev-1.16' };
  });
  sinClasificar.mockResolvedValueOnce(Array.from({ length: 12 }, () => editadaGrande())).mockResolvedValue([]);
  await barrerSinClasificar({ tamanoLote: 12 });
  expect(maximo).toBe(4);
});
