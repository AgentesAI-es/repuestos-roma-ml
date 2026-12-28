import { describe, expect, it } from 'vitest';
import { agentStatusOf, enPestana, horaUltimaRespuesta, ordenarParaRevisar, serializar, tabDeParametro, type AgentResponseMap } from './agent-responses';
import { dayToIso } from './format';
import type { AgentResponse, QuestionListItem } from './types';

const fila = (questionId: number, status: AgentResponse['status']) =>
  ({ id: questionId, questionId: String(questionId), status }) as unknown as AgentResponse;

describe('agentStatusOf', () => {
  it('una pendiente que ML ya marca respondida deja de estar para revisar', () => {
    const map: AgentResponseMap = new Map([[1, fila(1, 'pendiente')]]);
    expect(agentStatusOf(map, { id: 1, status: 'ANSWERED' })).toBe('respondida');
  });

  it('una pendiente sin responder en ML sigue pendiente', () => {
    const map: AgentResponseMap = new Map([[1, fila(1, 'pendiente')]]);
    expect(agentStatusOf(map, { id: 1, status: 'UNANSWERED' })).toBe('pendiente');
  });

  it('sin fila ni respuesta en ML queda sin responder', () => {
    expect(agentStatusOf(new Map(), { id: 1, status: 'UNANSWERED' })).toBe('sin_responder');
  });
});

const q = (id: number, date_created: string, status = 'UNANSWERED') => ({ id, date_created, status }) as QuestionListItem;

describe('ordenarParaRevisar', () => {
  // 10:30 -04:00 es 14:30Z: más nueva que 12:00Z aunque el texto diga lo contrario.
  const preguntas = [q(1, '2026-11-20T12:00:00.000Z'), q(2, '2026-11-20T10:30:00.000-04:00'), q(3, '2026-11-19T09:00:00.000-04:00')];

  it('ordena por fecha real, más nuevas primero', () => {
    expect(ordenarParaRevisar(preguntas, { sort: 'desc' }).map((p) => p.id)).toEqual([2, 1, 3]);
  });

  it('ordena por fecha real, más viejas primero', () => {
    expect(ordenarParaRevisar(preguntas, { sort: 'asc' }).map((p) => p.id)).toEqual([3, 1, 2]);
  });

  it('filtra desde/hasta por fecha real', () => {
    const desde = '2026-11-20T13:00:00.000Z';
    expect(ordenarParaRevisar(preguntas, { sort: 'desc', desde }).map((p) => p.id)).toEqual([2]);
    const hasta = '2026-11-20T13:00:00.000Z';
    expect(ordenarParaRevisar(preguntas, { sort: 'desc', hasta }).map((p) => p.id)).toEqual([1, 3]);
  });

  it('saca las que ya están respondidas en ML si se pide', () => {
    const con = [...preguntas, q(4, '2026-11-21T00:00:00.000Z', 'ANSWERED')];
    expect(ordenarParaRevisar(con, { sort: 'desc', sinRespondidas: true }).map((p) => p.id)).toEqual([2, 1, 3]);
    expect(ordenarParaRevisar(con, { sort: 'desc' }).map((p) => p.id)).toEqual([4, 2, 1, 3]);
  });

  it('las que no tienen fecha van al final', () => {
    const con = [q(5, null as unknown as string), ...preguntas];
    expect(ordenarParaRevisar(con, { sort: 'desc' }).map((p) => p.id)).toEqual([2, 1, 3, 5]);
  });
});

describe('regresiones', () => {
  it('aprobado/editado/ANSWERED → respondida; pendiente+CLOSED_UNANSWERED → pendiente', () => {
    const m = (s: string) => new Map([[1, { status: s } as unknown as AgentResponse]]);
    expect(agentStatusOf(m('aprobado'), { id: 1, status: 'UNANSWERED' })).toBe('respondida');
    expect(agentStatusOf(m('editado'), { id: 1, status: 'ANSWERED' })).toBe('respondida');
    expect(agentStatusOf(new Map(), { id: 1, status: 'ANSWERED' })).toBe('respondida');
    expect(agentStatusOf(m('pendiente'), { id: 1, status: 'CLOSED_UNANSWERED' })).toBe('pendiente');
  });

  it('respeta los bordes del día de dayToIso', () => {
    const xs = [
      q(1, '2026-11-19T23:59:00.000-04:00'),
      q(2, '2026-11-20T00:00:00.000-03:00'),
      q(3, '2026-11-20T23:59:59.999-03:00'),
      q(4, '2026-11-21T00:00:00.000-03:00'),
      q(5, '2026-11-19T22:30:00.000-04:00'),
    ];
    expect(ordenarParaRevisar(xs, { sort: 'asc', desde: dayToIso('2026-11-20'), hasta: dayToIso('2026-11-20', true) }).map((p) => p.id)).toEqual([2, 1, 3]);
  });

  it('fechas inválidas al final, fuera con filtro, sin mutar', () => {
    const xs = [q(1, null as unknown as string), q(2, '2026-01-01T00:00:00Z'), q(3, 'garbage'), q(4, '2026-01-02T00:00:00Z')];
    expect(ordenarParaRevisar(xs, { sort: 'asc' }).map((p) => p.id)).toEqual([2, 4, 1, 3]);
    expect(ordenarParaRevisar(xs, { sort: 'desc', hasta: dayToIso('2026-12-31', true) }).map((p) => p.id)).toEqual([4, 2]);
    expect(xs.map((p) => p.id)).toEqual([1, 2, 3, 4]);
  });
});

describe('pestaña Sin responder unificada', () => {
  const map: AgentResponseMap = new Map([
    [1, fila(1, 'pendiente')],
    [2, fila(2, 'aprobado')],
    [4, fila(4, 'pendiente')],
  ]);

  it('muestra las sin responder y las que esperan revisión', () => {
    expect(enPestana('sin_responder', map, { id: 1, status: 'UNANSWERED' })).toBe(true);
    expect(enPestana('sin_responder', map, { id: 3, status: 'UNANSWERED' })).toBe(true);
  });

  it('no muestra las que ML ya marca respondidas, aunque tengan propuesta pendiente', () => {
    expect(enPestana('sin_responder', map, { id: 4, status: 'ANSWERED' })).toBe(false);
    expect(enPestana('sin_responder', map, { id: 2, status: 'ANSWERED' })).toBe(false);
  });

  it('muestra las aprobadas que ML sigue teniendo sin responder (aprobadas en modo privado): el número y la lista coinciden', () => {
    expect(enPestana('sin_responder', map, { id: 2, status: 'UNANSWERED' })).toBe(true);
  });

  it('las demás pestañas siguen igual', () => {
    expect(enPestana('aprobadas', map, { id: 2, status: 'UNANSWERED' })).toBe(true);
    expect(enPestana('aprobadas', map, { id: 1, status: 'UNANSWERED' })).toBe(false);
    expect(enPestana('todas', map, { id: 3, status: 'UNANSWERED' })).toBe(true);
  });

  it('Aprobadas muestra solo las aprobadas tal cual; Editadas, solo las editadas', () => {
    const conEditada: AgentResponseMap = new Map([...map, [5, fila(5, 'editado')]]);
    expect(enPestana('aprobadas', conEditada, { id: 2, status: 'ANSWERED' })).toBe(true);
    expect(enPestana('aprobadas', conEditada, { id: 5, status: 'ANSWERED' })).toBe(false);
    expect(enPestana('editadas', conEditada, { id: 5, status: 'ANSWERED' })).toBe(true);
    expect(enPestana('editadas', conEditada, { id: 2, status: 'ANSWERED' })).toBe(false);
    expect(enPestana('editadas', conEditada, { id: 1, status: 'UNANSWERED' })).toBe(false);
  });

  it('los links viejos a "Para revisar" abren Sin responder', () => {
    expect(tabDeParametro('pendiente')).toBe('sin_responder');
    expect(tabDeParametro('sin_responder')).toBe('sin_responder');
    expect(tabDeParametro('aprobadas')).toBe('aprobadas');
    expect(tabDeParametro('editadas')).toBe('editadas');
    // "Respondidas" se sacó: los links viejos abren Todas.
    expect(tabDeParametro('respondida')).toBe('todas');
    expect(tabDeParametro('todas')).toBe('todas');
    expect(tabDeParametro('cualquiera')).toBe(null);
    expect(tabDeParametro(null)).toBe(null);
  });
});

describe('serializar', () => {
  const base = { id: 'a', creadoEn: new Date('2026-12-01T00:00:00Z'), revisadoEn: null };

  it('pasa alertaIds; sin alertas queda vacío', () => {
    expect(serializar({ ...base, alertaIds: ['al-1', 'al-2'] } as never).alertaIds).toEqual(['al-1', 'al-2']);
    expect(serializar({ ...base, alertaIds: [] } as never).alertaIds).toEqual([]);
    expect(serializar(base as never).alertaIds).toEqual([]);
  });
});

describe('horaUltimaRespuesta', () => {
  const q = (answer: string | null) =>
    ({ id: 1, date_created: '2026-12-01T10:00:00-03:00', answer: answer ? { text: 'x', status: 'ACTIVE', date_created: answer } : null }) as never;
  const aprobada = { status: 'aprobado', revisadoEn: '2026-12-03T12:00:00.000Z' } as unknown as AgentResponse;

  it('usa la hora de la respuesta publicada en ML', () => {
    expect(horaUltimaRespuesta(q('2026-12-02T09:00:00-03:00'), aprobada)).toBe('2026-12-02T09:00:00-03:00');
  });

  it('sin respuesta en ML, la hora en que se aprobó o editó en el panel', () => {
    expect(horaUltimaRespuesta(q(null), aprobada)).toBe('2026-12-03T12:00:00.000Z');
  });

  it('sin ninguna respuesta, la hora de la pregunta', () => {
    expect(horaUltimaRespuesta(q(null), undefined)).toBe('2026-12-01T10:00:00-03:00');
  });
});
