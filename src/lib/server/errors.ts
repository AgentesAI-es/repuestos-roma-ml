import { ApiError, answerQuestion } from '../ml-api';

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

/**
 * Publica la respuesta en ML por la integración (por `question_id`) y traduce
 * sus errores a mensajes para quien usa el panel o el agente. Nunca reintenta:
 * publicar no se deshace.
 */
export async function publicarEnML(connectionId: number, questionId: string, texto: string) {
  try {
    return await answerQuestion(connectionId, questionId, texto);
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    if (err.status === 401) {
      const login = (err.body as { login_url?: string } | null)?.login_url;
      throw new HttpError(
        502,
        `La sesión de Mercado Libre de esta cuenta venció: hay que volver a autorizarla${login ? ` (${login})` : ''}. No se publicó nada.`,
        'ML_SESION_VENCIDA',
      );
    }
    // El POST no volvió (timeout o red): el mensaje ya dice que se verifique en ML antes de reintentar.
    if ((err.body as { sinRespuesta?: boolean } | undefined)?.sinRespuesta) {
      throw new HttpError(504, err.message, 'ML_RESULTADO_INCIERTO');
    }
    // Un 5xx de la integración (504 incluido) puede venir después de que ML ya publicó: tampoco se sabe.
    if (err.status >= 500) {
      throw new HttpError(
        504,
        `Mercado Libre/integración respondió ${err.status}: ${err.message}. No se sabe si se publicó: verificá en Mercado Libre antes de volver a intentar.`,
        'ML_RESULTADO_INCIERTO',
      );
    }
    throw new HttpError(502, `Mercado Libre/integración respondió ${err.status}: ${err.message}`, 'ML_ERROR');
  }
}
