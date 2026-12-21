import { expect, test } from 'vitest';
import {
  coincideBusqueda,
  jaroWinkler,
  levenshtein,
  puntajeBusqueda,
  similitudTrigramas,
} from './buscador';
import type { AgentResponse, QuestionListItem } from './types';

const pregunta = {
  id: 1,
  item_id: 'MLA123456',
  text: '¿Tenés la correa Poly-V para Gol?',
  status: 'ANSWERED',
  date_created: '2026-12-01T10:00:00-03:00',
  answer: { text: 'Hola, sí tenemos stock.', status: 'ACTIVE', date_created: '2026-12-01T11:00:00-03:00' },
  publication: { title: 'Correa Distribución Bosch' },
} as unknown as QuestionListItem;

const agente = {
  status: 'editado',
  respuestaPropuesta: 'Propuesta original del agente con tensor',
  respuestaEnviada: 'Texto final corregido con rodamiento',
} as AgentResponse;

test('coincideBusqueda: busca en la pregunta sin importar acentos, mayúsculas ni guiones', () => {
  expect(coincideBusqueda('poly v', pregunta, undefined)).toBe(true);
  expect(coincideBusqueda('TENES', pregunta, undefined)).toBe(true);
});

test('coincideBusqueda: busca en la respuesta publicada en ML', () => {
  expect(coincideBusqueda('stock', pregunta, undefined)).toBe(true);
});

test('coincideBusqueda: busca en el título y en el ID de la publicación', () => {
  expect(coincideBusqueda('bosch', pregunta, undefined)).toBe(true);
  expect(coincideBusqueda('mla123456', pregunta, undefined)).toBe(true);
});

test('coincideBusqueda: busca en la respuesta final y en la propuesta original del agente', () => {
  expect(coincideBusqueda('rodamiento', pregunta, agente)).toBe(true);
  expect(coincideBusqueda('tensor', pregunta, agente)).toBe(true);
});

test('coincideBusqueda: sin coincidencia da false; texto vacío deja pasar todo', () => {
  expect(coincideBusqueda('embrague', pregunta, agente)).toBe(false);
  expect(coincideBusqueda('', pregunta, agente)).toBe(true);
  expect(coincideBusqueda(' - ', pregunta, agente)).toBe(true);
});

test('levenshtein: cuenta inserciones, borrados y reemplazos', () => {
  expect(levenshtein('correa', 'correa')).toBe(0);
  expect(levenshtein('corea', 'correa')).toBe(1);
  expect(levenshtein('bosh', 'bosch')).toBe(1);
  expect(levenshtein('', 'abc')).toBe(3);
  expect(levenshtein('kitten', 'sitting')).toBe(3);
});

test('jaroWinkler: 1 iguales, 0 sin nada en común, premia el prefijo común', () => {
  expect(jaroWinkler('martha', 'martha')).toBe(1);
  expect(jaroWinkler('abc', 'xyz')).toBe(0);
  expect(jaroWinkler('martha', 'marhta')).toBeCloseTo(0.961, 3);
});

test('similitudTrigramas: 1 iguales, 0 sin trigramas en común', () => {
  expect(similitudTrigramas('amortiguador', 'amortiguador')).toBe(1);
  expect(similitudTrigramas('amortiguador', 'xyz')).toBe(0);
  expect(similitudTrigramas('amortiguador', 'amortiguadores')).toBeGreaterThan(0.6);
});

test('coincideBusqueda: tolera errores de tipeo (Levenshtein / Jaro-Winkler / trigramas)', () => {
  expect(coincideBusqueda('corea', pregunta, undefined)).toBe(true);
  expect(coincideBusqueda('bosh', pregunta, undefined)).toBe(true);
  expect(coincideBusqueda('distribucion', pregunta, undefined)).toBe(true);
  expect(coincideBusqueda('rodamientos', pregunta, agente)).toBe(true);
});

test('coincideBusqueda: con varias palabras, todas tienen que aparecer', () => {
  expect(coincideBusqueda('correa bosch', pregunta, undefined)).toBe(true);
  expect(coincideBusqueda('correa embrague', pregunta, undefined)).toBe(false);
});

test('coincideBusqueda: las palabras cortas no se aproximan (gol no encuentra sol)', () => {
  expect(coincideBusqueda('sol', pregunta, undefined)).toBe(false);
  expect(coincideBusqueda('gol', pregunta, undefined)).toBe(true);
});

test('coincideBusqueda: los números (códigos, IDs) solo coinciden exactos', () => {
  const conCodigo = { ...pregunta, text: 'Tienen el repuesto 9875?' };
  expect(coincideBusqueda('9876', conCodigo, undefined)).toBe(false);
  expect(coincideBusqueda('9875', conCodigo, undefined)).toBe(true);
});

test('coincideBusqueda: un token mixto (letras y números) sí se aproxima; solo dígitos no', () => {
  expect(coincideBusqueda('abc1235', { ...pregunta, text: 'Kit ABC1234 disponible' }, undefined)).toBe(true);
  expect(coincideBusqueda('1235', { ...pregunta, text: 'Kit 1234' }, undefined)).toBe(false);
});

test('puntajeBusqueda: exacta puntea más que aproximada; sin coincidencia es 0', () => {
  const exacta = puntajeBusqueda('correa', pregunta, undefined);
  const aproximada = puntajeBusqueda('corea', pregunta, undefined);
  expect(exacta).toBe(1);
  expect(aproximada).toBeGreaterThan(0);
  expect(aproximada).toBeLessThan(exacta);
  expect(puntajeBusqueda('embrague', pregunta, agente)).toBe(0);
});
