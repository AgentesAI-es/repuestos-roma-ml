import { describe, expect, it } from 'vitest';
import type { AgentResponseMap } from './agent-responses';
import { marcarHistorial } from './historial';
import type { AgentResponse, Question } from './types';

const pregunta = (id: number, status = 'UNANSWERED') => ({ id, status, text: `p${id}` }) as unknown as Question;
const fila = (id: number, status: AgentResponse['status']) => ({ id, questionId: String(id), status }) as unknown as AgentResponse;

describe('marcarHistorial', () => {
  it('sin respuesta ni propuesta es accionable "sin_responder"', () => {
    const [h] = marcarHistorial([pregunta(1)], new Map());
    expect(h).toMatchObject({ estado: 'sin_responder', accionable: true });
    expect(h.question.id).toBe(1);
  });

  it('con propuesta pendiente es accionable "pendiente"', () => {
    const map: AgentResponseMap = new Map([[2, fila(2, 'pendiente')]]);
    expect(marcarHistorial([pregunta(2)], map)[0]).toMatchObject({ estado: 'pendiente', accionable: true });
  });

  it('respondida en ML no es accionable, aunque tenga propuesta pendiente', () => {
    const map: AgentResponseMap = new Map([[3, fila(3, 'pendiente')]]);
    expect(marcarHistorial([pregunta(3, 'ANSWERED')], map)[0]).toMatchObject({ estado: 'respondida', accionable: false });
  });

  it('aprobada o editada no es accionable', () => {
    const map: AgentResponseMap = new Map([[4, fila(4, 'aprobado')], [5, fila(5, 'editado')]]);
    const r = marcarHistorial([pregunta(4), pregunta(5)], map);
    expect(r.map((x) => x.accionable)).toEqual([false, false]);
  });

  it('conserva el orden', () => {
    expect(marcarHistorial([pregunta(9), pregunta(7)], new Map()).map((x) => x.question.id)).toEqual([9, 7]);
  });
  it('cerrada, eliminada o bloqueada en ML no es accionable: ML ya no acepta respuesta', () => {
    const r = marcarHistorial([pregunta(6, 'CLOSED_UNANSWERED'), pregunta(7, 'DELETED'), pregunta(8, 'BANNED')], new Map());
    expect(r.map((h) => h.accionable)).toEqual([false, false, false]);
  });
});
