/**
 * Búsqueda de texto libre sobre las respuestas. Sin extensiones de Postgres:
 * la consulta (`revision-db.ts`, `buscarRespuestas`) normaliza las columnas
 * igual que `normalizar` normaliza `q`, así que las dos reglas van juntas:
 * minúsculas, sin acentos (ñ → n) y sin nada que no sea letra o número.
 */

/** Mismo mapeo que el `translate()` de la consulta SQL (24 letras acentuadas → base). */
export const ACENTUADAS = 'áàäâãéèëêíìïîóòöôõúùüûñç';
export const BASE = 'aaaaaeeeeiiiiooooouuuunc';

/** Minúsculas, sin acentos y solo [a-z0-9]: "Poly-V", "poly v" y "PÓLY V" dan "polyv". */
export function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^a-z0-9]/g, '');
}

const CONTEXTO = 60;

/**
 * Recorte del texto ORIGINAL alrededor de la primera coincidencia de `qNorm`
 * (ya normalizada), con ~60 caracteres a cada lado y "…" donde se cortó.
 * null si el texto no contiene el término.
 */
export function fragmento(original: string | null, qNorm: string): string | null {
  if (!original || !qNorm) return null;
  // Normaliza carácter por carácter para saber a qué posición del original corresponde cada uno.
  let norm = '';
  const posiciones: number[] = [];
  let i = 0;
  for (const c of original) {
    for (const n of normalizar(c)) {
      norm += n;
      posiciones.push(i);
    }
    i += c.length;
  }
  const idx = norm.indexOf(qNorm);
  if (idx < 0) return null;
  const ini = posiciones[idx]!;
  const finUltimo = posiciones[idx + qNorm.length - 1]!;
  const fin = finUltimo + (String.fromCodePoint(original.codePointAt(finUltimo)!).length);
  const desde = Math.max(0, ini - CONTEXTO);
  const hasta = Math.min(original.length, fin + CONTEXTO);
  return `${desde > 0 ? '…' : ''}${original.slice(desde, hasta).trim()}${hasta < original.length ? '…' : ''}`;
}
