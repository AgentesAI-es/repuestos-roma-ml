import { expect, test } from 'vitest';
import { formatDiferencia, formatDiferenciaPct, formatImporte, leerAlertaPrecio, leerDetalle } from './alertas';

const alerta = {
  tipo: 'precio',
  caso: 'ml_mas_barato',
  urgente: true,
  precioMl: 222258,
  precioErp: 222258,
  seguro: { codigo: 'SEGURO', importe: 8500 },
  precioEsperado: 230758,
  diferencia: -8500,
  diferenciaPct: -3.68,
  listaCodigo: 'LM',
};

const conPublicacion = (publicacion: unknown) => ({ cw_account_id: '3', publicacion });

// Intl separa el símbolo con un espacio no separable.
const plano = (s: string) => s.replace(/\s/g, ' ');

test('leerDetalle: lo que falta o está mal queda afuera, el resto se muestra', () => {
  expect(leerDetalle(alerta)).toEqual(alerta);
  const d = leerDetalle({ caso: 'otro', precioMl: '10', precioErp: 12.5, seguro: null });
  expect(d.precioErp).toBe(12.5);
  expect(d.seguro).toBeNull();
  expect(d.caso).toBeUndefined();
  expect(d.precioMl).toBeUndefined();
  expect(leerDetalle(null)).toEqual({});
});

test('formatImporte conserva los decimales y muestra "—" si falta', () => {
  expect(plano(formatImporte(222258))).toBe('$ 222.258');
  expect(plano(formatImporte(45089.09))).toBe('$ 45.089,09');
  expect(plano(formatImporte(0.5))).toBe('$ 0,50');
  expect(formatImporte(undefined)).toBe('—');
});

test('formatDiferencia y formatDiferenciaPct llevan signo', () => {
  expect(plano(formatDiferencia(1910.91))).toBe('+$ 1.910,91');
  expect(plano(formatDiferencia(-8500))).toBe('-$ 8.500');
  expect(formatDiferencia(undefined)).toBe('—');
  expect(formatDiferenciaPct(4.24)).toBe('+4,24 %');
  expect(formatDiferenciaPct(-3.68)).toBe('-3,68 %');
  expect(formatDiferenciaPct(undefined)).toBe('—');
});

test('lee la alerta de context.publicacion.alertaPrecio', () => {
  expect(leerAlertaPrecio(conPublicacion({ publicacion: { id: 'MLA1' }, alertaPrecio: alerta }))).toEqual(alerta);
});

test('acepta importes con decimales y seguro null', () => {
  const a = { ...alerta, caso: 'ml_mas_caro', urgente: false, precioErp: 45089.09, seguro: null, precioEsperado: 45089.09, precioMl: 47000, diferencia: 1910.91, diferenciaPct: 4.24 };
  expect(leerAlertaPrecio(conPublicacion({ alertaPrecio: a }))).toEqual(a);
});

test('null, ausente o sin context.publicacion: no hay alerta', () => {
  expect(leerAlertaPrecio(conPublicacion({ alertaPrecio: null }))).toBeNull();
  expect(leerAlertaPrecio(conPublicacion({ publicacion: { id: 'MLA1' } }))).toBeNull();
  expect(leerAlertaPrecio({ cw_account_id: '3' })).toBeNull();
  expect(leerAlertaPrecio(conPublicacion('no es objeto'))).toBeNull();
});

test('context.publicacion como JSON en texto también se lee', () => {
  expect(leerAlertaPrecio(conPublicacion(JSON.stringify({ alertaPrecio: alerta })))).toEqual(alerta);
});

test('inválida (caso desconocido, número como texto, falta un campo): no hay alerta, no tira', () => {
  expect(leerAlertaPrecio(conPublicacion({ alertaPrecio: { ...alerta, caso: 'otro' } }))).toBeNull();
  expect(leerAlertaPrecio(conPublicacion({ alertaPrecio: { ...alerta, precioMl: '222258' } }))).toBeNull();
  const { diferencia, ...sinDiferencia } = alerta;
  expect(leerAlertaPrecio(conPublicacion({ alertaPrecio: sinDiferencia }))).toBeNull();
  expect(leerAlertaPrecio(conPublicacion({ alertaPrecio: { ...alerta, precioMl: Number.NaN } }))).toBeNull();
});

test('ignora campos extra que no están en el contrato', () => {
  expect(leerAlertaPrecio(conPublicacion({ alertaPrecio: { ...alerta, otro: 1 } }))).toEqual(alerta);
});

// Respuestas reales de /contexto (Repuestos Roma API, MLA785831612 y MLA826141402).
test('ejemplos reales de la API: ML más barato y ML más caro, sin seguro', () => {
  const barato = { tipo: 'precio', caso: 'ml_mas_barato', urgente: false, precioMl: 255232, precioErp: 267994, seguro: null, precioEsperado: 267994, diferencia: -12762, diferenciaPct: -4.76, listaCodigo: 'LM' };
  const caro = { tipo: 'precio', caso: 'ml_mas_caro', urgente: false, precioMl: 355174, precioErp: 227402, seguro: null, precioEsperado: 227402, diferencia: 127772, diferenciaPct: 56.19, listaCodigo: 'LM' };
  expect(leerAlertaPrecio(conPublicacion({ publicacion: { id: 'MLA785831612' }, alertaPrecio: barato }))).toEqual(barato);
  expect(leerAlertaPrecio(conPublicacion({ publicacion: { id: 'MLA826141402' }, alertaPrecio: caro }))).toEqual(caro);
});
