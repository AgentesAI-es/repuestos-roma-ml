import { expect, test } from 'vitest';
import {
  CLASIFICACIONES,
  MOTIVOS,
  clasificarDeterministico,
  distanciaPalabras,
  esUtilizable,
  palabrasDelCuerpo,
} from './clasificacion';

const reglasEditado = (propuesta: string, enviada: string) => clasificarDeterministico({ status: 'editado', propuesta, enviada });
// Solo la clase (o 'modelo'); el motivo se prueba aparte.
const editado = (propuesta: string, enviada: string) => {
  const r = reglasEditado(propuesta, enviada);
  return r === 'modelo' ? r : r.clasificacion;
};

test('aprobado: aprobada, sin mirar los textos', () => {
  expect(clasificarDeterministico({ status: 'aprobado', propuesta: 'Sí, le va.', enviada: 'Sí, le va.' })).toEqual({
    clasificacion: 'aprobada',
    motivo: null,
  });
});

test('propuesta con marcador editado a 1 palabra: contenido / dato_marcado (no retoque menor)', () => {
  expect(reglasEditado('Sí, le va. ¿Es de [Sí/No] aire?', 'Sí, le va. ¿Es de si aire?')).toEqual({
    clasificacion: 'contenido',
    motivo: 'dato_marcado',
  });
  expect(reglasEditado('El ancho es [medida].', 'El ancho es 15.')).toEqual({ clasificacion: 'contenido', motivo: 'dato_marcado' });
});

test('propuesta con marcador y una edición grande: también contenido / dato_marcado, sin modelo', () => {
  expect(
    reglasEditado('Tenemos stock. Mide [medida].', 'Tenemos stock, mide 15 mm, rosca fina y viene con juntas y tornillos nuevos'),
  ).toEqual({ clasificacion: 'contenido', motivo: 'dato_marcado' });
});

test('un marcador que quedó igual en lo enviado, o solo un link con corchetes, se trata según el marcador de la propuesta', () => {
  expect(reglasEditado('Mide [medida].', 'Mide [medida].')).toEqual({ clasificacion: 'contenido', motivo: 'dato_marcado' });
  expect(reglasEditado('Ver https://ml.com/p?f[marca]=x ok', 'Ver https://ml.com/p?f[marca]=x ok')).toEqual({
    clasificacion: 'forma',
    motivo: null,
  });
});

test('sin marcadores: forma y retoque menor siguen sin motivo', () => {
  expect(reglasEditado('Sí, le va al Golf 94.', 'Sí, le va al Golf 94.')).toEqual({ clasificacion: 'forma', motivo: null });
  expect(reglasEditado('Sí, le va al Golf 94.', 'Sí, le va al Golf 95.')).toEqual({ clasificacion: 'retoque_menor', motivo: null });
});

test('editado con el mismo texto: solo forma', () => {
  expect(editado('Sí, le va al Golf 94.', 'Sí, le va al Golf 94.')).toBe('forma');
});

test('solo cambia la firma: forma', () => {
  expect(
    editado(
      'Hola, sí, le va al Golf 94. Saludos, Repuestos Roma',
      'Hola, sí, le va al Golf 94. Saludos, Gustavo de Repuestos Roma-',
    ),
  ).toBe('forma');
});

test('solo cambian saludo y cierre: forma', () => {
  expect(
    editado(
      '¡Hola! Sí, tenemos stock. Esperamos su compra.',
      'Buenas tardes, sí, tenemos stock. Saludos cordiales, Gustavo de Repuestos Roma',
    ),
  ).toBe('forma');
  expect(editado('Buen día. Sí, tenemos stock.', 'Sí, tenemos stock.')).toBe('forma');
});

test('solo cambia la puntuación, mayúsculas o acentos: forma', () => {
  expect(editado('Si, le va al Golf; es compatible', 'Sí, le va al Golf. Es compatible!')).toBe('forma');
  expect(editado('Sí  le va\nal golf', 'Sí, le va al Golf')).toBe('forma');
});

test('cambio de 2 palabras: retoque menor', () => {
  expect(editado('Sí, le va al Golf 94. Es original.', 'Sí, le va al Golf 95. Es alternativo.')).toBe('retoque_menor');
});

test('hasta 3 palabras (sustitución, inserción o borrado = 1 cada una): retoque menor', () => {
  expect(editado('Tenemos stock de la correa original', 'Tenemos stock de la correa')).toBe('retoque_menor'); // -1
  expect(editado('Tenemos stock', 'Tenemos stock de la correa')).toBe('retoque_menor'); // +3
  expect(editado('Tenemos stock de la correa', 'Tenemos stock de la bomba')).toBe('retoque_menor'); // 1 sustitución
});

test('4 palabras o más: necesita el modelo', () => {
  expect(editado('Tenemos stock', 'Tenemos stock de la correa original')).toBe('modelo');
  expect(
    editado('Sí, le va al Golf 94.', 'No, no le va al Golf 94. Necesita el modelo con aire acondicionado.'),
  ).toBe('modelo');
});

test('el retoque se mide sin saludo ni cierre', () => {
  expect(
    editado('Hola. Sí, le va al Golf 94. Saludos, Repuestos Roma', 'Buenas tardes. Sí, le va al Golf 95. Saludos'),
  ).toBe('retoque_menor');
});

test('palabrasDelCuerpo: sin acentos, minúsculas, sin puntuación, sin saludo ni firma', () => {
  expect(palabrasDelCuerpo('¡Hola, buen día! Sí, TENEMOS la Correa. Saludos, Gustavo de Repuestos Roma-')).toEqual([
    'si',
    'tenemos',
    'la',
    'correa',
  ]);
  expect(palabrasDelCuerpo('Sí, tenemos. Esperamos su compra')).toEqual(['si', 'tenemos']);
});

test('distanciaPalabras: Levenshtein por palabra', () => {
  expect(distanciaPalabras(['a', 'b'], ['a', 'b'])).toBe(0);
  expect(distanciaPalabras(['a', 'b', 'c'], ['a', 'x', 'c'])).toBe(1);
  expect(distanciaPalabras([], ['a', 'b'])).toBe(2);
  expect(distanciaPalabras(['a', 'b', 'c'], [])).toBe(3);
});

test('utilizable: aprobada, forma y retoque menor; complemento y contenido no', () => {
  expect(esUtilizable('aprobada')).toBe(true);
  expect(esUtilizable('forma')).toBe(true);
  expect(esUtilizable('retoque_menor')).toBe(true);
  expect(esUtilizable('complemento')).toBe(false);
  expect(esUtilizable('contenido')).toBe(false);
  expect(esUtilizable(null)).toBe(false);
});

test('los códigos coinciden con los CHECK de la migración 0003', () => {
  expect([...CLASIFICACIONES]).toEqual(['aprobada', 'forma', 'retoque_menor', 'complemento', 'contenido']);
  expect([...MOTIVOS]).toEqual([
    'dato_marcado',
    'pidio_dato_innecesario',
    'falto_pedir_dato',
    'detalle_util',
    'stock_publicacion_tecnica',
  ]);
});

test('el contenido agregado después de un cierre no es forma: lo decide el modelo', () => {
  expect(editado('Tenemos stock. Gracias por su consulta', 'Tenemos stock. Gracias por su consulta. Retiro hoy en sucursal Rosario de 9 a 18 con DNI')).toBe('modelo');
  expect(editado('Tenemos stock, saludos', 'Tenemos stock, saludos. El envio demora cinco dias habiles por correo')).toBe('modelo');
  expect(editado('Hola tenemos stock', 'Hola. Atentamente, la medida es 15 mm y rosca fina')).toBe('modelo');
});

test('cierres y firmas al final, encadenados o con otro nombre, siguen siendo forma', () => {
  expect(editado('Tenemos stock', 'Buenas tardes tenemos stock. Saludos, Repuestos Roma')).toBe('forma');
  expect(editado('Tenemos stock. Saludos, Repuestos Roma', 'Tenemos stock. Esperamos su compra. Saludos, Richard de Repuestos Roma-')).toBe('forma');
});
