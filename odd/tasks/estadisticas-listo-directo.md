# Estadísticas: % en cards, marca del agente, clasificador de ediciones y "listo para publicación directa"

Improve `/estadisticas`: percentages inside the Aprobadas/Editadas cards, the agent's own "lista / a revisar" mark, an edit classifier (deterministic + Jev by TypeSafe) with backfill, and a readiness chart for enabling direct publishing.
Branch: `feat/estadisticas-listo-directo`. Methodology source: the user's report "Informe repuestos Roma ML 03 al 10 dic.pdf" (quoted verbatim below).

## Specs

- **S1** — Cards (user, verbatim): "En la card donde dice aprobadas poner el porcentaje ahi directamente, y el de editadas lo mism, con eso liberamos un bloque." → the "Aprobadas directo" card shows its count and its % of Revisadas; the "Editadas" card shows its count and its % of Revisadas; the separate "% editadas" card is removed. Same es-AR formatting as today (max 1 decimal + " %", "—" when Revisadas is 0).
- **S2** — Agent mark (user, verbatim): "Tambien me gustaria ver porcentaje de aprobadas directo y enviadas a revision." Report (verbatim): "El agente marca cada respuesta como lista para publicar o para revisar." User decision: "Sí, guardarlo (Recomendado)" — store the `revision` the agent requested in `enviar_respuesta` (before `FORZAR_REVISION` overrides it) in a new nullable column (migration `0002`); rows from before the deploy stay null ("sin dato") and are excluded from the mark percentages. Stats show, over the range, % "Lista para publicar" vs % "A revisar" among rows with a known mark.
- **S3** — Edit classification (user, verbatim): "Para poder hacer el analisis de si las editadas fueron simplemente de forma , retoque menor, complemento , utilizables etc. Estaria bueno tener un modelo clasificatorio que analize eso En base a ciertos criterios. Pero bueno habria que hacer un backfill en el proximo despliegue ." Model (user, verbatim): "Jev , ahi te dejo docs https://docs.typesafe.ai/introduction/quickstart https://docs.typesafe.ai/patterns". Categories (report, verbatim): "Aprobada sin cambios", "Solo forma (saludo, cierre)", "Retoque menor", "Complemento (el asesor agregó información)", "El asesor ajustó el contenido". Retoque menor (report, verbatim): "retocó en hasta 3 palabras". Motives for content adjustments (report, verbatim): "Faltaba un dato (una medida, un sí o no) y el agente lo dejó marcado para que lo complete el asesor", "El agente pidió año, versión o chasis y el asesor, por experiencia, pudo responder directo", "Hacía falta pedir un dato que el agente no pidió", "La respuesta era correcta y el asesor sumó un detalle útil", "Stock, otra publicación sugerida, aclaraciones técnicas o posventa".
- **S6** — Criteria refinement (user, verbatim): "Motivo solo cuando es 'contenido'" and "Si el agente pone placeholders es porque falta un dato". Interpretation applied: (a) an edited answer whose agent proposal contains `[..]` markers (shared detector `encontrarMarcadores`, src/lib/marcadores.ts) is classified by rules as `contenido` with motivo `dato_marcado`, without calling Jev, even if the edit is ≤ 3 words; (b) `complemento` gets motivo `detalle_util` by rule (it is that motive: "La respuesta era correcta y el asesor sumó un detalle útil"); (c) Jev's motive question is applied only when its resultado is `contenido`, choosing among the other 4 motives (`detalle_util` and `dato_marcado` are not offered to Jev).
- **S7** — Historical agent mark backfill (user, verbatim): "Me da miedo romper algo , prefiriria que se haga por endpoint cargando desde aca". Choice (verbatim): "Temporal: la saco después (Recomendado)". → a TEMPORARY MCP write tool `cargar_marca_agente`: input `marcas` (1-500 items of {question_id: digits 1-20, revision_pedida: boolean}, question_id unique within the call) and `confirmar` (default false = dry run, writes nothing). It only sets `revision_pedida` where it IS NULL (never overwrites, never touches other columns), in one statement; returns {modo: 'prueba'|'aplicado', recibidas, coinciden, sin_marca, actualizadas, ya_tenian_marca, no_encontradas}. Same MCP_API_KEY auth. To be removed in a follow-up PR after the backfill.
- **S4** — Utilizable (report, verbatim): "Consideramos utilizable una respuesta que el asesor: publicó tal cual, solo ajustó en detalles de forma (saludo, cierre, puntuación), o retocó en hasta 3 palabras." User decision (L6): "Como el informe (sin complemento)".
- **S5** — Readiness (user, verbatim): "ver de alguna forma , tal vez tenga que ser otro gráfico la forma de medir si esta listo para permitir la publicación directa (actualmente siempre va a revision)". Threshold (user choice): "90 % (Recomendado)". Report (verbatim): "Habilitar la publicación directa al llegar a la meta: que entre el 85% y el 90% de las respuestas marcadas como listas salgan sin cambios de contenido." → a second chart: % utilizable among answers marked "lista" and over all answers, per period, with the 85–90 % goal band and the 90 % line. Grouping (user choice, verbatim): "Por semana".
- **S8** — Agent-mark card (user, verbatim): "En el cuadro Marca del Agente dice 47,5% . Quer seria Marca del agente? Pone El agente mando a revisar [porcentaje] . El agente aprobo directo [porcentaje]" → card label "El agente mandó a revisar" with that %, detail "El agente aprobó directo X % · sobre N con marca".
- **S9** — (user, verbatim): "El grafico de Marca del agente por dia sacalo." → no per-day mark chart.
- **S10** — Dates (user, verbatim): "El ordenamiento por fecha , esta por mm//dd/yyyy y tiene que ser dd/mm/yyyy porfa". Native `<input type="date">` follows the browser UI locale (page already has `lang="es"`), so the Desde/Hasta filters need a dd/mm/aaaa text field (with a calendar picker) that still submits `from`/`to` as YYYY-MM-DD; same control in /estadisticas and the bandeja (/) for consistency.
- **S11** — (user, verbatim): "Se podrá ver el porcentaje de marcadas listas y no enviadas a revision que se terminaron editando ?"; choice "Solo cambios de contenido" (complemento or contenido; forma and retoque menor do not count). Correction (verbatim): "No no, eso sacalo, lo que yo queria es Las que el agente NO mando a revisar (osea envio a publicar directo pero al final fueron editadas por contenido ) . Y no lo pongas ahi arriba, sino en Resultado de las revisadas abajo." → not in the agent-mark card; a row in "Resultado de las revisadas": count and % among classified answers the agent marked lista, over the range.
- **S12** — Readiness labels (user, verbatim): "En la explicacion de Listo para publicar, pone como antes. Utilizables (todas). Utilizables (segun agente)." → the two lines (legend, tooltip and the explanation list) are named "Utilizables (todas)" (yellow, all reviewed) and "Utilizables (según agente)" (green, only those the agent marked Lista para publicar; drives the goal).
- **S13** — Readiness period (user, verbatim): "El grafico no debe ser de lunes a domingo, mas bien segun el rango de fecha del selector, creo que por default esta 1 semana ." → replaces the weekly grouping of S5: one point per day (AR) of the selected Desde/Hasta range (same days as "Respuestas por día"; days without classified answers are gaps), and the verdict is computed over the whole selected range (utilizables among classified listas in the range; at least MIN_MUESTRA in the range, else "Sin datos suficientes"), its text naming the range instead of a week. Default range unchanged.
- **S14** — Cards regrouped as a tree (user summary verbatim in L28): Todas → Pendientes / Revisadas; Revisadas → "¿Requirió revisión?" No (agent mark lista) / Sí (a revisar), each split into utilizables / no utilizables with counts and %; and "Aprobación": Aprobadas / Editadas, Editadas split into utilizables / no utilizables. Parent decisions: Pendientes counted within the Desde/Hasta range (by proposal date) so Todas adds up; "Sí" also split into utilizables / no utilizables.
- **S15** — Decision chart (user choice): "Barras 100 % por día, con meta (Recomendado)" — only the answers the agent did not send to review (revisión = false), per day of the range: utilizables vs no utilizables as 100 % stacked bars, the 90 % goal line, n per day. Replaces the readiness line chart (the "Utilizables (todas)" line is dropped).
- **S16** — Keep (user choice): "Respuestas por día" chart and the result and motive tables. Mockup first (user choice: "Boceto primero (Recomendado)") with gentle-design under design/<slug>/ before implementation.
- **S17** — Results table (user, verbatim): "agrupar mejor los Resultado de las revisadas abajo del todo. Agrupa Aprobadas sin cambios , retoque menor y solo forma Mostrando utilizables asi cierran los numeros" and "engloba con un border fino del mismo color el agrupamiento utilizables/no utilizables" → group "Utilizables" (aprobada, forma, retoque menor) and "No utilizables" (complemento, contenido), each with its subtotal and a thin border in its color (green / red); footer Clasificadas = 100 % and Sin clasificar.

## Tasks

- **T1** — S1 — worker (context backstop) — cards with % and remove "% editadas" — Risk: none — commit: 28c0aec ✅
- **T2** — S2 — pending — migration 0002 `revision_pedida`, store it in `enviar_respuesta`, mark % in stats — Risk: item 1 (migration) — commit: bd90b44 ✅
- **T3** — S3, S4 — pending — classifier (deterministic forma/retoque + Jev for complemento/contenido and motivo), migration 0003, classify after review, backfill sweep on deploy, `TYPESAFE_API_KEY` — Risk: items 1, 2, 5 — commit: 6beb3e1 + correction 8a6087e ✅
- **T4** — S4, S5 — pending — readiness chart + results/motives breakdown — Risk: none — commit: b323493 ✅

- **T5** — S6 — worker (context backstop) — classifier criteria refinement — Risk: none (behavior pinned by unit tests; not deployed yet, no rows to reclassify) — commit: b8aa0d2 ✅
- **T6** — S7 — worker (context backstop) — temporary MCP write tool for the agent-mark backfill — Risk: item 2 (first write path through the MCP auth surface), item 1 (writes stored data, null-only) — commit: 3cb22c4 ✅
- **T7** — S8, S9 — inline — mark card wording, remove per-day mark chart, clearer readiness labels (L19) — Risk: none — commit: pending
- **T8** — S10 — worker (context backstop) — dd/mm/aaaa date filter in /estadisticas and / — Risk: none — commit: d1fb6b7 ✅
- **T9** — S11 — inline — content-change % among agent-marked listas in the mark card — Risk: none — commit: pending
- **T10** — S12, S13 — worker (context backstop) — readiness chart per day of the selected range, verdict over the range, line names — Risk: none — commit: df2e533 ✅
- **T11** — S14-S17 — worker + inline — mockup design/estadisticas-arbol/02-arbol-horizontal.html (approved) — Risk: none — commit: see L30 ✅
- **T12** — S14-S17 — worker (context backstop) — implement artboard 02 in /estadisticas — Risk: none — commit: pending

## Log

- **L1** — User request (verbatim): "Necesito mejorar la vista de estadísticas, Primero que nada, En la card donde dice aprobadas poner el porcentaje ahi directamente, y el de editadas lo mism, con eso liberamos un bloque. Tambien me gustaria ver porcentaje de aprobadas directo y enviadas a revision. Tambien ver de alguna forma , tal vez tenga que ser otro gráfico la forma de medir si esta listo para permitir la publicación directa (actualmente siempre va a revision). https://drive.google.com/file/d/1JkzziTqajtZhf_zKB7DWDJysqeouQhrU/view?usp=sharing Si no podes acceder al archivo avisame. Para poder hacer el analisis de si las editadas fueron simplemente de forma , retoque menor, complemento , utilizables etc. Estaria bueno tener un modelo clasificatorio que analize eso En base a ciertos criterios. Pero bueno habria que hacer un backfill en el proximo despliegue . Tambien podrias consultar las preguntas que estan ya en la api mediante el mcp de preguntas de repuestos roma. Porque en local no estan guardadas. Antes de hacer nada, parate en main y traete los ultimos cambios"
- **L2** — Evidence: MCP sample: 690 editado, 350 aprobado. The agent's `revision` flag is not stored (`enviar-respuesta.ts:80`, `revision = pedida || FORZAR_REVISION`); `revision=false` rows are not stored at all. Single migration `0001`; `revision-db.int.test.ts:44` asserts the migration list. No LLM dependency in `package.json`.
- **L3** — User decisions: store the agent's flag; acierto = "Aprobada o edición utilizable (Recomendado)"; threshold "90 % (Recomendado)"; model Jev (TypeSafe, `POST https://api.typesafe.ai/v1/systemone`, Choice/Score/Noul primitives, `TYPESAFE_API_KEY`).
- **L5** — User (verbatim): "Voy a utilizar Openrouter para usar Jev". Evidence: OpenRouter exposes Jev at `POST https://openrouter.ai/api/v1/systemone` (same request shape as TypeSafe's `/v1/systemone`), model `~typesafe/jev-latest` or a pinned `typesafe/jev-1.16`, billed with an OpenRouter key. Plan: plain `fetch` (no SDK dependency) with env `OPENROUTER_API_KEY` and a pinned model constant.
- **L6** — User decisions: utilizable "Como el informe (sin complemento)"; readiness chart "Por semana".
- **L7** — T1 evidence: vitest 214 passed / 22 skipped (DB int needs TEST_DATABASE_URL); astro check 0 errors; build OK (worker). Parent removed the leftover "% editadas" card the worker reported as removed. Page not rendered locally (no DATABASE_URL).
- **L8** — T2 evidence: vitest 219 passed / 25 skipped; DB int 25/25 against postgres:16 (worker and verifier, migrations 0001+0002, re-run idempotent); astro check 0 errors; build OK. Independent verify PASS (5/5; advisory: stats mark and totals are two separate reads). Native review review-6c8c859fd91f821a (risk, reliability) approved and acknowledged.
- **L9** — User (verbatim): "https://openrouter.ai/docs/guides/community/jev#two-ways-to-call-jev , te voy a poner estas variables que tenia en el otro : OPENROUTER_URL=https://openrouter.ai OPENROUTER_TIMEOUT_MS=5000 JEV_MODEL=typesafe/jev-1.16 OPENROUTER_API_KEY= ***". Decision: plain-HTTP Decisions API `POST {OPENROUTER_URL}/api/v1/decisions` (body {model, state, questions}; answers typed by `type`, refusal/missing = not answered), configured by those four env vars (defaults https://openrouter.ai, 5000, typesafe/jev-1.16). Sent to the T3 worker mid-run.
- **L10** — T3 calibration (user-authorized script loading .env through Astro/Vite, key never printed; temp files deleted). Sample: 519 reviewed 03-10/12 from the MCP (175 aprobado, 344 editado, 127 without question text). Result vs report: aprobada 33.7 % (34.4), forma 1.0 % (0.9), retoque_menor 2.1 % (3.9), complemento 2.9 % (3.2), contenido 60.3 % (57.6), utilizables 36.8 % (39.1). Motives over content adjustments: stock/publicación/técnica 34 % (39), dato marcado 24 % (31), pidió dato innecesario 15 % (19), faltó pedir dato 14 % (10), detalle útil 13 % (2). 0 errors, 0 refusals; confidence median 0.96, p25 0.88. Response `model` was `typesafe/jev-1.13-20260917` (OpenRouter's served model id).
- **L11** — T3 evidence: vitest 265 passed / 33 skipped; DB int 33/33 against postgres:16 (worker and verifier); astro check 0 errors; build OK. Independent verify FAIL on item 1 (content added after a closing was stripped and classified `forma`), items 2-7 PASS. The native review review-831203ee474ed55b (risk, resilience, reliability) found the same thing (R3-closure-truncation, CRITICAL). Corrected in 8a6087e (closings/signatures only stripped at the end, iteratively; regression tests), validator approved, acknowledged. Follow-up advisory R4-backfill-recovery: after 5 consecutive Jev failures the sweep does not retry until the next process restart. Slice: T3 is ~1.2k authored lines (tests and README included), above the ~400 advisory; deliver as its own PR slice or with the feature, per the user's choice.
- **L12** — T4 evidence: vitest 282 passed / 34 skipped; with a throwaway postgres:16 316/316 (worker); astro check 0 errors; build OK. Page not rendered (no DATABASE_URL locally): chart look unverified. Verdict reads the last complete week inside Desde/Hasta; n < 30 marked ready = "Sin datos suficientes".
- **L13** — User asked for Jev's criteria; parent proposed 3 optional refinements (motivo only for contenido / drop detalle_util; send yes-no/negation/placeholder retoques to Jev; more closing variants). Awaiting the user's choice.
- **L14** — User decisions: criteria "Motivo solo cuando es 'contenido'" + custom "Si el agente pone placeholders es porque falta un dato" (→ S6); delivery "Un solo PR".
- **L15** — T5 evidence: vitest 289 passed / 34 skipped; DB int 34/34 against postgres:16 (worker); astro check 0 errors. 17 RED before implementing.
- **L16** — Backfill source verified (framework conversations, env dev, "Pregunta #id" + last enviar_respuesta input.revision): 4,249 questions; 1,048/1,049 reviewed rows matched; 03-10/12 proportions match the report (listas 37.0 % vs 37.6 %; aprobadas sin cambios 39.6 %/30.3 % vs 40.0 %/31.0 %). The user preferred a temporary MCP tool over running SQL in the db container.
- **L17** — T6 evidence: vitest 296 passed / 37 skipped (333 with a throwaway postgres:16, int 37/37); astro check 0 errors; build OK. Independent verify PASS (6/6). Native review review-a484ffc4f66d52a3 (risk, reliability) approved and acknowledged.
- **L4** — Open (resolved in L6): the questionnaire option said utilizable includes "complemento", but the report counts only tal cual + forma + retoque ≤3 palabras. Asked the user.
- **L18** — Prod: Jev HTTP 400 was `JEV_MODEL=typesafe/jev-1.6` ("Model typesafe/jev-1.6 does not exist"; a trailing space fails the same way). User fixed it in Dokploy to `typesafe/jev-1.16`, restarted, sweep classified. Hardening commit 303ef9b (trim + error body in log) kept on local branch `fix/jev-400-diagnostico` by user choice. Agent-mark backfill via MCP: dry-run then, with user ok, `confirmar:true` in 9 batches: 3,218 updated (2,701 true, 517 false), 1 already marked untouched, 1,030 not found; re-run dry-run shows 3,219 ya_tenian_marca, 0 sin_marca. Matches exceed the L16 estimate (~1,050) because prod holds more rows than the dev sample. Tool removed afterwards (user chose temporary).
- **L19** — User (verbatim): "Ahora me gustaria ver por fecha marcada como hace el grafico de barras" and "No se entiende bien La diferencia entre Utilizables entre las marcadas listas y Utilizables (todas)". Done: new stacked bar chart "Marca del agente por día" (Lista para publicar / A revisar / Sin marca, by AR review day, same range and accounts; `marcaPorDia` + `marcaDeLosDias`); readiness lines renamed "Las que el agente marcó listas (meta)" and "Todas las revisadas (referencia)" with a two-item explanation. Evidence: vitest 336/336 with throwaway postgres:17; astro check 0 errors; build OK. Page not rendered locally (no DATABASE_URL).
- **L20** — User (verbatim): "Vamos por partes. En el cuadro Marca del Agente dice 47,5% . Quer seria Marca del agente? Pone El agente mando a revisar [porcentaje] . El agente aprobo directo [porcentaje] El grafico de Marca del agente por dia sacalo. El ordenamiento por fecha , esta por mm//dd/yyyy y tiene que ser dd/mm/yyyy porfa" → S8-S10. Previewed locally with a throwaway postgres:17 seeded with synthetic rows (account 8).
- **L21** — T8 evidence (S10): `diaADdMmAaaa`/`ddMmAaaaADia` in format.ts (RED observed: 7 tests failing "is not a function", then green); new `FiltroFecha.astro` (dd/mm/aaaa text + calendar button via showPicker on a hidden rendered date input; submits `from`/`to` as YYYY-MM-DD through a hidden input; invalid typed value does not submit and shows "Fecha inválida: usá dd/mm/aaaa") used by / and /estadisticas; page auto-submit selectors now only `select` (the component submits for dates, no double submit). vitest 303 passed / 37 skipped; astro check 0 errors; build OK. Not verified visually/in a browser (no DB locally).
- **L22** — T9 evidence: 2 RED (cambiosEnListas not a function) then vitest 305 passed / 37 skipped; astro check 0 errors.
- **L23** — User correction for S11 (quoted in S11): moved from the card to the "Resultado de las revisadas" table.
- **L24** — User (verbatim): "Mejor sacalo de ahi y pone una tarjeta al lado de El agente mandó a revisar (en esta saca lo del agente aprobó) . Y la tarjeta de al lado que diga El agente aprobó directo x% y abajo de esta de esas x% fueron editadas." → S8/S11 now: card "El agente mandó a revisar" (% + "sobre N con marca"), next card "El agente aprobó directo" (% + "De esas, X % fueron editadas por contenido"); row removed from the results table.
- **L25** — User (verbatim): "En la explicacion de Listo para publicar, pone como antes. Utilizables (todas). Utilizables (segun agente). El grafico no debe ser de lunes a domingo, mas bien segun el rango de fecha del selector, creo que por default esta 1 semana ." → S12, S13, T10.
- **L26** — T10 evidence (S12, S13): 10 RED (diasUtilizables/veredicto per day, range verdict) then vitest 44/44 in estadisticas.test.ts; full suite 301 passed / 37 skipped, with a throwaway postgres:17 (t10-test-pg, stopped) 338/338 (int 37/37, 23:30 AR boundary kept on day grouping); astro check 0 errors; build OK. Removed lunesDe/semanaAR/semanasUtilizables; field semana → dia. Page not rendered locally: chart look unverified.
- **L27** — User (verbatim): "Ok , las que decide la meta son las Utilizables (todas) . Porque el agente puede enviar Lista para publicar estando equivocado. Tiene sentido ?" Parent explained that a wrong "lista" lowers the según-agente line, and asked what direct publishing would publish; user chose "Solo las que el agente marca lista" → the goal stays on "Utilizables (según agente)" (no change). The 0 % on 17/12 in the preview was synthetic data: 8 rows, 0 utilizables.
- **L28** — User (verbatim):

```text
Antes necesito hacer un cambio en como muestro las estadísticas. Te voy a pasar el resumen, actualmente esta muy complicado interpretar bien. Para la visualización de las cards , estaria mejor agruparlas de otra forma y mostrar datos mejor organizados, El agrupamiento puede ser mas o meno asi, El grupo padre es todas, por debajo pendientes y revisadas. Y luego las revisadas pueden ser enviadas a revision false o true. De las que fueron false, osea que el agente decide que no necesita revision , cuantas fueron utilizables y cuantas no utilizables. De las que fueron true , cuantas editadas utilizables y cuantas no utilizables. 

Basado en esto mostrar un grafico mejor para determinar si permitir al agente funcionar sin respuesta publica = false. 


Publicación directa = revisión en false

Todas = 80
- Pendientes = 14
- Revisadas = 66
 x requirio revisión
 - false-> 36 (54,5%)
 - true -> 30 (45,5%)

 x Aprobación
 - aprobadas -> 35 (53%)
 - Editadas -> 31 (47%)

 x Aprobación (utlizables vs no)
 - utilizables -> 35 (53%)
 - No utilizable -> 31 (47%)


No requirió revisión = 36
- Utilizable (Aprobadas + ediciones irrelevantes) -> 18
- No utilizable -> 18


=================
Todas = 80
Pendientes = 14 (x%)
Revisadas = 66 (x%) [] [] [] 
=================
Revisadas
= Requirio revisión? =
N0 = 36 (54,5%)
- utilizables -> 18 (50%)
- no utilizables -> 18 (50%)
Si= 30 (45,5%)

= Aprobadas =
Aprobadas-> 35 (53%)
Editadas -> 31 (47%)
- utilizables -> 1
- no utilizables -> 30 (46%)
```
- **L29** — User approved artboard 02 (horizontal tree): "Quedo hermoso", then S17, then "Me encanta, vamos con esto entonces". Mockup numbers fixed so the tree and table agree (Sí: 18 utilizables / 12 no). Open choice not answered by the user: base of the Editadas split %; implemented as in the approved artboard (% of Editadas).
- **L30** — Mockup committed with T11 (design/estadisticas-arbol/).
