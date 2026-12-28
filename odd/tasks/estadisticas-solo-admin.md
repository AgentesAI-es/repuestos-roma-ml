# Statistics only for admins

Only Chatwoot administrators (and the panel's own Basic Auth user) can see the "Estadísticas" button and open `/estadisticas`; alerts stay visible to everyone.
Branch: `feat/estadisticas-solo-admin` (from main 64a0e92).

## Specs

- **S1** — (user, verbatim): "Es posible permitir solo al admin ver el boton de estadisticas?" → the bandeja shows the "Estadísticas" link only to admins, and `/estadisticas` answers 403 to non-admins (hiding the button alone is not enough: the URL can be typed).
- **S2** — Who is admin: a Chatwoot session whose role in the configured account (`CHATWOOT_ACCOUNT_ID`, from `GET /api/v1/profile` → `accounts[].role`) is `administrator`. User (verbatim): "1) correcto si esta fuera del panel y entro con api key es admin." → valid Basic Auth (DASHBOARD_USER/DASHBOARD_PASSWORD) is admin. A panel with no auth configured (open panel) is treated as admin (nobody could see stats otherwise).
- **S3** — Existing sessions (user, verbatim): "2) Si , mejor , mientras tanto quedan como agente." → a session cookie without a role is treated as agent until the person signs in again.
- **S4** — (user, verbatim): "3) Alertas para todos." → the Alertas link and `/alertas` stay visible to every authenticated user.

## Tasks

- **T1** — S1-S4 — inline — role in the session, admin check, hide link, 403 on /estadisticas, tests, README — Risk: item 2 (permissions) — commit: pending

## Log

- **L1** — User request (verbatim): "Listo excelente, ahora te queria consultar algo. Viste que nosotros tenemos el boton de estadisticas ? que alli pusiste de lado al de alertas. Y recordas que cuando un usuario responde una pregunta de alguna forma capturas su nombre. Es posible permitir solo al admin ver el boton de estadisticas? Osea vos recibias el campo solo del nombre o recibis status del usuario ?"
- **L2** — Evidence: `verifyChatwootToken` (src/lib/auth.ts) reads `/api/v1/profile` and keeps only id and name; the session cookie stores `{ id, name, exp }`. Chatwoot's `_user.json.jbuilder` (develop) exposes `accounts[].role` per account (`administrator` / `agent`) and a top-level `role` of the *active* account; the per-account role of `CHATWOOT_ACCOUNT_ID` is the one to use.
- **L3** — User decisions (verbatim): "1) correcto si esta fuera del panel y entro con api key es admin. 2) Si , mejor , mientras tanto quedan como agente. 3) Alertas para todos."
- **L4** — T1 evidence: RED 10/11 (role missing, esAdmin missing) → GREEN 11/11 (src/lib/auth.test.ts); full vitest 369 passed (DB tests skipped), astro check 0 errors, build OK. Smoke on the built app (env -i, signed cookies with a known SESSION_SECRET, fake ML): admin session → /estadisticas 200 + link; agent session and role-less old session → 403 ("Las estadísticas son solo para administradores.") + no link, Alertas link present; Basic Auth → 200 + link; wrong Basic, forged cookie (other key) and no credentials → 401 from the middleware.
- **L5** — Native review review-ceea57a02e47cf42 (risk, reliability) approved and acknowledged. Advisory R3-001 (no test went through the real sign-in) addressed: src/pages/auth/_chatwoot.test.ts posts to /auth/chatwoot with a stubbed profile and checks the issued cookie (administrator → admin, agent → not admin even when the active-account role says administrator); fails against main's auth.ts, passes with the change.
- **L6** — Independent verify of ad41a81: PASS S1-S4 (403 on every method incl. HEAD, no-store, 0 ML/DB calls before the check, no query/case/slash/encoding bypass; real POST /auth/chatwoot with stubbed profile: only the configured account's exact `administrator` is admin; top-level role, injected `rol`, JSON in name, other-key/tampered/unsigned/expired cookies all rejected; baseline-issued cookie still authenticates and counts as agent; Alertas visible to agents; 231 request combinations vs baseline differ only in /estadisticas for agents and the hidden link). Its suggested escalation tests were added (exact-string role, JSON in name, other key / expired). Advisories (no change): a demoted admin keeps access until the 8 h cookie expires; /api/resumen still gives agents the nav-card counts; /mcp is gated by MCP_API_KEY, not by Chatwoot role.
- **L7** — User (verbatim): "si por favor" (push + PR). Native review of the whole range main..45987cd: review-ee7f8e103be1f0b5 approved; advisory R3-001 (no automated page-level test for the 403 and the hidden link; covered by the HTTP smoke and the verifier's probes) left as follow-up.
