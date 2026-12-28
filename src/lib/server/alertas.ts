/**
 * Reglas de las alertas: registrarlas desde `enviar_respuesta` y cerrarlas
 * desde el panel. Las consultas viven en `alertas-db.ts`.
 */
import type { AlertaPrecio } from '../alertas';
import * as repo from './alertas-db';
import type { FilaAlerta } from './alertas-db';
import { HttpError } from './errors';

export interface OrigenAlerta {
  publicacionId: string | null;
  questionId: string | null;
  meliConnectionId: number | null;
  /** La fila de `respuesta_agente` si quedó pendiente; null si no se registró o ya estaba resuelta. */
  respuestaId: string | null;
  /** La nota de Chatwoot de este envío (ver `NuevaAlerta.cwMessageId`). */
  cwMessageId: number | null;
}

/** Guarda (o actualiza la pendiente de la misma publicación) y devuelve su id. */
export async function registrarAlerta(alerta: AlertaPrecio, origen: OrigenAlerta): Promise<string> {
  const { id } = await repo.guardarAlerta({
    tipo: alerta.tipo,
    publicacionId: origen.publicacionId,
    questionId: origen.questionId,
    meliConnectionId: origen.meliConnectionId,
    urgente: alerta.urgente,
    detalle: alerta,
    respuestaId: origen.respuestaId,
    cwMessageId: origen.cwMessageId,
  });
  return id;
}

/**
 * La cierra una persona: `pendiente` -> `resuelta` o `descartada`. 404 si no
 * existe, 409 si ya estaba cerrada (dos personas a la vez no se pisan).
 * No toca la respuesta: aprobarla nunca dependió de la alerta.
 */
export async function cerrarAlerta(id: string, status: 'resuelta' | 'descartada', por: string): Promise<FilaAlerta> {
  const actual = await repo.alertaPorId(id);
  if (!actual) throw new HttpError(404, 'La alerta no existe.', 'NO_EXISTE');
  const cerrada = actual.status === 'pendiente' ? await repo.cerrarPendiente(id, { status, resueltoPor: por }) : null;
  if (cerrada) return cerrada;
  const ahora = (await repo.alertaPorId(id)) ?? actual;
  const quien = ahora.resueltoPor ? ` por ${ahora.resueltoPor}` : '';
  throw new HttpError(409, `La alerta ya estaba ${ahora.status}${quien}.`, 'YA_CERRADA');
}
