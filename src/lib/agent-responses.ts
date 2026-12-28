/**
 * Respuestas del agente (human in the loop) para las vistas, desde la tabla
 * `respuesta_agente` de la base propia (`server/revision-db.ts`).
 *
 * La tabla solo tiene lo que el agente mandó pidiendo revisión. Lo que
 * respondió sin revisión no está: mientras las respuestas sean notas privadas
 * (fase de desarrollo), esas preguntas se ven como "sin responder".
 *
 * Sin DATABASE_URL no hay datos del agente: el panel muestra solo lo de ML.
 */
import { dbConfigurada } from './server/db';
import { getQuestionCacheada } from './server/ml-cache';
import { listarRespuestas, type FilaRevision } from './server/revision-db';
import type { AgentResponse, AgentStatus, Question } from './types';

/** La fila vigente de cada pregunta (la más reciente), por ID de pregunta. */
export type AgentResponseMap = Map<number, AgentResponse>;

export const AGENT_STATUSES: AgentStatus[] = ['pendiente', 'respondida', 'sin_responder'];

export const AGENT_STATUS_META: Record<AgentStatus, { label: string; hint: string }> = {
  pendiente: { label: 'Para revisar', hint: 'El agente propuso una respuesta y espera una decisión' },
  respondida: { label: 'Respondida', hint: 'Respuesta aprobada o editada, o ya respondida en Mercado Libre' },
  sin_responder: { label: 'Sin responder', hint: 'Nadie la respondió todavía' },
};

export const REVISION_LABEL: Record<AgentResponse['status'], string> = {
  pendiente: 'pendiente de revisión',
  aprobado: 'aprobada',
  editado: 'editada',
};

export function isAgentStatus(value: string | null | undefined): value is AgentStatus {
  return !!value && (AGENT_STATUSES as string[]).includes(value);
}

/**
 * Respondida si ML ya la marca respondida (alguien contestó directo en ML: la
 * propuesta pendiente del agente ya no sirve) o si se aprobó o editó; pendiente
 * si la fila está pendiente; el resto, sin responder.
 */
export function agentStatusOf(map: AgentResponseMap, question: Pick<Question, 'id' | 'status'>): AgentStatus {
  const response = map.get(question.id);
  if (question.status === 'ANSWERED' || response?.status === 'aprobado' || response?.status === 'editado') return 'respondida';
  if (response?.status === 'pendiente') return 'pendiente';
  return 'sin_responder';
}

/**
 * Las pestañas de la bandeja. "Sin responder" junta lo que nadie respondió y
 * lo que el agente propuso y espera revisión (antes "Para revisar").
 */
export type Tab = 'sin_responder' | 'aprobadas' | 'editadas' | 'todas';

const TABS_VALIDAS: Tab[] = ['sin_responder', 'aprobadas', 'editadas', 'todas'];

/**
 * La pestaña pedida en la URL. Los links viejos siguen andando: `pendiente`
 * ("Para revisar") abre "Sin responder" y `respondida` ("Respondidas", que se sacó) abre "Todas".
 */
export function tabDeParametro(valor: string | null | undefined): Tab | null {
  if (valor === 'pendiente') return 'sin_responder';
  if (valor === 'respondida') return 'todas';
  return (TABS_VALIDAS as (string | null | undefined)[]).includes(valor) ? (valor as Tab) : null;
}

/** Si una pregunta va en esa pestaña, según ML y la fila del agente. */
export function enPestana(tab: Tab, map: AgentResponseMap, question: Pick<Question, 'id' | 'status'>): boolean {
  if (tab === 'todas') return true;
  // Aprobadas: tal cual las propuso el agente. Editadas: corregidas por una persona antes de enviar.
  if (tab === 'aprobadas') return map.get(question.id)?.status === 'aprobado';
  if (tab === 'editadas') return map.get(question.id)?.status === 'editado';
  const estado = agentStatusOf(map, question);
  // Sin responder es lo que ML tiene sin responder, aunque se haya aprobado en el panel en modo
  // privado (no se publicó): así la lista coincide con el número de la cuenta, que sale de ML.
  return question.status === 'UNANSWERED' || estado !== 'respondida';
}

/**
 * La hora de la última respuesta de una pregunta, para "Respondidas": la publicada
 * en ML; si no hay, cuándo se aprobó o editó en el panel; si tampoco, la de la pregunta.
 */
export function horaUltimaRespuesta(
  question: Pick<Question, 'date_created' | 'answer'>,
  agent: Pick<AgentResponse, 'status' | 'revisadoEn'> | undefined,
): string | null {
  return question.answer?.date_created ?? (agent && agent.status !== 'pendiente' ? agent.revisadoEn : null) ?? question.date_created;
}

/** Milisegundos de una fecha ISO; NaN si no hay o no se entiende. */
const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : Number.NaN);

/**
 * Filtra por desde/hasta y ordena por `date_created`. Compara instantes y no
 * texto: ML manda las fechas con su offset (`-04:00`) y los filtros vienen en
 * UTC (`Z`), así que el orden de los strings no es el de las fechas. Las que no
 * tienen fecha van al final. `sinRespondidas` deja solo las que ML tiene sin
 * responder (`UNANSWERED`): saca las respondidas y las de otros estados (cerrada,
 * eliminada, en revisión), que la pestaña "Sin responder" tampoco lista.
 */
export function ordenarParaRevisar<T extends Pick<Question, 'date_created' | 'status'>>(
  questions: T[],
  { sort, desde, hasta, sinRespondidas = false }: { sort: 'asc' | 'desc'; desde?: string; hasta?: string; sinRespondidas?: boolean },
): T[] {
  const min = ms(desde);
  const max = ms(hasta);
  return questions
    .filter((q) => !sinRespondidas || q.status === 'UNANSWERED')
    .filter((q) => {
      const t = ms(q.date_created);
      if (Number.isNaN(t)) return !desde && !hasta;
      return !(t < min) && !(t > max);
    })
    .sort((a, b) => {
      const ta = ms(a.date_created);
      const tb = ms(b.date_created);
      if (Number.isNaN(ta) || Number.isNaN(tb)) return Number.isNaN(ta) ? (Number.isNaN(tb) ? 0 : 1) : -1;
      return (ta - tb) * (sort === 'asc' ? 1 : -1);
    });
}

export function agentSource(): 'db' | 'none' {
  return dbConfigurada() ? 'db' : 'none';
}

/** Las fechas, como texto: es lo que muestran las vistas. */
export const serializar = (f: FilaRevision): AgentResponse => ({
  id: f.id,
  creadoEn: f.creadoEn.toISOString(),
  questionId: f.questionId,
  publicacionId: f.publicacionId,
  meliConnectionId: f.meliConnectionId,
  respuestaPropuesta: f.respuestaPropuesta,
  respuestaEnviada: f.respuestaEnviada,
  status: f.status,
  revisadoPor: f.revisadoPor,
  revisadoEn: f.revisadoEn?.toISOString() ?? null,
  alertaIds: f.alertaIds ?? [],
});

export async function getAgentResponses(questionIds: number[]): Promise<AgentResponseMap> {
  if (questionIds.length === 0 || agentSource() === 'none') return new Map();
  try {
    const { filas } = await listarRespuestas({ questionIds: questionIds.map(String), limite: questionIds.length });
    // Una fila por pregunta (question_id es único).
    return new Map(filas.map((f) => [Number(f.questionId), serializar(f)]));
  } catch (err) {
    // La vista de preguntas no debe caerse si la base falla.
    console.error('[agent-responses]', err);
    return new Map();
  }
}

/**
 * Las filas pendientes de una cuenta cuya pregunta ML sigue teniendo sin responder
 * (`UNANSWERED`; las de otros estados no se listan en "Sin responder"): las que
 * cuenta `countPending` sin rango (si ML falla para una, se incluye). `null` sin base.
 * El gráfico de estadísticas las usa por su `creadoEn`. Tira si la base falla.
 */
export async function pendingRows(connectionId: number, opciones?: { forzar?: boolean }): Promise<AgentResponse[] | null> {
  if (agentSource() === 'none') return null;
  const filas = await listByStatus(connectionId, ['pendiente']);
  const estados = await Promise.allSettled(filas.map((f) => getQuestionCacheada(f.questionId!, connectionId, opciones)));
  return filas.filter((_, i) => {
    const e = estados[i];
    return e.status === 'rejected' || e.value.question.status === 'UNANSWERED';
  });
}

/**
 * Cuántas respuestas pendientes de revisión tiene una cuenta de ML, solo de
 * preguntas que ML sigue teniendo sin responder: no cuenta las respondidas
 * (alguien contestó directo en ML) ni las de otros estados (cerrada, eliminada,
 * en revisión), que la pestaña no lista. Es lo que muestra "Para revisar". Con `desde`/`hasta` (ISO) cuenta
 * solo las preguntas cuya fecha cae en ese rango (como la lista); si no se
 * conoce la fecha de una (ML falló) no se la puede ubicar y queda afuera.
 * Sin rango, cuenta todas.
 * Mira el detalle de cada una en el caché de ML (el mismo que usa la pestaña);
 * si ML falla para una, se cuenta igual. `null` si no hay base (la UI muestra
 * "—", no un cero falso). Tira si la base falla.
 */
export async function countPending(
  connectionId: number,
  opciones?: { forzar?: boolean; desde?: string; hasta?: string },
): Promise<number | null> {
  if (agentSource() === 'none') return null;
  const { desde, hasta } = opciones ?? {};
  if (!desde && !hasta) return (await pendingRows(connectionId, opciones))?.length ?? null;
  const filas = await listByStatus(connectionId, ['pendiente']);
  const estados = await Promise.allSettled(
    filas.map((f) => getQuestionCacheada(f.questionId!, connectionId, opciones)),
  );
  return ordenarParaRevisar(
    estados.flatMap((e) => (e.status === 'fulfilled' ? [e.value.question] : [])),
    { sort: 'desc', desde, hasta, sinRespondidas: true },
  ).length;
}

/**
 * Las filas de una cuenta con alguno de esos estados, una por pregunta. Es lo
 * que arma las pestañas "Para revisar" (`pendiente`) y "Aprobadas" (`aprobado`
 * y `editado`): salen de la tabla y no de una página de ML, así se ven todas
 * aunque ML las tenga en cualquier estado. Hasta 200 (cada una pide su detalle a ML).
 */
export async function listByStatus(connectionId: number, statuses: AgentResponse['status'][]): Promise<AgentResponse[]> {
  const { filas } = await listarRespuestas({ statuses, meliConnectionId: connectionId, limite: 200 });
  return filas.filter((f) => f.questionId).map(serializar);
}
