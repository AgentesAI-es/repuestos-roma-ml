import type { APIRoute } from 'astro';
import { MCP_API_KEY } from 'astro:env/server';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { crearServidorMcp } from '../lib/server/mcp/server';

/**
 * MCP remoto (Streamable HTTP, stateless) con las respuestas del agente que
 * una persona aprobó o editó. Fuera del login del panel (lo deja pasar el
 * middleware): se autentica con `Authorization: Bearer <MCP_API_KEY>`.
 *
 *   401 key inválida o ausente · 503 sin MCP_API_KEY configurada
 *   (ambos antes de tocar la base)
 */
export const POST: APIRoute = async ({ request }) => {
  if (!MCP_API_KEY) return jsonError(503, 'MCP_API_KEY no configurada: el MCP está deshabilitado.');
  const auth = request.headers.get('authorization') ?? '';
  const key = auth.match(/^Bearer\s+(.+)$/i)?.[1] ?? '';
  if (!iguales(key, MCP_API_KEY)) return jsonError(401, 'API key inválida o ausente.');

  // Sin sesión: un servidor y un transporte por request, con respuesta JSON.
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  const server = crearServidorMcp();
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await transport.close();
    await server.close();
  }
};

// Stateless: no hay stream de notificaciones (GET) ni sesión que cerrar (DELETE).
const noPermitido = () =>
  new Response(
    JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null }),
    { status: 405, headers: { 'content-type': 'application/json', allow: 'POST' } },
  );
export const GET: APIRoute = noPermitido;
export const DELETE: APIRoute = noPermitido;

const jsonError = (status: number, message: string) =>
  Response.json({ jsonrpc: '2.0', error: { code: -32001, message }, id: null }, { status });

/** Comparación en tiempo constante (no corta en el primer byte distinto). */
function iguales(a: string, b: string) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < y.length; i++) diff |= (x[i] ?? 0) ^ y[i];
  return diff === 0;
}
