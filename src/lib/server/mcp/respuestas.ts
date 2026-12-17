import { dayToIso } from '../../format';
import { getQuestionCacheada } from '../ml-cache';
import type { Clasificacion, Motivo } from '../../clasificacion';
import type { RevisionStatus } from '../../types';
import { buscarRespuestas, listarRespuestas, type FilaRevision } from '../revision-db';
import { fragmento, normalizar } from './busqueda';

/** Lo único que el MCP expone: lo que una persona revisó. Nunca `pendiente`. */
const REVISADAS: RevisionStatus[] = ['aprobado', 'editado'];

export interface RespuestaRevisada {
  question_id: string | null;
  estado: RevisionStatus;
  pregunta: { texto: string | null; fecha: string | null } | null;
  publicacion: { id: string | null; titulo: string | null } | null;
  respuesta_agente: string;
  respuesta_final: string | null;
  editada: boolean;
  revisado_por: string | null;
  revisado_en: string | null;
  meli_connection_id: number | null;
  /** Qué hizo quien revisó: aprobada, forma, retoque_menor, complemento o contenido. null = sin clasificar. */
  clasificacion: Clasificacion | null;
  /** Motivo del ajuste de contenido (solo complemento/contenido clasificados por el modelo). */
  motivo: Motivo | null;
}

export interface FiltroRevisadas {
  estado?: 'aprobado' | 'editado' | 'todas';
  desde?: string;
  hasta?: string;
  connectionId?: number;
  limite?: number;
  offset?: number;
}

/** Suma el texto de la pregunta y el título de la publicación; si ML falla, esos campos van en null. */
async function enriquecer(filas: FilaRevision[]): Promise<RespuestaRevisada[]> {
  const detalles = await Promise.allSettled(
    filas.map((f) =>
      f.questionId && f.meliConnectionId != null
        ? getQuestionCacheada(f.questionId, f.meliConnectionId)
        : Promise.reject(new Error('sin pregunta o conexión')),
    ),
  );
  return filas.map((f, i) => {
    const d = detalles[i]!;
    const ok = d.status === 'fulfilled' ? d.value : null;
    return {
      question_id: f.questionId,
      estado: f.status,
      pregunta: ok ? { texto: ok.question?.text ?? null, fecha: ok.question?.date_created ?? null } : null,
      publicacion: ok
        ? { id: ok.publication?.item_id ?? f.publicacionId, titulo: ok.publication?.title ?? null }
        : null,
      respuesta_agente: f.respuestaPropuesta,
      respuesta_final: f.respuestaEnviada,
      editada: f.status === 'editado',
      revisado_por: f.revisadoPor,
      revisado_en: f.revisadoEn?.toISOString() ?? null,
      meli_connection_id: f.meliConnectionId,
      clasificacion: f.clasificacion ?? null,
      motivo: f.motivo ?? null,
    };
  });
}

export async function listarRevisadas(filtro: FiltroRevisadas) {
  const { estado = 'todas', desde, hasta, connectionId, limite = 20, offset = 0 } = filtro;
  const desdeIso = dayToIso(desde ?? null);
  const hastaIso = dayToIso(hasta ?? null, true);
  const { total, filas } = await listarRespuestas({
    statuses: estado === 'todas' ? REVISADAS : [estado],
    meliConnectionId: connectionId,
    desde: desdeIso ? new Date(desdeIso) : undefined,
    hasta: hastaIso ? new Date(hastaIso) : undefined,
    limite,
    offset,
    porRevision: true,
  });
  return { total, offset, items: await enriquecer(filas) };
}

export async function obtenerRevisada(questionId: string): Promise<RespuestaRevisada | null> {
  const { filas } = await listarRespuestas({
    questionIds: [questionId],
    statuses: REVISADAS,
    limite: 1,
    porRevision: true,
  });
  if (!filas.length) return null;
  return (await enriquecer(filas))[0]!;
}

export interface FiltroBusqueda extends FiltroRevisadas {
  q: string;
  revisor?: string;
  /** Qué fecha filtran desde/hasta: la de revisión (default) o la de propuesta del agente. */
  fechaPor?: 'revision' | 'propuesta';
}

/** Error de entrada del usuario (no de infraestructura): el MCP lo devuelve como error de tool. */
export class BusquedaInvalida extends Error {}

/** Salida liviana: sin ML, con un fragmento del texto original donde está el término. */
export async function buscarRevisadas(filtro: FiltroBusqueda) {
  const { estado = 'todas', desde, hasta, connectionId, limite = 20, offset = 0, revisor, fechaPor = 'revision' } = filtro;
  const q = normalizar(filtro.q);
  if (!q) throw new BusquedaInvalida('q debe tener al menos una letra o número (se ignoran espacios, guiones y signos)');
  const desdeIso = dayToIso(desde ?? null);
  const hastaIso = dayToIso(hasta ?? null, true);
  const { total, filas } = await buscarRespuestas({
    q,
    statuses: estado === 'todas' ? REVISADAS : [estado],
    revisor: revisor || undefined,
    meliConnectionId: connectionId,
    desde: desdeIso ? new Date(desdeIso) : undefined,
    hasta: hastaIso ? new Date(hastaIso) : undefined,
    porCreacion: fechaPor === 'propuesta',
    limite,
    offset,
  });
  const items = filas.map((f) => ({
    question_id: f.questionId,
    estado: f.status,
    creado_en: f.creadoEn.toISOString(),
    revisado_en: f.revisadoEn?.toISOString() ?? null,
    revisado_por: f.revisadoPor,
    meli_connection_id: f.meliConnectionId,
    clasificacion: f.clasificacion ?? null,
    motivo: f.motivo ?? null,
    fragmentos: {
      respuesta_agente: fragmento(f.respuestaPropuesta, q),
      respuesta_final: fragmento(f.respuestaEnviada, q),
    },
  }));
  return { total, offset, items };
}
