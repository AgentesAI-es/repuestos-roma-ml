import { expect, test } from 'vitest';
import { leerAlertaPrecio } from './alertas';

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
