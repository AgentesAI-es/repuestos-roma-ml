/**
 * Clasificación de lo que hizo la persona que revisó una respuesta del agente.
 * Módulo puro (sin I/O): la parte determinística (aprobada, marcadores sin
 * completar, solo forma, retoque menor). Lo que no se resuelve acá lo decide el
 * modelo (`server/jev.ts`).
 */
import { encontrarMarcadores } from './marcadores';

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

/** Los motivos que le pregunta Jev: `dato_marcado` y `detalle_util` se deciden por regla. */
export const MOTIVOS_JEV = ['pidio_dato_innecesario', 'falto_pedir_dato', 'stock_publicacion_tecnica'] as const satisfies readonly Motivo[];

/** Retocó en hasta 3 palabras (el informe). */
export const MAX_PALABRAS_RETOQUE = 3;

/**
 * Utilizable (el informe): publicó tal cual, solo ajustó la forma (saludo,
 * cierre, puntuación) o retocó en hasta 3 palabras. El complemento no cuenta.
 */
export const esUtilizable = (c: Clasificacion | null | undefined): boolean =>
  c === 'aprobada' || c === 'forma' || c === 'retoque_menor';

const SALUDO = /^(hola|buenos dias|buen dia|buenas tardes|buenas noches|buenas)\b ?/;
// Solo al final del texto: lo que venga después de un cierre no es cierre y queda en el cuerpo.
const CIERRE = /\b(un saludo|saludos cordiales|cordiales saludos|saludos|atentamente|esperamos su compra|quedamos a su disposicion|quedamos a disposicion|gracias por su consulta|gracias por consultar)$/;
// "Repuestos Roma" o "<nombre> de Repuestos Roma".
const FIRMA = /\b([a-z]+ de )?repuestos roma$/;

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
  // De atrás para adelante, de a un cierre o firma ("esperamos su compra saludos gustavo de repuestos roma").
  for (let previo = ''; previo !== t; ) {
    previo = t;
    t = t.replace(FIRMA, '').trim().replace(CIERRE, '').trim();
  }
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

export interface ResultadoReglas {
  clasificacion: Clasificacion;
  /** Solo `dato_marcado` (propuesta con marcadores `[..]`); el resto de las reglas no tiene motivo. */
  motivo: Motivo | null;
}

/**
 * Orden: aprobada; propuesta con marcadores (contenido / `dato_marcado`, sin
 * importar cuánto se editó: si el agente deja un placeholder es porque falta un
 * dato); forma; retoque menor.
 * `'modelo'`: las reglas no alcanzan (más de 3 palabras de diferencia) y lo decide el modelo.
 */
export function clasificarDeterministico(e: EntradaClasificacion): ResultadoReglas | 'modelo' {
  if (e.status === 'aprobado') return { clasificacion: 'aprobada', motivo: null };
  if (encontrarMarcadores(e.propuesta).length > 0) return { clasificacion: 'contenido', motivo: 'dato_marcado' };
  const d = distanciaPalabras(palabrasDelCuerpo(e.propuesta), palabrasDelCuerpo(e.enviada));
  if (d === 0) return { clasificacion: 'forma', motivo: null };
  return d <= MAX_PALABRAS_RETOQUE ? { clasificacion: 'retoque_menor', motivo: null } : 'modelo';
}

/** Los nombres de las categorías, como en el informe (las que se muestran en la página). */
export const ETIQUETAS_CLASIFICACION: Record<Clasificacion, string> = {
  aprobada: 'Aprobada sin cambios',
  forma: 'Solo forma (saludo, cierre)',
  retoque_menor: 'Retoque menor',
  complemento: 'Complemento (el asesor agregó información)',
  contenido: 'El asesor ajustó el contenido',
};

/** Los motivos de los ajustes, como en el informe. */
export const ETIQUETAS_MOTIVO: Record<Motivo, string> = {
  dato_marcado: 'Faltaba un dato (una medida, un sí o no) y el agente lo dejó marcado para que lo complete el asesor',
  pidio_dato_innecesario: 'El agente pidió año, versión o chasis y el asesor, por experiencia, pudo responder directo',
  falto_pedir_dato: 'Hacía falta pedir un dato que el agente no pidió',
  detalle_util: 'La respuesta era correcta y el asesor sumó un detalle útil',
  stock_publicacion_tecnica: 'Stock, otra publicación sugerida, aclaraciones técnicas o posventa',
};
