// @ts-check
import { defineConfig, envField } from 'astro/config';
import node from '@astrojs/node';
import tailwindcss from '@tailwindcss/vite';

// Dominios en los que se confía para Host y X-Forwarded-* (ver `security`),
// separados por coma: `**.example.com,panel.otro.com`. Se lee AL COMPILAR: en
// Docker llega como build arg (docker-compose.yml -> Dockerfile).
const allowedDomains = (process.env.ALLOWED_DOMAINS ?? '')
  .split(',')
  .map((/** @type {string} */ d) => d.trim())
  .filter(Boolean)
  .map((/** @type {string} */ hostname) => ({ hostname, protocol: 'https' }));

export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  vite: { plugins: [tailwindcss()] },
  session: false,
  security: {
    checkOrigin: true,
    // Detrás de Traefik (Dokploy) el request llega por http interno. Astro 7
    // ignora Host y X-Forwarded-* salvo para estos dominios: sin esto la app
    // cree estar en http://localhost:4321, el Origin del navegador
    // (https://<dominio>) no coincide y checkOrigin rechaza con 403 los forms
    // (aprobar / editar). Verificado simulando los headers de Traefik.
    allowedDomains,
  },
  env: {
    schema: {
      // Todas 'secret': se leen en runtime (variables del contenedor), no se hornean en el build.
      // API de Mercado Libre (preguntas)
      ML_API_URL: envField.string({ context: 'server', access: 'secret' }),
      ML_API_TOKEN: envField.string({ context: 'server', access: 'secret', optional: true }),
      ML_CONNECTION_ID: envField.string({ context: 'server', access: 'secret', optional: true }),

      // API del ERP (una réplica): la pestaña "Artículo" del detalle.
      // Vacía = la pestaña avisa que no está configurada; el resto anda igual.
      ERP_API_URL: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Va en `x-api-key` (el `API_KEY` de esa API).
      ERP_API_KEY: envField.string({ context: 'server', access: 'secret', optional: true }),

      // Postgres propio: la tabla respuesta_agente (cola de revisión). Las
      // migraciones se aplican solas al primer uso. Vacío = panel sin datos del agente.
      DATABASE_URL: envField.string({ context: 'server', access: 'secret', optional: true }),

      // Tools del agente (POST /api/tool-execution): la key que manda el framework
      // en `x-api-key` (o `?apiKey=`). Vacía = endpoint deshabilitado (503).
      TOOL_API_KEY: envField.string({ context: 'server', access: 'secret', optional: true }),
      MCP_API_KEY: envField.string({ context: 'server', access: 'secret', optional: true }),

      // OpenRouter (API de Decisions): da acceso a Jev (TypeSafe) para clasificar las ediciones
      // grandes de las respuestas revisadas. Sin clave solo se clasifica lo que resuelven las reglas.
      OPENROUTER_API_KEY: envField.string({ context: 'server', access: 'secret', optional: true }),
      OPENROUTER_URL: envField.string({ context: 'server', access: 'secret', default: 'https://openrouter.ai' }),
      OPENROUTER_TIMEOUT_MS: envField.number({ context: 'server', access: 'secret', default: 5000 }),
      // Fijo a una versión: que un modelo nuevo no cambie las clases de un día para otro.
      JEV_MODEL: envField.string({ context: 'server', access: 'secret', default: 'typesafe/jev-1.16' }),

      // Chatwoot: acceso embebido (sección custom del sidebar) y destino de las
      // respuestas del agente y de las notas de revisión.
      CHATWOOT_URL: envField.string({ context: 'server', access: 'secret', optional: true }),
      CHATWOOT_ACCOUNT_ID: envField.number({ context: 'server', access: 'secret', optional: true }),
      SESSION_SECRET: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Token del bot. Si está vacío, enviar_respuesta usa el `context.bot_key` del
      // framework; aprobar/editar desde el panel lo necesita (ahí no hay bot_key).
      CHATWOOT_BOT_TOKEN: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Token de un usuario (no del bot, que da 401 al buscar): "Responder" lo usa para
      // encontrar la conversación de la pregunta y para enviar la respuesta.
      CHATWOOT_ADMIN_TOKEN: envField.string({ context: 'server', access: 'secret', optional: true }),
      CHATWOOT_TIMEOUT_MS: envField.number({ context: 'server', access: 'secret', default: 8000 }),
      // Un mensaje público en el inbox de ML se publica como respuesta en Mercado
      // Libre y no se puede deshacer. Apagado, todo sale como nota privada.
      ML_RESPUESTA_PUBLICA: envField.boolean({ context: 'server', access: 'secret', default: false }),
      // Todo lo que manda el agente va a la cola de revisión, aunque pida revision: false.
      FORZAR_REVISION: envField.boolean({ context: 'server', access: 'secret', default: false }),

      // Protección básica del panel para acceso directo fuera de Chatwoot
      DASHBOARD_USER: envField.string({ context: 'server', access: 'secret', optional: true }),
      DASHBOARD_PASSWORD: envField.string({ context: 'server', access: 'secret', optional: true }),
    },
  },
});
