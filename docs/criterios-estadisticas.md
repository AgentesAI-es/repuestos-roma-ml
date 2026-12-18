# Criterios de las estadísticas de revisión

Qué cuenta cada número de `/estadisticas` y cómo se clasifica cada respuesta. Base: el informe "Repuestos Roma ML 03 al 10 dic" y las decisiones registradas en `odd/tasks/estadisticas-listo-directo.md`.

## Qué respuestas entran

- Solo las que **propuso el agente y revisó una persona** en el panel: aprobadas tal cual o editadas antes de enviarse.
- Lo que se responde directo en Mercado Libre no pasa por el panel y no cuenta.
- Las fechas son las de **revisión**, en hora de Argentina, dentro del rango Desde/Hasta (por defecto, los últimos 15 días).
- Las pendientes no entran en ningún %; se muestran aparte.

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

## Tarjetas

| Tarjeta | Cálculo |
|---|---|
| Revisadas | Aprobadas + editadas en el rango. |
| Aprobadas directo | Las que la persona envió tal cual, y su % de las revisadas. |
| Editadas | Las que la persona corrigió (cualquier cambio, aunque sea de forma), y su % de las revisadas. |
| El agente mandó a revisar | % marcadas "A revisar" sobre las revisadas **con marca**. |
| El agente aprobó directo | % marcadas "Lista para publicar" sobre las revisadas con marca. Abajo: **de esas, % editadas por contenido** (complemento o ajuste de contenido, sobre las ya clasificadas). |
| Pendientes ahora | Propuestas esperando revisión, sin rango de fechas. |
| Tiempo de revisión | Mediana (y promedio) desde que el agente propone hasta que una persona aprueba o edita. |

## ¿Listo para publicación directa?

Si se habilita la publicación directa, **solo se publicarían sin revisión las que el agente marca "Lista para publicar"**; las "A revisar" seguirían yendo a revisión. Por eso la meta se mide sobre esas.

| Línea | Cálculo | Uso |
|---|---|---|
| **Utilizables (según agente)** (verde) | Utilizables ÷ marcadas "Lista para publicar" ya clasificadas. | **Decide la meta.** |
| **Utilizables (todas)** (amarilla) | Utilizables ÷ todas las revisadas ya clasificadas. | Referencia de calidad general. |

- Un punto por día del rango elegido. Un día sin clasificadas queda como hueco.
- Con pocos casos en un día, la línea puede saltar (por ejemplo, a 0 % o 100 %).
- **Utilizables (según agente)** es lo contrario de "de esas, % editadas por contenido" de la tarjeta "El agente aprobó directo": en el mismo rango suman 100 %.

**Veredicto**, sobre todo el rango Desde/Hasta:

| Estado | Condición |
|---|---|
| Listo | Utilizables (según agente) ≥ **90 %**, con al menos **30** marcadas listas clasificadas en el rango. |
| Todavía no | Por debajo del 90 %; muestra cuánto falta. |
| Sin datos suficientes | Menos de 30 marcadas listas clasificadas en el rango. |

La banda sombreada (85–90 %) es el objetivo del informe; la línea punteada es la meta elegida, 90 %.

## Ejemplo

El agente marcó 44 respuestas como "Lista para publicar" y 33 salieron utilizables (aprobadas tal cual, solo forma o retoque de hasta 3 palabras):

- Utilizables (según agente) = 33 ÷ 44 = **75 %**.
- De esas, editadas por contenido = 11 ÷ 44 = **25 %**.
- Con publicación directa, 1 de cada 4 respuestas que el agente daba por listas habría salido con un error de contenido. La meta es que sea como mucho 1 de cada 10.
