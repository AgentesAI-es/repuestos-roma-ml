# Price alerts (Mercado Libre vs ERP)

Store price alerts sent by Repuestos Roma API in `context.publicacion.alertaPrecio`, force review of the answer, and show them in the panel.
Branch: `feat/alertas-precio`. Contract agreed with the Repuestos Roma API session (peer agent), confirmed by Luciano through it.

## Specs

- **S1** — Contract (peer, verbatim): "Contrato final, en context.publicacion.alertaPrecio (null o ausente = no hay alerta): { "tipo": "precio", "caso": "ml_mas_caro" | "ml_mas_barato", "urgente": boolean, "precioMl": number, "precioErp": number, "seguro": { "codigo": string, "importe": number } | null, "precioEsperado": number, "diferencia": number, "diferenciaPct": number, "listaCodigo": string }". Amounts (verbatim): "pesos ARS como number, puede traer hasta 2 decimales". HM-ML reads it from the context (never from the payload), validates it defensively (zod); invalid or absent = no alert, never breaks the send. HM-ML does not evaluate thresholds (verbatim): "HM-ML no evalúa umbrales: si viene, guarda la alerta y fuerza la revisión; si es null, nada." `urgente` (verbatim): "Lo calcula la API: no lo recalcules."
- **S2** — Forced review (peer, verbatim): "Con alerta: revisión forzada". The answer goes to review even if the agent asked to publish; `revision_pedida` keeps what the agent asked. Saving the alert must not fail the send (verbatim): "Si falla guardar la alerta, no tiene que fallar el envío."
- **S3** — The agent does not learn about it (Luciano, verbatim): "el agente no se entera de esto". Peer (verbatim): "el motivo que devuelve enviar_respuesta NO tiene que mencionar la alerta de precio [...] Tampoco debería ir en ningún otro campo del resultado de la tool." → the result with an alert is identical to a forced review (FORZAR_REVISION).
- **S4** — Table (agreed): new table `alerta` (migration 0004): id, tipo, publicacion_id, question_id (the latest), meli_connection_id, detalle jsonb, status (pendiente / resuelta / descartada), ocurrencias, creado_en, actualizado_en, resuelto_por, resuelto_en. Dedupe (verbatim): "dedupe por tipo + publicacion_id pendiente, ocurrencias, alerta_id en respuesta_agente" — partial unique index on (tipo, publicacion_id) WHERE status = 'pendiente'; a repeat updates detalle, question_id, actualizado_en and increments ocurrencias; a resolved one that reappears creates a new pendiente. `respuesta_agente.alerta_id` nullable FK. Save order: Chatwoot note → registrarEnvio → alert (try/catch) → link alerta_id.
- **S5** — Panel (peer, verbatim): "vista de alertas parecida a la de respuestas, con filtro por status y cuenta, y un aviso en la respuesta que tenga alerta." `urgente` is "para destacarla y ordenarla en el panel". (verbatim) "No bloquea la aprobación y la cierra una persona." → a person marks it resuelta or descartada; approval of the answer is not blocked.

## Tasks

- **T1** — S1-S4 — inline — migration 0004, alert DB layer, read + save in enviar_respuesta, tests — Risk: item 1 (migration) — commit: pending
- **T2** — S5 — inline — /alertas view (filters status + cuenta, urgent first), resolve/discard action, notice on the answer — Risk: none — commit: pending

## Log

- **L1** — User request (verbatim): "Ahora te va a hablar un agente, la idea es la siguiente , nosotros ya recibimos cuando el agente envia la respuesta , guardamos la respuesta y algunos datos. Tenemos una tabla o algunas tablas verdad? La idea es crear una tabla para Alertas . Las alertas pueden ser de varias cosas, como spam, prompt injection , precios desactualizados (superior o inferior) . Ahora estamos trabajando sobre alertas de precios de Mercado Libre, cuando una publicacion tiene un precio y en la DB figura con otro . Si supera ciertos limites llegaria una alerta aqui que debe ser guardada , y mostrada en una vista. Cuando te hable, pueden coordinar"
- **L2** — Peer evidence: 40/40 real dev conversations carry the full /contexto response as an object in `context.publicacion` ({ historial, publicacion, mercadoLibre, relacionadas }). Not yet tested with the new field.
- **L3** — Luciano (relayed, verbatim): "Ah bien, dale me parece que una diferencia de hasta $1000 no genere alerta." → threshold lives in the API (|diferencia| > 1000 ARS). Peer: "Podés arrancar tu parte en una rama; push, PR, merge y deploy los decide Luciano con vos."
- **L4** — Follow-up (agreed, separate step): segment stats and classification by `alerta_id`. Not in this feature.
