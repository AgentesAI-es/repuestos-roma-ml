/**
 * Buscador de la bandeja (módulo puro, sin I/O). Corre en el servidor sobre las
 * respuestas del agente (hasta 200): el texto de la pregunta y el título vienen
 * del caché de ML, no de la base, así que no se puede resolver en SQL.
 *
 * Por cada palabra buscada:
 *   1. coincidencia exacta o parcial (sin acentos, mayúsculas ni guiones: "poly v" = "Poly-V") → 1
 *   2. palabras de 4+ letras (no solo números), aproximadas contra cada palabra de los textos:
 *      Levenshtein (1 error hasta 7 letras, 2 desde 8), Jaro-Winkler ≥ 0.92 o
 *      similitud por trigramas ≥ 0.6 → menos de 1
 * Todas las palabras tienen que aparecer; el puntaje es el promedio.
 */
import { normalizar } from './server/mcp/busqueda';
import type { AgentResponse, QuestionListItem } from './types';

/** Distancia de edición: inserciones, borrados y reemplazos de a un carácter. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previa = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const actual = [i];
    for (let j = 1; j <= b.length; j++) {
      actual[j] = Math.min(previa[j] + 1, actual[j - 1] + 1, previa[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previa = actual;
  }
  return previa[b.length];
}

/** Similitud Jaro-Winkler (0..1), con bonus por prefijo común de hasta 4 letras. */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const ventana = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const usadasA = new Array<boolean>(a.length).fill(false);
  const usadasB = new Array<boolean>(b.length).fill(false);
  let coincidencias = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = Math.max(0, i - ventana); j < Math.min(b.length, i + ventana + 1); j++) {
      if (usadasB[j] || a[i] !== b[j]) continue;
      usadasA[i] = usadasB[j] = true;
      coincidencias++;
      break;
    }
  }
  if (!coincidencias) return 0;
  let transposiciones = 0;
  for (let i = 0, k = 0; i < a.length; i++) {
    if (!usadasA[i]) continue;
    while (!usadasB[k]) k++;
    if (a[i] !== b[k++]) transposiciones++;
  }
  const m = coincidencias;
  const jaro = (m / a.length + m / b.length + (m - transposiciones / 2) / m) / 3;
  let prefijo = 0;
  while (prefijo < Math.min(4, a.length, b.length) && a[prefijo] === b[prefijo]) prefijo++;
  return jaro + prefijo * 0.1 * (1 - jaro);
}

/** Trigramas con relleno al estilo pg_trgm ("  ab", " ab", "ab "). */
function trigramas(palabra: string): Set<string> {
  const t = `  ${palabra} `;
  const set = new Set<string>();
  for (let i = 0; i + 3 <= t.length; i++) set.add(t.slice(i, i + 3));
  return set;
}

/** Similitud por trigramas (Jaccard, 0..1). */
export function similitudTrigramas(a: string, b: string): number {
  if (a === b) return 1;
  const ta = trigramas(a);
  const tb = trigramas(b);
  let comunes = 0;
  for (const t of ta) if (tb.has(t)) comunes++;
  return comunes / (ta.size + tb.size - comunes);
}

/** Minúsculas y sin acentos, partido en palabras de letras y dígitos. */
function palabras(texto: string): string[] {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

const MIN_APROXIMADA = 4;

/** Qué tan bien una palabra buscada aproxima a una palabra del texto (0 = nada). */
function puntajeAproximado(buscada: string, palabra: string): number {
  if (Math.abs(buscada.length - palabra.length) > 3) return 0;
  const tolerancia = buscada.length >= 8 ? 2 : 1;
  const distancia = levenshtein(buscada, palabra);
  const porEdicion = distancia <= tolerancia ? 0.9 - 0.1 * distancia : 0;
  const jw = jaroWinkler(buscada, palabra);
  const porJaro = jw >= 0.92 ? 0.9 * jw : 0;
  const tri = similitudTrigramas(buscada, palabra);
  const porTrigramas = tri >= 0.6 ? 0.9 * tri : 0;
  return Math.max(porEdicion, porJaro, porTrigramas);
}

type CamposPregunta = Pick<QuestionListItem, 'text' | 'item_id' | 'answer' | 'publication'>;
type CamposAgente = Pick<AgentResponse, 'respuestaPropuesta' | 'respuestaEnviada'>;

/**
 * Puntaje de relevancia (0..1; 0 = no coincide) sobre la pregunta, la respuesta
 * publicada en ML, el título y el ID de la publicación, la respuesta final y la
 * propuesta del agente. Un texto vacío (o solo puntuación) da 1: deja pasar todo.
 */
export function puntajeBusqueda(q: string, question: CamposPregunta, agent: CamposAgente | undefined): number {
  const qCompacta = normalizar(q);
  if (!qCompacta) return 1;
  const campos = [
    question.text,
    question.answer?.text,
    question.publication?.title,
    question.item_id,
    agent?.respuestaEnviada,
    agent?.respuestaPropuesta,
  ].filter((c): c is string => !!c);
  const compactos = campos.map(normalizar);
  if (compactos.some((c) => c.includes(qCompacta))) return 1;

  const delTexto = [...new Set(campos.flatMap(palabras))];
  const buscadas = palabras(q);
  let suma = 0;
  for (const buscada of buscadas) {
    let mejor = compactos.some((c) => c.includes(buscada)) ? 1 : 0;
    // Los números (códigos de repuesto, IDs) no se aproximan: 9876 no es 9875.
    if (!mejor && buscada.length >= MIN_APROXIMADA && !/^\d+$/.test(buscada)) {
      for (const palabra of delTexto) mejor = Math.max(mejor, puntajeAproximado(buscada, palabra));
    }
    if (!mejor) return 0;
    suma += mejor;
  }
  return suma / buscadas.length;
}

export function coincideBusqueda(q: string, question: CamposPregunta, agent: CamposAgente | undefined): boolean {
  return puntajeBusqueda(q, question, agent) > 0;
}
