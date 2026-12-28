import { z } from 'astro/zod';
import { CHATWOOT_BOT_TOKEN, FORZAR_REVISION, ML_RESPUESTA_PUBLICA } from 'astro:env/server';
import { enviarMensaje } from '../chatwoot';
import { HttpError, publicarEnML } from '../errors';
import { extraerPublicacionId, parsearQuestionId, registrarEnvio, type ResultadoRegistro } from '../revision';
import { registrarAlerta } from '../alertas';
import { leerAlertas } from '../../alertas';
import type { Tool } from './index';

/** Los LLM a veces mandan el booleano como texto. */
const booleano = z.preprocess((v) => (v === 'true' ? true : v === 'false' ? false : v), z.boolean());

const PayloadSchema = z.object({
  respuesta: z
    .string({ error: 'Falta el texto a enviar' })
    .trim()
    .min(1, 'La respuesta está vacía')
    // Tope de Mercado Libre para la respuesta a una pregunta.
    .max(2000, 'Mercado Libre acepta hasta 2000 caracteres por respuesta'),
  revision: booleano.default(false),
});

/**
 * Lo pone el bot de Chatwoot en el contexto; llega como texto. Las claves son
 * `cw_account_id` / `cw_conversation_id`; las viejas sin prefijo se aceptan
 * mientras se actualiza el bot.
 */
const ContextSchema = z.preprocess(
  (c) => {
    const ctx = (c ?? {}) as Record<string, unknown>;
    return {
      ...ctx,
      cw_account_id: ctx.cw_account_id ?? ctx.account_id,
      cw_conversation_id: ctx.cw_conversation_id ?? ctx.conversation_id,
    };
  },
  z.object({
    cw_account_id: z.coerce.number().int().positive(),
    cw_conversation_id: z.coerce.number().int().positive(),
    bot_key: z.string().optional(),
  }),
);

/**
 * Encabezado de la nota privada cuando el agente pide revisión, para que en
 * Chatwoot quede claro que el comprador todavía no la vio. Va solo en la nota:
 * en `respuesta_agente` se guarda el texto limpio, que es lo que se publicaría.
 */
export const ENCABEZADO_REVISION =
  '⏳ **Pendiente de revisión** · respuesta propuesta por el agente, todavía no enviada al comprador.';

/**
 * Entero positivo o null. Para lo que solo se registra: un template vacío
 * (`""`) o un valor raro no puede frenar el envío.
 */
const enteroOpcional = (v: unknown) => {
  const n = Number(v);
  return v !== '' && v !== null && Number.isInteger(n) && n > 0 ? n : null;
};

/**
 * Entrega la respuesta del agente.
 *
 * Si es pública (no pidió revisión y `ML_RESPUESTA_PUBLICA` está activo) se
 * publica en ML por la integración, por el `question_id` del contexto y la
 * cuenta `meli_connection_id`: nada se publica en ML a través de Chatwoot, y no
 * hace falta su token. Sin esos datos falla con un error claro; no cae a un
 * mensaje de Chatwoot. Publicar no se deshace ni se reintenta.
 *
 * Si no (el agente pidió revisión, `FORZAR_REVISION`, o `ML_RESPUESTA_PUBLICA`
 * apagado) queda como nota privada en la conversación de Chatwoot. `enviadoComo`
 * le dice al agente a dónde fue, para que no afirme que le contestó al comprador
 * cuando quedó en una nota.
 *
 * Con `FORZAR_REVISION` todo va a revisión, sin importar lo que mande el agente.
 *
 * Con alguna alerta válida en el contexto (`context.publicacion.alertas`, ver
 * `lib/alertas.ts`) también va a revisión y las alertas se guardan. El agente
 * no se entera: el resultado es el mismo que con `FORZAR_REVISION`.
 */
export const enviarRespuesta: Tool = {
  descripcion:
    'Publica la respuesta del agente en Mercado Libre por la integración, o la deja como nota privada en Chatwoot si pide revisión o las respuestas públicas están desactivadas.',
  async ejecutar({ payload, context }) {
    const { respuesta, revision: pedida } = PayloadSchema.parse(payload);
    const alertas = leerAlertas(context);
    const revision = pedida || FORZAR_REVISION || alertas.length > 0;
    const { cw_account_id, cw_conversation_id, bot_key } = ContextSchema.parse(context);

    if (!revision && ML_RESPUESTA_PUBLICA) {
      const questionId = parsearQuestionId(context.question_id);
      const connectionId = enteroOpcional(context.meli_connection_id);
      if (!questionId || !connectionId) {
        throw new HttpError(
          422,
          'Para publicar en Mercado Libre el contexto necesita question_id y meli_connection_id válidos: no se publicó nada.',
          'SIN_PREGUNTA_ML',
        );
      }
      await publicarEnML(connectionId, questionId, respuesta);
      return {
        cwMessageId: null,
        registroId: null,
        registro: null,
        enviadoComo: 'respuesta_publica' as const,
        motivo: 'Enviada al comprador.',
      };
    }

    const token = CHATWOOT_BOT_TOKEN || bot_key;
    if (!token) {
      throw new HttpError(
        500,
        'Sin token de Chats Manager: falta CHATWOOT_BOT_TOKEN y el contexto no trae bot_key',
        'CHATWOOT_SIN_TOKEN',
      );
    }

    const { id } = await enviarMensaje({
      accountId: cw_account_id,
      conversationId: cw_conversation_id,
      contenido: revision ? `${ENCABEZADO_REVISION}\n\n${respuesta}` : respuesta,
      privado: true,
      token,
    });

    // Solo se registra lo que pidió revisión: la tabla es la cola para el
    // equipo, no un log de todo lo enviado. Después de enviar, y sin tirar si
    // falla: el mensaje ya está en Chatwoot y un error haría que el agente
    // reintente y lo mande dos veces.
    let registro: ResultadoRegistro | null = null;
    const questionId = parsearQuestionId(context.question_id);
    const publicacionId = extraerPublicacionId(context);
    const meliConnectionId = enteroOpcional(context.meli_connection_id);
    if (revision) {
      try {
        registro = await registrarEnvio({
          questionId,
          publicacionId,
          respuestaPropuesta: respuesta,
          cwAccountId: cw_account_id,
          cwConversationId: cw_conversation_id,
          cwMessageId: id,
          meliConnectionId,
          // Lo que pidió el agente, no `revision`: con FORZAR_REVISION o alertas ésa es siempre true.
          revisionPedida: pedida,
        });
      } catch (err) {
        console.error(`enviar_respuesta: mensaje ${id} enviado pero no registrado`, err);
      }
    }

    // Después del registro (para vincular la respuesta si quedó pendiente) y sin
    // tirar: guardar una alerta nunca frena el envío ni a las otras. A la vez: la
    // espera de cada una (su lock_timeout) no se suma a la respuesta de la tool.
    const respuestaId = registro && registro.resultado !== 'ya_resuelta' ? registro.id : null;
    await Promise.all(
      alertas.map((alerta) =>
        registrarAlerta(alerta, { publicacionId, questionId, meliConnectionId, respuestaId, cwMessageId: id }).catch((err) => {
          console.error(`enviar_respuesta: alerta ${alerta.tipo} de ${publicacionId ?? 'publicación sin id'} no guardada`, err);
        }),
      ),
    );

    return {
      cwMessageId: id,
      registroId: registro?.id ?? null,
      /** creada / actualizada (ya había una pendiente de esta pregunta) / ya_resuelta. */
      registro: registro?.resultado ?? null,
      enviadoComo: 'nota_privada' as const,
      motivo: motivo(registro, pedida, revision),
    };
  },
};

/** Lo que se le dice al agente sobre a dónde fue su respuesta. */
function motivo(registro: ResultadoRegistro | null, pedida: boolean, revision: boolean) {
  if (registro?.resultado === 'ya_resuelta') {
    const quien = registro.revisadoPor ? ` por ${registro.revisadoPor}` : '';
    return `Quedó como nota privada, pero esta pregunta ya fue revisada (${registro.status}${quien}): tu respuesta no reemplaza esa decisión.`;
  }
  if (pedida) return 'Pediste revisión: quedó como nota privada para el equipo.';
  if (revision) return 'Todas las respuestas pasan por revisión: quedó como nota privada para el equipo.';
  return 'Las respuestas públicas están desactivadas: quedó como nota privada.';
}
