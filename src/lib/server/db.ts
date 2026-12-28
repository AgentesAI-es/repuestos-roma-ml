/**
 * Postgres propio del panel: la cola de revisión (`respuesta_agente`).
 *
 * Una conexión perezosa: el panel arranca y muestra las preguntas de ML
 * aunque la base no esté configurada o no responda. Las migraciones se aplican
 * solas en el primer uso, dentro de un advisory lock (dos procesos arrancando
 * a la vez no las corren dos veces), y quedan anotadas en `_migraciones`.
 *
 * Una migración nueva se agrega al final de MIGRACIONES; nunca se edita una
 * ya aplicada.
 */
import postgres from 'postgres';
import { DATABASE_URL } from 'astro:env/server';

export type Sql = postgres.Sql;

const MIGRACIONES: { nombre: string; sql: string }[] = [
  {
    nombre: '0001_respuesta_agente',
    sql: `
      CREATE TYPE estado_revision AS ENUM ('pendiente', 'aprobado', 'editado');

      CREATE TABLE respuesta_agente (
        id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        creado_en           timestamptz NOT NULL DEFAULT now(),
        -- La última vez que el agente volvió a proponer (null si nunca).
        actualizado_en      timestamptz,
        -- ID de la pregunta de ML, solo dígitos. Texto: no entra en un int.
        -- Única: una fila por pregunta (ver registrarEnvio).
        question_id         varchar(20) UNIQUE,
        publicacion_id      varchar(50),
        -- Lo que propuso el agente. No se toca nunca.
        respuesta_propuesta text NOT NULL,
        -- null mientras está pendiente; la propuesta si se aprobó, el texto corregido si se editó.
        respuesta_enviada   text,
        status              estado_revision NOT NULL DEFAULT 'pendiente',
        -- Chatwoot: la nota que dejó el agente, no el mensaje del comprador.
        cw_account_id       integer,
        cw_conversation_id  integer,
        cw_message_id       integer,
        -- La cuenta de ML (conexión de la API de ML).
        meli_connection_id  integer,
        revisado_por        text,
        revisado_en         timestamptz
      );

      CREATE INDEX respuesta_agente_cuenta_status_idx
        ON respuesta_agente (meli_connection_id, status, creado_en DESC);
      CREATE INDEX respuesta_agente_publicacion_idx
        ON respuesta_agente (publicacion_id, creado_en DESC);
    `,
  },
  {
    nombre: '0002_revision_pedida',
    sql: `
      -- Lo que pidió el agente en enviar_respuesta (antes de FORZAR_REVISION):
      -- true = a revisar, false = lista para publicar. null = sin dato (filas
      -- de antes de esta migración): no entra en los % de la marca del agente.
      ALTER TABLE respuesta_agente ADD COLUMN revision_pedida boolean;
    `,
  },
  {
    nombre: '0003_clasificacion',
    sql: `
      -- Qué hizo la persona que revisó (ver src/lib/clasificacion.ts). Todo nullable:
      -- null = sin clasificar (pendientes, y revisadas que el barrido aún no alcanzó).
      ALTER TABLE respuesta_agente
        ADD COLUMN clasificacion text
          CHECK (clasificacion IN ('aprobada', 'forma', 'retoque_menor', 'complemento', 'contenido')),
        -- Solo para complemento/contenido, y solo si lo decidió el modelo.
        ADD COLUMN motivo text
          CHECK (motivo IN ('dato_marcado', 'pidio_dato_innecesario', 'falto_pedir_dato', 'detalle_util', 'stock_publicacion_tecnica')),
        ADD COLUMN clasificacion_confianza real,
        -- 'reglas' (determinística) o el id del modelo (Jev).
        ADD COLUMN clasificacion_modelo text,
        ADD COLUMN clasificado_en timestamptz;
    `,
  },
  {
    nombre: '0004_alerta',
    sql: `
      -- Alertas que manda la API de contexto del cliente (ver src/lib/alertas.ts).
      -- tipo es texto: se suman tipos (spam, prompt injection) sin migrar.
      CREATE TYPE estado_alerta AS ENUM ('pendiente', 'resuelta', 'descartada');

      CREATE TABLE alerta (
        id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        creado_en          timestamptz NOT NULL DEFAULT now(),
        -- La última vez que se repitió (null si nunca).
        actualizado_en     timestamptz,
        tipo               text NOT NULL,
        titulo             text NOT NULL,
        -- La arma quien manda la alerta; null = no se deduplica.
        clave              text,
        status             estado_alerta NOT NULL DEFAULT 'pendiente',
        -- Lo decide la API (para destacarla y ordenarla); se pisa con la última.
        urgente            boolean NOT NULL DEFAULT false,
        publicacion_id     varchar(50),
        -- La última pregunta que la disparó.
        question_id        varchar(20),
        meli_connection_id integer,
        -- Lo que mandó la API (en precio, importes en ARS con hasta 2 decimales).
        detalle            jsonb NOT NULL,
        ocurrencias        integer NOT NULL DEFAULT 1,
        resuelto_por       text,
        resuelto_en        timestamptz
      );

      -- Una sola pendiente por tipo y clave en cada cuenta: las repetidas la actualizan.
      -- La cuenta entra con coalesce: sin cuenta (null) también se deduplica, y dos cuentas no se mezclan.
      CREATE UNIQUE INDEX alerta_pendiente_unica ON alerta (tipo, clave, coalesce(meli_connection_id, 0)) WHERE status = 'pendiente';
      CREATE INDEX alerta_cuenta_status_idx ON alerta (meli_connection_id, status, urgente DESC, creado_en DESC);

      -- Las alertas que trajo cada respuesta.
      CREATE TABLE respuesta_alerta (
        respuesta_id uuid NOT NULL REFERENCES respuesta_agente (id) ON DELETE CASCADE,
        alerta_id    uuid NOT NULL REFERENCES alerta (id) ON DELETE CASCADE,
        creado_en    timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (respuesta_id, alerta_id)
      );
      CREATE INDEX respuesta_alerta_alerta_idx ON respuesta_alerta (alerta_id);
    `,
  },
];

let cliente: Sql | null = null;
let migrado: Promise<void> | null = null;

export const dbConfigurada = () => Boolean(DATABASE_URL);

/** El cliente, con las migraciones ya aplicadas. Tira si no hay `DATABASE_URL`. */
export async function db(): Promise<Sql> {
  if (!DATABASE_URL) throw new Error('DATABASE_URL no configurada');
  cliente ??= postgres(DATABASE_URL, { max: 5, onnotice: () => {} });
  // Si falla (base caída al arrancar), el próximo uso reintenta.
  migrado ??= migrar(cliente)
    .then(arrancarBarrido)
    .catch((err) => {
      migrado = null;
      throw err;
    });
  await migrado;
  return cliente;
}

/**
 * El barrido que clasifica las revisadas viejas (ver `clasificador.ts`) arranca
 * en segundo plano apenas las migraciones están aplicadas; `db()` no lo espera.
 * Import dinámico: el clasificador usa `db()` (sin ciclo de módulos al cargar).
 * En los tests (MODE=test) no arranca solo: lo llaman ellos.
 */
function arrancarBarrido() {
  if (import.meta.env.MODE === 'test') return;
  void import('./clasificador')
    .then((m) => m.iniciarBarridoUnaVez())
    .catch((err) => console.error('[clasificador] no pudo arrancar el barrido:', err instanceof Error ? err.message : err));
}

async function migrar(sql: Sql) {
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(727274)`;
    await tx`CREATE TABLE IF NOT EXISTS _migraciones (nombre text PRIMARY KEY, aplicada_en timestamptz NOT NULL DEFAULT now())`;
    const hechas = new Set((await tx<{ nombre: string }[]>`SELECT nombre FROM _migraciones`).map((m) => m.nombre));
    for (const m of MIGRACIONES) {
      if (hechas.has(m.nombre)) continue;
      await tx.unsafe(m.sql);
      await tx`INSERT INTO _migraciones (nombre) VALUES (${m.nombre})`;
      console.log(`[db] migración aplicada: ${m.nombre}`);
    }
  });
}
