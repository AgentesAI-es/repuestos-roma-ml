/**
 * Las consultas de la página de estadísticas sobre `respuesta_agente`: solo las
 * filas `aprobado` y `editado` de una o varias cuentas, por `revisado_en`. Las respuestas
 * que se dieron directo en ML no pasan por esta tabla y no cuentan.
 */
import { db } from './db';
import type { DiaRevisado, FilaResultado, MarcaDia } from '../estadisticas';

export interface EstadisticasRevision {
  /** Solo los días con revisiones, en orden; `completarDias` rellena el resto. */
  dias: DiaRevisado[];
  /** Desde que el agente propuso (`creado_en`) hasta que una persona aprobó o editó. null sin revisiones. */
  tiempoPromedioMs: number | null;
  tiempoMedianoMs: number | null;
}

export async function estadisticasDeRevision(
  meliConnectionIds: number[],
  { desde, hasta }: { desde?: Date; hasta?: Date },
): Promise<EstadisticasRevision> {
  if (meliConnectionIds.length === 0) return { dias: [], tiempoPromedioMs: null, tiempoMedianoMs: null };
  const sql = await db();
  const where = sql`
    WHERE meli_connection_id IN ${sql(meliConnectionIds)}
      AND status IN ('aprobado', 'editado')
      AND revisado_en IS NOT NULL
      ${desde ? sql`AND revisado_en >= ${desde}` : sql``}
      ${hasta ? sql`AND revisado_en <= ${hasta}` : sql``}`;
  // El día en hora AR (UTC-3 fijo, como `dayToIso`): una revisión de las 22 h no cae al día siguiente.
  const [dias, [tiempos]] = await Promise.all([
    sql<DiaRevisado[]>`
      SELECT to_char(revisado_en AT TIME ZONE 'UTC' - interval '3 hours', 'YYYY-MM-DD') AS dia,
        count(*) FILTER (WHERE status = 'aprobado')::int AS aprobadas,
        count(*) FILTER (WHERE status = 'editado')::int AS editadas
      FROM respuesta_agente ${where}
      GROUP BY 1 ORDER BY 1`,
    sql<{ promedio: number | null; mediana: number | null }[]>`
      SELECT
        (avg(extract(epoch FROM revisado_en - creado_en)) * 1000)::float8 AS promedio,
        (percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM revisado_en - creado_en)) * 1000)::float8 AS mediana
      FROM respuesta_agente ${where}`,
  ]);
  // Con varias cuentas, promedio y mediana salen de todas las filas juntas, no de promediar por cuenta.
  return { dias, tiempoPromedioMs: tiempos.promedio, tiempoMedianoMs: tiempos.mediana };
}

/**
 * Cuántas de las revisadas el agente marcó como lista para publicar
 * (`revision_pedida = false`) y cuántas para revisar (`true`), sobre las mismas
 * filas y el mismo rango que `estadisticasDeRevision`. Las de antes de la
 * migración 0002 (null) no cuentan.
 */
export async function marcaDelAgente(
  meliConnectionIds: number[],
  { desde, hasta }: { desde?: Date; hasta?: Date },
): Promise<{ lista: number; aRevisar: number }> {
  if (meliConnectionIds.length === 0) return { lista: 0, aRevisar: 0 };
  const sql = await db();
  const [fila] = await sql<{ lista: number; aRevisar: number }[]>`
    SELECT
      count(*) FILTER (WHERE revision_pedida = false)::int AS lista,
      count(*) FILTER (WHERE revision_pedida = true)::int AS "aRevisar"
    FROM respuesta_agente
    WHERE meli_connection_id IN ${sql(meliConnectionIds)}
      AND status IN ('aprobado', 'editado')
      AND revisado_en IS NOT NULL
      ${desde ? sql`AND revisado_en >= ${desde}` : sql``}
      ${hasta ? sql`AND revisado_en <= ${hasta}` : sql``}`;
  return fila;
}

/**
 * La marca del agente por día de revisión (hora AR, como `estadisticasDeRevision`):
 * lista (`revision_pedida = false`), a revisar (`true`) y sin marca (null, las de
 * antes de la marca que no entraron en el backfill). Mismas filas, cuentas y rango;
 * solo los días con revisadas, en orden.
 */
export async function marcaPorDia(
  meliConnectionIds: number[],
  { desde, hasta }: { desde?: Date; hasta?: Date },
): Promise<MarcaDia[]> {
  if (meliConnectionIds.length === 0) return [];
  const sql = await db();
  return sql<MarcaDia[]>`
    SELECT to_char(revisado_en AT TIME ZONE 'UTC' - interval '3 hours', 'YYYY-MM-DD') AS dia,
      count(*) FILTER (WHERE revision_pedida = false)::int AS lista,
      count(*) FILTER (WHERE revision_pedida = true)::int AS "aRevisar",
      count(*) FILTER (WHERE revision_pedida IS NULL)::int AS "sinMarca"
    FROM respuesta_agente
    WHERE meli_connection_id IN ${sql(meliConnectionIds)}
      AND status IN ('aprobado', 'editado')
      AND revisado_en IS NOT NULL
      ${desde ? sql`AND revisado_en >= ${desde}` : sql``}
      ${hasta ? sql`AND revisado_en <= ${hasta}` : sql``}
    GROUP BY 1 ORDER BY 1`;
}

/**
 * Las revisadas del rango agrupadas por semana (lunes, hora AR), clasificación, motivo y
 * marca del agente: un solo agregado, mismas filas, cuentas y rango que
 * `estadisticasDeRevision`. `clasificacion` null = sin clasificar. El armado de %,
 * semanas vacías y veredicto está en `lib/estadisticas.ts`.
 */
export async function filasDeResultado(
  meliConnectionIds: number[],
  { desde, hasta }: { desde?: Date; hasta?: Date },
): Promise<FilaResultado[]> {
  if (meliConnectionIds.length === 0) return [];
  const sql = await db();
  // date_trunc('week') arranca en lunes; sobre la hora AR (UTC-3 fijo), así el domingo 23:30 AR
  // es de la semana que termina y el lunes 00:30 AR de la que empieza.
  return sql<FilaResultado[]>`
    SELECT to_char(date_trunc('week', revisado_en AT TIME ZONE 'UTC' - interval '3 hours'), 'YYYY-MM-DD') AS semana,
      clasificacion, motivo, revision_pedida AS "revisionPedida", count(*)::int AS n
    FROM respuesta_agente
    WHERE meli_connection_id IN ${sql(meliConnectionIds)}
      AND status IN ('aprobado', 'editado')
      AND revisado_en IS NOT NULL
      ${desde ? sql`AND revisado_en >= ${desde}` : sql``}
      ${hasta ? sql`AND revisado_en <= ${hasta}` : sql``}
    GROUP BY 1, 2, 3, 4 ORDER BY 1`;
}
