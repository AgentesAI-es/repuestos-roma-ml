# Criterios de las estadísticas de revisión

Qué cuenta cada número de `/estadisticas` y cómo se clasifica cada respuesta. Base: el informe "Repuestos Roma ML 03 al 10 dic" y las decisiones registradas en `odd/tasks/estadisticas-listo-directo.md`.

## Qué respuestas entran

- Solo las que **propuso el agente y revisó una persona** en el panel: aprobadas tal cual o editadas antes de enviarse.
- Lo que se responde directo en Mercado Libre no pasa por el panel y no cuenta.
- Las fechas son las de **revisión**, en hora de Argentina, dentro del rango Desde/Hasta (por defecto, los últimos 15 días).
- Las pendientes (propuestas sin revisar puestas dentro del mismo rango, por día de propuesta) no son revisadas: se muestran en el árbol como parte de "Todas" y no entran en los % de las revisadas.

## La marca del agente

Al proponer, el agente marca cada respuesta:

| Marca | Significa |
|---|---|
| **Lista para publicar** | El agente la da por buena ("aprobó directo"). |
| **A revisar** | El agente pide que la mire una persona. |
| Sin marca | Respuestas de antes de que se guardara la marca y que no entraron en el backfill. No cuentan en los % de la marca. |

Hoy todo va a revisión igual (`FORZAR_REVISION`); la marca registra lo que el agente *habría* hecho.

## Clasificación de cada revisada

Se clasifica comparando lo que propuso el agente con lo que se envió. Primero por reglas y, si no alcanzan, con el modelo Jev.

| Clasificación | Criterio | Quién decide | ¿Utilizable? |
|---|---|---|---|
| **Aprobada sin cambios** | La persona la envió tal cual. | Regla | Sí |
| **Solo forma** | Cambió solo saludo, cierre, firma o puntuación (el cuerpo queda igual). | Regla | Sí |
| **Retoque menor** | El cuerpo cambió en **hasta 3 palabras** (cambiar, agregar o sacar una palabra cuenta 1). | Regla | Sí |
| **Complemento** | La respuesta era correcta y la persona **agregó información**. | Jev | No |
| **Ajuste de contenido** | La persona cambió o corrigió lo que decía el agente. | Jev o regla | No |

Reglas en orden:

1. Aprobada → *Aprobada sin cambios*.
2. Editada y la propuesta tenía **marcadores `[..]`** → *Ajuste de contenido*, motivo "Faltaba un dato", sin importar cuánto se editó: si el agente deja un marcador es porque falta un dato.
3. Mismo cuerpo, sin contar saludo, cierre, firma ni puntuación → *Solo forma*.
4. Hasta 3 palabras de diferencia en el cuerpo → *Retoque menor*.
5. Más de 3 palabras → Jev decide entre *Complemento* y *Ajuste de contenido*.

Si Jev no responde con una opción válida, la respuesta queda **sin clasificar** y no entra en ningún %. Nunca se adivina una clase.

**Utilizable** = aprobada sin cambios, solo forma o retoque menor. El complemento **no** cuenta como utilizable, igual que en el informe.

## Motivos de los ajustes

Solo se asignan a *Complemento* y *Ajuste de contenido*:

| Motivo | Cuándo |
|---|---|
| Faltaba un dato (una medida, un sí o no) y el agente lo dejó marcado para que lo complete el asesor | Regla: la propuesta tenía marcadores `[..]`. |
| La respuesta era correcta y el asesor sumó un detalle útil | Regla: siempre que es *Complemento*. |
| El agente pidió año, versión o chasis y el asesor, por experiencia, pudo responder directo | Jev, solo si es *Ajuste de contenido*. |
| Hacía falta pedir un dato que el agente no pidió | Jev, solo si es *Ajuste de contenido*. |
| Stock, otra publicación sugerida, aclaraciones técnicas o posventa | Jev, solo si es *Ajuste de contenido*. |

## Árbol de tarjetas

Se lee de izquierda a derecha; cada % dice de qué grupo es (el nivel anterior).

| Nodo | Cálculo | % de |
|---|---|---|
| **Todas** | Pendientes + Revisadas del rango. | — |
| **Pendientes** | Propuestas del agente sin revisar cuyo día de propuesta (`creado_en`, hora AR) cae entre Desde y Hasta. Solo las que Mercado Libre sigue teniendo sin responder. | Todas |
| **Revisadas** | Aprobadas + editadas, por fecha de revisión, en el rango. | Todas |

Debajo de Revisadas hay dos grupos; los % de cada nodo son sobre las Revisadas:

| Grupo | Nodos | Cada nodo se divide en |
|---|---|---|
| **¿Requirió revisión? (marca del agente)** | **No** (`revision_pedida = false`, el agente la marcó "Lista para publicar"; es lo que enviaría la publicación directa) y **Sí** (`true`, la mandó a revisar). | utilizables / no utilizables, con cantidad y % **de ese nodo** |
| **Aprobación** | **Aprobadas directo** (enviadas tal cual) y **Editadas** (corregidas por una persona, aunque sea solo forma). | Aprobadas: siempre utilizables (100 %). Editadas: utilizables / no utilizables, % **de las Editadas** |

- Los % de utilizables / no utilizables son **sobre las clasificadas** del nodo. Si hay respuestas sin clasificar en el nodo, una nota chica dice cuántas son y que no entran en los %.
- Las revisadas **sin marca** (anteriores a la marca y fuera del backfill) no están ni en "No" ni en "Sí"; una nota chica en el grupo dice cuántas son. Por eso No + Sí puede ser menos que Revisadas.
- Sin ninguna respuesta en un nodo, sus % se muestran como "—" (nunca 0 ni NaN).
- **Tiempo de revisión** (mediana y promedio desde que el agente propone hasta que una persona aprueba o edita) es una línea chica debajo del título del árbol.
- Ya no hay tarjetas sueltas de "El agente mandó a revisar" / "El agente aprobó directo" ni "Pendientes ahora" (sin rango): quedaron reemplazadas por los nodos del árbol.

## ¿Puede publicar directo?

Si se habilita la publicación directa, **solo se publicarían sin revisión las que el agente marca "Lista para publicar"** (revisión = "No"); las "A revisar" seguirían yendo a revisión. Por eso el gráfico y la meta solo miran esas.

- **Barras al 100 % por día** del rango elegido (los mismos días que "Respuestas por día", hora de Argentina): **utilizables** (verde) vs **no utilizables** (rojo), sobre las clasificadas con revisión = "No". El número dentro de la barra es el % utilizable del día; debajo de cada día está la **n**. Un día sin ninguna se muestra como "sin datos".
- Línea punteada en la **meta del 90 %**. Con pocos casos en un día (n chico) el % salta mucho.
- Las respuestas sin clasificar y las sin marca no entran.

**Veredicto**, sobre todo el rango Desde/Hasta:

| Estado | Condición |
|---|---|
| Listo | Utilizables ≥ **90 %**, con al menos **30** respuestas con revisión = "No" clasificadas en el rango. |
| Todavía no | Por debajo del 90 %; muestra cuánto falta. |
| Sin datos suficientes | Menos de 30 en el rango. |

El texto dice, por ejemplo: "Del 08/12 al 21/12: 50 % utilizables entre 36 sin revisión · faltan 40 % para la meta".

## Resultado de las revisadas y motivos

La tabla agrupa las 5 categorías en **Utilizables** (aprobada sin cambios, solo forma, retoque menor) y **No utilizables** (complemento, ajuste de contenido). Cada grupo muestra su subtotal, con un borde fino del color del grupo (verde / rojo). Al pie, **Clasificadas** (100 %) y **Sin clasificar** (no entran en los %). Todos los % son sobre las clasificadas. La tabla de **Motivos** da el % sobre las respuestas que tienen motivo.

## Ejemplo

El agente marcó 44 respuestas como "Lista para publicar" (revisión = "No") y 33 salieron utilizables (aprobadas tal cual, solo forma o retoque de hasta 3 palabras):

- Utilizables = 33 ÷ 44 = **75 %**; no utilizables = 11 ÷ 44 = **25 %**.
- Con publicación directa, 1 de cada 4 respuestas que el agente daba por listas habría salido con un error de contenido. La meta es que sea como mucho 1 de cada 10.
