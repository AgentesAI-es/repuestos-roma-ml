# Estadísticas de revisión

A `/estadisticas` page charting the agent's reviewed answers per day (approved as-is vs edited), with range totals, current pending count and review time, from the `respuesta_agente` table.
Branch: `feat/estadisticas`.

## Specs

- **S1** — Core (user, verbatim): "Bien lo que me gustaria es ver de forma gráfica la cantidad de respuestas por dias, cuantas se editaron y cuantas se aprobaron directamente, etc. Para eso pensaba que creando una ruta statistics o algo asi , y utilizar alguna libreria de graficos no ?"
- **S2** — Metric (user choice, verbatim): "Respuestas por día: aprobadas vs editadas" — "Barras apiladas por día de revisión (lo central del pedido)". Day = `revisado_en` in Argentina time (UTC-3); days without reviews show as 0.
- **S3** — Metric (user choice, verbatim): "Totales y % editadas del rango" — "Cards arriba: total, aprobadas, editadas, % que hubo que corregir".
- **S4** — Metric (user choice, verbatim): "Pendientes actuales" — "Cuántas propuestas del agente esperan revisión ahora".
- **S5** — Metric (user choice, verbatim): "Tiempo de revisión" — "Cuánto tarda en promedio desde que el agente propone hasta que se aprueba/edita".
- **S6** — Library (user choice, verbatim): "Chart.js (recomendado)" — "Madura, tooltips y leyenda listos, ~70 KB solo en esa página".
- **S7** — Route and filters (agreed proposal): `/estadisticas`, same layout and auth, per ML account (`connection`), same Desde/Hasta range as the inbox (default last 15 days, "Quitar fechas" = no filter).
- **S8** — All accounts (user, verbatim): "Me gustaria ver para cuentas (todas) , por ahora solo secciona por cuenta." → the account selector gets a "Todas las cuentas" option (`?connection=todas`) that aggregates cards, chart and pending count over every connected ML account (rows of accounts no longer connected are excluded); a single account stays the default.
- **S9** — Pending in the chart (user, verbatim): "Lo que me gustaria es que en el grafico tambien cuente las pendientes. Puede ser en gris." → a third gray stacked series "Pendientes": agent proposals still pending review, placed on the day the agent proposed them (`creado_en`, AR time) since they have no review date, counting only those not already answered in ML (same rule as the "Pendientes ahora" card); respects account (incl. "Todas las cuentas") and Desde/Hasta (on `creado_en`). Pending stay out of Revisadas / % editadas.

## Tasks

- **T1** — S2-S5, S7 — inline — aggregate query on `respuesta_agente` + pure shaping (fill missing days, totals, % edited, review time), unit + DB integration tests — Risk: none — commit: 9850985 ✅
- **T2** — S1, S6, S7 — inline — `/estadisticas` page with Chart.js stacked bars, cards, filters, nav link, README — Risk: item 5 (new runtime dependency `chart.js`) — commit: ff14f0a ✅ (slice: 475 authored lines in 9850985..ff14f0a, over ~400)
- **T3** — S8 — worker (context backstop) — "Todas las cuentas" option: query over a list of accounts, page selector, pending summed, tests, README — Risk: none — commit: 530b532 ✅
- **T4** — S9 — worker (context backstop) — gray Pendientes series in the daily chart — Risk: none — commit: 776496a ✅

## Log

- **L1** — User request: "Bien lo que me gustaria es ver de forma gráfica la cantidad de respuestas por dias, cuantas se editaron y cuantas se aprobaron directamente, etc. Para eso pensaba que creando una ruta statistics o algo asi , y utilizar alguna libreria de graficos no ?"
- **L2** — User choices: metrics "Respuestas por día: aprobadas vs editadas", "Totales y % editadas del rango", "Pendientes actuales", "Tiempo de revisión"; library "Chart.js (recomendado)".
- **L4** — Evidence: vitest 192/192 with TEST_DATABASE_URL (13 DB tests not skipped), astro check 0/0, build OK; built server with mock ML + seeded Postgres rendered cards 37/27/10/27 %/2 pending/1 h 15 min matching the DB, empty range shows "No hay respuestas revisadas en este rango.", chart screenshot OK with no console errors. Assess: high (item 5), review due + independent verifier.
- **L3** — Known limit (told to the user): the table only holds answers the agent proposed and a person reviewed in the panel; answers given directly in ML are not counted.
- **L5** — Independent verify: S1-S7 met, no blockers (chart.js 4.6.3 + @kurkle/color only lockfile additions; client chunk 171 KB raw / 58.5 KB gzip, only on /estadisticas). Native review of 9850985..ff14f0a (risk, readability, reliability): approved, lineage review-64b91a7baeec9714, authority burned. Advisory R3-001 (failed query showed zero totals + "No hay respuestas") fixed in a follow-up commit: cards/chart render only when data loaded; checked against a down database (only the error alert) and a healthy one.
- **L6** — User request: "Me gustaria ver para cuentas (todas) , por ahora solo secciona por cuenta." PR #13 open; T3 goes on the same branch.
- **L7** — T3 evidence (S8, S2-S7 kept): vitest 194/194 with TEST_DATABASE_URL (RED first: combined-accounts and empty-list tests failed against the single-id query), astro check 0/0/0, build OK. `estadisticasDeRevision` takes a list of ids (`IN`), empty list returns empty without querying, avg/median over the combined rows; page: `?connection=todas` (only with >1 account), pending summed per account (failed ones skipped, all failed → "—"), inbox link/"Quitar fechas" keep the right param. No browser check of the page.
- **L8** — User request: "Lo que me gustaria es que en el grafico tambien cuente las pendientes. Puede ser en gris." PR #14 merged; T4 on branch feat/estadisticas-pendientes from origin/main 3fa123c.
- **L9** — T4 evidence (S9, S2-S8 kept): vitest 201/201 with TEST_DATABASE_URL (RED first: 8 new unit tests failed), astro check 0/0/0, build OK. Pure `pendientesPorDia` (AR day of `creado_en`, Desde/Hasta inclusive) + `completarDias` takes the pending days (no Desde starts at the earliest of both); `resumir` reviewed-only. `pendingRows` in agent-responses (same rule/cache as `countPending`, which now reuses it) feeds both the card and the chart, one fetch per account. Built server + mock ML + seeded Postgres: account 91 → pendientes 1 on 12-07 (01:30Z = AR previous day) and 1 on 12-09, the pending answered in ML excluded, card 2; "todas" → +1 on 12-10 from account 92, card 3; no Desde starts 12-07 (earliest pending); empty range shows "No hay respuestas revisadas ni pendientes en este rango.". No browser check of the gray colour (`--sin`, slate-11).
