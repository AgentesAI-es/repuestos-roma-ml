import { expect, test, vi } from 'vitest';
import { formatDiferencia, formatDiferenciaPct, formatImporte, entradasDetalle, leerAlertas, leerDetalle } from './alertas';

const detalle = {
  caso: 'ml_mas_barato',
  precioMl: 222258,
  precioErp: 222258,
  seguro: { codigo: 'SEGURO', importe: 8500 },
  precioEsperado: 230758,
  diferencia: -8500,
  diferenciaPct: -3.68,
  listaCodigo: 'LM',
};
const alerta = { tipo: 'precio', urgente: true, titulo: 'ML más barato que el ERP', clave: 'MLA1', detalle };

const conPublicacion = (publicacion: unknown) => ({ cw_account_id: '3', publicacion });

// Intl separa el símbolo con un espacio no separable.
const plano = (s: string) => s.replace(/\s/g, ' ');

test('leerDetalle: lo que falta o está mal queda afuera, el resto se muestra', () => {
  expect(leerDetalle(detalle)).toEqual(detalle);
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

const leer = (...alertas: unknown[]) => leerAlertas(conPublicacion({ alertas }));

test('el ejemplo del contrato (S1) se lee tal cual', () => {
  const ejemplo = JSON.parse(
    '{"tipo":"precio","urgente":false,"titulo":"ML más barato que el ERP","clave":"MLA785831612","detalle":{"caso":"ml_mas_barato","precioMl":255232,"precioErp":267994,"seguro":null,"precioEsperado":267994,"diferencia":-12762,"diferenciaPct":-4.76,"listaCodigo":"LM"}}',
  );
  expect(leer(ejemplo)).toEqual([ejemplo]);
});

test('acepta importes con decimales y seguro null; sin clave (ausente o null) queda null', () => {
  const d = { ...detalle, caso: 'ml_mas_caro', precioErp: 45089.09, seguro: null, precioEsperado: 45089.09, precioMl: 47000, diferencia: 1910.91, diferenciaPct: 4.24 };
  const { clave, ...sinClave } = { ...alerta, detalle: d };
  expect(leer(sinClave, { ...sinClave, clave: null })).toEqual([{ ...sinClave, clave: null }, { ...sinClave, clave: null }]);
});

test('lista vacía, ausente, que no es lista o sin context.publicacion: no hay alertas', () => {
  expect(leer()).toEqual([]);
  expect(leerAlertas(conPublicacion({ publicacion: { id: 'MLA1' } }))).toEqual([]);
  expect(leerAlertas(conPublicacion({ alertas: alerta }))).toEqual([]);
  expect(leerAlertas(conPublicacion({ alertas: null }))).toEqual([]);
  expect(leerAlertas({ cw_account_id: '3' })).toEqual([]);
  expect(leerAlertas(conPublicacion('no es objeto'))).toEqual([]);
  expect(leerAlertas(conPublicacion('null'))).toEqual([]);
});

test('alertaPrecio y context.alertas se ignoran', () => {
  expect(leerAlertas(conPublicacion({ alertaPrecio: { tipo: 'precio', urgente: true, ...detalle } }))).toEqual([]);
  expect(leerAlertas({ alertas: [alerta] })).toEqual([]);
});

test('context.publicacion como JSON en texto también se lee', () => {
  expect(leerAlertas(conPublicacion(JSON.stringify({ alertas: [alerta] })))).toEqual([alerta]);
});

test('cada alerta se valida por separado: las inválidas se descartan y las válidas quedan', () => {
  const { titulo, ...sinTitulo } = alerta;
  const { diferencia, ...sinDiferencia } = detalle;
  const invalidas = [
    null,
    'texto',
    sinTitulo,
    { ...alerta, titulo: '   ' },
    { ...alerta, tipo: '' },
    { ...alerta, urgente: 'true' },
    { ...alerta, clave: '' },
    { ...alerta, clave: 12 },
    { ...alerta, clave: 'x'.repeat(501) },
    { ...alerta, clave: '   ' },
    { ...alerta, detalle: null },
    { ...alerta, detalle: { ...detalle, caso: 'otro' } },
    { ...alerta, detalle: { ...detalle, precioMl: '222258' } },
    { ...alerta, detalle: { ...detalle, precioMl: Number.NaN } },
    { ...alerta, detalle: sinDiferencia },
    { tipo: 'spam', urgente: false, titulo: 'Spam', detalle: ['no es objeto'] },
    { tipo: 'spam', urgente: false, titulo: 'Spam' },
  ];
  for (const x of invalidas) expect(leer(x)).toEqual([]);
  expect(leer(...invalidas, alerta)).toEqual([alerta]);
});

test('otro tipo se acepta con su detalle tal cual', () => {
  const spam = { tipo: 'spam', urgente: false, titulo: 'Posible spam', detalle: { puntaje: 0.9, enlaces: ['x.com'], extra: null } };
  expect(leer(spam)).toEqual([{ ...spam, clave: null }]);
});

test('en precio se ignoran campos extra que no están en el contrato', () => {
  expect(leer({ ...alerta, otro: 1, detalle: { ...detalle, otro: 1 } })).toEqual([alerta]);
});

// Respuestas reales de /contexto (Repuestos Roma API, MLA785831612 y MLA826141402), en la forma nueva.
test('ejemplos reales de la API: ML más barato y ML más caro, sin seguro', () => {
  const barato = { tipo: 'precio', urgente: false, titulo: 'ML más barato que el ERP', clave: 'MLA785831612', detalle: { caso: 'ml_mas_barato', precioMl: 255232, precioErp: 267994, seguro: null, precioEsperado: 267994, diferencia: -12762, diferenciaPct: -4.76, listaCodigo: 'LM' } };
  const caro = { tipo: 'precio', urgente: false, titulo: 'ML más caro que el ERP', clave: 'MLA826141402', detalle: { caso: 'ml_mas_caro', precioMl: 355174, precioErp: 227402, seguro: null, precioEsperado: 227402, diferencia: 127772, diferenciaPct: 56.19, listaCodigo: 'LM' } };
  expect(leer(barato)).toEqual([barato]);
  expect(leer(caro)).toEqual([caro]);
});

test('entradasDetalle: pares clave/valor como texto para los tipos sin vista propia', () => {
  expect(entradasDetalle({ motivo: 'enlace', puntaje: 0.9, lista: ['a'], nada: null })).toEqual([
    ['motivo', 'enlace'],
    ['puntaje', '0.9'],
    ['lista', '["a"]'],
    ['nada', '—'],
  ]);
  expect(entradasDetalle(null)).toEqual([]);
  expect(entradasDetalle(['a'])).toEqual([]);
});

test('la clave se guarda tal cual (sin recortar): claves distintas no se mezclan', () => {
  const [a] = leer({ ...alerta, clave: 'SKU-42 ' });
  expect(a!.clave).toBe('SKU-42 ');
});

test('un ítem inválido se descarta con console.error (índice, tipo y motivo), sin volcar el detalle', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const { titulo, ...sinTitulo } = alerta;
    const precioMal = { ...alerta, detalle: { ...detalle, precioMl: 'SECRETO-123' } };
    expect(leer(alerta, sinTitulo, precioMal)).toEqual([alerta]);
    expect(error).toHaveBeenCalledTimes(2);
    const [primero, segundo] = error.mock.calls.map((c) => c.join(' '));
    expect(primero).toMatch(/ítem 1.*tipo precio.*titulo/);
    expect(segundo).toMatch(/ítem 2.*tipo precio.*precioMl/);
    expect(segundo).not.toContain('SECRETO-123');
  } finally {
    error.mockRestore();
  }
});

test('alertas que no es lista se loguea; ausente o null no', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    expect(leerAlertas(conPublicacion({ alertas: { tipo: 'precio' } }))).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockClear();
    leerAlertas(conPublicacion({}));
    leerAlertas(conPublicacion({ alertas: null }));
    leerAlertas(conPublicacion({ alertas: [] }));
    expect(error).not.toHaveBeenCalled();
  } finally {
    error.mockRestore();
  }
});
