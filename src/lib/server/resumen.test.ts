import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('astro:env/server', () => ({ ML_API_URL: 'http://ml.test', ML_API_TOKEN: 'tok' }));
const pendientes = vi.hoisted(() => vi.fn());
vi.mock('../agent-responses', () => ({ countPending: pendientes }));

const { claveRango, invalidarResumen, obtenerResumen, ultimoResumen } = await import('./resumen');

const urls: URL[] = [];
beforeEach(() => {
  urls.length = 0;
  pendientes.mockReset();
  pendientes.mockResolvedValue(4);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL) => {
      urls.push(url);
      // El total depende del rango pedido: así se nota si se mezclan.
      const total = url.searchParams.get('from_date') ? 5 : 100;
      return new Response(JSON.stringify({ total, questions: [] }), { status: 200 });
    }),
  );
});

describe('claveRango', () => {
  it('rangos distintos, claves distintas; iguales, la misma', () => {
    expect(claveRango({ desde: 'a', hasta: 'b' })).toBe(claveRango({ desde: 'a', hasta: 'b' }));
    expect(claveRango({ desde: 'a' })).not.toBe(claveRango({ hasta: 'a' }));
    expect(claveRango()).toBe(claveRango({}));
  });
});

describe('obtenerResumen', () => {
  const rango = { desde: '2026-11-18T03:00:00.000Z', hasta: '2026-11-30T02:59:59.999Z' };

  it('pide a ML y a countPending con el rango', async () => {
    const r = await obtenerResumen(1, rango);
    expect(r).toEqual({ connection: 1, sinResponder: 5, respondidas: 5, pendientes: 4, sinResponderParcial: false, respondidasParcial: false });
    expect(urls.map((u) => [u.searchParams.get('status'), u.searchParams.get('from_date'), u.searchParams.get('to_date')])).toEqual([
      ['UNANSWERED', rango.desde, rango.hasta],
      ['ANSWERED', rango.desde, rango.hasta],
    ]);
    expect(pendientes).toHaveBeenCalledWith(1, { desde: rango.desde, hasta: rango.hasta });
  });

  it('sin rango no manda fechas (comportamiento anterior)', async () => {
    const r = await obtenerResumen(2);
    expect(r.sinResponder).toBe(100);
    expect(urls.every((u) => !u.searchParams.has('from_date') && !u.searchParams.has('to_date'))).toBe(true);
  });

  it('cada rango tiene su caché: no se mezclan los números', async () => {
    await obtenerResumen(3, rango);
    await obtenerResumen(3);
    expect(ultimoResumen(3, rango)?.sinResponder).toBe(5);
    expect(ultimoResumen(3)?.sinResponder).toBe(100);
    expect(ultimoResumen(3, { desde: 'otro' })).toBeNull();
  });

  it('mismo rango dentro del TTL: no vuelve a pedir', async () => {
    await obtenerResumen(4, rango);
    const antes = urls.length;
    await obtenerResumen(4, rango);
    expect(urls.length).toBe(antes);
  });

  it('invalidarResumen vence todos los rangos de la cuenta y solo esa', async () => {
    await obtenerResumen(5, rango);
    await obtenerResumen(5);
    await obtenerResumen(6);
    invalidarResumen(5);
    const antes = urls.length;
    await obtenerResumen(5, rango);
    await obtenerResumen(5);
    expect(urls.length).toBe(antes + 4);
    await obtenerResumen(6);
    expect(urls.length).toBe(antes + 4);
    expect(ultimoResumen(5, rango)).not.toBeNull();
  });
});

describe('total parcial de la integración', () => {
  it('marca el conteo cuyo total es una cota inferior (total_is_partial)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: URL) => {
        const parcial = url.searchParams.get('status') === 'ANSWERED';
        return new Response(JSON.stringify({ total: parcial ? 1050 : 3, total_is_partial: parcial, questions: [] }), { status: 200 });
      }),
    );
    const r = await obtenerResumen(7, { desde: '2026-06-01T03:00:00.000Z' });
    expect(r).toEqual({ connection: 7, sinResponder: 3, respondidas: 1050, pendientes: 4, sinResponderParcial: false, respondidasParcial: true });
  });
});
