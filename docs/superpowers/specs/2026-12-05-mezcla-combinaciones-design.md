# Mezcla a pantalla completa para probar combinaciones

Boceto aprobado por Vicent el 05/12: tablero «Mezcla para probar combinaciones» del lienzo
https://claude.ai/artifact/1Hd4Wt3JBa6jPumf8prKeJ (fichero `project/Combos.dc.html`, notas en
`project/CombosNotes.dc.html`). Rama `mezcla-matching`, worktree `similar-show-more`.

## Por qué

Vicent abre la mezcla para probar combinaciones: busca una pista, la pone en B, la escucha sobre
A y la guarda como pareja o pasa a otra. Hoy cuesta encontrar los PLAY, las ondas ocupan media
pantalla, el buscador es un campo pequeño en una tira, y la cabecera «› Matching» no hace nada en
pantalla completa.

## Objetivos

1. **Barra propia** en lugar de la cabecera de sección. A la izquierda pone «Probar mezcla» y
   A → B, con mini carátulas (18 px) y títulos. En el centro va el medidor 4×4. A la derecha, la
   pastilla de los drops con «Alinear», Quantize y «Salir» con su tecla (esc). Salir para los
   dos decks (ya hecho en 146d27534).
2. **Medidor 4×4 del CDJ-2000**, en el centro de la barra y alineado con la línea del «ahora».
   - Dos filas de cuatro casillas: A en azul arriba y B en ámbar abajo.
   - Se enciende el tiempo del compás en que va cada pista, sacado del `beat` de la rejilla.
   - La casilla 1 es algo más ancha y lleva borde rojo, porque es la línea roja de la onda.
   - Sustituye al medidor de fase actual (`PhaseMeter`).
3. **Ondas de 64 px cada una**, apiladas, con la línea del «ahora» en el centro.
   - La cuenta atrás va dentro de cada onda, en una pastilla, en blanco y no en rojo: «drop en
     24 compases».
   - La onda de B va en ámbar.
4. **Decks como tarjeta**, con un borde suave del color de la letra.
   - En la columna izquierda va la carátula (112 px) con la letra en la esquina. Debajo, PLAY
     (píldora ancha del color del deck, rellena mientras suena) y CUE (círculo ámbar, 52 px).
   - A la derecha va la cabecera (título, artista y tono con «encaja/choca», BPM grande, tiempo
     restante y %).
   - Debajo, la vista general de 28 px, y una fila con 8 pads de 28 px, salto, loop y
     MASTER/SYNC.
   - Al final, el tempo con ‹‹ ››, el rango y el key lock.
   - «Guardar pareja» pasa a la cabecera de B.
5. **Mezclador estrecho (~170 px)** con un vúmetro por canal junto a TRIM, HI, MID y LOW, y el
   crossfader. Un knob a −26 dB (cortado) se ve en rojo.
6. **El buscador ocupa todo el espacio que sobra.**
   - Un campo de 40 px (⌘F lo enfoca) que busca por título, artista, tono o BPM.
   - Un segmentado con dos vistas: «Para esta pista» (parejas guardadas y «suenan parecido») y
     «Toda la biblioteca».
   - Dos filtros de un toque: «Tono que encaja» y «BPM ±6 %» respecto a A.
   - Filas de 44 px con estas columnas:
     - ▶ o la letra B si está cargada,
     - carátula de 30 px,
     - título y artista,
     - BPM con el % que hay que mover el tempo frente a A,
     - tono con punto verde o ámbar,
     - por qué sale («Pareja guardada» o «Suena parecido · 91 %»),
     - «Probar en B» al pasar el ratón o con la fila elegida.
   - La fila cargada en B lleva fondo ámbar y «Sonando en B».
   - Al pie, una línea con los atajos: ␣ las dos, ↑ ↓ elegir, ↵ probar en B, esc salir.
7. **Carátulas** de las pistas de la colección, leídas con `window.api.readCover(path)`. Mientras
   llegan se muestra un hueco del mismo tamaño, sin salto.

## Fuera de alcance

Stems, cambiar el tono, la escucha por auriculares y guardar los puntos de la transición
(segunda fase). Tampoco cambia el motor: EQ, tempo, SYNC, loops y saltos siguen como están.

## Revisión con los criterios de diseño de Apple (antes de montar)

- **Jerarquía.** Lo más usado es lo más grande: PLAY y CUE de 52 px junto a la carátula. Pads y
  botones secundarios quedan en 28 px, que es el mínimo de este escritorio.
- **Respuesta inmediata.** Todo botón se hunde al pulsar (`press`, escala 0,97). PLAY cambia de
  relleno en el mismo fotograma en que arranca el audio.
- **Sin saltos.** Hay alto fijo en filas, carátulas, pastillas y cuentas atrás. El hueco de cada
  carátula está reservado. Textos que cambian («Alinear», «Los dos drops en…», «Sonando en B») van
  en anchos reservados, medidos en los 8 idiomas a 1280 y 1440.
- **El color dice una sola cosa.** El rojo es solo el compás 1 y los drops. La cuenta atrás va en
  blanco. Ámbar es B y CUE. Verde es «encaja» o «van juntas».
- **Teclado.**
  - Espacio arranca y para las dos, como ahora.
  - Enter en una fila del buscador la prueba en B. Enter fuera del buscador sigue arrancando las
    dos.
  - ⌘F enfoca el buscador. Al entrar en pantalla completa no se enfoca solo: si lo hiciera, el
    Espacio escribiría en él.
  - Esc en el buscador con texto lo borra. Esc con el buscador vacío lo suelta. Esc sin foco en el
    buscador sale de la mezcla.
  - ↑ ↓ recorren las filas desde el campo.
- **Ubicación.** La barra dice dónde estás (Probar mezcla, A → B) y cómo salir (esc).
- **Movimiento.** El medidor 4×4 cambia de casilla en cada tiempo, sin animación entre casillas.
  El resplandor de la casilla encendida es estático, así que no hace falta nada especial para
  reducir el movimiento.
- **Accesibilidad.**
  - Cada casilla del medidor tiene un `aria-label` que dice el tiempo del compás de cada deck.
  - Las filas del buscador son una lista con `role="option"` y `aria-selected`.
  - Los botones grandes llevan `aria-label` y `aria-pressed`.

## Decidido por Vicent

- La disposición del boceto, con carátulas y PLAY/CUE debajo de la carátula.
- El medidor 4×4 en el centro de la barra de arriba, no entre las ondas.
- Espacio y Enter arrancan las dos. Al salir de pantalla completa se paran.

## Lo que decide quien lo monte (anotado como decisión mía)

- **El vúmetro** lee un `AnalyserNode` por canal tras el fader, en el motor (`useMixDecks`), y
  expone un nivel de 0 a 1 que la vista pinta por fotograma.
- **«Toda la biblioteca»** busca sobre la colección que ya tiene `MatchingSection`, con el mismo
  emparejado que el buscador actual, y como mucho 50 filas.
- **«Para esta pista»** junta parejas guardadas y «suenan parecido», sin duplicados. Las parejas
  van primero.
- **«BPM ±6 %»** se cuenta respecto al BPM original de A. **«Tono que encaja»** usa la misma regla
  Camelot que el aviso «Fits/Clashes».
- **Las carátulas** se piden con TanStack Query por ruta, solo para las filas visibles y los dos
  decks, y se guardan en la caché de la sesión.

## Rediseño moderno (05/12, tarde)

Vicent vio la mezcla montada hasta la tarea 5 y la encontró demasiado clásica. Le gusta djay 6.
Eligió el boceto «Mezcla, más moderna (idea de djay 6, a lo Surco)» del mismo lienzo (fichero
`project/Modern.dc.html`). Sustituye a los puntos 3, 4 y 5 de los objetivos. Se mantienen la
barra con el 4×4 (1), el buscador (6) y las carátulas (7).

1. **Ondas a todo lo ancho**, sin márgenes ni tarjeta, de 88 px cada una, A encima de B.
   - Número de compás arriba en cada compás (contado desde la rejilla), la parte ya sonada
     atenuada, la línea del «ahora» en el centro con un triángulo arriba y otro abajo.
   - La cuenta atrás sigue dentro, abajo a la izquierda, en su pastilla de cristal.
2. **Cabeceras de deck**, en espejo: A a la izquierda y B a la derecha, B alineada al borde.
   - Carátula de 40 px con la letra en la esquina, título, artista y tono. «Encaja/choca» solo en
     B, porque es frente a A. Tiempo restante grande. «Guardar pareja» junto al tiempo de B.
   - Debajo, la vista general de la pista (onda pequeña del color del deck, lo sonado atenuado y
     los cues como triángulos). Sin secciones Intro, Groove o Drop: Surco no las detecta.
3. **Plato circular por deck** (176 px; 128 px si la ventana es baja).
   - La carátula es el fondo, oscurecida en el centro.
   - El anillo exterior avanza con la pista, en el color del deck, y brilla mientras suena.
   - En el centro van el % de tempo, el BPM grande y el tono (en ámbar o verde solo en B).
   - Hacer clic en el plato no hace nada nuevo (no es un jog).
4. **Pads en teselas** de 4 × 2 y 44 px de alto. Cada una lleva la letra en su color, el nombre
   del cue si lo tiene (`TrackCueRow.name`), en una línea, y el tiempo. Las vacías van punteadas,
   con la letra tenue.
5. **Columna exterior de cada deck**: SYNC, MASTER, BPM, el tempo en vertical, el rango y el key
   lock. Los ‹‹ ›› del nudge van junto al tempo.
6. **Fila de transporte** bajo cada deck, en espejo: PLAY (84 × 44, relleno del color del deck
   mientras suena), CUE, SALTO ‹ 16 ›, LOOP ‹ 8 › y CALL ‹ ›. En el centro, el crossfader.
7. **Mezclador** entre los dos platos, con los vúmetros, como estaba previsto.
8. **El buscador** ocupa el resto, con cabeceras de columna (Título, Artista, BPM, Tono, Por qué)
   y los atajos al pie.

No se quita ningún control que ya estaba: MASTER, key lock, nudge, CALL, rangos, loops y saltos
siguen, solo cambian de sitio.

**Fuera, porque Surco no tiene esos datos:** secciones de la pista, contador de frase y stems.

**Revisión de diseño con los criterios de Apple.** Verde solo significa «encaja», así que PLAY
usa el color del deck. El tono de A no lleva veredicto. Los nombres de pad no saltan de línea. No
se repite la cuenta atrás en el plato.
