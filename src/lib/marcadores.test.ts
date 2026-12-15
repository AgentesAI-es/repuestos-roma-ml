import { expect, test } from 'vitest';
import { encontrarMarcadores } from './marcadores';

test('detecta los marcadores reales que dejó el agente', () => {
  expect(encontrarMarcadores('es [Sí/No]… es [confirmación]')).toEqual(['[Sí/No]', '[confirmación]']);
  expect(encontrarMarcadores('[dato]')).toEqual(['[dato]']);
  expect(encontrarMarcadores('Va del lado [lado].')).toEqual(['[lado]']);
});

test('un link markdown [texto](url) no es un marcador', () => {
  expect(encontrarMarcadores('Mirá [la ficha](https://ml.com/x)')).toEqual([]);
});

test('los links (de ML o cualquiera) no son marcadores, aunque tengan o estén entre corchetes', () => {
  expect(encontrarMarcadores('Mirá: https://articulo.mercadolibre.com.ar/MLA-1234567890-correa-poly-v-_JM')).toEqual([]);
  expect(encontrarMarcadores('Link: [https://meli.la/2xYz]')).toEqual([]);
  expect(encontrarMarcadores('Ver https://listado.mercadolibre.com.ar/correa?filtro[marca]=gates')).toEqual([]);
  expect(encontrarMarcadores('Ver www.mercadolibre.com.ar/x?a[b]=1')).toEqual([]);
  // Un link no tapa un marcador real al lado.
  expect(encontrarMarcadores('Es del [lado]: https://meli.la/2xYz')).toEqual(['[lado]']);
});

test('vacío, más de 40 caracteres o con salto de línea no son marcadores', () => {
  expect(encontrarMarcadores('nada []')).toEqual([]);
  expect(encontrarMarcadores(`[${'a'.repeat(41)}]`)).toEqual([]);
  expect(encontrarMarcadores(`[${'a'.repeat(40)}]`)).toEqual([`[${'a'.repeat(40)}]`]);
  expect(encontrarMarcadores('[uno\ndos]')).toEqual([]);
});

test('texto sin corchetes devuelve lista vacía', () => {
  expect(encontrarMarcadores('Sí, le va.')).toEqual([]);
  expect(encontrarMarcadores('')).toEqual([]);
});
