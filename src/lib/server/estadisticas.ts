/**
 * Las consultas de la página de estadísticas sobre `respuesta_agente`: solo las
 * filas `aprobado` y `editado` de una o varias cuentas, por `revisado_en`. Las respuestas
 * que se dieron directo en ML no pasan por esta tabla y no cuentan.
 */
import { db } from './db';
import type { RevisionesDia } from '../estadisticas';

export interface EstadisticasRevision {
  /** Solo los días con revisiones, en orden; `completarDias` rellena el resto. */
  dias: RevisionesDia[];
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
    sql<RevisionesDia[]>`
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
