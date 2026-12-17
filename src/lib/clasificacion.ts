/**
 * Clasificación de lo que hizo la persona que revisó una respuesta del agente.
 * Módulo puro (sin I/O): la parte determinística (aprobada, solo forma, retoque
 * menor). Lo que no se resuelve acá lo decide el modelo (`server/jev.ts`).
 */

export const CLASIFICACIONES = ['aprobada', 'forma', 'retoque_menor', 'complemento', 'contenido'] as const;
export type Clasificacion = (typeof CLASIFICACIONES)[number];

/** Por qué el asesor ajustó el contenido; el mismo orden que los CHECK de la migración 0003. */
export const MOTIVOS = [
  'dato_marcado',
  'pidio_dato_innecesario',
  'falto_pedir_dato',
  'detalle_util',
  'stock_publicacion_tecnica',
] as const;
export type Motivo = (typeof MOTIVOS)[number];

/** Retocó en hasta 3 palabras (el informe). */
export const MAX_PALABRAS_RETOQUE = 3;

/**
 * Utilizable (el informe): publicó tal cual, solo ajustó la forma (saludo,
 * cierre, puntuación) o retocó en hasta 3 palabras. El complemento no cuenta.
 */
export const esUtilizable = (c: Clasificacion | null | undefined): boolean =>
  c === 'aprobada' || c === 'forma' || c === 'retoque_menor';

const SALUDO = /^(hola|buenos dias|buen dia|buenas tardes|buenas noches|buenas)\b ?/;
// Desde acá hasta el final es cierre (si queda corto).
const CIERRE = /\b(un saludo|saludos|atentamente|esperamos su compra|quedamos a su disposicion|quedamos a disposicion|gracias por su consulta|gracias por consultar)\b/;
const CIERRE_MAX_CARACTERES = 100;
const FIRMA = /( ?\b(gustavo de )?repuestos roma)$/;

/** Minúsculas, sin acentos, sin puntuación y con los espacios colapsados. */
const aPalabras = (texto: string) =>
  texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Las palabras del cuerpo: sin saludo al principio ni cierre y firma al final. */
export function palabrasDelCuerpo(texto: string): string[] {
  let t = aPalabras(texto);
  for (let previo = ''; previo !== t; ) {
    previo = t;
    t = t.replace(SALUDO, '').trim();
  }
  t = t.replace(FIRMA, '').trim();
  // El cierre más temprano que deje una cola corta (así un "saludos" suelto en el medio no corta el cuerpo).
  const g = new RegExp(CIERRE.source, 'g');
  for (let m = g.exec(t); m; m = g.exec(t)) {
    if (t.length - m.index <= CIERRE_MAX_CARACTERES) {
      t = t.slice(0, m.index).trim();
      break;
    }
  }
  t = t.replace(FIRMA, '').trim();
  return t ? t.split(' ') : [];
}

/** Levenshtein por palabra: sustituir, insertar o borrar una palabra cuesta 1. */
export function distanciaPalabras(a: string[], b: string[]): number {
  let fila = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const nueva = [i];
    for (let j = 1; j <= b.length; j++) {
      nueva[j] = Math.min(fila[j]! + 1, nueva[j - 1]! + 1, fila[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    fila = nueva;
  }
  return fila[b.length]!;
}

export interface EntradaClasificacion {
  status: 'aprobado' | 'editado';
  propuesta: string;
  enviada: string;
}

/** `'modelo'`: las reglas no alcanzan (más de 3 palabras de diferencia) y lo decide el modelo. */
export function clasificarDeterministico(e: EntradaClasificacion): Clasificacion | 'modelo' {
  if (e.status === 'aprobado') return 'aprobada';
  const d = distanciaPalabras(palabrasDelCuerpo(e.propuesta), palabrasDelCuerpo(e.enviada));
  if (d === 0) return 'forma';
  return d <= MAX_PALABRAS_RETOQUE ? 'retoque_menor' : 'modelo';
}
