# Responder vía integración + mejoras del panel (tldraw)

Answers to ML questions go directly through the ML integration (`ML_API_URL`) by `question_id` instead of a public Chatwoot message; Chatwoot only gets private notes. Plus the panel changes annotated in the user's tldraw board.
Branch: `feat/responder-via-integracion`.

## Specs

- **S1** — Core (user, verbatim): "Bueno la idea es ya no mezclar chatwoot , solamente enviar la nota privada en el caso de que se apruebe y este en modo publico false . Actualmente para responder desde la app , se envia el mensaje por chatwoot , la idea es responder a la pregunta directamente mediante la integración."
- **S2** — Manual "Responder" with `ML_RESPUESTA_PUBLICA=false` (user choice, verbatim): "Nota privada en Chatwoot". With `ML_RESPUESTA_PUBLICA=true` it publishes through the integration by `question_id`.
- **S3** — Agent tool `enviar_respuesta` (user choice, verbatim): "Sí, también vía integración" — "Nada se publica en ML a través de Chatwoot."
- **S4** — Approve/edit with `ML_RESPUESTA_PUBLICA=true` publishes the final text through the integration by `question_id`; with `false` only the private Chatwoot note (S1). tldraw: "Cuando aprueban la respuesta a la pregunta actual, se esta respondiendo a la pregunta incorrecta aveces" — answering by `question_id` must fix it.
- **S5** — tldraw (verbatim): "Los totales deben basarse en el filtro actual"
- **S6** — tldraw (verbatim): "Unificar en revisar con Sin responder" and, next to the list, "• Sin responder • Para revisar"; "Si hay respuesta pendiente de revision saldran [editar] [aprobar]"
- **S7** — tldraw (verbatim): "Revisar el tiempo \"hace x...\" Deberia basarse en el horario de la pregunta correspondiente"
- **S8** — tldraw (verbatim): "Separar historial de preguntas de esta publicacion con tal cliente de la pregunta actual" "• Estaria bueno que estas pregutas se puedan seleccionar para revisar/responder en esta misma pantalla"
- **S9** — Scope (user choice, verbatim): "Todo el tldraw".

## Tasks

- **T1** — S1-S4 — inline — integration answer client + responder/revision/tool switch, tests, README — blocked: waiting for the integration's answer endpoint contract (asked the MercadolibreIntegration session) — commit: —
- **T2** — S7 — inline — "hace X" based on the right question time — commit: —
- **T3** — S5 — inline — account totals follow the current filter — commit: —
- **T4** — S6 — inline — unify Para revisar + Sin responder, Editar/Aprobar on card — commit: —
- **T5** — S8 — inline — detail: separate history from current question, select history question to review/answer — commit: —

## Log

- **L1** — User request: "Bueno la idea es ya no mezclar chatwoot , solamente enviar la nota privada en el caso de que se apruebe y este en modo publico false . Actualmente para responder desde la app , se envia el mensaje por chatwoot , la idea es responder a la pregunta directamente mediante la integración. Fijate si podes ver este tl draw donde esta mas especificado https://www.tldraw.com/f/cu0ix0tj5YUbnZKVQcFNg?d=v-1653.1488.2736.1804.page . Si no te paso imagenes"
- **L2** — tldraw read via browser (screenshots). Annotations quoted in S4-S8.
- **L3** — Decisions: scope "Todo el tldraw"; endpoint: "Si no sabes el contrato esta abierto el Agente de Mercadolibreintegration , el deberia saber"; manual Responder with public=false: "Nota privada en Chatwoot"; agent tool: "Sí, también vía integración". User chose to message the integration agent rather than reading its repo.
- **L4** — Evidence: `ml-api.ts` only does GET against `ML_API_URL` with bearer + `connection_id`; no answer endpoint known in this repo. `resolverRevision` (`src/lib/server/revision.ts:122`) posts the public Chatwoot message without the `Responder a <id>:` prefix, so the Chatwoot ML connector publishes to the newest unanswered question of the conversation — likely root cause of the wrong-question bug.
