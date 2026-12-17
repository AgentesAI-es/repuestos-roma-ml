/**
 * Clasifica lo que hizo quien revisó una respuesta del agente (ver
 * `clasificacion.ts` para las categorías) y lo guarda en `respuesta_agente`.
 *
 * Primero las reglas (aprobada, marcadores sin completar = contenido/dato_marcado,
 * forma, retoque menor); solo las ediciones grandes sin marcadores van al modelo
 * (Jev, `jev.ts`), que decide complemento (motivo detalle_util, por regla) o
 * contenido (y su motivo). Dos disparadores: al resolver una revisión (`clasificarFila`, en
 * segundo plano) y un barrido de las ya revisadas al arrancar
 * (`barrerSinClasificar`). Nunca se pisa una clasificación ni se adivina una
 * clase: si el modelo falla o no hay clave, la fila queda sin clasificar.
 */
import { OPENROUTER_API_KEY } from 'astro:env/server';
import { clasificarDeterministico } from '../clasificacion';
import { clasificarConJev } from './jev';
import { getQuestionCacheada } from './ml-cache';
import * as repo from './revision-db';
import type { FilaRevision } from './revision-db';

export type ResultadoFila = 'reglas' | 'modelo' | 'sin_clave' | 'sin_respuesta' | 'ya_clasificada' | 'omitida';

/** El texto del comprador, de ML (cacheado). Si falla, null: no es motivo para no clasificar. */
async function preguntaDelComprador(fila: FilaRevision): Promise<string | null> {
  if (!fila.questionId || fila.meliConnectionId == null) return null;
  try {
    return (await getQuestionCacheada(fila.questionId, fila.meliConnectionId)).question?.text ?? null;
  } catch {
    return null;
  }
}

/**
 * Clasifica una fila revisada. Tira `JevError` (u otro error) si el modelo o la
 * base fallan: la fila queda como estaba y la reintenta el próximo barrido.
 */
export async function clasificarFila(fila: FilaRevision): Promise<ResultadoFila> {
  if (fila.clasificacion) return 'ya_clasificada';
  if ((fila.status !== 'aprobado' && fila.status !== 'editado') || fila.respuestaEnviada == null) return 'omitida';

  const reglas = clasificarDeterministico({
    status: fila.status,
    propuesta: fila.respuestaPropuesta,
    enviada: fila.respuestaEnviada,
  });
  if (reglas !== 'modelo') {
    const escrita = await repo.guardarClasificacion(fila.id, {
      clasificacion: reglas.clasificacion,
      motivo: reglas.motivo,
      confianza: null,
      modelo: 'reglas',
    });
    return escrita ? 'reglas' : 'ya_clasificada';
  }

  if (!OPENROUTER_API_KEY) return 'sin_clave';
  const r = await clasificarConJev({
    pregunta: await preguntaDelComprador(fila),
    respuestaAgente: fila.respuestaPropuesta,
    respuestaFinal: fila.respuestaEnviada,
  });
  // Refusal o respuesta que no calza: no se adivina, queda sin clasificar.
  if (!r) return 'sin_respuesta';
  const escrita = await repo.guardarClasificacion(fila.id, {
    clasificacion: r.clasificacion,
    motivo: r.motivo,
    confianza: r.confianza,
    modelo: r.modelo,
  });
  return escrita ? 'modelo' : 'ya_clasificada';
}

const TAMANO_LOTE = 50;
const CONCURRENCIA = 4;
const MAX_FALLOS_SEGUIDOS = 5;

export interface ResumenBarrido {
  reglas: number;
  modelo: number;
  /** Ediciones grandes que quedaron sin clasificar por no haber `OPENROUTER_API_KEY`. */
  sinClave: number;
  /** El modelo se negó o contestó algo inválido: quedaron sin clasificar (no cuenta como fallo). */
  sinRespuesta: number;
  ya: number;
  fallos: number;
  /** Cortó antes de terminar por fallos seguidos del modelo. */
  cortado: boolean;
}

/**
 * Clasifica las revisadas sin clasificar, las más recientes primero, por lotes
 * y de a 4 filas. Un solo proceso a la vez (advisory lock): null si otro lo
 * tiene. Corta tras 5 fallos seguidos. Sin clave igual hace las de reglas.
 */
export async function barrerSinClasificar(opciones: { tamanoLote?: number } = {}): Promise<ResumenBarrido | null> {
  const tamanoLote = opciones.tamanoLote ?? TAMANO_LOTE;
  return repo.conLockDeBarrido(async () => {
    const r: ResumenBarrido = { reglas: 0, modelo: 0, sinClave: 0, sinRespuesta: 0, ya: 0, fallos: 0, cortado: false };
    let seguidos = 0;
    let cursor: repo.CursorBarrido | undefined;

    for (;;) {
      const lote = await repo.filasSinClasificar(tamanoLote, cursor);
      if (!lote.length) break;

      let siguiente = 0;
      const trabajador = async () => {
        while (!r.cortado && siguiente < lote.length) {
          const fila = lote[siguiente++]!;
          try {
            const res = await clasificarFila(fila);
            if (res === 'reglas') r.reglas++;
            else if (res === 'modelo') {
              r.modelo++;
              seguidos = 0;
            } else if (res === 'sin_clave') r.sinClave++;
            else if (res === 'sin_respuesta') r.sinRespuesta++;
            else r.ya++;
          } catch (err) {
            r.fallos++;
            console.error('[clasificador] falló la fila', fila.id, err instanceof Error ? err.message : err);
            if (++seguidos >= MAX_FALLOS_SEGUIDOS) r.cortado = true;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCIA, lote.length) }, trabajador));

      if (r.cortado || lote.length < tamanoLote) break;
      const ultima = lote[lote.length - 1]!;
      cursor = { revisadoEn: ultima.revisadoEn!, id: ultima.id };
    }
    console.log(
      `[clasificador] barrido: ${r.reglas} por reglas, ${r.modelo} por modelo, ${r.sinClave} sin clave, ${r.sinRespuesta} sin respuesta del modelo, ${r.ya} ya clasificadas, ${r.fallos} fallos${r.cortado ? ' (cortado por fallos seguidos)' : ''}`,
    );
    return r;
  });
}

let barrido: Promise<unknown> | null = null;

/** Una vez por proceso (lo dispara `db()` al terminar las migraciones). Nunca tira. */
export function iniciarBarridoUnaVez(): Promise<unknown> {
  barrido ??= barrerSinClasificar().catch((err) =>
    console.error('[clasificador] el barrido falló:', err instanceof Error ? err.message : err),
  );
  return barrido;
}
