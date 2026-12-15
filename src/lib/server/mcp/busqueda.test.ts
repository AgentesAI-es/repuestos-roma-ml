import { expect, test } from 'vitest';
import { fragmento, normalizar } from './busqueda';

test('normalizar: "poly v", "Poly-V", "polyv" y "PÓLY V" dan lo mismo', () => {
  const todas = ['poly v', 'Poly-V', 'polyv', 'PÓLY V'].map(normalizar);
  expect(new Set(todas)).toEqual(new Set(['polyv']));
});

test('normalizar: saca acentos y ñ, y deja letras y dígitos', () => {
  expect(normalizar('Año ÁÉÍÓÚ ü 2015')).toBe('anoaeiouu2015');
});

test('normalizar: solo puntuación o espacios queda vacío', () => {
  expect(normalizar(' - . , % _ ')).toBe('');
  expect(normalizar('')).toBe('');
});

test('fragmento: coincidencia en el medio de un texto largo lleva "…" en ambos lados', () => {
  const texto = `${'a'.repeat(100)} correa Poly-V ${'b'.repeat(100)}`;
  const f = fragmento(texto, normalizar('poly v'))!;
  expect(f.startsWith('…')).toBe(true);
  expect(f.endsWith('…')).toBe(true);
  expect(f).toContain('Poly-V');
  expect(f.length).toBeLessThan(texto.length);
});

test('fragmento: coincidencia al comienzo no lleva "…" adelante', () => {
  const f = fragmento(`Poly-V ${'b'.repeat(200)}`, 'polyv')!;
  expect(f.startsWith('Poly-V')).toBe(true);
  expect(f.endsWith('…')).toBe(true);
});

test('fragmento: texto corto se devuelve entero, sin "…"', () => {
  expect(fragmento('Sí, tenemos la correa Poly-V.', 'polyv')).toBe('Sí, tenemos la correa Poly-V.');
});

test('fragmento: encuentra con acentos del texto original y no los pierde', () => {
  expect(fragmento('Fabricación de espirales', normalizar('FABRICACION'))).toBe('Fabricación de espirales');
});

test('fragmento: null si no hay coincidencia o el texto es null', () => {
  expect(fragmento('hola', 'polyv')).toBeNull();
  expect(fragmento(null, 'polyv')).toBeNull();
});
