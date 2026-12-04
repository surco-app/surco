# Ocultar «Para revisar»

## Por qué

Hay DJs que no quieren la lista «Para revisar» (To review) en la barra lateral. Enrique tenía 35 pistas ahí sin entender por qué entraban. Tiene que poder ocultarse, y el ajuste tiene que explicar para qué sirve.

## Qué

- Un ajuste sincronizado nuevo, `toReviewShown: boolean`, que de serie vale `true`. Es opcional y no sube ningún namespace de caché.
- En Ajustes › Cues, grupo «manual» (donde está «Marcar pistas nuevas con mi flujo»), una casilla «Mostrar Para revisar» con un botón ⓘ y Tooltip, con el mismo patrón que `settings-cue-auto-mark-new-hint`. Tiene `data-search-id` y entrada en el índice de búsqueda de Ajustes.
  - El ⓘ explica los dos motivos por los que entra una pista: cambió de formato en una conversión, o Surco le puso tu flujo. Dice que se mira para comprobar los cues, y que si la ocultas Surco sigue apuntándolas.
  - No depende de «Marcar pistas nuevas»: las conversiones también llenan la lista, así que siempre se puede pulsar.
- Clic derecho sobre la fila «Para revisar» de la barra lateral: un menú con «Ocultar», que pone `toReviewShown` a `false`. Para volver a mostrarla se usa la casilla de Ajustes.
- Con `toReviewShown` a `false`:
  - La fila no sale en la barra lateral.
  - Si estaba abierta, el navegador vuelve a la playlist de inicio, como cuando la lista se vacía.
  - El almacén `replaced-tracks` sigue apuntando igual, y el editor de cues sigue mostrando su pastilla y el botón «Revisada».
- Textos en los 8 idiomas: en, es, ca, de, fr, it, ja y pt-BR. Con tuteo, sin guion largo y sin dos puntos explicativos.

## Fuera

No se borran entradas y no cambia cómo se marcan ni se miden las pistas. El texto «sin mover» de Enrique va en otra rama.

## Enfoques

- Solo ajuste: descartado, porque Vicent pidió también el clic derecho.
- Solo clic derecho: descartado, porque una vez oculta no queda fila sobre la que hacer clic.
- Dejar de apuntar mientras está oculta: descartado por Vicent, porque se perdería el aviso de cues movidos.
- **Elegido**: ajuste más clic derecho, y la lista oculta solo se esconde.
