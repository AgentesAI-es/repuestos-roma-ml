/**
 * Responder a mano una pregunta "Sin responder" desde la bandeja.
 *
 * Con `ML_RESPUESTA_PUBLICA` se publica en ML directamente por la integración
 * (`answerQuestion`, por `question_id`): no interviene Chatwoot, y no hacen
 * falta sus tokens. Antes se vuelve a pedir la pregunta a ML para no responder
 * dos veces una que ya contestaron. Publicar no se deshace ni se reintenta.
 *
 * Sin `ML_RESPUESTA_PUBLICA`, queda una nota privada en Chatwoot con quién
 * respondió. Las preguntas que el agente no tomó no tienen fila en
 * `respuesta_agente` ni conversación guardada: una conversación agrupa varias
 * preguntas (una por comprador y publicación), así que se filtran las
 * conversaciones por `meli_item_id` y en cada una se busca el mensaje ENTRANTE
 * cuyo `source_id` es exactamente `meli_q_<id>`. La nota se ata a ese mensaje
 * (`in_reply_to`, solo visual). Si ninguno coincide, no se manda nada. Buscar y
 * enviar usan `CHATWOOT_ADMIN_TOKEN` (token de usuario): el del bot da 401 en
 * el filtro y al listar mensajes.
 */
import { CHATWOOT_ACCOUNT_ID, CHATWOOT_ADMIN_TOKEN, ML_RESPUESTA_PUBLICA } from 'astro:env/server';
import { enviarMensaje, filtrarConversaciones, listarMensajes } from './chatwoot';
import { HttpError, publicarEnML } from './errors';
import { getQuestionCacheada } from './ml-cache';

/** Páginas del filtro (25 conversaciones cada una) que se revisan antes de rendirse. */
const MAX_PAGINAS = 4;
/** Lotes de mensajes (los más viejos de a uno) que se leen por conversación antes de rendirse. */
const MAX_LOTES_MENSAJES = 10;
const MAX_LARGO = 2000;

export interface PedidoRespuesta {
  questionId: string;
  connectionId: number;
  texto: string;
  respondidoPor: string;
}

export async function responderPregunta({ questionId, connectionId, texto, respondidoPor }: PedidoRespuesta) {
  const limpio = texto.trim();
  if (!limpio) throw new HttpError(400, 'Escribí la respuesta.', 'VACIA');
  if (limpio.length > MAX_LARGO) {
    throw new HttpError(400, 'Mercado Libre acepta hasta 2000 caracteres por respuesta.', 'MUY_LARGA');
  }
  if (!/^\d+$/.test(questionId)) throw new HttpError(400, 'Pregunta inválida.', 'PEDIDO_INVALIDO');
  // Publicar por la integración no toca Chatwoot: solo la nota privada necesita sus credenciales.
  if (!ML_RESPUESTA_PUBLICA && !CHATWOOT_ADMIN_TOKEN) {
    throw new HttpError(
      500,
      'Falta CHATWOOT_ADMIN_TOKEN (token de usuario de Chatwoot): sin él no se puede responder desde el panel.',
      'CHATWOOT_SIN_TOKEN_ADMIN',
    );
  }
  if (!ML_RESPUESTA_PUBLICA && !CHATWOOT_ACCOUNT_ID) {
    throw new HttpError(500, 'Falta CHATWOOT_ACCOUNT_ID: sin él no se puede buscar la conversación.', 'CHATWOOT_SIN_CUENTA');
  }

  // De nuevo desde ML: que no se responda dos veces una que ya contestaron.
  const { question } = await getQuestionCacheada(questionId, connectionId, { forzar: true });
  if (question.status !== 'UNANSWERED') {
    throw new HttpError(409, 'La pregunta ya no está sin responder en Mercado Libre.', 'YA_RESPONDIDA');
  }

  if (ML_RESPUESTA_PUBLICA) {
    await publicarEnML(connectionId, questionId, limpio);
    return { publica: true as const };
  }

  const hallada = question.item_id
    ? await conversacionDePregunta(CHATWOOT_ACCOUNT_ID!, question.item_id, questionId, CHATWOOT_ADMIN_TOKEN!)
    : null;
  if (!hallada) {
    throw new HttpError(
      404,
      // Lo normal es una pregunta anterior a la integración: no hay nada que reintentar desde acá.
      'Esta pregunta no está en Chats Manager (puede ser anterior a la integración): respondela desde Mercado Libre.',
      'SIN_CONVERSACION',
    );
  }

  const { conversationId, messageId } = hallada;
  await enviarMensaje({
    accountId: CHATWOOT_ACCOUNT_ID!,
    conversationId,
    contenido: `✍️ Respuesta de ${respondidoPor} desde el panel (no publicada en Mercado Libre)

${limpio}`,
    privado: true,
    token: CHATWOOT_ADMIN_TOKEN!,
    // Solo para que Chatwoot la muestre citando la pregunta.
    contentAttributes: { in_reply_to: messageId, in_reply_to_external_id: `meli_q_${questionId}` },
  });
  return { conversationId, publica: false as const };
}

async function conversacionDePregunta(accountId: number, itemId: string, questionId: string, token: string) {
  const sourceId = `meli_q_${questionId}`;
  for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
    const convs = await filtrarConversaciones({ accountId, attribute: 'meli_item_id', valor: itemId, pagina, token });
    if (convs.length === 0) return null;
    for (const c of convs) {
      // Chatwoot devuelve solo un lote reciente: con actividad posterior la pregunta puede estar
      // en uno más viejo, así que se sigue con `before=<id menor>` hasta hallarla o agotar el historial.
      let antesDe: number | undefined;
      for (let lote = 0; lote < MAX_LOTES_MENSAJES; lote++) {
        const mensajes = await listarMensajes({ accountId, conversationId: c.id, token, antesDe });
        if (mensajes.length === 0) break;
        // Solo el entrante con ese source_id exacto: `_answer` u otro id no son la pregunta.
        const m = mensajes.find((x) => x.message_type === 0 && x.source_id === sourceId);
        if (m) return { conversationId: c.id, messageId: m.id };
        const menor = Math.min(...mensajes.map((x) => x.id));
        if (antesDe !== undefined && menor >= antesDe) break; // sin avanzar: evita repetir el mismo lote
        antesDe = menor;
      }
    }
  }
  return null;
}
