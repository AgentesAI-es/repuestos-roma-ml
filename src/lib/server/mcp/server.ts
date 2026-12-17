import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'astro/zod';
import { BusquedaInvalida, buscarRevisadas, listarRevisadas, obtenerRevisada } from './respuestas';

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato YYYY-MM-DD');

const texto = (valor: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(valor, null, 2) }],
});

/** Un servidor por request (stateless): solo registra las tools. */
export function crearServidorMcp() {
  const server = new McpServer({ name: 'repuestos-roma-respuestas-revisadas', version: '1.0.0' });

  server.registerTool(
    'listar_respuestas_revisadas',
    {
      description:
        'Lista las respuestas del agente que una persona revisó en el panel (aprobadas tal cual o editadas), de la más reciente a la más vieja, ' +
        'con el texto de la pregunta de Mercado Libre y el título de la publicación. ' +
        'Las que tienen editada=true muestran qué corrigió una persona (respuesta_agente vs respuesta_final): son las más útiles para mejorar al agente. ' +
        'Nunca incluye respuestas pendientes. Si ML falla para una fila, pregunta y publicacion vienen en null.',
      inputSchema: {
        estado: z.enum(['aprobado', 'editado', 'todas']).default('todas').describe('Filtra por estado; "editado" trae solo las corregidas'),
        desde: dia.optional().describe('Revisadas desde este día (YYYY-MM-DD, hora de Argentina)'),
        hasta: dia.optional().describe('Revisadas hasta este día inclusive (YYYY-MM-DD, hora de Argentina)'),
        connection_id: z.number().int().positive().optional().describe('Id de la cuenta de ML'),
        limite: z.number().int().min(1).max(50).default(20).describe('Cantidad por página (1-50)'),
        offset: z.number().int().min(0).default(0).describe('Cuántas saltear, para paginar'),
      },
      outputSchema: {
        total: z.number(),
        offset: z.number(),
        items: z.array(z.record(z.string(), z.unknown())),
      },
    },
    async ({ estado, desde, hasta, connection_id, limite, offset }) => {
      const r = await listarRevisadas({ estado, desde, hasta, connectionId: connection_id, limite, offset });
      return { ...texto(r), structuredContent: r as unknown as Record<string, unknown> };
    },
  );

  server.registerTool(
    'buscar_respuestas_revisadas',
    {
      description:
        'Busca texto libre en las respuestas revisadas (aprobadas o editadas): en respuesta_agente (lo que propuso el agente) y en respuesta_final (lo que se envió). ' +
        'No distingue mayúsculas ni acentos y ignora espacios, guiones y signos: "poly v", "Poly-V" y "polyv" encuentran lo mismo. ' +
        'NO busca en el texto de la pregunta del comprador (no se guarda). ' +
        'Salida liviana (sin llamar a ML): por cada coincidencia, question_id, fechas, revisor, estado y un fragmento corto con el término en cada campo (null si ese campo no coincide); ' +
        'después abrí el detalle con obtener_respuesta_revisada. ' +
        'La fecha de la pregunta no se guarda: desde/hasta (YYYY-MM-DD, hora de Argentina) filtran por la fecha de REVISIÓN por defecto; ' +
        'con fecha_por="propuesta" filtran por la fecha en que el agente propuso la respuesta (aprox. la fecha de la pregunta). ' +
        'De la más recientemente revisada a la más vieja. Nunca incluye pendientes.',
      inputSchema: {
        q: z.string().min(1).describe('Texto a buscar; debe tener al menos una letra o número'),
        estado: z.enum(['aprobado', 'editado', 'todas']).default('todas').describe('Filtra por estado; "editado" trae solo las corregidas'),
        desde: dia.optional().describe('Desde este día (YYYY-MM-DD, hora de Argentina); ver fecha_por'),
        hasta: dia.optional().describe('Hasta este día inclusive (YYYY-MM-DD, hora de Argentina); ver fecha_por'),
        fecha_por: z
          .enum(['revision', 'propuesta'])
          .default('revision')
          .describe('Qué fecha filtran desde/hasta: "revision" (cuándo se revisó, default) o "propuesta" (cuándo propuso el agente, ≈ fecha de la pregunta)'),
        revisor: z.string().optional().describe('Quien revisó (sin distinguir mayúsculas; nombre completo tal como figura)'),
        connection_id: z.number().int().positive().optional().describe('Id de la cuenta de ML'),
        limite: z.number().int().min(1).max(50).default(20).describe('Cantidad por página (1-50)'),
        offset: z.number().int().min(0).default(0).describe('Cuántas saltear, para paginar'),
      },
      outputSchema: {
        total: z.number(),
        offset: z.number(),
        items: z.array(z.record(z.string(), z.unknown())),
      },
    },
    async ({ q, estado, desde, hasta, fecha_por, revisor, connection_id, limite, offset }) => {
      try {
        const r = await buscarRevisadas({ q, estado, desde, hasta, fechaPor: fecha_por, revisor, connectionId: connection_id, limite, offset });
        return { ...texto(r), structuredContent: r as unknown as Record<string, unknown> };
      } catch (e) {
        if (e instanceof BusquedaInvalida) return { isError: true, content: [{ type: 'text' as const, text: e.message }] };
        throw e;
      }
    },
  );

  server.registerTool(
    'obtener_respuesta_revisada',
    {
      description:
        'Devuelve la respuesta revisada (aprobada o editada) de una pregunta de Mercado Libre, con el texto de la pregunta y el título de la publicación. ' +
        'Si editada=true, compará respuesta_agente con respuesta_final para ver qué corrigió la persona. Falla si la pregunta no existe o sigue pendiente.',
      inputSchema: { question_id: z.string().regex(/^\d+$/, 'Solo dígitos').describe('Id de la pregunta de ML') },
    },
    async ({ question_id }) => {
      const item = await obtenerRevisada(question_id);
      if (!item) {
        return { isError: true, content: [{ type: 'text' as const, text: 'No hay respuesta revisada para esa pregunta' }] };
      }
      return texto(item);
    },
  );

  return server;
}
