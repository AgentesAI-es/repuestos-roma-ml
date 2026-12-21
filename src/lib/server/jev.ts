/**
 * Cliente de Jev (TypeSafe, modelo "System One") vía la API de Decisions de
 * OpenRouter, para clasificar las ediciones que las reglas de `clasificacion.ts`
 * no resuelven.
 *
 * Un pedido por fila con dos preguntas Choice en paralelo (fan-out especulativo):
 * `resultado` (complemento o contenido) y `motivo` (cuál de los 3 motivos si fuera
 * un ajuste de contenido). El complemento siempre lleva `detalle_util` (por regla;
 * se ignora la respuesta de `motivo`) y `dato_marcado` ya lo decidieron las reglas.
 * Nunca se adivina una clase: si el modelo se niega (`refusal`), falta una
 * respuesta (el motivo solo si el resultado es contenido), el tipo es otro o la
 * opción no existe, devuelve null (fila sin clasificar). Sin clave, con error de red o HTTP, o con un cuerpo
 * que no es una respuesta de Decisions, tira `JevError`.
 */
import { JEV_MODEL, OPENROUTER_API_KEY, OPENROUTER_TIMEOUT_MS, OPENROUTER_URL } from 'astro:env/server';
import { MOTIVOS_JEV, type Clasificacion, type Motivo } from '../clasificacion';

/** `OPENROUTER_URL` sin espacios ni barra final + el camino de la API de Decisions. */
export const urlDeDecisiones = () => `${OPENROUTER_URL.trim().replace(/[/]+$/, '')}/api/v1/decisions`;

/** `JEV_MODEL` sin espacios alrededor: con un espacio de más OpenRouter responde 400 "does not exist". */
const modelo = () => JEV_MODEL.trim();

/** Hasta 300 caracteres del cuerpo de un error, sin la clave (por si el servidor la repite). */
const cuerpoDeError = async (res: Response) => {
  let texto = '';
  try {
    texto = await res.text();
  } catch {
    return '';
  }
  if (OPENROUTER_API_KEY) texto = texto.replaceAll(OPENROUTER_API_KEY, '***');
  texto = texto.replace(/\s+/g, ' ').trim().slice(0, 300);
  return texto ? ` ${texto}` : '';
};

export class JevError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JevError';
  }
}

export interface EntradaJev {
  /** El texto del comprador; null si no se pudo traer de ML. */
  pregunta: string | null;
  respuestaAgente: string;
  respuestaFinal: string;
}

export interface ResultadoJev {
  clasificacion: Extract<Clasificacion, 'complemento' | 'contenido'>;
  motivo: Motivo;
  /** La confianza de `resultado` (la clase), no la del motivo; null si el modelo no la informó. */
  confianza: number | null;
  /** El `model` que devolvió la respuesta (o `JEV_MODEL` si no vino). */
  modelo: string;
}

const RESULTADOS = {
  complemento: 'La respuesta del agente era correcta y el asesor solo agregó información útil',
  contenido: 'El asesor cambió o corrigió el contenido de la respuesta del agente',
} as const;

// Códigos de la migración 0003, con las descripciones del informe.
const DESCRIPCION_MOTIVO: Record<Motivo, string> = {
  dato_marcado: 'Faltaba un dato (una medida, un sí o no) y el agente lo dejó marcado para que lo complete el asesor',
  pidio_dato_innecesario: 'El agente pidió año, versión o chasis y el asesor, por experiencia, pudo responder directo',
  falto_pedir_dato: 'Hacía falta pedir un dato que el agente no pidió',
  detalle_util: 'La respuesta era correcta y el asesor sumó un detalle útil',
  stock_publicacion_tecnica: 'Stock, otra publicación sugerida, aclaraciones técnicas o posventa',
};

const PREGUNTAS = {
  resultado: {
    type: 'choice',
    instructions:
      'Un agente de repuestos respondió una pregunta de un comprador de Mercado Libre y un asesor revisó esa respuesta y la modificó. ¿Qué hizo el asesor?',
    criteria: RESULTADOS,
  },
  motivo: {
    type: 'choice',
    instructions: 'Si el asesor ajustó la respuesta del agente, ¿cuál fue el motivo principal?',
    criteria: Object.fromEntries(MOTIVOS_JEV.map((m) => [m, DESCRIPCION_MOTIVO[m]])),
  },
};

type Respuesta = { type?: unknown; choice?: unknown; confidence?: unknown } | undefined;

/** La opción elegida de una pregunta Choice, o null si no respondió (refusal, tipo inesperado, sin opción). */
const elegida = (answers: Record<string, Respuesta>, id: string, validas: readonly string[]) => {
  const r = answers[id];
  if (!r || r.type !== 'choice' || typeof r.choice !== 'string' || !validas.includes(r.choice)) return null;
  return { choice: r.choice, confidence: typeof r.confidence === 'number' && Number.isFinite(r.confidence) ? r.confidence : null };
};

/** null = el modelo no respondió con una opción válida: la fila queda sin clasificar. */
export async function clasificarConJev(entrada: EntradaJev): Promise<ResultadoJev | null> {
  if (!OPENROUTER_API_KEY) throw new JevError('Falta OPENROUTER_API_KEY');

  let res: Response;
  try {
    res = await fetch(urlDeDecisiones(), {
      method: 'POST',
      headers: { authorization: `Bearer ${OPENROUTER_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: modelo(),
        state: {
          pregunta: entrada.pregunta,
          respuesta_agente: entrada.respuestaAgente,
          respuesta_final: entrada.respuestaFinal,
        },
        questions: PREGUNTAS,
      }),
      signal: AbortSignal.timeout(OPENROUTER_TIMEOUT_MS),
    });
  } catch (err) {
    throw new JevError(`Jev: no respondió (${err instanceof Error ? err.name : 'error'})`);
  }
  if (!res.ok) throw new JevError(`Jev: HTTP ${res.status}${await cuerpoDeError(res)}`);

  let json: { model?: unknown; answers?: unknown } | null;
  try {
    json = await res.json();
  } catch {
    throw new JevError('Jev: la respuesta no es JSON');
  }
  const answers = json?.answers;
  if (!answers || typeof answers !== 'object') throw new JevError('Jev: la respuesta no trae answers');

  const resultado = elegida(answers as Record<string, Respuesta>, 'resultado', Object.keys(RESULTADOS));
  if (!resultado) return null;
  // Complemento = detalle útil, por regla; el motivo de Jev solo cuenta si es contenido.
  const motivo =
    resultado.choice === 'complemento'
      ? 'detalle_util'
      : elegida(answers as Record<string, Respuesta>, 'motivo', MOTIVOS_JEV)?.choice;
  if (!motivo) return null;

  return {
    clasificacion: resultado.choice as ResultadoJev['clasificacion'],
    motivo: motivo as Motivo,
    confianza: resultado.confidence,
    modelo: typeof json?.model === 'string' && json.model ? json.model : modelo(),
  };
}
