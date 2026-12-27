# Auto marcar coloca directamente

Aprobado por Vicent el 17/12/2026.

## Intención

Hoy pulsar Auto marcar en el editor de cues deja propuestas («2 propuestas», Aceptar, ✕) y hace falta un segundo clic. Son dos gestos distintos que acaban igual:

- Las propuestas que Surco hace solo al abrir una pista sin cues (ajuste «Sugerir marcas al abrir una pista sin cues») piden revisión, porque el DJ no las ha pedido.
- Pulsar Auto marcar ya es pedir marcas. Preguntar después sobra.

## Objetivo

Pulsar Auto marcar lee la pista y coloca todo lo que encuentra, seguro y dudoso, en el borrador. Un clic.

## No objetivos

- Las propuestas al abrir no cambian: siguen esperando Aceptar, ✓ o ✕ en su pastilla.
- Auto marcar con varias pistas no cambia (ya acepta y guarda directamente).
- Los cues colocados no se distinguen por seguro o dudoso.

## Antiobjetivos

- Que deshacer cueste más de un ⌘Z: colocar sin preguntar solo vale porque deshacerlo es un gesto.
- Que el botón tenga un camino de colocación propio que se separe del de Aceptar.

## Enfoques

1. Colocar las seguras y dejar las dudosas como propuestas. Respeta «ante la duda no se toca», pero sigue siendo dos clics con dudosas. Descartado por Vicent.
2. **Colocar todas (elegido).** Un clic siempre; lo dudoso se corrige con ⌘Z o borrándolo. Todo ocurre en el borrador, nada se guarda en el programa hasta Guardar.
3. Dejar los dos clics y hacer más visible el ✓/✕ por propuesta en la onda pequeña. Descartado por Vicent.

Dentro del 2, la colocación reutiliza `acceptProposals` justo cuando el botón termina de encontrar los puntos, en vez de un camino nuevo: ese camino ya resuelve el ajuste de rejilla previo, la espera a un arrastre en curso y la rejilla movida a mano.

## Diseño

- Pulsar Auto marcar (no silencioso): al llegar lo encontrado, se acepta como hoy acepta el botón Aceptar. No aparece la barra de revisión.
- Ninguno encontrado o ya hay un CALL en cada sitio: el mismo aviso de hoy.
- Si Aceptar no cabe (`acceptFits` falso, p. ej. rejilla de otro audio) o el borrador rechaza las propuestas, se quedan como propuestas, como hoy.
- Propuestas al abrir (silenciosas): sin cambios.

## Decisiones mías (aprobadas con el diseño)

- «Ajustar también la rejilla» sigue pulsado por defecto, así que la pulsación ajusta la rejilla cuando el juicio de Auto lo considera un ajuste, como hace Aceptar.
- Un solo ⌘Z deshace todo lo de esa pulsación, rejilla incluida. Se cubre con test; si hoy son dos pasos, se arregla.
- Return sin propuestas sigue marcando en el cabezal.

## Para quien lo construya

- Dónde engancharlo dentro de `autoMark`/`proposeFrom` en `CuesSection.tsx` sin romper la espera de audio ni `cameOnTheirOwn`.
- Qué tests de «Auto marcar → Aceptar» pasan a esperar los cues colocados tras el primer clic: avisar antes de cambiar cada aserción existente.
