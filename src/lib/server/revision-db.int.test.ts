/**
 * Contra un Postgres de verdad: corre solo con TEST_DATABASE_URL (una base
 * descartable: crea y borra filas). Sin ella se saltea.
 *
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5433/postgres npm test
 */
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { TEST_DATABASE_URL } from '../../../test/env';
import type { NuevoEnvio } from './revision-db';
import type { NuevaAlerta } from './alertas-db';

vi.mock('astro:env/server', () => import('../../../test/env'));

const { db } = await import('./db');
const repo = await import('./revision-db');
const { registrarEnvio } = await import('./revision');
const { estadisticasDeRevision, filasDeResultado, marcaDelAgente } = await import('./estadisticas');
const { normalizar } = await import('./mcp/busqueda');
const { barrerSinClasificar, clasificarFila } = await import('./clasificador');
const alertasRepo = await import('./alertas-db');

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
    await sql`DELETE FROM alerta`;
  });
  afterAll(async () => {
    const sql = await db();
    await sql`DELETE FROM respuesta_agente`;
    await sql`DELETE FROM alerta`;
    await sql.end();
  });

  test('las migraciones quedan anotadas y no se repiten', async () => {
    const sql = await db();
    const hechas = await sql`SELECT nombre FROM _migraciones`;
    expect(hechas.map((m) => m.nombre)).toEqual([
      '0001_respuesta_agente',
      '0002_revision_pedida',
      '0003_clasificacion',
      '0004_alerta',
    ]);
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

    test('filasDeResultado: día (AR), clasificación, motivo y marca; mismo rango y cuentas', async () => {
      const RES = 97;
      const hecha = async (q: string, revisadaEn: string, clasificacion: string | null, pedida: boolean | null, motivo: string | null = null) => {
        const { id } = await registrarEnvio(envio(q, { meliConnectionId: RES }));
        const sql = await db();
        await sql`UPDATE respuesta_agente SET revision_pedida = ${pedida}, clasificacion = ${clasificacion}, motivo = ${motivo} WHERE id = ${id}`;
        await repo.tomarPendiente(id, { status: 'editado', texto: 'ok', revisadoPor: 'Ana', revisadoEn: new Date(revisadaEn) });
      };
      // 2026-03-08 23:30 AR (ya 09 en UTC) es del día 08; 2026-03-09 00:30 AR, del 09.
      await hecha('9301', '2026-03-08T23:30:00-03:00', 'aprobada', false);
      await hecha('9302', '2026-03-09T00:30:00-03:00', 'contenido', false, 'detalle_util');
      await hecha('9303', '2026-03-09T00:30:00-03:00', 'contenido', false, 'detalle_util');
      await hecha('9304', '2026-03-10T12:00:00-03:00', null, null); // sin clasificar
      await hecha('9305', '2026-03-10T12:00:00-03:00', 'forma', true);
      const { id: otra } = await registrarEnvio(envio('9306', { meliConnectionId: RES + 1 })); // otra cuenta
      await repo.tomarPendiente(otra, { status: 'editado', texto: 'ok', revisadoPor: 'Ana', revisadoEn: new Date('2026-03-10T12:00:00-03:00') });
      await registrarEnvio(envio('9307', { meliConnectionId: RES })); // pendiente: no cuenta

      const orden = (r: { dia: string; clasificacion: string | null; motivo: string | null; revisionPedida: boolean | null; n: number }[]) =>
        [...r].sort((a, b) => `${a.dia}${a.clasificacion}${a.revisionPedida}`.localeCompare(`${b.dia}${b.clasificacion}${b.revisionPedida}`));
      expect(orden(await filasDeResultado([RES], {}))).toEqual(
        orden([
          { dia: '2026-03-08', clasificacion: 'aprobada', motivo: null, revisionPedida: false, n: 1 },
          { dia: '2026-03-09', clasificacion: 'contenido', motivo: 'detalle_util', revisionPedida: false, n: 2 },
          { dia: '2026-03-10', clasificacion: null, motivo: null, revisionPedida: null, n: 1 },
          { dia: '2026-03-10', clasificacion: 'forma', motivo: null, revisionPedida: true, n: 1 },
        ]),
      );
      // Mismo rango que las otras consultas: Desde el 09 AR deja afuera el 08.
      const desde = await filasDeResultado([RES], { desde: new Date('2026-03-09T00:00:00-03:00') });
      expect(desde.reduce((n, x) => n + x.n, 0)).toBe(4);
      expect(desde.every((x) => x.dia >= '2026-03-09')).toBe(true);
      // Varias cuentas suman (la otra cuenta tiene 1 sin clasificar).
      expect((await filasDeResultado([RES, RES + 1], {})).reduce((n, x) => n + x.n, 0)).toBe(6);
      expect(await filasDeResultado([], {})).toEqual([]);
    });

    test('lista de cuentas vacía: sin consultar, sin días y tiempos null', async () => {
      expect(await estadisticasDeRevision([], {})).toEqual({ dias: [], tiempoPromedioMs: null, tiempoMedianoMs: null });
    });
  });

  describe('clasificación (migración 0003)', () => {
    const CLAS = 66;
    const revisar = async (
      questionId: string,
      status: 'aprobado' | 'editado',
      enviada: string,
      dia: string,
      propuesta = 'Sí, le va al Golf 94.',
    ) => {
      const { id } = await registrarEnvio(envio(questionId, { meliConnectionId: CLAS, respuestaPropuesta: propuesta }));
      await repo.tomarPendiente(id, { status, texto: enviada, revisadoPor: 'Ana', revisadoEn: new Date(`${dia}T12:00:00Z`) });
      return id;
    };
    const SIN_MODELO = { clasificacion: 'forma', motivo: null, confianza: null, modelo: 'reglas' } as const;

    test('las columnas existen, son nullable y arrancan en null', async () => {
      const sql = await db();
      const cols = await sql`
        SELECT column_name, data_type, is_nullable FROM information_schema.columns
        WHERE table_name = 'respuesta_agente' AND column_name IN
          ('clasificacion', 'motivo', 'clasificacion_confianza', 'clasificacion_modelo', 'clasificado_en')
        ORDER BY column_name`;
      expect(cols.map((c) => [c.column_name, c.data_type, c.is_nullable])).toEqual([
        ['clasificacion', 'text', 'YES'],
        ['clasificacion_confianza', 'real', 'YES'],
        ['clasificacion_modelo', 'text', 'YES'],
        ['clasificado_en', 'timestamp with time zone', 'YES'],
        ['motivo', 'text', 'YES'],
      ]);
      const id = await revisar('9201', 'aprobado', 'Sí, le va al Golf 94.', '2026-04-01');
      expect(await repo.filaPorId(id)).toMatchObject({ clasificacion: null, motivo: null });
    });

    test('los CHECK rechazan clases y motivos desconocidos, y aceptan los válidos y null', async () => {
      const sql = await db();
      const id = await revisar('9202', 'aprobado', 'Sí, le va al Golf 94.', '2026-04-01');
      await expect(sql`UPDATE respuesta_agente SET clasificacion = 'inventada' WHERE id = ${id}`).rejects.toThrow(/check/i);
      await expect(sql`UPDATE respuesta_agente SET motivo = 'inventado' WHERE id = ${id}`).rejects.toThrow(/check/i);
      for (const c of ['aprobada', 'forma', 'retoque_menor', 'complemento', 'contenido']) {
        await sql`UPDATE respuesta_agente SET clasificacion = ${c} WHERE id = ${id}`;
      }
      for (const m of ['dato_marcado', 'pidio_dato_innecesario', 'falto_pedir_dato', 'detalle_util', 'stock_publicacion_tecnica']) {
        await sql`UPDATE respuesta_agente SET motivo = ${m} WHERE id = ${id}`;
      }
      await sql`UPDATE respuesta_agente SET clasificacion = NULL, motivo = NULL WHERE id = ${id}`;
      expect(await repo.filaPorId(id)).toMatchObject({ clasificacion: null, motivo: null });
    });

    test('guardarClasificacion: escribe una vez (WHERE clasificacion IS NULL) y nunca pisa', async () => {
      const id = await revisar('9203', 'editado', 'Otra', '2026-04-01');
      const primera = { clasificacion: 'complemento' as const, motivo: 'detalle_util' as const, confianza: 0.8, modelo: 'typesafe/jev-1.16' };
      expect(await repo.guardarClasificacion(id, primera)).toBe(true);
      expect(
        await repo.guardarClasificacion(id, { clasificacion: 'contenido', motivo: 'falto_pedir_dato', confianza: 0.5, modelo: 'otro' }),
      ).toBe(false);
      expect(await repo.guardarClasificacion(id, SIN_MODELO)).toBe(false);

      expect(await repo.filaPorId(id)).toMatchObject({ clasificacion: 'complemento', motivo: 'detalle_util' });
      const sql = await db();
      const [fila] = await sql`SELECT clasificacion_confianza, clasificacion_modelo, clasificado_en FROM respuesta_agente WHERE id = ${id}`;
      expect(fila!.clasificacion_confianza).toBeCloseTo(0.8);
      expect(fila!.clasificacion_modelo).toBe('typesafe/jev-1.16');
      expect(fila!.clasificado_en).toBeInstanceOf(Date);
    });

    test('guardarClasificacion: una pendiente no se clasifica', async () => {
      const { id } = await registrarEnvio(envio('9204', { meliConnectionId: CLAS }));
      expect(await repo.guardarClasificacion(id, SIN_MODELO)).toBe(false);
    });

    test('filasSinClasificar: solo revisadas sin clasificar, las más recientes primero, con cursor', async () => {
      const vieja = await revisar('9211', 'aprobado', 'Sí, le va al Golf 94.', '2026-05-01');
      const nueva = await revisar('9212', 'editado', 'Otra respuesta', '2026-05-03');
      const hecha = await revisar('9213', 'aprobado', 'Sí, le va al Golf 94.', '2026-05-02');
      await repo.guardarClasificacion(hecha, { clasificacion: 'aprobada', motivo: null, confianza: null, modelo: 'reglas' });
      const { id: pendiente } = await registrarEnvio(envio('9214', { meliConnectionId: CLAS }));

      const todas = await repo.filasSinClasificar(1000);
      const ids = todas.map((f) => f.id);
      expect(ids).toContain(nueva);
      expect(ids).toContain(vieja);
      expect(ids).not.toContain(hecha);
      expect(ids).not.toContain(pendiente);
      expect(ids.indexOf(nueva)).toBeLessThan(ids.indexOf(vieja));
      expect(todas.every((f) => f.status !== 'pendiente' && !f.clasificacion)).toBe(true);

      const primera = await repo.filasSinClasificar(1);
      const resto = await repo.filasSinClasificar(1000, { revisadoEn: primera[0]!.revisadoEn!, id: primera[0]!.id });
      expect([primera[0]!.id, ...resto.map((f) => f.id)]).toEqual(ids);
    });

    test('barrido: clasifica por reglas las revisadas, sin clave deja las ediciones grandes, y es idempotente', async () => {
      const aprobada = await revisar('9221', 'aprobado', 'Sí, le va al Golf 94.', '2026-06-01');
      const forma = await revisar('9222', 'editado', 'Hola. Sí, le va al Golf 94. Saludos, Repuestos Roma', '2026-06-02');
      const retoque = await revisar('9223', 'editado', 'Sí, le va al Golf 95.', '2026-06-03');
      const grande = await revisar('9224', 'editado', 'No, no le va. Necesita el modelo con aire acondicionado y direccion.', '2026-06-04');
      const { id: pendiente } = await registrarEnvio(envio('9225', { meliConnectionId: CLAS }));

      const r = await barrerSinClasificar();
      expect(r).toMatchObject({ cortado: false, fallos: 0 });
      expect(r!.reglas).toBeGreaterThanOrEqual(3);
      const clase = async (id: string) => (await repo.filaPorId(id))!.clasificacion;
      expect(await clase(aprobada)).toBe('aprobada');
      expect(await clase(forma)).toBe('forma');
      expect(await clase(retoque)).toBe('retoque_menor');
      expect(await clase(grande)).toBeNull(); // sin OPENROUTER_API_KEY
      expect(await clase(pendiente)).toBeNull();

      const sql = await db();
      const [{ modelo }] = await sql`SELECT clasificacion_modelo AS modelo FROM respuesta_agente WHERE id = ${forma}`;
      expect(modelo).toBe('reglas');

      const otra = await barrerSinClasificar();
      expect(otra!.reglas).toBe(0);
    });

    test('barrido: con el lock tomado por otro proceso no hace nada', async () => {
      const sql = await db();
      const otro = await sql.reserve();
      try {
        await otro`SELECT pg_advisory_lock(727275)`;
        expect(await barrerSinClasificar()).toBeNull();
      } finally {
        await otro`SELECT pg_advisory_unlock(727275)`;
        otro.release();
      }
    });

    test('clasificarFila: si otro ya clasificó la fila, no la pisa', async () => {
      const id = await revisar('9231', 'aprobado', 'Sí, le va al Golf 94.', '2026-06-05');
      const vieja = (await repo.filaPorId(id))!; // todavía sin clasificar cuando se leyó
      await repo.guardarClasificacion(id, { clasificacion: 'contenido', motivo: 'falto_pedir_dato', confianza: 0.6, modelo: 'typesafe/jev-1.16' });
      expect(await clasificarFila(vieja)).toBe('ya_clasificada');
      expect((await repo.filaPorId(id))!.clasificacion).toBe('contenido');
    });
  });

  describe('alertas (migración 0004)', () => {
    const AL = 77;
    const detalle = (diferencia: number) => ({
      caso: 'ml_mas_barato' as const,
      precioMl: 45089.09,
      precioErp: 45089.09,
      seguro: null,
      precioEsperado: 45089.09 - diferencia,
      diferencia,
      diferenciaPct: -3.68,
      listaCodigo: 'LM',
    });
    // Como en precio: la clave es el ID de la publicación (null = sin clave).
    const nueva = (publicacionId: string | null, extra: Partial<NuevaAlerta> = {}): NuevaAlerta => ({
      tipo: 'precio',
      titulo: 'ML más barato que el ERP',
      clave: publicacionId,
      publicacionId,
      questionId: '9301',
      meliConnectionId: AL,
      urgente: false,
      detalle: detalle(-1500),
      respuestaId: null,
      cwMessageId: null,
      ...extra,
    });
    const links = async (respuestaId: string) => (await repo.filaPorId(respuestaId))!.alertaIds;

    test('la misma (tipo, clave) en otra cuenta es otra alerta: no se mezclan cuentas', async () => {
      const a = await alertasRepo.guardarAlerta(nueva('MLA-CTA', { meliConnectionId: AL }));
      const b = await alertasRepo.guardarAlerta(nueva('MLA-CTA', { meliConnectionId: AL + 100, titulo: 'Otra cuenta' }));
      expect(b.creada).toBe(true);
      expect(b.id).not.toBe(a.id);
      expect(await alertasRepo.alertaPorId(a.id)).toMatchObject({ meliConnectionId: AL, titulo: 'ML más barato que el ERP', ocurrencias: 1 });
      const sinCuenta1 = await alertasRepo.guardarAlerta(nueva('MLA-CTA', { meliConnectionId: null }));
      const sinCuenta2 = await alertasRepo.guardarAlerta(nueva('MLA-CTA', { meliConnectionId: null }));
      expect(sinCuenta2).toEqual({ id: sinCuenta1.id, creada: false });
    });

    test('crea una pendiente con ocurrencias 1 y el detalle tal cual (decimales incluidos)', async () => {
      const { id, creada } = await alertasRepo.guardarAlerta(nueva('MLA-AL1'));
      expect(creada).toBe(true);
      const fila = await alertasRepo.alertaPorId(id);
      expect(fila).toMatchObject({
        tipo: 'precio', titulo: 'ML más barato que el ERP', clave: 'MLA-AL1', status: 'pendiente', publicacionId: 'MLA-AL1', questionId: '9301',
        meliConnectionId: AL, urgente: false, ocurrencias: 1, actualizadoEn: null, resueltoPor: null, resueltoEn: null,
      });
      expect(fila!.detalle).toEqual(detalle(-1500));
      expect(fila!.creadoEn).toBeInstanceOf(Date);
    });

    test('dedupe: otra con el mismo tipo y clave pendiente actualiza la misma y suma ocurrencias', async () => {
      const primera = await alertasRepo.guardarAlerta(nueva('MLA-AL2'));
      const segunda = await alertasRepo.guardarAlerta(nueva('MLA-AL2b', { clave: 'MLA-AL2', titulo: 'ML más caro que el ERP', questionId: '9302', urgente: true, detalle: detalle(-9000) }));
      expect(segunda).toEqual({ id: primera.id, creada: false });
      const fila = await alertasRepo.alertaPorId(primera.id);
      expect(fila).toMatchObject({
        titulo: 'ML más caro que el ERP', publicacionId: 'MLA-AL2b', meliConnectionId: AL, questionId: '9302', urgente: true, ocurrencias: 2,
      });
      expect(fila!.detalle).toEqual(detalle(-9000));
      expect(fila!.actualizadoEn).toBeInstanceOf(Date);
      const sql = await db();
      const [{ n }] = await sql`SELECT count(*)::int AS n FROM alerta WHERE clave = 'MLA-AL2'`;
      expect(n).toBe(1);
    });

    test('una resuelta que reaparece crea otra pendiente; la resuelta no se toca', async () => {
      const { id } = await alertasRepo.guardarAlerta(nueva('MLA-AL3'));
      const resuelta = await alertasRepo.cerrarPendiente(id, { status: 'resuelta', resueltoPor: 'Ana' });
      expect(resuelta).toMatchObject({ status: 'resuelta', resueltoPor: 'Ana' });
      expect(resuelta!.resueltoEn).toBeInstanceOf(Date);

      const otra = await alertasRepo.guardarAlerta(nueva('MLA-AL3', { questionId: '9303' }));
      expect(otra.creada).toBe(true);
      expect(otra.id).not.toBe(id);
      expect(await alertasRepo.alertaPorId(id)).toMatchObject({ status: 'resuelta', ocurrencias: 1, questionId: '9301' });
    });

    test('cerrarPendiente: solo una pendiente, una sola vez (la segunda devuelve null)', async () => {
      const { id } = await alertasRepo.guardarAlerta(nueva('MLA-AL4'));
      expect(await alertasRepo.cerrarPendiente(id, { status: 'descartada', resueltoPor: 'Ana' })).toMatchObject({ status: 'descartada' });
      expect(await alertasRepo.cerrarPendiente(id, { status: 'resuelta', resueltoPor: 'Beto' })).toBeNull();
      expect(await alertasRepo.alertaPorId(id)).toMatchObject({ status: 'descartada', resueltoPor: 'Ana' });
      expect(await alertasRepo.alertaPorId('no-es-uuid')).toBeNull();
    });

    test('vincula la respuesta pendiente; una ya resuelta no se toca', async () => {
      const { id: pendiente } = await registrarEnvio(envio('9311', { meliConnectionId: AL }));
      const { id: alertaId } = await alertasRepo.guardarAlerta(nueva('MLA-AL5', { respuestaId: pendiente, cwMessageId: 100 }));
      expect(await links(pendiente)).toEqual([alertaId]);

      const { id: resuelta } = await registrarEnvio(envio('9312', { meliConnectionId: AL }));
      await repo.tomarPendiente(resuelta, { status: 'aprobado', texto: 'Sí', revisadoPor: 'Ana', revisadoEn: new Date() });
      await alertasRepo.guardarAlerta(nueva('MLA-AL6', { respuestaId: resuelta, cwMessageId: 100 }));
      expect(await links(resuelta)).toEqual([]);
    });

    test('dos alertas en un envío quedan vinculadas; la misma repetida no duplica el link', async () => {
      const { id } = await registrarEnvio(envio('9313', { meliConnectionId: AL, cwMessageId: 110 }));
      const origen = { respuestaId: id, cwMessageId: 110 };
      const a = await alertasRepo.guardarAlerta(nueva('MLA-DOS', origen));
      const b = await alertasRepo.guardarAlerta(nueva('MLA-DOS', { ...origen, tipo: 'spam', titulo: 'Posible spam' }));
      expect((await alertasRepo.guardarAlerta(nueva('MLA-DOS', origen))).id).toBe(a.id);
      expect(b.id).not.toBe(a.id);
      expect(await links(id)).toEqual([a.id, b.id]);
      const resuelta = await repo.tomarPendiente(id, { status: 'aprobado', texto: 'Sí', revisadoPor: 'Ana', revisadoEn: new Date() });
      expect(resuelta!.alertaIds).toEqual([a.id, b.id]);
    });

    test('un tipo genérico se guarda con su detalle', async () => {
      const spam = { puntaje: 0.9, enlaces: ['x.com'], extra: { a: null } };
      const { id } = await alertasRepo.guardarAlerta(nueva(null, { tipo: 'spam', titulo: 'Posible spam', detalle: spam }));
      expect(await alertasRepo.alertaPorId(id)).toMatchObject({ tipo: 'spam', titulo: 'Posible spam', clave: null, detalle: spam });
    });

    test('reemplazar la pendiente (reenvío) borra sus links; las resueltas no se tocan', async () => {
      const { id } = await registrarEnvio(envio('9321', { meliConnectionId: AL, cwMessageId: 500 }));
      const { id: alertaId } = await alertasRepo.guardarAlerta(nueva('MLA-AL7', { respuestaId: id, cwMessageId: 500 }));
      expect(await links(id)).toEqual([alertaId]);
      const reenvio = await registrarEnvio(envio('9321', { meliConnectionId: AL, cwMessageId: 501, respuestaPropuesta: 'Otra' }));
      expect(reenvio).toEqual({ id, resultado: 'actualizada' });
      expect(await repo.filaPorId(id)).toMatchObject({ alertaIds: [], cwMessageId: 501 });
      expect(await alertasRepo.alertaPorId(alertaId)).toMatchObject({ status: 'pendiente' });

      await alertasRepo.guardarAlerta(nueva('MLA-AL7', { respuestaId: id, cwMessageId: 501 }));
      await repo.tomarPendiente(id, { status: 'aprobado', texto: 'Otra', revisadoPor: 'Ana', revisadoEn: new Date() });
      expect((await registrarEnvio(envio('9321', { meliConnectionId: AL, cwMessageId: 502 }))).resultado).toBe('ya_resuelta');
      expect(await links(id)).toEqual([alertaId]);
    });

    test('un reenvío que espera a un link en curso también lo borra', async () => {
      const sql = await db();
      const { id } = await registrarEnvio(envio('9323', { meliConnectionId: AL, cwMessageId: 650 }));
      const { id: alertaId } = await alertasRepo.guardarAlerta(nueva('MLA-AL10'));
      const otra = await sql.reserve();
      let reenvio: Promise<unknown>;
      try {
        await otra`BEGIN`;
        await otra`SELECT 1 FROM respuesta_agente WHERE id = ${id} FOR SHARE`;
        await otra`INSERT INTO respuesta_alerta (respuesta_id, alerta_id) VALUES (${id}, ${alertaId})`;
        reenvio = registrarEnvio(envio('9323', { meliConnectionId: AL, cwMessageId: 651 }));
        await new Promise((r) => setTimeout(r, 200));
        await otra`COMMIT`;
      } finally {
        otra.release();
      }
      await reenvio!;
      expect(await links(id)).toEqual([]);
    });

    test('no vincula si la pendiente ya es de otro envío (otro cw_message_id)', async () => {
      const { id } = await registrarEnvio(envio('9322', { meliConnectionId: AL, cwMessageId: 600 }));
      await registrarEnvio(envio('9322', { meliConnectionId: AL, cwMessageId: 601 }));
      await alertasRepo.guardarAlerta(nueva('MLA-AL8', { respuestaId: id, cwMessageId: 600 }));
      expect(await links(id)).toEqual([]);
    });

    test('alertasPorIds acepta los mismos ids que alertaPorId (mayúsculas incluidas)', async () => {
      const { id } = await alertasRepo.guardarAlerta(nueva('MLA-AL9'));
      expect((await alertasRepo.alertaPorId(id.toUpperCase()))?.id).toBe(id);
      expect((await alertasRepo.alertasPorIds([id.toUpperCase(), 'basura'])).map((f) => f.id)).toEqual([id]);
    });

    test('si el link espera un lock, la alerta se guarda igual (sin link) y los timeouts no quedan en el pool', async () => {
      const sql = await db();
      const { id } = await registrarEnvio(envio('9331', { meliConnectionId: AL, cwMessageId: 700 }));
      const lock = await sql.reserve();
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      let alertaId = '';
      try {
        await lock`BEGIN`;
        await lock`SELECT 1 FROM respuesta_agente WHERE id = ${id} FOR UPDATE`;
        ({ id: alertaId } = await alertasRepo.guardarAlerta(nueva('MLA-LOCK', { respuestaId: id, cwMessageId: 700 })));
      } finally {
        await lock`ROLLBACK`;
        lock.release();
        error.mockRestore();
      }
      expect(await alertasRepo.alertaPorId(alertaId)).toMatchObject({ publicacionId: 'MLA-LOCK', status: 'pendiente' });
      expect(await links(id)).toEqual([]);
      const valores = await Promise.all(Array.from({ length: 10 }, () => sql`SELECT current_setting('lock_timeout') AS l, pg_sleep(0.02)`));
      expect(new Set(valores.map((v) => v[0]!.l))).toEqual(new Set(['0']));
    }, 20000);

    test('dedupe concurrente: una sola pendiente y ocurrencias = N', async () => {
      const res = await Promise.all(Array.from({ length: 10 }, () => alertasRepo.guardarAlerta(nueva('MLA-CC'))));
      expect(res.filter((r) => r.creada)).toHaveLength(1);
      expect(new Set(res.map((r) => r.id)).size).toBe(1);
      expect((await alertasRepo.alertaPorId(res[0]!.id))!.ocurrencias).toBe(10);
    });

    test('sin clave no hay dedupe (aunque sea la misma publicación): cada una crea la suya', async () => {
      const a = await alertasRepo.guardarAlerta(nueva('MLA-SC', { clave: null }));
      const b = await alertasRepo.guardarAlerta(nueva('MLA-SC', { clave: null }));
      expect(b.creada).toBe(true);
      expect(b.id).not.toBe(a.id);
    });

    test('listar: filtra por status y cuenta, urgentes primero, con total', async () => {
      const CUENTA = 78;
      const comun = await alertasRepo.guardarAlerta(nueva('MLA-L1', { meliConnectionId: CUENTA }));
      const urgente = await alertasRepo.guardarAlerta(nueva('MLA-L2', { meliConnectionId: CUENTA, urgente: true }));
      const cerrada = await alertasRepo.guardarAlerta(nueva('MLA-L3', { meliConnectionId: CUENTA }));
      await alertasRepo.cerrarPendiente(cerrada.id, { status: 'resuelta', resueltoPor: 'Ana' });
      await alertasRepo.guardarAlerta(nueva('MLA-L4', { meliConnectionId: CUENTA + 1 }));

      const pendientes = await alertasRepo.listarAlertas({ statuses: ['pendiente'], meliConnectionId: CUENTA });
      expect(pendientes.total).toBe(2);
      expect(pendientes.filas.map((f) => f.id)).toEqual([urgente.id, comun.id]);

      const todas = await alertasRepo.listarAlertas({ meliConnectionId: CUENTA });
      expect(todas.total).toBe(3);
      const pagina = await alertasRepo.listarAlertas({ meliConnectionId: CUENTA, limite: 1, offset: 1 });
      expect(pagina).toMatchObject({ total: 3 });
      expect(pagina.filas).toHaveLength(1);

      const contadas = await alertasRepo.contarPendientes(CUENTA);
      expect(contadas).toBe(2);
    });
  });
});
