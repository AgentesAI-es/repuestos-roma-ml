# MCP de respuestas revisadas

Remote MCP server (`/mcp`, Streamable HTTP) inside this Astro app that exposes the agent answers a person approved or edited, with the ML question and publication, so the answering agent can be improved.
Branch: `feat/mcp-respuestas-revisadas`.

## Specs

- **S1** — Purpose (user, verbatim): "No, lo que necesito es un endpoint , o mejor un mcp para obtener estas respuestas . Con esto me permitiria mejorar al agente que responde." "Estas respuestas" = the approved or edited answers stored in `respuesta_agente`.
- **S2** — Location (user choice, verbatim): "En esta app, /mcp por HTTP (Recomendado)" — "Streamable HTTP en el mismo deploy de Dokploy. Lo conectás desde Claude, el framework de agentes o cualquier cliente MCP remoto."
- **S3** — Auth (user choice, verbatim): "Clave nueva MCP_API_KEY (Recomendado)" — "Header Authorization: Bearer <clave>. Separada de la del agente, así la podés rotar sin tocar nada más." `/mcp` is outside the panel login (like `/api/tool-execution`) and authenticated only by this key; without `MCP_API_KEY` configured it must refuse (503), never be open. `MCP_API_KEY` must also be passed through `docker-compose.yml` (vars are listed explicitly there).
- **S4** — Content (user choice, verbatim): "Con pregunta y publicación (Recomendado)" — "Agrega el texto de la pregunta y el título de la publicación, pedidos a ML con caché. Es más lento, pero el agente ve el caso completo." If ML fails for one row, that row is still returned without those fields (never fail the whole call).
- **S5** — Scope (user choice, verbatim): "Aprobadas y editadas" — "Solo lo que revisó una persona. Las editadas son el caso más útil: muestran qué corrigió." `pendiente` rows are never exposed.

## Tasks

- **T1** — S1-S5 — worker — `/mcp` endpoint, auth, tools, DB filters, tests, compose, README — commit: 0ea98af ✅
- **T2** — S3 — parent — independent verify (Risk: item 2 auth/data exposure, item 5 new dependency) + native review — done; review fix commit: 3ca256d ✅

## Log

- **L1** — User request: "No, lo que necesito es un endpoint , o mejor un mcp para obtener estas respuestas . Con esto me permitiria mejorar al agente que responde." (after asking "Tengo entendido que yo guardo las respuestas aprobadas o editadas en mi base de datos no ?")
- **L2** — Decisions via questionnaire: location /mcp HTTP in this app; auth new `MCP_API_KEY` bearer; content with ML question text and publication title; scope approved + edited only.
- **L3** — Evidence: `respuesta_agente` has no question text (`src/lib/server/db.ts`); `listarRespuestas` (`src/lib/server/revision-db.ts:118`) filters by statuses/questionIds/connection/limit, no dates/offset; middleware public paths at `src/middleware.ts:15`; `@modelcontextprotocol/sdk` latest 1.32.2, not yet a dependency.
- **L4** — Evidence: vitest 82 passed / 9 skipped (DB int tests need TEST_DATABASE_URL); astro check 0 errors; build OK; smoke on built server: no/wrong key 401, GET 405, initialize + tools/list OK (2 tools). Independent verify: S1-S5 pass, no blockers (8 npm audit findings pre-exist, none introduced by the SDK). Native review review-70cafec3da4a34b1 approved; advisory R3-001 (no total order for offset pagination) fixed in 3ca256d with `id DESC` tiebreak. Slice: 537 authored lines in 2 commits (over ~400 advisory).
