/**
 * Las consultas de `respuesta_agente`, sin reglas: las reglas viven en
 * `revision.ts`, que se testea reemplazando este módulo.
 */
import { db } from './db';
import type { RevisionStatus } from '../types';
import type { Clasificacion, Motivo } from '../clasificacion';
import { ACENTUADAS, BASE } from './mcp/busqueda';

export interface FilaRevision {
  id: string;
  creadoEn: Date;
  actualizadoEn: Date | null;
  questionId: string | null;
  publicacionId: string | null;
  respuestaPropuesta: string;
  respuestaEnviada: string | null;
  status: RevisionStatus;
  cwAccountId: number | null;
  cwConversationId: number | null;
  cwMessageId: number | null;
  meliConnectionId: number | null;
  revisadoPor: string | null;
  revisadoEn: Date | null;
  /** Lo que pidió el agente (antes de FORZAR_REVISION); null en las filas de antes de la migración 0002. Opcional para no romper los fixtures de otros tests. */
  revisionPedida?: boolean | null;
  /** Qué hizo quien revisó (migración 0003); null = sin clasificar. Opcional por los fixtures de otros tests. */
  clasificacion?: Clasificacion | null;
  /** Solo complemento/contenido clasificados por el modelo. */
  motivo?: Motivo | null;
  /** Las alertas que trajo (migración 0004). Opcional por los fixtures de otros tests. */
  alertaIds?: string[];
}

const COLUMNAS = `
  id::text AS id, creado_en AS "creadoEn", actualizado_en AS "actualizadoEn",
  question_id AS "questionId", publicacion_id AS "publicacionId",
  respuesta_propuesta AS "respuestaPropuesta", respuesta_enviada AS "respuestaEnviada",
  status::text AS status, cw_account_id AS "cwAccountId", cw_conversation_id AS "cwConversationId",
  cw_message_id AS "cwMessageId", meli_connection_id AS "meliConnectionId",
  revisado_por AS "revisadoPor", revisado_en AS "revisadoEn",
  revision_pedida AS "revisionPedida",
  clasificacion, motivo,
  ARRAY(
    SELECT ra.alerta_id::text FROM respuesta_alerta ra
    WHERE ra.respuesta_id = respuesta_agente.id ORDER BY ra.creado_en, ra.alerta_id
  ) AS "alertaIds"`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface NuevoEnvio {
  questionId: string | null;
  publicacionId: string | null;
  respuestaPropuesta: string;
  cwAccountId: number;
  cwConversationId: number;
  cwMessageId: number;
  meliConnectionId: number | null;
  /** Lo que pidió el agente, antes de que `FORZAR_REVISION` lo pise. */
  revisionPedida: boolean;
}

/**
 * Un solo `INSERT ... ON CONFLICT ... WHERE status = 'pendiente'`: dos envíos
 * simultáneos de la misma pregunta no crean dos filas, y una ya resuelta no se
 * toca (no devuelve fila). `xmax = 0` distingue una insertada de una actualizada.
 *
 * La propuesta que reemplaza a una pendiente lleva alertas solo si las trajo
 * (`enviar_respuesta` las vincula después): se borran los links anteriores. En
 * una sentencia aparte, para ver los que se hayan confirmado mientras la
 * actualización esperaba el lock de la fila.
 */
export async function insertarOActualizarPendiente(e: NuevoEnvio): Promise<{ id: string; creada: boolean } | null> {
  const sql = await db();
  return sql.begin(async (tx) => {
    const [fila] = await tx<{ id: string; creada: boolean }[]>`
      INSERT INTO respuesta_agente (
        question_id, publicacion_id, respuesta_propuesta,
        cw_account_id, cw_conversation_id, cw_message_id, meli_connection_id, revision_pedida
      ) VALUES (
        ${e.questionId}, ${e.publicacionId}, ${e.respuestaPropuesta},
        ${e.cwAccountId}, ${e.cwConversationId}, ${e.cwMessageId}, ${e.meliConnectionId}, ${e.revisionPedida}
      )
      ON CONFLICT (question_id) DO UPDATE SET
        publicacion_id = EXCLUDED.publicacion_id,
        respuesta_propuesta = EXCLUDED.respuesta_propuesta,
        cw_account_id = EXCLUDED.cw_account_id,
        cw_conversation_id = EXCLUDED.cw_conversation_id,
        cw_message_id = EXCLUDED.cw_message_id,
        meli_connection_id = EXCLUDED.meli_connection_id,
        revision_pedida = EXCLUDED.revision_pedida,
        actualizado_en = now()
      WHERE respuesta_agente.status = 'pendiente'
      RETURNING id::text AS id, (xmax = 0) AS creada`;
    if (fila && !fila.creada) await tx`DELETE FROM respuesta_alerta WHERE respuesta_id = ${fila.id}`;
    return fila ?? null;
  }) as Promise<{ id: string; creada: boolean } | null>;
}

export async function filaPorId(id: string): Promise<FilaRevision | null> {
  if (!UUID.test(id)) return null;
  const sql = await db();
  const [fila] = await sql<FilaRevision[]>`SELECT ${sql.unsafe(COLUMNAS)} FROM respuesta_agente WHERE id = ${id}`;
  return fila ?? null;
}

export async function filaPorPregunta(questionId: string): Promise<FilaRevision | null> {
  const sql = await db();
  const [fila] = await sql<FilaRevision[]>`
    SELECT ${sql.unsafe(COLUMNAS)} FROM respuesta_agente WHERE question_id = ${questionId}`;
  return fila ?? null;
}

/** Pasa una `pendiente` a resuelta. null si ya no estaba pendiente (otra persona ganó). */
export async function tomarPendiente(
  id: string,
  cambio: { status: 'aprobado' | 'editado'; texto: string; revisadoPor: string; revisadoEn: Date },
): Promise<FilaRevision | null> {
  const sql = await db();
  const [fila] = await sql<FilaRevision[]>`
    UPDATE respuesta_agente SET
      status = ${cambio.status}, respuesta_enviada = ${cambio.texto},
      revisado_por = ${cambio.revisadoPor}, revisado_en = ${cambio.revisadoEn}
    WHERE id = ${id} AND status = 'pendiente'
    RETURNING ${sql.unsafe(COLUMNAS)}`;
  return fila ?? null;
}

/** Deshace `tomarPendiente`, solo si nadie la tocó después. */
export async function devolverAPendiente(id: string, status: 'aprobado' | 'editado', revisadoEn: Date) {
  const sql = await db();
  await sql`
    UPDATE respuesta_agente SET status = 'pendiente', respuesta_enviada = NULL, revisado_por = NULL, revisado_en = NULL
    WHERE id = ${id} AND status = ${status} AND revisado_en = ${revisadoEn}`;
}

export interface FiltrosRespuestas {
  statuses?: RevisionStatus[];
  questionIds?: string[];
  meliConnectionId?: number;
  limite?: number;
  /** Rango sobre `revisado_en` (inclusive). Las filas sin revisar quedan fuera. */
  desde?: Date;
  hasta?: Date;
  offset?: number;
  /** Orden por `revisado_en` (las más recientes primero) en vez de `creado_en`. */
  porRevision?: boolean;
}

/** De la más nueva a la más vieja. `total` cuenta todas las que coinciden, sin el límite. */
export async function listarRespuestas({
  statuses,
  questionIds,
  meliConnectionId,
  limite = 50,
  desde,
  hasta,
  offset = 0,
  porRevision = false,
}: FiltrosRespuestas) {
  const sql = await db();
  const condiciones = [
    statuses?.length ? sql`status::text IN ${sql(statuses)}` : null,
    questionIds?.length ? sql`question_id IN ${sql(questionIds)}` : null,
    meliConnectionId ? sql`meli_connection_id = ${meliConnectionId}` : null,
    desde ? sql`revisado_en >= ${desde}` : null,
    hasta ? sql`revisado_en <= ${hasta}` : null,
  ].filter((c) => c !== null);
  const where = condiciones.length
    ? sql`WHERE ${condiciones.reduce((acc, c) => sql`${acc} AND ${c}`)}`
    : sql``;

  const [[{ total }], filas] = await Promise.all([
    sql<{ total: number }[]>`SELECT count(*)::int AS total FROM respuesta_agente ${where}`,
    sql<FilaRevision[]>`
      SELECT ${sql.unsafe(COLUMNAS)} FROM respuesta_agente ${where}
      ORDER BY ${porRevision ? sql`revisado_en DESC, creado_en DESC` : sql`creado_en DESC`}, id DESC
      LIMIT ${limite} OFFSET ${offset}`,
  ]);
  return { total, filas };
}

export interface FiltrosBusqueda {
  /** Ya normalizada con `normalizar` (solo [a-z0-9], no vacía). */
  q: string;
  statuses: RevisionStatus[];
  revisor?: string;
  meliConnectionId?: number;
  /** Rango (inclusive) sobre `revisado_en`, o sobre `creado_en` si `porCreacion`. */
  desde?: Date;
  hasta?: Date;
  porCreacion?: boolean;
  limite?: number;
  offset?: number;
}

/**
 * Busca `q` en `respuesta_propuesta` y `respuesta_enviada`, normalizadas igual que `q`
 * (minúsculas, sin acentos, solo letras y números). `q` solo viaja como parámetro y
 * `strpos` no interpreta comodines. Más recientes revisadas primero.
 */
export async function buscarRespuestas({
  q,
  statuses,
  revisor,
  meliConnectionId,
  desde,
  hasta,
  porCreacion = false,
  limite = 20,
  offset = 0,
}: FiltrosBusqueda) {
  const sql = await db();
  const norm = (col: string) =>
    sql`regexp_replace(translate(lower(coalesce(${sql(col)}, '')), ${ACENTUADAS}, ${BASE}), '[^a-z0-9]', '', 'g')`;
  const fecha = sql(porCreacion ? 'creado_en' : 'revisado_en');
  const condiciones = [
    sql`status::text IN ${sql(statuses)}`,
    sql`(strpos(${norm('respuesta_propuesta')}, ${q}) > 0 OR strpos(${norm('respuesta_enviada')}, ${q}) > 0)`,
    revisor ? sql`lower(revisado_por) = lower(${revisor})` : null,
    meliConnectionId ? sql`meli_connection_id = ${meliConnectionId}` : null,
    desde ? sql`${fecha} >= ${desde}` : null,
    hasta ? sql`${fecha} <= ${hasta}` : null,
  ].filter((c) => c !== null);
  const where = sql`WHERE ${condiciones.reduce((acc, c) => sql`${acc} AND ${c}`)}`;

  const [[{ total }], filas] = await Promise.all([
    sql<{ total: number }[]>`SELECT count(*)::int AS total FROM respuesta_agente ${where}`,
    sql<FilaRevision[]>`
      SELECT ${sql.unsafe(COLUMNAS)} FROM respuesta_agente ${where}
      ORDER BY revisado_en DESC, creado_en DESC, id DESC
      LIMIT ${limite} OFFSET ${offset}`,
  ]);
  return { total, filas };
}

export interface Clasificada {
  clasificacion: Clasificacion;
  motivo: Motivo | null;
  confianza: number | null;
  /** 'reglas' o el id del modelo. */
  modelo: string;
}

/**
 * Guarda la clasificación solo si la fila sigue sin una (`clasificacion IS NULL`):
 * nunca se pisa. true si escribió.
 */
export async function guardarClasificacion(id: string, c: Clasificada): Promise<boolean> {
  const sql = await db();
  const filas = await sql`
    UPDATE respuesta_agente SET
      clasificacion = ${c.clasificacion}, motivo = ${c.motivo},
      clasificacion_confianza = ${c.confianza}, clasificacion_modelo = ${c.modelo},
      clasificado_en = now()
    WHERE id = ${id} AND clasificacion IS NULL AND status IN ('aprobado', 'editado')
    RETURNING id`;
  return filas.length > 0;
}

/** Cursor del barrido: la última fila ya vista (orden `revisado_en DESC, id DESC`). */
export interface CursorBarrido {
  revisadoEn: Date;
  id: string;
}

/** Revisadas (aprobado/editado) sin clasificar, de la más recientemente revisada a la más vieja. */
export async function filasSinClasificar(limite: number, despuesDe?: CursorBarrido): Promise<FilaRevision[]> {
  const sql = await db();
  return sql<FilaRevision[]>`
    SELECT ${sql.unsafe(COLUMNAS)} FROM respuesta_agente
    WHERE status IN ('aprobado', 'editado') AND clasificacion IS NULL AND revisado_en IS NOT NULL
      ${despuesDe ? sql`AND (revisado_en, id) < (${despuesDe.revisadoEn}, ${despuesDe.id}::uuid)` : sql``}
    ORDER BY revisado_en DESC, id DESC
    LIMIT ${limite}`;
}

// Distinta de la de las migraciones (727274).
const LOCK_BARRIDO = 727275;

/**
 * Corre `fn` solo si este proceso consigue el advisory lock del barrido (uno
 * solo barre a la vez entre réplicas). El lock es de sesión: se toma y se suelta
 * en la misma conexión reservada. null si otro proceso lo tiene.
 */
export async function conLockDeBarrido<T>(fn: () => Promise<T>): Promise<T | null> {
  const sql = await db();
  const conexion = await sql.reserve();
  try {
    const [{ ok }] = await conexion<{ ok: boolean }[]>`SELECT pg_try_advisory_lock(${LOCK_BARRIDO}) AS ok`;
    if (!ok) return null;
    try {
      return await fn();
    } finally {
      await conexion`SELECT pg_advisory_unlock(${LOCK_BARRIDO})`;
    }
  } finally {
    conexion.release();
  }
}
