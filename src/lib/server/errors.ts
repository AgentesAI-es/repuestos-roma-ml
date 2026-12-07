import { ApiError, answerQuestion, getQuestion } from '../ml-api';

/** Un error con su status HTTP y un código estable, para responder al framework o al panel. */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code: string,
  ) {
    super(message);
  }
}

const VERIFICAR = 'verificá en Mercado Libre antes de volver a intentar.';

/**
 * Publica la respuesta en ML por la integración (por `question_id`) y traduce
 * sus errores a mensajes para quien usa el panel o el agente. Nunca reintenta:
 * publicar no se deshace.
 *
 * La integración publica en ML y después relee la pregunta: si esa relectura
 * falla devuelve error (401/404/5xx) aunque la respuesta YA se publicó. Por eso,
 * salvo un 400 (rechazo, no se publicó), se mira la pregunta en ML antes de
 * contestar: con este texto es éxito; sin responder, no se publicó; si no se
 * puede mirar, el resultado es incierto.
 */
export async function publicarEnML(connectionId: number, questionId: string, texto: string) {
  try {
    return await answerQuestion(connectionId, questionId, texto);
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    if (err.status === 400) {
      throw new HttpError(502, `Mercado Libre/integración respondió ${err.status}: ${err.message}`, 'ML_ERROR');
    }

    const enML = await estadoEnML(connectionId, questionId);
    if (enML?.status === 'ANSWERED') {
      if (enML.answer?.text?.trim() === texto.trim()) return { ok: true, verificada: true };
      throw new HttpError(409, 'Mercado Libre muestra la pregunta respondida con otro texto: revisala en Mercado Libre.', 'YA_RESPONDIDA');
    }
    // "Sin responder" solo prueba que no se publicó si la integración ya terminó (respondió un 4xx).
    // Tras un timeout o un 5xx el POST pudo seguir en curso y publicarse después de esta lectura.
    const termino = err.status < 500 && !(err.body as { sinRespuesta?: boolean } | undefined)?.sinRespuesta;
    const noSePublico = termino && enML?.status === 'UNANSWERED';

    if (err.status === 401) {
      const login = (err.body as { login_url?: string } | null)?.login_url;
      throw new HttpError(
        502,
        `La sesión de Mercado Libre de esta cuenta venció: hay que volver a autorizarla${login ? ` (${login})` : ''}. ${
          noSePublico ? 'No se publicó nada.' : `No se pudo confirmar si se publicó: ${VERIFICAR}`
        }`,
        'ML_SESION_VENCIDA',
      );
    }
    if (noSePublico) {
      throw new HttpError(502, `Mercado Libre/integración respondió ${err.status}: ${err.message}. No se publicó.`, 'ML_ERROR');
    }
    // El POST no volvió (timeout o red): el mensaje ya dice que se verifique en ML antes de reintentar.
    if ((err.body as { sinRespuesta?: boolean } | undefined)?.sinRespuesta) {
      throw new HttpError(504, err.message, 'ML_RESULTADO_INCIERTO');
    }
    throw new HttpError(
      504,
      `Mercado Libre/integración respondió ${err.status}: ${err.message}. No se sabe si se publicó: ${VERIFICAR}`,
      'ML_RESULTADO_INCIERTO',
    );
  }
}

/** La pregunta como está ahora en ML, o null si no se pudo leer (una sola vez, sin reintentos). */
async function estadoEnML(connectionId: number, questionId: string) {
  try {
    return (await getQuestion(questionId, connectionId)).question;
  } catch {
    return null;
  }
}
