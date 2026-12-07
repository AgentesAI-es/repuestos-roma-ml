import { agentStatusOf, type AgentResponseMap } from './agent-responses';
import type { AgentStatus, Question } from './types';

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
