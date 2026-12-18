# Cuadrar siempre compacto

## Por qué

El 18/12 Cuadrar pasó a decir su estado dentro de una caja de 192 px (opción B). Vista en su fila, junto al campo 0.00 y las tres herramientas de la rejilla, se lee como un campo de texto, deja dos tercios vacíos y es el único control con caja de la fila. Vicent la llamó horrible.

## Enfoques

Boceto «Cuadrar en su fila» (https://claude.ai/artifact/Y3C6HtSXdaC3R4awsUdfG3).

- Hoy (B): caja de 192 px con el estado en palabras. Descartada, es lo que no convence.
- C: palabra suelta sin caja, 192 px reservados invisibles. Quita la caja pero deja el hueco.
- D: «Align» fijo y el estado solo en el color del icono, unos 66 px. Elegida por Vicent.

## Diseño

- El botón es siempre la forma compacta que hoy solo sale sin sitio: icono del estado en su tono y la palabra Cuadrar. Nunca escribe el estado en palabras, en ningún ancho ni en el editor plegado.
- Descuadrada: relleno de acento con las barras, como hoy en compacto (decisión mía, Vicent la dejó a mi elección).
- Ratón encima de un veredicto: vuelven las barras, como hoy.
- Las cifras y la frase siguen en el tooltip y la descripción accesible; el anuncio de cada veredicto no cambia.
- Se va el ancho reservado (`SLOT_ROOM`) y lo que solo existía por él. `DECK_LINE.fineFold` se queda, pliega las herramientas finas.
- `GridReviewNotice` deja de ocultar su línea, que ocultaba cuando el botón ya la decía.

## No objetivos

- No cambian los iconos, los tonos ni los veredictos (`gridResultView`).
- No cambia el resto de la fila.

## Para el implementador

- Tests que comprueban los 192 px y las palabras se cambian o se borran; avisar a Vicent de qué deja de hacer la app antes del commit.
- Recortes 3× en en y de de la app compilada, suite entera, lint, tsc de los tres tsconfig, /code-review low, merge local sin push.
