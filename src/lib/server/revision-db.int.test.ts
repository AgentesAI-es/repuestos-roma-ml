/**
 * Contra un Postgres de verdad: corre solo con TEST_DATABASE_URL (una base
 * descartable: crea y borra filas). Sin ella se saltea.
 *
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5433/postgres npm test
 */
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { TEST_DATABASE_URL } from '../../../test/env';
import type { NuevoEnvio } from './revision-db';

vi.mock('astro:env/server', () => import('../../../test/env'));

const { db } = await import('./db');
const repo = await import('./revision-db');
const { registrarEnvio } = await import('./revision');
const { estadisticasDeRevision, marcaDelAgente } = await import('./estadisticas');
const { normalizar } = await import('./mcp/busqueda');

const envio = (questionId: string | null, extra: Partial<NuevoEnvio> = {}): NuevoEnvio => ({
  questionId,
  publicacionId: 'MLA1',
  respuestaPropuesta: 'Sí, le va.',
  cwAccountId: 3,
  cwConversationId: 6459,
  cwMessageId: 100,
  meliConnectionId: 8,
  revisionPedida: true,
  ...extra,
});

describe.skipIf(!TEST_DATABASE_URL)('respuesta_agente en Postgres', () => {
  beforeAll(async () => {
    const sql = await db();
    await sql`DELETE FROM respuesta_agente`;
  });
  afterAll(async () => {
    const sql = await db();
    await sql`DELETE FROM respuesta_agente`;
    await sql.end();
  });

  test('las migraciones quedan anotadas y no se repiten', async () => {
    const sql = await db();
    const hechas = await sql`SELECT nombre FROM _migraciones`;
    expect(hechas.map((m) => m.nombre)).toEqual(['0001_respuesta_agente', '0002_revision_pedida']);
  });

  test('registrar: crea, y un reenvío de la misma pregunta pendiente la actualiza', async () => {
    const creada = await registrarEnvio(envio('111'));
    expect(creada.resultado).toBe('creada');

    const actualizada = await registrarEnvio(envio('111', { respuestaPropuesta: 'Otra propuesta', cwMessageId: 101 }));
    expect(actualizada).toEqual({ id: creada.id, resultado: 'actualizada' });

    const fila = await repo.filaPorId(creada.id);
    expect(fila).toMatchObject({
      questionId: '111',
      respuestaPropuesta: 'Otra propuesta',
      cwMessageId: 101,
      status: 'pendiente',
      meliConnectionId: 8,
    });
    expect(fila!.creadoEn).toBeInstanceOf(Date);
    expect(fila!.actualizadoEn).toBeInstanceOf(Date);
  });

  test('revision_pedida: la columna existe, nullable, y el insert guarda lo que pidió el agente', async () => {
    const sql = await db();
    const [col] = await sql`
      SELECT data_type, is_nullable FROM information_schema.columns
      WHERE table_name = 'respuesta_agente' AND column_name = 'revision_pedida'`;
    expect(col).toEqual({ data_type: 'boolean', is_nullable: 'YES' });

    const a = await registrarEnvio(envio('1101', { revisionPedida: false }));
    const b = await registrarEnvio(envio('1102', { revisionPedida: true }));
    expect((await repo.filaPorId(a.id))!.revisionPedida).toBe(false);
    expect((await repo.filaPorId(b.id))!.revisionPedida).toBe(true);
  });

  test('revision_pedida: un reenvío pendiente la pisa; una ya resuelta no se toca', async () => {
    const { id } = await registrarEnvio(envio('1201', { revisionPedida: true }));
    await registrarEnvio(envio('1201', { revisionPedida: false }));
    expect((await repo.filaPorId(id))!.revisionPedida).toBe(false);

    await repo.tomarPendiente(id, { status: 'aprobado', texto: 'Sí, le va.', revisadoPor: 'Ana', revisadoEn: new Date() });
    const r = await registrarEnvio(envio('1201', { revisionPedida: true }));
    expect(r.resultado).toBe('ya_resuelta');
    expect((await repo.filaPorId(id))!.revisionPedida).toBe(false);
  });

  test('dos envíos simultáneos de la misma pregunta dejan una sola fila', async () => {
    const [a, b] = await Promise.all([registrarEnvio(envio('222')), registrarEnvio(envio('222'))]);
    expect(a.id).toBe(b.id);
    const { total } = await repo.listarRespuestas({ questionIds: ['222'] });
    expect(total).toBe(1);
  });

  test('tomar: una sola de dos personas gana; devolver la deja pendiente de nuevo', async () => {
    const { id } = await registrarEnvio(envio('333'));
    const revisadoEn = new Date();
    const [juan, ana] = await Promise.all([
      repo.tomarPendiente(id, { status: 'aprobado', texto: 'Sí, le va.', revisadoPor: 'Juan', revisadoEn }),
      repo.tomarPendiente(id, { status: 'editado', texto: 'Otro', revisadoPor: 'Ana', revisadoEn }),
    ]);
    expect([juan, ana].filter(Boolean)).toHaveLength(1);
    const ganador = (juan ?? ana)!;

    await repo.devolverAPendiente(id, ganador.status as 'aprobado' | 'editado', ganador.revisadoEn!);
    expect(await repo.filaPorId(id)).toMatchObject({ status: 'pendiente', respuestaEnviada: null, revisadoPor: null });
  });

  test('una ya resuelta no la pisa un reenvío del agente', async () => {
    const { id } = await registrarEnvio(envio('444'));
    await repo.tomarPendiente(id, { status: 'editado', texto: 'Corregida', revisadoPor: 'Ana', revisadoEn: new Date() });
    const r = await registrarEnvio(envio('444', { respuestaPropuesta: 'Nueva propuesta' }));
    expect(r).toEqual({ id, resultado: 'ya_resuelta', status: 'editado', revisadoPor: 'Ana' });
    expect(await repo.filaPorId(id)).toMatchObject({ respuestaPropuesta: 'Sí, le va.', respuestaEnviada: 'Corregida' });
  });

  test('sin question_id siempre crea', async () => {
    const a = await registrarEnvio(envio(null));
    const b = await registrarEnvio(envio(null));
    expect(a.id).not.toBe(b.id);
  });

  test('listar: por estados y cuenta, de la más nueva a la más vieja; total sin el límite', async () => {
    await registrarEnvio(envio('555', { meliConnectionId: 9 }));
    const pendientes8 = await repo.listarRespuestas({ statuses: ['pendiente'], meliConnectionId: 8, limite: 0 });
    const todas8 = await repo.listarRespuestas({ meliConnectionId: 8, limite: 100 });
    expect(pendientes8.filas).toEqual([]);
    expect(pendientes8.total).toBe(todas8.filas.filter((f) => f.status === 'pendiente').length);
    expect(todas8.filas.every((f) => f.meliConnectionId === 8)).toBe(true);
    const fechas = todas8.filas.map((f) => f.creadoEn.getTime());
    expect(fechas).toEqual([...fechas].sort((x, y) => y - x));

    const resueltas = await repo.listarRespuestas({ statuses: ['aprobado', 'editado'] });
    expect(resueltas.filas.map((f) => f.questionId)).toContain('444');
    expect(resueltas.filas.every((f) => f.status !== 'pendiente')).toBe(true);
  });

  test('listar: desde/hasta sobre revisado_en, offset y orden por revisión', async () => {
    const conexion = 77;
    const dias = ['2026-03-01', '2026-03-05', '2026-03-10'];
    for (const [i, dia] of dias.entries()) {
      const { id } = await registrarEnvio(envio(`70${i}`, { meliConnectionId: conexion }));
      await repo.tomarPendiente(id, {
        status: 'aprobado',
        texto: 'ok',
        revisadoPor: 'Ana',
        revisadoEn: new Date(`${dia}T12:00:00Z`),
      });
    }
    const ids = async (f: Parameters<typeof repo.listarRespuestas>[0]) =>
      (await repo.listarRespuestas({ meliConnectionId: conexion, porRevision: true, ...f })).filas.map((x) => x.questionId);

    expect(await ids({})).toEqual(['702', '701', '700']);
    expect(await ids({ desde: new Date('2026-03-04T00:00:00Z') })).toEqual(['702', '701']);
    expect(await ids({ hasta: new Date('2026-03-06T00:00:00Z') })).toEqual(['701', '700']);
    expect(await ids({ desde: new Date('2026-03-04T00:00:00Z'), hasta: new Date('2026-03-06T00:00:00Z') })).toEqual(['701']);
    expect(await ids({ limite: 1, offset: 1 })).toEqual(['701']);
    const filtrado = await repo.listarRespuestas({ meliConnectionId: conexion, desde: new Date('2026-03-04T00:00:00Z'), limite: 1 });
    expect(filtrado.total).toBe(2);
  });

  describe('buscar', () => {
    const CONEXION = 55;
    const TODAS: ('aprobado' | 'editado')[] = ['aprobado', 'editado'];

    async function revisada(questionId: string, propuesta: string, final: string, revisadoPor: string, dia: string, creado: string) {
      const { id } = await registrarEnvio(envio(questionId, { meliConnectionId: CONEXION, respuestaPropuesta: propuesta }));
      const sql = await db();
      await sql`UPDATE respuesta_agente SET creado_en = ${new Date(`${creado}T12:00:00Z`)} WHERE id = ${id}`;
      await repo.tomarPendiente(id, {
        status: propuesta === final ? 'aprobado' : 'editado',
        texto: final,
        revisadoPor,
        revisadoEn: new Date(`${dia}T12:00:00Z`),
      });
    }
    const ids = async (f: Partial<Parameters<typeof repo.buscarRespuestas>[0]> & { q: string }) =>
      (await repo.buscarRespuestas({ statuses: TODAS, meliConnectionId: CONEXION, ...f })).filas.map((x) => x.questionId);

    beforeAll(async () => {
      await revisada('8001', 'Tenemos la correa Poly-V 6PK', 'Tenemos la correa Poly-V 6PK', 'Ana', '2026-04-10', '2026-04-01');
      await revisada('8002', 'Hola', 'Sí, la fabricación de espirales es a pedido', 'Juan', '2026-04-20', '2026-04-15');
      await revisada('8003', 'Atendemos de lunes a viernes', 'Atendemos de lunes a viernes de 9 a 18', 'ana', '2026-05-01', '2026-04-28');
      await revisada('8004', 'La año 100% original_x', 'La año 100% original_x', 'Ana', '2026-05-02', '2026-05-02');
      // Pendiente con el mismo texto: nunca aparece.
      await registrarEnvio(envio('8005', { meliConnectionId: CONEXION, respuestaPropuesta: 'correa Poly-V pendiente' }));
    });

    test('"poly v", "Poly-V" y "polyv" encuentran la misma fila; la pendiente no', async () => {
      for (const q of ['poly v', 'Poly-V', 'polyv', 'POLY  V'].map(normalizar)) {
        expect(await ids({ q })).toEqual(['8001']);
      }
      // La pendiente tiene el mismo texto: solo no sale porque el MCP nunca pide ese estado.
      expect(await ids({ q: 'polyv', statuses: ['pendiente'] })).toEqual(['8005']);
    });

    test('sin acentos ni mayúsculas, en ambas columnas, y ñ como n', async () => {
      expect(await ids({ q: normalizar('FABRICACION') })).toEqual(['8002']); // respuesta_enviada
      expect(await ids({ q: normalizar('fabricación') })).toEqual(['8002']);
      expect(await ids({ q: normalizar('ano') })).toEqual(['8004']);
      expect(await ids({ q: normalizar('AÑO') })).toEqual(['8004']);
      expect(await ids({ q: normalizar('hola') })).toEqual(['8002']); // respuesta_propuesta
    });

    test('los comodines de LIKE y los signos de q no matchean todo', async () => {
      expect(await ids({ q: normalizar('100%') })).toEqual(['8004']);
      expect(await ids({ q: normalizar('original_x') })).toEqual(['8004']);
      expect(await ids({ q: normalizar('%') + 'zzz' })).toEqual([]);
    });

    test('revisor sin distinguir mayúsculas, más reciente revisada primero', async () => {
      expect(await ids({ q: 'a', revisor: 'ANA' })).toEqual(['8004', '8003', '8001']);
      expect(await ids({ q: 'a', revisor: 'Juan' })).toEqual(['8002']);
    });

    test('estado: solo editado / solo aprobado', async () => {
      expect(await ids({ q: 'a', statuses: ['aprobado'] })).toEqual(['8004', '8001']);
      expect(await ids({ q: 'a', statuses: ['editado'] })).toEqual(['8003', '8002']);
    });

    test('desde/hasta sobre revisado_en por defecto y sobre creado_en con porCreacion', async () => {
      const rango = { desde: new Date('2026-04-15T00:00:00Z'), hasta: new Date('2026-04-30T00:00:00Z') };
      expect(await ids({ q: 'a', ...rango })).toEqual(['8002']); // revisada el 20
      expect(await ids({ q: 'a', ...rango, porCreacion: true })).toEqual(['8003', '8002']); // creadas el 28 y el 15
    });

    test('limite/offset y total sin el límite; otra cuenta no aparece', async () => {
      const r = await repo.buscarRespuestas({ q: 'a', statuses: TODAS, meliConnectionId: CONEXION, limite: 1, offset: 1 });
      expect(r.total).toBe(4);
      expect(r.filas.map((f) => f.questionId)).toEqual(['8003']);
      expect(await ids({ q: 'a', meliConnectionId: CONEXION + 1 })).toEqual([]);
    });
  });

  test('filaPorId con un id que no es uuid: null, sin error de la base', async () => {
    expect(await repo.filaPorId('no-es-uuid')).toBeNull();
  });

  // Acá adentro y no en otro archivo: vitest corre los archivos en paralelo y el
  // beforeAll de arriba borra toda la tabla.
  describe('estadísticas de revisión', () => {
    const CUENTA = 91;

    async function revisada(questionId: string, cuenta: number, status: 'aprobado' | 'editado', creada: string, revisadaEn: string) {
      const { id } = await registrarEnvio(envio(questionId, { meliConnectionId: cuenta }));
      const sql = await db();
      await sql`UPDATE respuesta_agente SET creado_en = ${new Date(creada)} WHERE id = ${id}`;
      await repo.tomarPendiente(id, { status, texto: 'ok', revisadoPor: 'Ana', revisadoEn: new Date(revisadaEn) });
    }

    beforeAll(async () => {
      // 2026-03-01 21:30 en Argentina es 2026-03-02 00:30 UTC: cuenta para el 1 (hora AR).
      await revisada('9001', CUENTA, 'aprobado', '2026-03-01T23:30:00Z', '2026-03-02T00:30:00Z'); // 1 h
      await revisada('9002', CUENTA, 'editado', '2026-03-01T12:00:00Z', '2026-03-01T15:00:00Z'); // 3 h
      await revisada('9003', CUENTA, 'aprobado', '2026-03-02T12:00:00Z', '2026-03-02T14:00:00Z'); // 2 h
      await revisada('9004', CUENTA, 'aprobado', '2026-03-10T12:00:00Z', '2026-03-10T22:00:00Z'); // 10 h
      // Otra cuenta y una pendiente: no cuentan.
      await revisada('9005', CUENTA + 1, 'editado', '2026-03-01T12:00:00Z', '2026-03-01T13:00:00Z');
      await registrarEnvio(envio('9006', { meliConnectionId: CUENTA }));
    });

    test('por día de revisión en hora AR, aprobadas y editadas, solo de la cuenta', async () => {
      const r = await estadisticasDeRevision([CUENTA], {});
      expect(r.dias).toEqual([
        { dia: '2026-03-01', aprobadas: 1, editadas: 1 },
        { dia: '2026-03-02', aprobadas: 1, editadas: 0 },
        { dia: '2026-03-10', aprobadas: 1, editadas: 0 },
      ]);
    });

    test('tiempo de revisión: promedio y mediana de creado → revisado', async () => {
      const r = await estadisticasDeRevision([CUENTA], {});
      expect(r.tiempoPromedioMs).toBe(4 * 3_600_000); // (1 + 3 + 2 + 10) / 4 h
      expect(r.tiempoMedianoMs).toBe(2.5 * 3_600_000);
    });

    test('el rango Desde/Hasta filtra por revisado_en', async () => {
      const r = await estadisticasDeRevision([CUENTA], {
        desde: new Date('2026-03-02T00:00:00-03:00'),
        hasta: new Date('2026-03-05T23:59:59.999-03:00'),
      });
      expect(r.dias).toEqual([{ dia: '2026-03-02', aprobadas: 1, editadas: 0 }]);
      expect(r.tiempoPromedioMs).toBe(2 * 3_600_000);
    });

    test('sin revisiones en el rango: sin días y tiempos null', async () => {
      const r = await estadisticasDeRevision([CUENTA], { desde: new Date('2027-01-01T00:00:00Z') });
      expect(r).toEqual({ dias: [], tiempoPromedioMs: null, tiempoMedianoMs: null });
    });

    test('varias cuentas juntas: conteos por día sumados y tiempos sobre todas las filas', async () => {
      const r = await estadisticasDeRevision([CUENTA, CUENTA + 1], {});
      expect(r.dias).toEqual([
        { dia: '2026-03-01', aprobadas: 1, editadas: 2 },
        { dia: '2026-03-02', aprobadas: 1, editadas: 0 },
        { dia: '2026-03-10', aprobadas: 1, editadas: 0 },
      ]);
      expect(r.tiempoPromedioMs).toBeCloseTo(3.4 * 3_600_000, 0); // (1 + 3 + 2 + 10 + 1) / 5 h
      expect(r.tiempoMedianoMs).toBe(2 * 3_600_000); // no el promedio de las medianas por cuenta
    });

    test('marca del agente: cuenta lista / a revisar de las revisadas, sin las null, con el mismo rango', async () => {
      const MARCA = 95;
      const marcada = async (q: string, pedida: boolean | null, revisadaEn: string, status: 'aprobado' | 'editado' = 'aprobado') => {
        const { id } = await registrarEnvio(envio(q, { meliConnectionId: MARCA, revisionPedida: true }));
        const sql = await db();
        // null = fila de antes del deploy: no hay forma de pedirlo por registrarEnvio.
        await sql`UPDATE respuesta_agente SET revision_pedida = ${pedida} WHERE id = ${id}`;
        await repo.tomarPendiente(id, { status, texto: 'ok', revisadoPor: 'Ana', revisadoEn: new Date(revisadaEn) });
      };
      await marcada('9101', false, '2026-03-01T15:00:00Z');
      await marcada('9102', false, '2026-03-02T15:00:00Z', 'editado');
      await marcada('9103', true, '2026-03-02T16:00:00Z');
      await marcada('9104', null, '2026-03-02T17:00:00Z'); // sin dato: no cuenta
      await registrarEnvio(envio('9105', { meliConnectionId: MARCA, revisionPedida: false })); // pendiente: no cuenta

      expect(await marcaDelAgente([MARCA], {})).toEqual({ lista: 2, aRevisar: 1 });
      expect(await marcaDelAgente([MARCA], { desde: new Date('2026-03-02T00:00:00Z') })).toEqual({ lista: 1, aRevisar: 1 });
      expect(await marcaDelAgente([], {})).toEqual({ lista: 0, aRevisar: 0 });
    });

    test('lista de cuentas vacía: sin consultar, sin días y tiempos null', async () => {
      expect(await estadisticasDeRevision([], {})).toEqual({ dias: [], tiempoPromedioMs: null, tiempoMedianoMs: null });
    });
  });
});
