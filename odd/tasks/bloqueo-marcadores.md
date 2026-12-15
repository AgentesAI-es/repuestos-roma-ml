# Bloqueo de marcadores [..] al aprobar

Requested by the Agent-Framework session on behalf of Luciano (repo owner), plan approved by Luciano.
The review panel must not approve or send an answer whose final text still contains a placeholder marker. Branch: `feat/bloqueo-marcadores`.

## Specs

- **S1** — Problem (verbatim): "Cuando le falta un dato, el agente de ML deja marcadores entre corchetes para que el asesor los complete, por ejemplo \"[Sí/No]\", \"[lado]\", \"[medida]\" o \"[confirmación]\", y en esos casos marca revision=true." Real cases approved unedited: "13707489089: \"es [Sí/No]… es [confirmación]\"", "13708403198: \"[dato]\"", "13708250332: \"[lado]\"".
- **S2** — Rule (verbatim): "Pedido: que el panel no deje aprobar (ni enviar) una respuesta cuyo texto final todavía tenga un marcador." and "Si el asesor edita y quedan corchetes, también bloquear."
- **S3** — Detection (verbatim): "Detectar los marcadores con un patrón tipo \[[^\]\n]{1,40}\]. Ojo: no tiene que bloquear links ni markdown legítimo, como [texto](url)". Approved pattern: `\[[^\[\]\n]{1,40}\](?!\()` (a bracket group of 1-40 chars without newline or nested brackets, NOT followed by `(`). Empty `[]` and groups longer than 40 chars are not markers. Put it in one shared pure helper (e.g. `src/lib/marcadores.ts`, exporting a function that returns the list of markers found) used by server and UI.
- **S4** — Server-side (verbatim): "Validarlo en el servidor, en la acción de aprobar/enviar, no solo en la UI. Mostrar un mensaje claro, por ejemplo \"Completá los campos entre corchetes antes de aprobar\"". Approved: in `resolverRevision` (`src/lib/server/revision.ts`), on the final text (after `decidirRevision`), BEFORE taking the row (`tomarPendiente`) and before publishing: throw `HttpError(422, 'Completá los campos entre corchetes antes de aprobar: <markers joined by ", ">.', 'MARCADORES_SIN_COMPLETAR')`. Rejected input leaves the row `pendiente` and untouched, and nothing is published/sent. This covers the detail page, the inbox card "✓ Aprobar" and edited texts.
- **S5** — UI (verbatim): "resaltar los marcadores en el editor." Approved: in the detail page (`src/pages/preguntas/[id].astro`, form `.rev-form`), while the text has markers the submit button is disabled and a visible note lists the pending markers, updated on `input` (plain textarea cannot highlight inline; listing them next to the editor is the approved highlight). In the inbox card (`src/components/QuestionCard.astro`), if the proposal has markers the "✓ Aprobar" form is not rendered; only the edit link remains, with a short hint. Server validation (S4) stays authoritative.
- **S6** — Docs (verbatim): "Hay que actualizar la guía de usuario del panel si existe, citando el texto exacto de la UI." The only guide is `README.md`, section "La cola de revisión (`respuesta_agente`)": document the rule quoting the exact UI texts.

## Tasks

- **T1** — S1-S6 — worker — helper + server validation + UI + tests + README — commit: 4a9c1f4 ✅

## Log

- **L1** — Original request (Agent-Framework session, on behalf of Luciano), part 1 verbatim: "## 1. Respuestas aprobadas con marcadores [..] sin completar ... Hay que actualizar la guía de usuario del panel si existe, citando el texto exacto de la UI."
- **L2** — Diagnosis: `resolverRevision` only validates empty/2000 chars; the inbox card "✓ Aprobar" (`QuestionCard.astro:115-123`) approves without showing the text. No markdown rendering in the app; ML publishes plain text. Luciano approved the plan (implement parts 1 and 2a, separate PRs).
- **L3** — Evidence: vitest 165 passed / 15 skipped; agent-responses.test.ts and historial.test.ts fail only in the worktree because the local env file is missing (same failure on base 659f906; they pass in the main checkout). astro check 0 errors; build OK. UI not exercised in a browser. Assess: medium, review not due. Risk: none.
