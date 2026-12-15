# Búsqueda de texto en el MCP de respuestas revisadas

Requested by the Agent-Framework session on behalf of Luciano (repo owner), plan approved by Luciano.
New MCP tool `buscar_respuestas_revisadas` to search reviewed answers by free text. Branch: `feat/buscar-respuestas-revisadas`.

## Specs

- **S1** — Need (verbatim): "El MCP del panel (hoy expone listar_respuestas_revisadas y obtener_respuesta_revisada) solo pagina de 50 en 50. Para analizar qué dicen los asesores sobre un tema (Poly-V, horario, fabricación de espirales, etc.) hoy hay que traer todo y filtrar del lado del cliente."
- **S2** — Query (verbatim): "q: texto libre. Que no distinga acentos ni mayúsculas, y que \"poly v\", \"Poly-V\" y \"polyv\" encuentren lo mismo." Approved approach: no Postgres extensions (no unaccent/pg_trgm, no migration). Normalize both the query and the columns the same way: lowercase, strip accents (`translate` áéíóúüñ etc. → aeiouun... — keep ñ→n consistent on both sides), and remove every non-alphanumeric character (spaces, hyphens, punctuation), then substring match (`LIKE '%' || q || '%'`, with LIKE wildcards in q escaped or removed by normalization). A q that normalizes to empty is rejected with a clear error.
- **S3** — Filters (verbatim): "Filtros opcionales: desde/hasta (fecha de pregunta y/o de revisión, aclarando cuál), estado (aprobado|editado|todas), revisor, connection_id, limite y offset." The question date is NOT stored. Approved: `desde`/`hasta` (YYYY-MM-DD, Argentina time, same as listar) apply to `revisado_en` by default; `fecha_por: 'revision' | 'propuesta'` switches to `creado_en` (when the agent proposed, ≈ question date). The tool description must say this explicitly. `revisor`: case-insensitive match on `revisado_por`. Only `aprobado`/`editado` rows, never `pendiente`. limite 1-50 (default 20), offset ≥ 0, ordered most recent review first with `id DESC` tiebreak (like listar). Returns `total`.
- **S4** — Fields (verbatim): "Campos donde busca: respuesta_agente y respuesta_final." (DB columns `respuesta_propuesta` and `respuesta_enviada`). Decision of Luciano: the buyer question is NOT stored and is NOT searched (no migration).
- **S5** — Output (verbatim): "Salida liviana: id de pregunta, fechas, revisor, estado, y un fragmento corto con el término encontrado en cada campo, así después abro el detalle con obtener_respuesta_revisada." Per item: `question_id`, `estado`, `creado_en`, `revisado_en`, `revisado_por`, `meli_connection_id`, `fragmentos: { respuesta_agente: string|null, respuesta_final: string|null }` (null when that field does not match; snippet of the ORIGINAL text, ~60 chars of context each side with "…" when cut). No ML calls.
- **S6** — (verbatim) "Tests y documentación del MCP." Tests in `src/lib/server/mcp/mcp.test.ts` style (and pure unit tests for normalization/snippet), DB query covered in `revision-db.int.test.ts` (runs only with TEST_DATABASE_URL); README section "MCP de respuestas revisadas (`/mcp`)" → "### Tools".

## Tasks

- **T1** — S1-S6 — worker — DB search query + normalization/snippet helper + MCP tool + tests + README — commit: 619bb24 ✅

## Log

- **L1** — Original request (Agent-Framework session, on behalf of Luciano), part 2 verbatim: "## 2. Búsqueda de texto en el MCP de respuestas revisadas ... Tests y documentación del MCP."
- **L2** — Diagnosis: question text not in DB (fetched live from ML with in-memory cache, `ml-cache.ts`), no question date stored. Luciano decided: do not store the question (no migration); implement 2a.
- **L3** — Evidence: mcp + busqueda tests 23/23; full vitest 168 passed / 22 skipped (agent-responses.test.ts and historial.test.ts fail only in the worktree because the local env file is missing, same on base 659f906); DB int test 22/22 against Postgres 16 in Docker; astro check 0 errors; build OK. Slice: 445 authored lines in one commit (over the ~400 advisory; tests + README are most of it). Risk: none (read-only query, user input only as bound parameter).
