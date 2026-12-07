import { describe, expect, it } from 'vitest';
import type { AgentResponseMap } from './agent-responses';
import { conversacion, marcarHistorial } from './historial';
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

const fecha = (id: number, date: string, status = 'UNANSWERED') =>
  ({ id, status, text: `p${id}`, date_created: date }) as unknown as Question;

describe('conversacion', () => {
  it('ordena por fecha ascendente incluyendo la actual', () => {
    const actual = fecha(2, '2026-09-14T11:00:00.000-04:00');
    const hist = [fecha(3, '2026-09-14T12:00:00.000-04:00'), fecha(1, '2026-09-14T10:00:00.000-04:00')];
    expect(conversacion(actual, hist, new Map()).map((x) => x.question.id)).toEqual([1, 2, 3]);
  });

  it('no repite la actual si el historial ya la trae (gana la del detalle)', () => {
    const actual = { ...fecha(2, '2026-09-14T11:00:00.000-04:00'), text: 'detalle' } as Question;
    const hist = [fecha(1, '2026-09-14T10:00:00.000-04:00'), fecha(2, '2026-09-14T11:00:00.000-04:00')];
    const r = conversacion(actual, hist, new Map());
    expect(r.map((x) => x.question.id)).toEqual([1, 2]);
    expect(r[1].question.text).toBe('detalle');
  });

  it('sin historial (null) es una lista de una', () => {
    const r = conversacion(fecha(5, '2026-09-14T11:00:00.000-04:00'), null, new Map());
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ estado: 'sin_responder', accionable: true });
  });

  it('marca estado y accionable como marcarHistorial, e incluye la propuesta', () => {
    const map: AgentResponseMap = new Map([[1, fila(1, 'pendiente')], [2, fila(2, 'aprobado')]]);
    const r = conversacion(
      fecha(3, '2026-09-14T12:00:00.000-04:00'),
      [fecha(1, '2026-09-14T10:00:00.000-04:00'), fecha(2, '2026-09-14T11:00:00.000-04:00', 'ANSWERED')],
      map,
    );
    expect(r.map((x) => [x.estado, x.accionable])).toEqual([['pendiente', true], ['respondida', false], ['sin_responder', true]]);
    expect(r[0].agent?.status).toBe('pendiente');
  });

  it('compara instantes, no texto: respeta el offset y los nanosegundos', () => {
    const a = fecha(1, '2026-09-14T11:30:31.453914092-04:00'); // 15:30 UTC
    const b = fecha(2, '2026-09-14T15:00:00.000Z');
    expect(conversacion(a, [b], new Map()).map((x) => x.question.id)).toEqual([2, 1]);
  });
});
