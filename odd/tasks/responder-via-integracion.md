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

- **T1** — S1-S4 — worker (context backstop) — integration answer client + responder/revision/tool switch, tests, README — Risk: item 1 (publishing to ML is irreversible), item 3 (agent tool behavior) — commit: 7662716 + 922fa81 ✅
- **T2** — S7 — inline — "hace X" based on the right question time — commit: 64d778e ✅
- **T3** — S5 — worker (context backstop) — account totals follow the current filter — commit: 0cd70e2 ✅
- **T4** — S6 — inline — unify Para revisar + Sin responder, Editar/Aprobar on card — commit: 54ecf68 ✅
- **T5** — S8 — worker (context backstop) — detail: separate history from current question, select history question to review/answer, Responder composer in the detail — commit: 0908592 ✅ (slice boundary: 419 authored lines in 64d778e..0908592)

## Log

- **L1** — User request: "Bueno la idea es ya no mezclar chatwoot , solamente enviar la nota privada en el caso de que se apruebe y este en modo publico false . Actualmente para responder desde la app , se envia el mensaje por chatwoot , la idea es responder a la pregunta directamente mediante la integración. Fijate si podes ver este tl draw donde esta mas especificado https://www.tldraw.com/f/cu0ix0tj5YUbnZKVQcFNg?d=v-1653.1488.2736.1804.page . Si no te paso imagenes"
- **L2** — tldraw read via browser (screenshots). Annotations quoted in S4-S8.
- **L3** — Decisions: scope "Todo el tldraw"; endpoint: "Si no sabes el contrato esta abierto el Agente de Mercadolibreintegration , el deberia saber"; manual Responder with public=false: "Nota privada en Chatwoot"; agent tool: "Sí, también vía integración". User chose to message the integration agent rather than reading its repo.
- **L4** — Evidence: `ml-api.ts` only does GET against `ML_API_URL` with bearer + `connection_id`; no answer endpoint known in this repo. `resolverRevision` (`src/lib/server/revision.ts:122`) posts the public Chatwoot message without the `Responder a <id>:` prefix, so the Chatwoot ML connector publishes to the newest unanswered question of the conversation — likely root cause of the wrong-question bug.
- **L5** — Evidence (read-only GET probe of the integration, connection 8): `date_created` comes with nanoseconds and offset (`2026-09-14T11:30:31.453914092-04:00`), parsed fine; card times matched each question's own date. The integration echoes `from_date` but does NOT filter (UNANSWERED 17, ANSWERED 16355 with or without it); asked the integration session.
- **L6** — Decisions: S7 (user, verbatim): "Es que a veces mostraba mal ese horario, y deberia corresponder al tiempo en que se hizo esa pregunta desde la integracion . No se especificamente si podia haber un bug o algo que causara mostrarlo mal. Yo personalmente no vi ningun caso." → only defect found: `timeAgo` rounded up (36 h = "hace 2 d"); fixed to whole units. S5: "El rango de fechas Desde/Hasta". S6: "Una pestaña 'Sin responder' con ambas" — "Lista las sin responder en ML; las que tienen propuesta del agente muestran la propuesta + [Editar] [Aprobar] y badge 'Para revisar'; el resto [Responder]. Desaparece la pestaña 'Para revisar'."
- **L7** — Evidence T4/T5: vitest 105 passed / 9 skipped, astro check 0 errors, build OK. Browser check on local dev (no DATABASE_URL locally, so pending proposals not visible): unified "Sin responder" tab renders; detail shows collapsible history block apart from "Pregunta actual" and the Responder composer with error flash. Parent fix: history items are actionable only when ML status is UNANSWERED.
- **L8** — Evidence (12:10): the integration now filters by date: UNANSWERED total 12 → 1 with `from_date=2026-11-22T03:00:00.000Z`, list filtered too (earlier probe at ~11:50 showed it ignored). T3 unblocked.
- **L9** — Evidence: T3 live check on local dev (`/api/resumen?connection=8`): no range 12/16357, default 15 days 1/1032, from=2026-12-07 1/16. New tests fail on the old code (9 failed, 13 passed) — post-hoc RED since the worker wrote code first. Slice past ~400 lines (696 in 4 commits).
- **L10** — Integration contract from its `/openapi.json` (no reply from the session yet): `POST /questions/{id}/answer?connection_id=<int>` (id `^\d+$`), JSON body `{ "text": string 1..2000 }` (AnswerBody); 200 AnswerResult `{ ok, connection_id, seller_id, question, item, publication }`; 400 Error `{ error, ok, details[] }` (body or id invalid); 401 Unauthorized `{ error, login_url }` (no OAuth session). Same bearer as the GETs. Other ML errors (already answered/closed) are not documented: treat any non-2xx generically.
- **L11** — Evidence T1: worker RED/GREEN per file (ml-api 5, responder 6, revision 7, tool 4 failing first). Independent verify (gentle-ai-verify): S1-S4 pass, no blockers; non-blocking applied inline: integration 5xx = uncertain outcome, tool descripcion updated. Native review review-9a9ddadb078d37e3 (lenses risk, resilience, reliability) approved; advisory R3-http504-warning (HTTP 504 kept generic message) fixed in 922fa81 (assess: medium, review not due). Final: vitest 141 passed / 9 skipped, astro check 0 errors, build OK. Not tested against the real integration POST (never published from tests). Branch total 1279 authored lines in 7 commits.
