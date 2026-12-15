/**
 * Marcadores `[..]` que el agente deja cuando le falta un dato ("[Sí/No]",
 * "[lado]", "[confirmación]") para que la persona que revisa los complete.
 * Una respuesta que todavía los tiene no se aprueba ni se envía.
 *
 * Un marcador es un grupo entre corchetes de 1 a 40 caracteres, sin salto de
 * línea ni corchetes adentro, que NO va seguido de `(`: así un link markdown
 * `[texto](url)` no cuenta. Los links (`http(s)://...` o `www....`, hasta el
 * próximo espacio) se ignoran antes de buscar: un link de ML entre corchetes o
 * con corchetes en la query (`?filtro[marca]=x`) no es un marcador.
 * Es puro: lo usan el servidor (autoritativo) y la UI.
 */
const MARCADOR = /\[[^[\]\n]{1,40}\](?!\()/g;
const LINK = /(?:https?:\/\/|www\.)\S+/gi;

/** Los marcadores que quedan en el texto, con sus corchetes y en orden. */
export function encontrarMarcadores(texto: string): string[] {
  return texto.replace(LINK, ' ').match(MARCADOR) ?? [];
}
