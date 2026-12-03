import { expect, test } from 'vitest';
import { rutaLocal } from './ruta-local';

test('acepta rutas de este sitio con su query', () => {
  expect(rutaLocal('/?tab=sin_responder&from=')).toBe('/?tab=sin_responder&from=');
  expect(rutaLocal('/preguntas/1?connection=8')).toBe('/preguntas/1?connection=8');
});

test('rechaza destinos de otro sitio, también los que la normalización vuelve //otro', () => {
  for (const v of ['//evil.com', '/\\evil.com', 'https://evil.com', '/.//evil.com/x', '/a/..//evil.com', '']) {
    expect(rutaLocal(v), v).toBeNull();
  }
});
