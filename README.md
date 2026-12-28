# HM-ML · Human in the loop para Mercado Libre

Panel en Astro (SSR, Node) para ver las preguntas de clientes de Mercado Libre y el estado del agente que las responde.

Es dueño de la revisión humana (human in the loop) de punta a punta:

- **La tool `enviar_respuesta`** (`POST /api/tool-execution`): el agente deja su respuesta en Chatwoot y, si pide revisión, queda en la cola.
- **La cola** (`respuesta_agente`, en su propio Postgres): las propuestas pendientes, aprobadas y editadas.
- **El panel**: listado y detalle de preguntas desde la API de ML, y aprobar/editar lo pendiente.

Una instalación por cliente (cada una con su Dokploy, su base y su `.env`).

## Flujo

De la pregunta en Mercado Libre a la respuesta revisada. El original editable está en [tldraw](https://www.tldraw.com/f/ldB10cpDMX09GRh4ADZGJ?d=v-423.207.2234.1262.flujo_documentado) (página "Flujo documentado"); si se cambia allá, actualizar también este diagrama.

```mermaid
flowchart TD
    pregunta["<b>MERCADO LIBRE</b><br/>1. El comprador pregunta en una publicación"]
    inbox["<b>CHATWOOT</b><br/>2. Entra a la inbox de ML como conversación<br/>(meli_item_id, buyer_id, question_id)"]
    bot["<b>CHATWOOT</b><br/>3. Bot de Chatwoot<br/>junta los datos de la pregunta y pide el contexto"]
    contexto["<b>API ERP</b><br/>4. GET /v1/publicaciones-ml/{id}/contexto"]
    nota_ctx>"<b>Qué trae el contexto</b><br/>• artículo del ERP: precio, stock, si está de baja<br/>• preguntas anteriores del comprador<br/>• ficha de ML (marca, nro. de pieza)<br/>• respuestas relacionadas<br/>Cada parte falla sola: siempre responde 200"]
    apiml["<b>API de ML</b><br/>historial del comprador · ficha de la publicación · respuestas a otros compradores"]
    jev["<b>OpenRouter · Jev</b><br/>elige las respuestas relacionadas que sirven (hasta 5)"]
    agente["<b>FRAMEWORK DE AGENTES</b><br/>5. Agente<br/>recibe contexto + pregunta del bot"]
    compat["<b>API ERP</b><br/>6. Tool consultar_compatibilidad (opcional)<br/>POST /v1/tool-execution"]
    autopartes["<b>API de autopartes</b><br/>veredicto: compatible · incompleto · incompatible"]
    enviar["<b>HM-ML</b><br/>7. Tool enviar_respuesta<br/>POST /api/tool-execution<br/>{ respuesta, revision }"]
    q_rev{"¿revision: true?"}
    q_pub{"¿ML_RESPUESTA_PUBLICA = true?"}
    publica["<b>HM-ML → INTEGRACIÓN ML</b><br/>POST /questions/{id}/answer por question_id<br/>⚠ no se puede deshacer · no pasa por Chatwoot"]
    privada_sin["<b>CHATWOOT</b><br/>Nota privada<br/>No entra a la cola: el panel la muestra 'Sin responder'"]
    pendiente["<b>HM-ML</b><br/>8. Fila en respuesta_agente (status = pendiente)<br/>+ nota privada en Chatwoot '⏳ Pendiente de revisión'"]
    panel["<b>HM-ML · PANEL</b><br/>9. Una persona revisa la propuesta<br/>(sección del sidebar de Chatwoot)"]
    q_cambio{"¿Cambió el texto?<br/>(lo decide el servidor)"}
    aprobado["<b>Aprobar</b><br/>status = aprobado"]
    editado["<b>Editar</b><br/>status = editado"]
    guardar["<b>HM-ML</b><br/>10. Guarda el texto final y quién revisó<br/>(solo si la fila sigue pendiente)"]
    q_pub_rev{"¿ML_RESPUESTA_PUBLICA = true?"}
    nota_final["<b>CHATWOOT</b><br/>11. Nota privada con la respuesta final<br/>Si Chatwoot falla, la fila vuelve a pendiente"]
    postear["<b>HM-ML → INTEGRACIÓN ML</b><br/>11. POST /questions/{id}/answer con el texto final, por question_id<br/>⚠ no se puede deshacer · si falla, la fila vuelve a pendiente"]

    pregunta --> inbox
    inbox -- dispara --> bot
    bot -- pide / recibe contexto --> contexto
    contexto --> apiml
    apiml -- Respuestas --> jev
    jev --> contexto
    contexto -.- nota_ctx
    bot -- envía contexto + pregunta --> agente
    agente -- vehículo del comprador --> compat
    compat --> autopartes
    agente -- respuesta --> enviar
    enviar --> q_rev
    q_rev -- Sí --> pendiente
    q_rev -- No --> q_pub
    q_pub -- Sí --> publica
    q_pub -- No --> privada_sin
    pendiente --> panel
    panel --> q_cambio
    q_cambio -- No --> aprobado
    q_cambio -- Sí --> editado
    aprobado --> guardar
    editado --> guardar
    guardar --> q_pub_rev
    q_pub_rev -- No --> nota_final
    q_pub_rev -- Sí --> postear

    classDef ml fill:#fff3bf,stroke:#f08c00,color:#000
    classDef cw fill:#d0ebff,stroke:#1c7ed6,color:#000
    classDef fw fill:#e5dbff,stroke:#7048e8,color:#000
    classDef api fill:#d3f9d8,stroke:#2f9e44,color:#000
    classDef hm fill:#ffe8cc,stroke:#e8590c,color:#000
    classDef ext fill:#e9ecef,stroke:#868e96,color:#000
    class pregunta,postear ml
    class inbox,bot,publica,privada_sin,nota_final cw
    class agente fw
    class contexto,compat,nota_ctx api
    class enviar,q_rev,q_pub,q_pub_rev,pendiente,panel,q_cambio,aprobado,editado,guardar hm
    class apiml,jev,autopartes ext
```

Colores: 🟨 Mercado Libre · 🟦 Chatwoot · 🟪 Framework de agentes · 🟩 API ERP · 🟧 HM-ML · ⬜ Servicios externos.

## Variables de entorno

Ver `.env.example`. Todas se leen **en runtime**: se cargan en el contenedor, no hace falta recompilar para cambiarlas.

| Variable              | Descripción                                                        |
| --------------------- | ------------------------------------------------------------------ |
| `ML_API_URL`          | URL de la API de ML del cliente (**obligatoria**)                  |
| `ALLOWED_DOMAINS`     | Dominio del panel detrás de Traefik, o un comodín (`**.example.com`); varios separados por coma. **Se lee al compilar** (build arg): cambiarlo pide rebuild. Default del compose: `**.agentesai.es` |
| `ML_API_TOKEN`        | `API_BEARER_TOKEN` de la API de ML (**obligatoria**)               |
| `ML_CONNECTION_ID`    | Cuenta ML por defecto si hay varias (opcional)                     |
| `ERP_API_URL` | URL de la API del ERP (una réplica), para la pestaña **Artículo** del detalle. Vacía = la pestaña avisa que no está configurada |
| `ERP_API_KEY` | `API_KEY` de esa API; va en `x-api-key`                         |
| `POSTGRES_PASSWORD`   | Contraseña de la base del compose (**obligatoria**; solo letras y números: va dentro de `DATABASE_URL`) |
| `POSTGRES_USER` / `POSTGRES_DB` | Opcionales (`hmml` / `hmml`)                             |
| `DATABASE_URL`        | La arma el compose con lo anterior. En `npm run dev`, cargarla a mano. Vacía = panel sin datos del agente |
| `TOOL_API_KEY`        | Key que manda el framework del agente a `/api/tool-execution` (`x-api-key` o `?apiKey=`). Vacía = tools deshabilitadas (503) |
| `MCP_API_KEY`         | Clave del MCP `/mcp` (`Authorization: Bearer <clave>`). Separada de `TOOL_API_KEY`. Vacía = MCP deshabilitado (503) |
| `OPENROUTER_API_KEY`  | Clave de OpenRouter para el clasificador de ediciones (Jev). Opcional: sin ella solo se clasifica lo que resuelven las reglas (ver [Clasificador](#clasificador-de-ediciones)) |
| `OPENROUTER_URL`      | Base de OpenRouter (default `https://openrouter.ai`; la barra final se ignora). El pedido va a `<URL>/api/v1/decisions` |
| `OPENROUTER_TIMEOUT_MS` | Timeout del pedido al modelo (default `5000`)                  |
| `JEV_MODEL`           | Modelo de Jev (default `typesafe/jev-1.16`, fijo a una versión; `typesafe/jev-latest` seguiría la última) |
| `CHATWOOT_URL`        | URL de Chatwoot: desde donde se embebe el panel y a donde van las respuestas y notas |
| `CHATWOOT_ADMIN_TOKEN` | Token de usuario de Chatwoot: "Responder" lo usa para encontrar la conversación y dejar la nota privada (solo con `ML_RESPUESTA_PUBLICA=false`) |
| `CHATWOOT_BOT_TOKEN`  | Token del bot de Chatwoot. La tool usa el `bot_key` del contexto si está vacío; aprobar/editar lo necesita solo con `ML_RESPUESTA_PUBLICA=false` (la nota privada) |
| `CHATWOOT_TIMEOUT_MS` | Timeout de Chatwoot (default `8000`)                               |
| `ML_RESPUESTA_PUBLICA`| `true` = se publica en ML, por la integración (`POST /questions/{id}/answer`, nada pasa por Chatwoot), una respuesta del agente sin revisión, la que se aprueba o edita en el panel y la de "Responder". Default `false`: todo nota privada en Chatwoot |
| `FORZAR_REVISION`     | `true` = todo lo que manda el agente va a la cola de revisión (nota privada), aunque pida `revision: false`. Con `ML_RESPUESTA_PUBLICA=true`, solo se publica lo que se aprueba en el panel. Default `false` |
| `CHATWOOT_ACCOUNT_ID` | Cuenta de Chatwoot cuyos agentes pueden entrar (ej. `3`); también donde "Responder" busca la conversación para la nota privada |
| `SESSION_SECRET`      | Firma de la cookie de sesión. Vacía = sesiones se pierden al reiniciar |
| `DASHBOARD_USER` / `DASHBOARD_PASSWORD` | Basic Auth para acceso directo fuera de Chatwoot |

Sin `CHATWOOT_*` ni `DASHBOARD_*` el panel queda sin protección.

El token de ML nunca llega al navegador: todas las llamadas se hacen desde el servidor.

## Acceso desde Chatwoot

El panel se agrega como sección custom del sidebar de Chatwoot (Configuración → Custom sidebar sections, URL = dominio del panel). Al cargar el iframe:

1. Si no hay sesión, el panel muestra una página intermedia que le pide las credenciales a Chatwoot por `postMessage` (`CRM_AUTH_REQUEST` → `AUTH_TOKEN`), aceptando sólo mensajes con origen `CHATWOOT_URL`.
2. El servidor valida el `api_access_token` del agente contra `GET {CHATWOOT_URL}/api/v1/profile` y comprueba que pertenezca a `CHATWOOT_ACCOUNT_ID`. El token no se guarda. Del perfil toma el nombre y el **rol del agente en esa cuenta** (`accounts[].role` de `CHATWOOT_ACCOUNT_ID`, no el `role` de la cuenta activa): `administrator` o, cualquier otro valor, agente.
3. Se crea una cookie firmada (`hmml_session`, 8 h, `SameSite=None; Partitioned`) con id, nombre y rol, y se recarga la página.

Abierto fuera de Chatwoot, redirige a `/login` (Basic Auth) si está configurado. El panel sólo se puede embeber desde `CHATWOOT_URL` (`frame-ancestors`).

**Solo administradores.** Las estadísticas (el botón de la bandeja y `/estadisticas`, que responde 403 al resto aunque se escriba la URL) son para administradores: un agente de Chatwoot con rol `administrator` en la cuenta, el usuario del Basic Auth del panel (acceso de dueño) o cualquiera si el panel no tiene ningún acceso configurado. Una sesión de antes de guardar el rol cuenta como agente hasta volver a entrar. Alertas y el resto del panel, para todos.

## Desarrollo

```bash
cp .env.example .env   # completar ML_API_TOKEN (y DATABASE_URL para la cola)
npm install
npm run dev            # http://localhost:4321
npm test               # vitest; los de la base corren solo con TEST_DATABASE_URL
```

Los tests de `revision-db.int.test.ts` necesitan un Postgres descartable (borran filas):

```bash
docker run -d --rm --name hmml-test-pg -e POSTGRES_PASSWORD=test -p 55432:5432 postgres:17-alpine
TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:55432/postgres npm test
```

## Docker / Dokploy

1. En Dokploy crear un servicio **Docker Compose** apuntando a este repo (`docker-compose.yml`).
2. En **Environment** cargar las variables de `.env.example`, al menos `ML_API_TOKEN`, `ML_CONNECTION_ID` (el **id numérico** de la cuenta default, ej. `8`), `POSTGRES_PASSWORD`, `TOOL_API_KEY`, `MCP_API_KEY`, `CHATWOOT_URL`, `CHATWOOT_BOT_TOKEN`, `CHATWOOT_ADMIN_TOKEN` (para "Responder"), `CHATWOOT_ACCOUNT_ID`, `DASHBOARD_USER` y `DASHBOARD_PASSWORD`.
3. En **Domains** asignar el dominio al servicio `web`, puerto `4321`, con HTTPS. **El dominio tiene que estar cubierto por `ALLOWED_DOMAINS`** (default `**.agentesai.es`). Si no, Astro ignora los headers de Traefik y los forms (aprobar / editar) dan 403 "Cross-site POST form submissions are forbidden".
4. Deploy. Healthcheck: `GET /health`, que queda público aunque haya Basic Auth. Con base, también la prueba (503 si no responde): así las migraciones se aplican al arrancar.

`web` va en `dokploy-network` (externa), que es la red por la que Traefik lo alcanza, y en `default` con `db`. La base no se publica: solo `web` la ve. Sus datos viven en el volumen `db-data`.

Local:

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml up --build
```

## Tool `enviar_respuesta` (`POST /api/tool-execution`)

El framework del agente manda el sobre de siempre y se enruta por `tool`. Queda fuera del login del panel: se autentica con `TOOL_API_KEY`.

```
POST /api/tool-execution
x-api-key: {TOOL_API_KEY}

{ "tool": "enviar_respuesta",
  "payload": { "respuesta": "...", "revision": true },
  "context": { "cw_account_id": "3", "cw_conversation_id": "6459", "bot_key": "...",
               "question_id": "meli_q_13662962403", "meli_connection_id": "8", "meli_item_id": "MLA704095902" } }
```

- **Si la respuesta es pública** (el agente no pide revisión Y `ML_RESPUESTA_PUBLICA=true`) se publica en Mercado Libre por la integración (`POST /questions/{id}/answer`), con el `question_id` y el `meli_connection_id` del contexto; no pasa por Chatwoot ni hace falta su token. Si falta alguno, responde 422 `SIN_PREGUNTA_ML` y no publica (no cae a Chatwoot); `cwMessageId` es `null`. Publicar no se deshace ni se reintenta. **Si no** (pidió revisión, `FORZAR_REVISION` o `ML_RESPUESTA_PUBLICA` apagado), deja una nota privada en la conversación de Chatwoot. `enviadoComo` le dice al agente a dónde fue.
- Con `revision: true` registra la propuesta en `respuesta_agente` (la nota lleva "⏳ Pendiente de revisión"; la tabla guarda el texto limpio). **Una fila por pregunta**: si el agente la vuelve a mandar pendiente, se pisa; si ya está resuelta, no se toca y se le avisa (`registro: "ya_resuelta"`). Es un solo `INSERT … ON CONFLICT … WHERE status = 'pendiente'`.
- Registra después de enviar y sin fallar si el registro falla: el mensaje ya salió, y un error haría que el agente reintente y lo duplique.
- **Alertas.** Si el contexto trae `publicacion.alertas` (una lista que manda la API de contexto del cliente; `[]` o ausente = no hay) con al menos una alerta válida, la respuesta va a revisión aunque el agente pida publicarla y las alertas se guardan en `alerta` (ver abajo). Cada una es `{ tipo, urgente, titulo, clave?, detalle }` y se valida por separado: la inválida (p. ej. sin `titulo`) se ignora sin frenar a las otras ni el envío, pero deja un `console.error` con su índice, el tipo y qué campos fallaron (sin volcar el detalle); `alertas` que no sea una lista también se loguea. Una respuesta cuya única alerta es inválida sale sin revisión: el log es lo que lo deja ver. Se leen del contexto, nunca del payload. HM-ML no evalúa umbrales ni recalcula `urgente`. **El agente no se entera**: el resultado es el mismo que con `FORZAR_REVISION` (`revision_pedida` guarda igual lo que pidió). Se guardan después del registro, cada una por su lado y a la vez (la espera de una no se suma a las otras), y sin fallar si fallan.
- Respuestas: 200 `{ ok, tool, resultado }`; 400 con `detalles` por campo (el agente se corrige); 401 key inválida; 503 sin `TOOL_API_KEY`; 502 si falla Chatwoot.

## La cola de revisión (`respuesta_agente`)

Postgres propio (`src/lib/server/db.ts`). Las migraciones están en ese archivo, se aplican solas en el primer uso y quedan anotadas en `_migraciones`; una nueva se agrega al final, nunca se edita una aplicada.

```
question_id        solo dígitos de context.question_id; ÚNICO
publicacion_id     context.meli_item_id (o publicacion_id)
meli_connection_id la cuenta de ML; el panel filtra y cuenta por ella
respuesta_propuesta  lo que propuso el agente; no se toca nunca
respuesta_enviada    null si pendiente; la propuesta si aprobado; el texto corregido si editado
status             pendiente -> aprobado | editado
cw_account_id / cw_conversation_id / cw_message_id   la nota del agente en Chatwoot
revision_pedida     lo que pidió el agente en enviar_respuesta, antes de FORZAR_REVISION: true = a revisar, false = lista para publicar; null = sin dato (filas anteriores a la migración 0002, sin backfill). Se pisa mientras la fila está pendiente
revisado_por / revisado_en / actualizado_en
```

### Alertas (`alerta` y `respuesta_alerta`, migración 0004)

Genéricas: las manda la API de contexto del cliente en `context.publicacion.alertas` (`src/lib/alertas.ts`).

```json
{ "tipo": "precio", "urgente": false, "titulo": "ML más barato que el ERP", "clave": "MLA785831612",
  "detalle": { "caso": "ml_mas_barato", "precioMl": 255232, "precioErp": 267994, "seguro": null,
               "precioEsperado": 267994, "diferencia": -12762, "diferenciaPct": -4.76, "listaCodigo": "LM" } }
```

`tipo`, `urgente`, `titulo` y `detalle` son obligatorios. Con `tipo: "precio"` (hoy el único que se envía) el `detalle` tiene que ser el del ejemplo (`caso`: `ml_mas_caro` | `ml_mas_barato`; `seguro`: `{ codigo, importe }` o null; importes en ARS con hasta 2 decimales); con cualquier otro tipo es un objeto libre y se guarda tal cual.

**Una sola pendiente por `(tipo, clave)` en cada cuenta** (índice único parcial sobre `tipo, clave, coalesce(meli_connection_id, 0)`: dos cuentas con la misma clave no se mezclan): si se repite, se actualiza (`titulo`, `urgente`, `detalle`, publicación, pregunta, `actualizado_en`) y suma `ocurrencias`; una vez resuelta o descartada, la próxima crea otra. La `clave` (hasta 500 caracteres, se guarda tal cual, sin recortar) la arma quien manda la alerta; sin clave cada una se guarda aparte. Una respuesta puede traer varias: se vinculan en `respuesta_alerta (respuesta_id, alerta_id)`, solo si sigue pendiente y es la de ese envío (mismo `cw_message_id`). Un reenvío de la pregunta pendiente borra los links, y la propuesta nueva solo lleva alertas si las trajo. Status: `pendiente -> resuelta | descartada`, lo cierra una persona; no bloquea aprobar la respuesta.

#### Vista `/alertas`

Se entra desde la bandeja (**Alertas**, con el número de pendientes de la cuenta). Filtra por estado (`?status=pendiente` por defecto, `resuelta`, `descartada`, `todas`) y por cuenta (`?connection=<id>` o `todas`), de a 50, con las urgentes primero. Cada alerta muestra su título, la publicación, el link a la pregunta y cuántas preguntas la dispararon; las de precio, además, los precios (ML, ERP, seguro, esperado, diferencia), y los otros tipos, las claves y valores del `detalle`. En las pendientes, **Resuelta** o **Descartar** (`POST /api/alertas`) la cierran; queda quién y cuándo. La respuesta que trajo alertas lleva un aviso: "⚠ Alerta" en la card de la bandeja (con la cantidad si son varias) y, en el detalle, el título de cada una (en precio, también precio en ML, esperado y diferencia). El aviso no bloquea la aprobación.


La tabla solo tiene lo que el agente mandó **pidiendo revisión**. El panel muestra tres estados por pregunta:

| Estado            | Criterio                                                         |
| ----------------- | ---------------------------------------------------------------- |
| Pendiente de revisión | fila con `status = pendiente`                                |
| Respondida        | fila `aprobado` o `editado`, o la pregunta está `ANSWERED` en ML |
| Sin responder     | el resto                                                         |

La bandeja abre con el filtro **Desde** en los últimos 15 días (hora AR). "Quitar fechas" lo saca (`?from=`).

Cada card muestra el código del artículo del ERP ("Código artículo: COD123", clic en el código para copiarlo). Se carga después de pintar la lista, con un solo pedido a `GET /api/articulos?items=MLA1,MLA2` (hasta 60 ids; responde `{ "MLA1": "COD123", "MLA2": null }`, `null` si no está vinculado o el ERP falla). El ERP nunca frena la lista; lo definitivo se cachea en memoria (10 min fresco, 1 h máximo).

### Responder a mano (`POST /api/responder`)

En **Sin responder**, cada card tiene **Responder**: una persona escribe la respuesta. Con `ML_RESPUESTA_PUBLICA=true` se publica directo en Mercado Libre por la integración (`POST /questions/{id}/answer?connection_id=<id>` con `{ "text": ... }`, por `question_id`), sin Chatwoot y sin sus tokens; antes se vuelve a pedir la pregunta a ML y, si ya no está sin responder, 409. Sin ella, queda una nota privada en la conversación de Chatwoot de esa pregunta, como sigue.

- La pregunta se vuelve a pedir a ML: si ya no está `UNANSWERED`, no se envía (409).
- Una conversación agrupa varias preguntas del mismo comprador y publicación. Se filtran con `POST /conversations/filter` por el atributo `meli_item_id` (hasta 4 páginas) y de cada una se leen los mensajes (`GET /conversations/<id>/messages`, y los lotes más viejos con `?before=<id menor>`, hasta 10 por conversación o agotar el historial) buscando el mensaje **entrante** con `source_id` exactamente `meli_q_<id>`. La nota privada se envía a esa conversación como respuesta a ese mensaje (`content_attributes.in_reply_to`, solo visual). Esta búsqueda es solo para la nota privada (`ML_RESPUESTA_PUBLICA` apagado). Si ninguno coincide (lo normal en preguntas anteriores a la integración), no se manda nada (404): el aviso dice que se responda desde Mercado Libre y el form no se reabre.
- La nota privada (sin `ML_RESPUESTA_PUBLICA`) usa `CHATWOOT_ADMIN_TOKEN` (token de **usuario**; el del bot da 401 al buscar) y `CHATWOOT_ACCOUNT_ID` y dice quién respondió. Con `ML_RESPUESTA_PUBLICA=true` esas dos no se usan: publica por la integración (pide confirmación, no se puede deshacer, nunca se reintenta). Errores de la integración: un 400 es un rechazo (no se publicó) y sale como "Mercado Libre/integración respondió <status>: <error>". Cualquier otro error (401, 404, 5xx, timeout) puede llegar después de que ML ya publicó (la integración publica y después relee la pregunta), así que se mira la pregunta en ML una vez: con este texto cuenta como publicada; respondida con otro texto es 409; sin responder tras un 4xx, "no se publicó" (401 = la sesión OAuth de esa cuenta venció, con el `login_url`); tras un timeout o un 5xx el POST pudo seguir en curso, así que "sin responder" no alcanza; en esos casos, o si no se puede mirar, el resultado es incierto y el aviso pide verificar en ML antes de reintentar.
- Si el envío falla, la lista vuelve con el error y el form de esa pregunta reabierto con el borrador (guardado en `sessionStorage` del navegador al enviar, no en la URL ni en el servidor; `respuesta_q=<id>` indica cuál). Al enviar bien se descartan los borradores.
- No escribe en `respuesta_agente`: la pregunta pasa a Respondidas cuando ML la marca `ANSWERED`.

**Marcadores sin completar.** Cuando al agente le falta un dato deja marcadores entre corchetes (`[Sí/No]`, `[lado]`, `[medida]`, `[confirmación]`) para que la persona que revisa los complete. Una respuesta cuyo texto final todavía tenga uno no se aprueba ni se envía, ni tal cual ni editada. Un marcador es un grupo entre corchetes de 1 a 40 caracteres, sin salto de línea ni corchetes adentro y que no va seguido de `(`: un link `[texto](url)` no cuenta, y tampoco los links (`https://...`, `www....`) aunque estén entre corchetes o tengan corchetes adentro.

- En el detalle de la pregunta, mientras el cuadro de la propuesta tenga marcadores, el botón (**Aprobar** / **Enviar editada**) queda deshabilitado y arriba del botón aparece el aviso `Completá los campos entre corchetes antes de aprobar: [Sí/No], [lado].`, con los marcadores que faltan; se actualiza al escribir y desaparece al completarlos.
- En la card de la bandeja, si la propuesta tiene marcadores no se muestra **✓ Aprobar**: en su lugar va el mismo aviso y queda **✎ Editar**, que abre el detalle.
- El servidor lo valida igual (no depende de la UI): `POST /api/revision` responde con el mismo texto como error (`revision_error`; internamente 422 `MARCADORES_SIN_COMPLETAR`), la respuesta queda `pendiente` y no se publica en Mercado Libre ni se deja la nota en Chatwoot.

La pestaña **Aprobadas** muestra solo las respuestas del agente que una persona aprobó o editó (filas `aprobado` / `editado`), sacadas de la tabla como "Para revisar". **Respondidas** incluye además las que se contestaron directo en ML.

Mientras las respuestas del agente sean notas privadas en Chatwoot (fase de desarrollo), las que respondió **sin** pedir revisión no quedan en la tabla y ML las sigue viendo sin responder: el panel las muestra como "Sin responder".

En la bandeja, toda la card es el link al detalle: con un clic se abre en un modal sobre la lista (el mismo detalle con `?embed=1`, en un iframe; al cerrarlo, si se resolvió algo adentro, la lista se recarga). Ctrl+clic lo abre en otra pestaña. Las pendientes muestran la propuesta entera y un botón **Aprobar** que la aprueba tal cual y vuelve a la lista (`volver`, solo rutas del mismo sitio).

El detalle de la pregunta es una conversación: las preguntas anteriores del comprador en esa publicación (API de ML con `item_id` + `buyer_id`), la actual y sus respuestas, en una card del alto de la pantalla donde solo scrollea el chat. Si la respuesta del agente está pendiente, abajo hay un cuadro de respuesta cargado con la propuesta. Aprobar o editar (`POST /api/revision`) registra la decisión con el nombre del agente de Chatwoot (o el usuario del Basic Auth si se entró directo). **Con `ML_RESPUESTA_PUBLICA=true` publica el texto final en Mercado Libre** por la integración (`POST /questions/{id}/answer`) usando el `question_id` y la cuenta guardados en la fila, así responde a esa pregunta y no a la última de la conversación; no pasa por Chatwoot. Si la fila no tiene `question_id` o `meli_connection_id`, se rechaza (422) antes de tocarla. Sin ella, no publica nada. Es un solo form que manda el texto del cuadro, y **el servidor decide el estado**: si no cambió, `aprobado`; si cambió, `editado`. Sin publicar (`ML_RESPUESTA_PUBLICA` apagado), en los dos casos deja solo una nota privada en Chatwoot con el texto final, y ahí hace falta `CHATWOOT_BOT_TOKEN`; publicando no hace falta. El orden importa: primero se toma la fila (UPDATE condicionado a `pendiente`, así dos personas a la vez no se pisan) y después va la publicación o la nota; si fallan, la fila vuelve a `pendiente`. Si la base falla, el panel sigue funcionando y muestra las preguntas sin datos del agente.

## Estadísticas (`/estadisticas`)

Solo para administradores (ver "Solo administradores" en Acceso desde Chatwoot). Desde la bandeja, **Estadísticas** muestra, para el rango Desde/Hasta (15 días por defecto, "Quitar fechas" = todo, mismo rango que la bandeja):

1. **Árbol de tarjetas** (horizontal): **Todas** = **Pendientes** + **Revisadas**. Las pendientes son las propuestas que ML sigue teniendo sin responder y cuyo `creado_en` (día de Argentina) cae en el rango; las revisadas son aprobadas o editadas por `revisado_en`. Bajo Revisadas: **¿Requirió revisión? (marca del agente)** con **No** (`revision_pedida = false`) y **Sí** (`true`), y **Aprobación** con **Aprobadas directo** y **Editadas**. Cada nodo de marca y las Editadas se dividen en utilizables / no utilizables (cantidad y % de ese nodo, sobre las clasificadas; una nota chica avisa cuántas están sin clasificar o sin marca). Cada % dice de qué es ("de Todas", "de Revisadas", "% de las N …"); con denominador 0 se muestra "—". El **tiempo de revisión** (mediana y promedio de `creado_en` → `revisado_en`) es una línea chica bajo el título.
2. **¿Puede publicar directo?**: gráfico de barras apiladas al 100 % (Chart.js, cargado solo en esta página) por día del rango, solo con las respuestas con revisión = "No" clasificadas: **utilizables** (verde) vs **no utilizables** (rojo), con n por día, "sin datos" en los días vacíos y la línea punteada de la meta del 90 %.
3. **Respuestas por día**: barras apiladas con aprobadas directo, editadas y pendientes (gris, en el día en que se propusieron, dentro del rango).
4. Tablas **Resultado de las revisadas** (agrupada en Utilizables y No utilizables, con subtotales) y **Motivos de los ajustes**.

El día es el de `revisado_en` en hora de Argentina. Usa la cuenta (`?connection=`); con más de una conectada, el selector ofrece **Todas las cuentas** (`?connection=todas`), que suma todo (el tiempo de revisión se calcula sobre las respuestas juntas; no entran las cuentas ya desconectadas). Sin parámetro sigue la cuenta por defecto. Sale solo de `respuesta_agente`: lo que se respondió directo en Mercado Libre no cuenta. Sin `DATABASE_URL` la página lo avisa y no muestra datos. Las definiciones están en `docs/criterios-estadisticas.md`.

### ¿Puede publicar directo?

- **Regla** (constantes `META = 90`, `BANDA_MIN = 85` y `MIN_MUESTRA = 30` en `src/lib/estadisticas.ts`; la banda 85 % es solo referencia del informe y no se dibuja): "Meta: 90 % utilizables, con al menos 30 respuestas en el rango." El veredicto evalúa **todo el rango seleccionado** (sin Hasta, hasta hoy): % utilizables entre las clasificadas con revisión = "No": **Listo** con ≥ 90 % y ≥ 30; **Todavía no** con la brecha en puntos si hay muestra y no llega; **Sin datos suficientes** con menos de 30. Es informativo: no cambia `FORZAR_REVISION` ni habilita nada.
- **Utilizable** = aprobada sin cambios, solo forma o retoque menor (el complemento no cuenta, como el informe).
- **Las respuestas sin clasificar se excluyen** de todos los %, de los días y del veredicto; se cuentan aparte como "Sin clasificar". Sin ninguna clasificada la tabla dice "Todavía no hay respuestas clasificadas".
- **Resultado de las revisadas**: las 5 categorías (nombres del informe) agrupadas en **Utilizables** (aprobada, forma, retoque menor) y **No utilizables** (complemento, contenido), cada grupo con su subtotal y un borde fino verde / rojo; al pie **Clasificadas** (100 %) y **Sin clasificar**. **Motivos de los ajustes**: los 5 motivos del informe y su % sobre las filas que tienen motivo.
- Sale de una consulta agregada (`filasDeResultado`, `src/lib/server/estadisticas.ts`) sobre las mismas filas, cuentas y rango Desde/Hasta; el árbol y los gráficos se arman con funciones puras de `src/lib/estadisticas.ts` (`arbolDeCards`, `diasDecision`, `resultadoRevisadas`, `veredicto`). El día se calcula sobre `revisado_en` en UTC-3.

## Clasificador de ediciones

Cada respuesta revisada se clasifica (columnas `clasificacion`, `motivo`, `clasificacion_confianza`, `clasificacion_modelo` y `clasificado_en` de `respuesta_agente`, migración `0003_clasificacion`; null = sin clasificar):

| `clasificacion` | Qué hizo la persona |
| --------------- | ------------------- |
| `aprobada`      | Aprobada sin cambios |
| `forma`         | Solo forma (saludo, cierre, firma, puntuación, mayúsculas o acentos) |
| `retoque_menor` | Retocó en hasta 3 palabras |
| `complemento`   | El asesor agregó información útil |
| `contenido`     | El asesor ajustó el contenido |

**Utilizable** = `aprobada`, `forma` o `retoque_menor` (como el informe: el `complemento` no cuenta). El `motivo` solo se guarda para `complemento` y `contenido`: `complemento` siempre es `detalle_util` (por regla); `contenido` es `dato_marcado` (por regla, ver abajo) o uno de `pidio_dato_innecesario`, `falto_pedir_dato` o `stock_publicacion_tecnica` (lo elige el modelo).

- **Reglas (sin modelo), en este orden.** (1) Aprobada sin cambios = `aprobada`. (2) Si la propuesta del agente tiene marcadores `[..]` (el mismo detector que bloquea aprobar, `src/lib/marcadores.ts`) y se editó = `contenido` con motivo `dato_marcado`, sin importar cuánto se editó ("si el agente pone placeholders es porque falta un dato"). (3) Se comparan las dos versiones sin saludo inicial, cierre ni firma, sin puntuación, mayúsculas ni acentos: iguales = `forma`. (4) Hasta 3 palabras de diferencia (distancia de Levenshtein por palabra: sustituir, agregar o quitar una palabra cuenta 1) = `retoque_menor`. `clasificacion_modelo` queda en `reglas`.
- **Modelo.** Lo que tiene más de 3 palabras de diferencia (y no tenía marcadores) lo decide Jev (TypeSafe) por la API de Decisions de OpenRouter (`POST <OPENROUTER_URL>/api/v1/decisions`, `Authorization: Bearer <OPENROUTER_API_KEY>`): un pedido por fila con dos preguntas Choice en paralelo (`resultado`: complemento o contenido; `motivo`: solo los 3 motivos que no se deciden por regla). Si `resultado` es `complemento`, el motivo es `detalle_util` por regla (se ignora la respuesta de `motivo`); si es `contenido`, se usa el motivo de Jev, y si ese motivo falta o es inválido la fila queda sin clasificar y como estado la pregunta del comprador (de ML; `null` si falla), la respuesta del agente y la final. Se guarda la confianza de `resultado` y el `model` que devolvió la respuesta (o `JEV_MODEL`). Una negativa (`refusal`), una respuesta faltante o con otro tipo, un error HTTP o un timeout dejan la fila sin clasificar: nunca se adivina. La clave nunca se imprime.
- **Cuándo corre.** Al aprobar o editar en el panel, en segundo plano (no demora ni afecta la respuesta). Y un **barrido** de las revisadas sin clasificar (las más recientes primero, en lotes, de a 4 a la vez) que arranca una vez por proceso, en segundo plano, apenas terminan las migraciones; así el primer despliegue hace el backfill. Un advisory lock evita que dos réplicas barran a la vez, corta tras 5 fallos seguidos del modelo y loguea los conteos. Sin `OPENROUTER_API_KEY` igual clasifica las de reglas y deja el resto para el próximo arranque con clave. Nunca pisa una clasificación existente (`UPDATE ... WHERE clasificacion IS NULL`).

## MCP de respuestas revisadas (`/mcp`)

Servidor MCP remoto (Streamable HTTP, sin sesión) con las respuestas del agente que una persona **aprobó o editó**, junto con el texto de la pregunta y el título de la publicación (pedidos a ML con caché). Sirve para mejorar al agente que responde: las **editadas** (`editada: true`) muestran qué corrigió una persona. Las `pendiente` nunca se exponen.

Queda fuera del login del panel: se autentica solo con `MCP_API_KEY`.

- URL: `https://<tu-dominio>/mcp` (en local `http://localhost:4321/mcp`)
- Header: `Authorization: Bearer <MCP_API_KEY>`
- Respuestas: 401 clave inválida o ausente; 503 sin `MCP_API_KEY` configurada (nunca queda abierto). GET y DELETE responden 405.

Config de ejemplo para un cliente MCP remoto:

```json
{
  "mcpServers": {
    "respuestas-revisadas": {
      "type": "http",
      "url": "https://<tu-dominio>/mcp",
      "headers": { "Authorization": "Bearer <MCP_API_KEY>" }
    }
  }
}
```

### Tools

**`listar_respuestas_revisadas`** — de la más recientemente revisada a la más vieja.

| Input | |
|---|---|
| `estado` | `aprobado`, `editado` o `todas` (default `todas` = aprobadas y editadas) |
| `desde` / `hasta` | `YYYY-MM-DD` (hora de Argentina), sobre la fecha de revisión; `hasta` inclusive |
| `connection_id` | Cuenta de ML (opcional) |
| `limite` | 1-50 (default 20) |
| `offset` | >= 0 (default 0), para paginar |

Devuelve `{ total, offset, items }`; `total` cuenta todas las que coinciden, sin el límite. Cada item:

```json
{
  "question_id": "13662962403",
  "estado": "editado",
  "pregunta": { "texto": "¿Sirve para un Gol Trend 2015?", "fecha": "2026-01-01T09:00:00Z" },
  "publicacion": { "id": "MLA704095902", "titulo": "Filtro de aire ..." },
  "respuesta_agente": "Lo que propuso el agente",
  "respuesta_final": "Lo que se envió tras la revisión",
  "editada": true,
  "revisado_por": "Ana",
  "revisado_en": "2026-01-02T10:00:00.000Z",
  "meli_connection_id": 8,
  "clasificacion": "complemento",
  "motivo": "detalle_util"
}
```

`clasificacion` y `motivo` salen del [clasificador](#clasificador-de-ediciones) (`null` si todavía no se clasificó o, el motivo, si no aplica).

Si ML falla para una fila, esa fila vuelve igual con `pregunta: null` y `publicacion: null`.

**`buscar_respuestas_revisadas`** — búsqueda de texto libre en las respuestas revisadas (aprobadas o editadas), de la más recientemente revisada a la más vieja. Busca en `respuesta_agente` y `respuesta_final`; **no** en el texto de la pregunta del comprador (no se guarda). No distingue mayúsculas ni acentos (ñ = n) y ignora espacios, guiones y signos: `poly v`, `Poly-V` y `polyv` encuentran lo mismo. Sin ML: la salida es liviana y el detalle se abre con `obtener_respuesta_revisada`.

| Input | |
|---|---|
| `q` | Texto a buscar (obligatorio). Si no queda ninguna letra o número tras normalizarlo (ej. `" - "`) es un error de tool |
| `estado` | `aprobado`, `editado` o `todas` (default `todas`) |
| `desde` / `hasta` | `YYYY-MM-DD` (hora de Argentina); `hasta` inclusive. Aplican a la fecha de **revisión** (`revisado_en`) salvo que `fecha_por` diga otra cosa |
| `fecha_por` | `revision` (default) o `propuesta`: con `propuesta`, `desde`/`hasta` filtran por `creado_en` (cuándo el agente propuso la respuesta, ≈ fecha de la pregunta; la fecha real de la pregunta no se guarda) |
| `revisor` | Quien revisó, sin distinguir mayúsculas (nombre completo tal como figura) |
| `connection_id` | Cuenta de ML (opcional) |
| `limite` | 1-50 (default 20) |
| `offset` | >= 0 (default 0), para paginar |

Devuelve `{ total, offset, items }`; `total` cuenta todas las que coinciden, sin el límite. Cada item; `fragmentos` trae ~60 caracteres de contexto a cada lado del término, con `…` donde se cortó, y `null` en el campo que no coincide:

```json
{
  "question_id": "13662962403",
  "estado": "editado",
  "creado_en": "2026-01-01T10:00:00.000Z",
  "revisado_en": "2026-01-02T10:00:00.000Z",
  "revisado_por": "Ana",
  "meli_connection_id": 8,
  "clasificacion": "complemento",
  "motivo": "detalle_util",
  "fragmentos": {
    "respuesta_agente": "…tenemos la correa Poly-V 6PK para ese modelo…",
    "respuesta_final": null
  }
}
```

**`obtener_respuesta_revisada`** — input `question_id` (dígitos). Devuelve el mismo item, o un error de tool (`No hay respuesta revisada para esa pregunta`) si no existe o sigue pendiente.

## Estructura

```
src/
  lib/ml-api.ts            cliente de la API de ML (server-side)
  lib/agent-responses.ts   estados del agente para las vistas (desde la base)
  lib/server/db.ts         Postgres + migraciones
  lib/server/revision.ts   reglas de la cola: registrar, decidir, resolver (+ revision-db.ts, las consultas)
  lib/clasificacion.ts     reglas puras del clasificador (marcadores, forma, retoque menor, utilizable)
  lib/server/clasificador.ts  clasifica al revisar + barrido (jev.ts: cliente de Jev vía OpenRouter)
  lib/server/chatwoot.ts   mensajes y notas en Chatwoot
  lib/server/tools/        tools del agente (enviar_respuesta)
  pages/api/tool-execution.ts  endpoint de las tools (TOOL_API_KEY)
  pages/mcp.ts             MCP de respuestas revisadas (MCP_API_KEY) + lib/server/mcp/
  pages/api/revision.ts    aprobar / editar desde el detalle
  lib/types.ts             tipos de ambas APIs
  lib/auth.ts              sesión por Chatwoot + Basic Auth
  middleware.ts            control de acceso
  pages/auth/chatwoot.ts   valida el token de Chatwoot y crea la sesión
  pages/login.ts           acceso directo con Basic Auth
  components/PublicationPanel.astro   datos de la publicación (costado del detalle; franja en celular)
  pages/index.astro        listado: pestañas por estado (revisar / sin responder / respondidas / todas) + fechas y orden
  pages/preguntas/[id].astro  detalle: pregunta, respuesta del agente, publicación
  pages/estadisticas.astro gráfico de revisadas por día (+ lib/estadisticas.ts, lib/server/estadisticas.ts)
  pages/health.ts          healthcheck
```
