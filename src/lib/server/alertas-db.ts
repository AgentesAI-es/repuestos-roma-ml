/**
 * Las consultas de `alerta` (migración 0004), sin reglas: las reglas viven en
 * `alertas.ts`.
 *
 * Una sola pendiente por (tipo, clave): el índice único parcial
 * `alerta_pendiente_unica` hace que diez preguntas con la misma clave
 * actualicen una alerta (sumando `ocurrencias`) en vez de crear diez. Sin clave
 * cada una se guarda aparte. Una vez resuelta o descartada, la próxima crea otra
 * pendiente. Las respuestas que la trajeron quedan en `respuesta_alerta`.
 */
import { db } from './db';
import type { StatusAlerta } from '../alertas';

export interface FilaAlerta {
  id: string;
  creadoEn: Date;
  actualizadoEn: Date | null;
  tipo: string;
  titulo: string;
  clave: string | null;
  status: StatusAlerta;
  urgente: boolean;
  publicacionId: string | null;
  /** La última pregunta que la disparó. */
  questionId: string | null;
  meliConnectionId: number | null;
  /** Lo que mandó la API (para `precio`: `DetallePrecio`). */
  detalle: Record<string, unknown>;
  ocurrencias: number;
  resueltoPor: string | null;
  resueltoEn: Date | null;
}

const COLUMNAS = `
  id::text AS id, creado_en AS "creadoEn", actualizado_en AS "actualizadoEn",
  tipo, titulo, clave, status::text AS status, urgente, publicacion_id AS "publicacionId",
  question_id AS "questionId", meli_connection_id AS "meliConnectionId",
  detalle, ocurrencias, resuelto_por AS "resueltoPor", resuelto_en AS "resueltoEn"`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface NuevaAlerta {
  tipo: string;
  titulo: string;
  /** null = sin clave: siempre crea (NULL no choca en el índice). */
  clave: string | null;
  publicacionId: string | null;
  questionId: string | null;
  meliConnectionId: number | null;
  urgente: boolean;
  detalle: Record<string, unknown>;
  /** La respuesta que la trajo: se vincula (`respuesta_alerta`) solo si sigue pendiente. */
  respuestaId: string | null;
  /**
   * La nota de Chatwoot de ese envío: se vincula solo si la pendiente sigue siendo
   * la de este envío (otro reenvío en el medio la reemplazó y borró sus links).
   */
  cwMessageId: number | null;
}

/**
 * Crea o actualiza la pendiente de (tipo, clave) y vincula la respuesta, en una
 * transacción. `xmax = 0` distingue una insertada de una actualizada.
 */
export async function guardarAlerta(a: NuevaAlerta): Promise<{ id: string; creada: boolean }> {
  const sql = await db();
  return sql.begin(async (tx) => {
    // Se corre después de mandar la nota: no puede quedarse esperando un lock
    // más que la respuesta de la tool (el agente reintentaría y la duplicaría).
    await tx`SET LOCAL lock_timeout = '2s'`;
    await tx`SET LOCAL statement_timeout = '4s'`;
    const [fila] = await tx<{ id: string; creada: boolean }[]>`
      INSERT INTO alerta (tipo, titulo, clave, publicacion_id, question_id, meli_connection_id, urgente, detalle)
      VALUES (${a.tipo}, ${a.titulo}, ${a.clave}, ${a.publicacionId}, ${a.questionId}, ${a.meliConnectionId}, ${a.urgente}, ${tx.json(a.detalle as never)})
      ON CONFLICT (tipo, clave, coalesce(meli_connection_id, 0)) WHERE status = 'pendiente' DO UPDATE SET
        titulo = EXCLUDED.titulo,
        publicacion_id = EXCLUDED.publicacion_id,
        question_id = EXCLUDED.question_id,
        meli_connection_id = EXCLUDED.meli_connection_id,
        urgente = EXCLUDED.urgente,
        detalle = EXCLUDED.detalle,
        ocurrencias = alerta.ocurrencias + 1,
        actualizado_en = now()
      RETURNING id::text AS id, (xmax = 0) AS creada`;
    if (a.respuestaId && a.cwMessageId) {
      // En un savepoint: si el link falla (p. ej. el lock_timeout porque alguien
      // está tocando la respuesta), la alerta se guarda igual, sin link.
      // FOR SHARE: ante un reenvío o una aprobación en curso, espera y vuelve a
      // evaluar el WHERE sobre la fila nueva.
      try {
        await tx.savepoint(
          (sp) => sp`
            INSERT INTO respuesta_alerta (respuesta_id, alerta_id)
            SELECT id, ${fila!.id}::uuid FROM respuesta_agente
            WHERE id = ${a.respuestaId} AND status = 'pendiente' AND cw_message_id = ${a.cwMessageId}
            FOR SHARE
            ON CONFLICT DO NOTHING`,
        );
      } catch (err) {
        console.error(`alerta ${fila!.id}: guardada, pero no se pudo vincular a la respuesta ${a.respuestaId}`, err);
      }
    }
    return fila!;
  }) as Promise<{ id: string; creada: boolean }>;
}

export async function alertaPorId(id: string): Promise<FilaAlerta | null> {
  if (!UUID.test(id)) return null;
  const sql = await db();
  const [fila] = await sql<FilaAlerta[]>`SELECT ${sql.unsafe(COLUMNAS)} FROM alerta WHERE id = ${id}`;
  return fila ?? null;
}

export async function alertasPorIds(ids: string[]): Promise<FilaAlerta[]> {
  // Postgres devuelve los uuid en minúsculas: se comparan igual que en alertaPorId.
  const validos = ids.filter((id) => UUID.test(id)).map((id) => id.toLowerCase());
  if (!validos.length) return [];
  const sql = await db();
  return sql<FilaAlerta[]>`SELECT ${sql.unsafe(COLUMNAS)} FROM alerta WHERE id::text IN ${sql(validos)}`;
}

/** Pasa una `pendiente` a resuelta o descartada. null si ya no estaba pendiente (otra persona ganó). */
export async function cerrarPendiente(
  id: string,
  cambio: { status: 'resuelta' | 'descartada'; resueltoPor: string },
): Promise<FilaAlerta | null> {
  if (!UUID.test(id)) return null;
  const sql = await db();
  const [fila] = await sql<FilaAlerta[]>`
    UPDATE alerta SET status = ${cambio.status}, resuelto_por = ${cambio.resueltoPor}, resuelto_en = now()
    WHERE id = ${id} AND status = 'pendiente'
    RETURNING ${sql.unsafe(COLUMNAS)}`;
  return fila ?? null;
}

export interface FiltrosAlertas {
  statuses?: StatusAlerta[];
  meliConnectionId?: number;
  limite?: number;
  offset?: number;
}

/**
 * Las urgentes primero; después la última actividad (actualizada o creada) más
 * reciente. `total` cuenta todas las que coinciden, sin el límite.
 */
export async function listarAlertas({ statuses, meliConnectionId, limite = 50, offset = 0 }: FiltrosAlertas) {
  const sql = await db();
  const condiciones = [
    statuses?.length ? sql`status::text IN ${sql(statuses)}` : null,
    meliConnectionId ? sql`meli_connection_id = ${meliConnectionId}` : null,
  ].filter((c) => c !== null);
  const where = condiciones.length ? sql`WHERE ${condiciones.reduce((acc, c) => sql`${acc} AND ${c}`)}` : sql``;

  const [[{ total }], filas] = await Promise.all([
    sql<{ total: number }[]>`SELECT count(*)::int AS total FROM alerta ${where}`,
    sql<FilaAlerta[]>`
      SELECT ${sql.unsafe(COLUMNAS)} FROM alerta ${where}
      ORDER BY urgente DESC, coalesce(actualizado_en, creado_en) DESC, id DESC
      LIMIT ${limite} OFFSET ${offset}`,
  ]);
  return { total, filas };
}

/** Pendientes de una cuenta (o de todas). */
export async function contarPendientes(meliConnectionId?: number): Promise<number> {
  const sql = await db();
  const [{ n }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM alerta
    WHERE status = 'pendiente' ${meliConnectionId ? sql`AND meli_connection_id = ${meliConnectionId}` : sql``}`;
  return n;
}
