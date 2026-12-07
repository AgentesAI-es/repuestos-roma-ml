import { agentStatusOf, type AgentResponseMap } from './agent-responses';
import type { AgentResponse, AgentStatus, Question } from './types';

export interface ItemHistorial {
  question: Question;
  estado: AgentStatus;
  /** Se puede abrir para revisar o responder: ML la tiene sin responder. */
  accionable: boolean;
}

/** Marca cada pregunta del historial con su estado y si se puede abrir para resolverla. */
export function marcarHistorial(history: Question[], agentMap: AgentResponseMap): ItemHistorial[] {
  return history.map((question) => {
    const estado = agentStatusOf(agentMap, question);
    // Solo las que ML sigue aceptando: cerradas, eliminadas o bloqueadas no se pueden responder.
    return { question, estado, accionable: question.status === 'UNANSWERED' && estado !== 'respondida' };
  });
}

export interface ItemConversacion extends ItemHistorial {
  /** Fila del agente para esta pregunta, si existe. */
  agent?: AgentResponse;
}

const instante = (iso: string | null | undefined) => {
  const t = iso ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
};

/**
 * La conversación del comprador en la publicación: su historial más la pregunta
 * del detalle (sin repetirla; gana la del detalle), de la más vieja a la más nueva.
 * `history` null (no se pudo cargar) deja solo la actual.
 */
export function conversacion(actual: Question, history: Question[] | null, agentMap: AgentResponseMap): ItemConversacion[] {
  const porId = new Map<number, Question>();
  for (const h of history ?? []) porId.set(h.id, h);
  porId.set(actual.id, actual);
  const ordenadas = [...porId.values()].sort((a, b) => instante(a.date_created) - instante(b.date_created) || a.id - b.id);
  return marcarHistorial(ordenadas, agentMap).map((item) => ({ ...item, agent: agentMap.get(item.question.id) }));
}
