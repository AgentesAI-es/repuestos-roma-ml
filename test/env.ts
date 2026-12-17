/**
 * `astro:env/server` para los tests. Cada archivo de test hace
 *
 *   vi.mock('astro:env/server', () => import('<ruta>/test/env'))
 *
 * y cambia las variables con `setEnv({ ... })`; `resetEnv()` vuelve a estos
 * valores. Son `let` exportados: los módulos que las importan por nombre ven
 * el cambio (bindings vivos de ESM).
 */
/** Postgres descartable para los tests de integración (sin @types/node en el proyecto). */
export const TEST_DATABASE_URL = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env
  .TEST_DATABASE_URL;

export let DATABASE_URL: string | undefined;
export let TOOL_API_KEY: string | undefined;
export let MCP_API_KEY: string | undefined;
export let CHATWOOT_URL: string | undefined;
export let CHATWOOT_BOT_TOKEN: string | undefined;
export let CHATWOOT_ACCOUNT_ID: number | undefined;
export let CHATWOOT_ADMIN_TOKEN: string | undefined;
export let CHATWOOT_TIMEOUT_MS: number;
export let ML_RESPUESTA_PUBLICA: boolean;
export let FORZAR_REVISION: boolean;
export let ML_API_URL: string;
export let ML_API_TOKEN: string | undefined;
export let ERP_API_URL: string | undefined;
export let ERP_API_KEY: string | undefined;
export let OPENROUTER_API_KEY: string | undefined;
export let OPENROUTER_URL: string;
export let OPENROUTER_TIMEOUT_MS: number;
export let JEV_MODEL: string;

interface Env {
  DATABASE_URL?: string;
  TOOL_API_KEY?: string;
  MCP_API_KEY?: string;
  CHATWOOT_URL?: string;
  CHATWOOT_BOT_TOKEN?: string;
  CHATWOOT_ACCOUNT_ID?: number;
  CHATWOOT_ADMIN_TOKEN?: string;
  CHATWOOT_TIMEOUT_MS?: number;
  ML_RESPUESTA_PUBLICA?: boolean;
  ML_API_URL?: string;
  ML_API_TOKEN?: string;
  ERP_API_URL?: string;
  ERP_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  OPENROUTER_URL?: string;
  OPENROUTER_TIMEOUT_MS?: number;
  JEV_MODEL?: string;
  FORZAR_REVISION?: boolean;
}

export function setEnv(v: Env) {
  if ('DATABASE_URL' in v) DATABASE_URL = v.DATABASE_URL;
  if ('TOOL_API_KEY' in v) TOOL_API_KEY = v.TOOL_API_KEY;
  if ('MCP_API_KEY' in v) MCP_API_KEY = v.MCP_API_KEY;
  if ('CHATWOOT_URL' in v) CHATWOOT_URL = v.CHATWOOT_URL;
  if ('CHATWOOT_BOT_TOKEN' in v) CHATWOOT_BOT_TOKEN = v.CHATWOOT_BOT_TOKEN;
  if ('CHATWOOT_ACCOUNT_ID' in v) CHATWOOT_ACCOUNT_ID = v.CHATWOOT_ACCOUNT_ID;
  if ('CHATWOOT_ADMIN_TOKEN' in v) CHATWOOT_ADMIN_TOKEN = v.CHATWOOT_ADMIN_TOKEN;
  if ('CHATWOOT_TIMEOUT_MS' in v) CHATWOOT_TIMEOUT_MS = v.CHATWOOT_TIMEOUT_MS!;
  if ('ML_RESPUESTA_PUBLICA' in v) ML_RESPUESTA_PUBLICA = v.ML_RESPUESTA_PUBLICA!;
  if ('ML_API_URL' in v) ML_API_URL = v.ML_API_URL!;
  if ('ML_API_TOKEN' in v) ML_API_TOKEN = v.ML_API_TOKEN;
  if ('ERP_API_URL' in v) ERP_API_URL = v.ERP_API_URL;
  if ('ERP_API_KEY' in v) ERP_API_KEY = v.ERP_API_KEY;
  if ('OPENROUTER_API_KEY' in v) OPENROUTER_API_KEY = v.OPENROUTER_API_KEY;
  if ('OPENROUTER_URL' in v) OPENROUTER_URL = v.OPENROUTER_URL!;
  if ('OPENROUTER_TIMEOUT_MS' in v) OPENROUTER_TIMEOUT_MS = v.OPENROUTER_TIMEOUT_MS!;
  if ('JEV_MODEL' in v) JEV_MODEL = v.JEV_MODEL!;
  if ('FORZAR_REVISION' in v) FORZAR_REVISION = v.FORZAR_REVISION!;
}

export function resetEnv() {
  DATABASE_URL = TEST_DATABASE_URL;
  TOOL_API_KEY = 'clave-tools';
  MCP_API_KEY = 'clave-mcp';
  CHATWOOT_URL = 'https://chat.example.com';
  CHATWOOT_BOT_TOKEN = undefined;
  CHATWOOT_ACCOUNT_ID = undefined;
  CHATWOOT_ADMIN_TOKEN = undefined;
  CHATWOOT_TIMEOUT_MS = 8000;
  ML_RESPUESTA_PUBLICA = false;
  FORZAR_REVISION = false;
  ML_API_URL = 'https://ml.example.com';
  ML_API_TOKEN = undefined;
  ERP_API_URL = undefined;
  ERP_API_KEY = undefined;
  OPENROUTER_API_KEY = undefined;
  OPENROUTER_URL = 'https://openrouter.ai';
  OPENROUTER_TIMEOUT_MS = 5000;
  JEV_MODEL = 'typesafe/jev-1.16';
}

resetEnv();
