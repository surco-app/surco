# Guía de diseño de Surco

Qué pieza usar en cada caso, para que una sección nueva se parezca a las que ya hay. Los valores viven en el código (`apps/desktop/src/renderer/src/index.css`) y aquí no se copian. Si algo de esta guía no coincide con el código, manda el código y se corrige la guía.

## Antes de dibujar nada

1. Busca en la tabla de piezas si el caso ya está resuelto y úsala.
2. Si no encaja, mira cómo lo hace la sección más parecida.
3. Si hace falta algo nuevo, primero un boceto. Cuando se apruebe, nace como pieza común y entra en esta guía.

## Cómo es Surco

- **Plano.** Las zonas se separan por tono, no por cajas. Dentro de una zona, las filas se separan con una línea fina. Solo tiene sombra lo que flota.
- **Tokyo Night en oscuro y tonos de macOS en claro.** Ningún color a mano, siempre un token. La única excepción es la luz de la carátula ampliada, que sale del propio disco.
- **Pocas palabras.** Lo que ya dice un icono, un color o el texto de al lado no se repite. Un estado que no se entiende sin palabras lleva una palabra corta.
- **Un trabajo en marcha se dice una vez.** Lo cuenta la pastilla de la barra. El botón que lo lanzó no cambia de color y el punto de Actividad solo sale por lo que la pastilla no enseña.
- **Actividad guarda lo que un lote dejó fuera o con avisos.** La fila del lote lleva sus cifras y la marca de error o de aviso. Al abrirla sale cada pista con el motivo a la vista debajo (`LeftOutRow`), sin tener que abrir una por una.
- **Todo en una línea.** Un rótulo, una cabecera, un valor o un aviso corto no se parte nunca, en ningún idioma ni con el editor más estrecho. Primero se aprovecha el ancho que le sobra al vecino, luego se acorta el texto o se quitan datos enteros desde el final, y solo al final se recorta. Solo ocupan varias líneas las frases de ayuda, los errores y el título de la pista. Lo mide `ui-audit.mjs`.
- **Nada se mueve.** Lo que llega tarde, un análisis, un aviso o unas sugerencias, tiene su sitio reservado desde el principio. Un bloque de `BatchRow` cuyas filas van y vienen reserva la altura de las que suele tener.
- **Una y varias pistas funcionan igual.** Mismos controles y mismo botón.
- **El último texto de una fila acaba en el borde.** En todas las filas de un grupo y a cualquier ancho. Una flecha que solo llevan algunas va junto al nombre, nunca al final.

## Color

| Uso | Token |
|---|---|
| Fondo de la ventana | `ink` |
| Fondo de un panel | `panel` |
| Cinta de título de una sección | `strip` |
| Bajo el puntero | `hover` |
| Fondo de un campo al escribir | `field` |
| Línea entre filas | `line` |
| Borde de un campo | `line-strong` |
| Fila seleccionada | `row-selected` |
| Resultado aplicado a esa fila, un tono por debajo | `accent-soft` |
| Acción principal, foco y lo que va a cambiar al convertir | `accent` |
| Texto, de más a menos fuerte | `fg`, `fg-muted`, `fg-dim`, `fg-faint` |

Verde, ámbar y rojo (`good`, `warn`, `danger`) solo dicen un estado. Nunca adornan ni rellenan una gráfica. Cada uno lleva además su forma, círculo, triángulo y cuadrado, para que se distinga sin ver el color (`GRADE_MARK`). Junto a un texto que se lee, un aviso o un fallo llevan el triángulo o el círculo con exclamación de las filas (`TriangleAlert`, `CircleAlert`). El único `danger` que no es un fallo es el punto de grabar, lleno mientras graba y hueco en pausa o mientras espera a que suene, siempre junto a su tiempo.

## Letra, esquinas y movimiento

| Tamaño | Para qué |
|---|---|
| `text-label` | Rótulos y marcas sobre una gráfica |
| `text-xs` | Etiquetas de campo, unidades y ayudas |
| `text-section` | Título de una sección y lo que dice la línea de la barra |
| `text-sm` | Valores, campos y botones |
| `text-base` | Título de una ventana |
| `text-xl` | Título de la pista y cifras secundarias |
| `text-figure` | La cifra grande de una pantalla |

- El énfasis llega hasta seminegrita.
- Las cifras llevan `tabular-nums`.
- `text-label` va sobre 16 px de línea y `text-section` sobre 20, para que ningún texto caiga en medio píxel.
- Esquinas de 4 px en una fila de menú, 6 en un control pequeño, 8 en un campo, un botón o una gráfica, 12 en un panel flotante y 16 en una ventana.
- Tres duraciones (120, 200 y 240 ms) y una sola curva.
- Un control apagado baja al 40 %.

`designScale.test.ts` comprueba los tamaños, las duraciones, la curva, el apagado, las esquinas de las ventanas, el botón principal, los secundarios sin caja y la cabecera de las ventanas.

## Cuadrícula

- Se coloca a 16 px y se divide en 8 y 4 dentro de los controles.
- El contenido de la lista y de los resultados empieza a 16 px del borde de su columna. El del editor, a 32 por los dos lados, igual que el botón de su pie (`EDITOR_SCROLL`, `FOOTER_BAR`).
- Una fila de pista mide 80 px y va pegada a la siguiente. Un campo mide 32 y va cada 40.
- La lista del reproductor y la densidad compacta tienen su propio paso, siempre múltiplo de 2 o de 4.

## Piezas

| Necesitas | Usa | Dónde |
|---|---|---|
| Título de una sección del editor | `SectionHeader` | `components/SectionHeader.tsx` |
| Lo que ha encontrado una sección, en su cinta. `accent` es lo que se le hará al convertir | `SectionPill` | `components/SectionPill.tsx` |
| Rótulo de un grupo dentro de una sección | `SectionSubhead` | `components/SectionSubhead.tsx` |
| Datos de la pista, etiqueta y valor | `FactList` y `Fact` | `components/FactList.tsx` |
| Un campo que se escribe | `Field` | `components/Field.tsx` |
| Elegir uno entre pocos valores. Con `snug` se queda en una fila en un panel estrecho, cediendo aire y luego letra | `SegmentedControl` | `components/SegmentedControl.tsx` |
| Elegir en un menú, también cuando unas opciones acotan la elegida, como los años bajo «Reproducciones». `checked` marca la segunda opción, `stays` deja el menú abierto si se pueden marcar varias, `shown` dice en el botón lo acotado y `room` le guarda el ancho desde antes. `title` pone nombre a un grupo de opciones y `tail` deja siempre entero el final de un texto que se puede cortar | `Select` | `components/Select.tsx` |
| Escribir una fecha | El campo de texto de siempre con `type="date"` y `max="9999-12-31"`, como en la regla «Añadida» de `SmartListModal.tsx`. El calendario es el del sistema |
| Subir o bajar un número pequeño de uno en uno, también en décimas con `shown` | `CountStepper` | `components/CountStepper.tsx` |
| Ese número en una tira tan ancha como su sitio, para filas con el nombre a la izquierda y controles del mismo ancho | `CountStepper` con `bar` | `components/CountStepper.tsx` |
| Avisar de que la duración no es la del disco | `LengthWarning` | `components/LengthWarning.tsx` |
| Los resultados de buscar un disco, su espera, el vacío y los avisos del pie | `ResultSummary`, `SkeletonRows`, `NoResults`, `HeldResults` y `SearchNotices` | `components/SearchResults.tsx` |
| Oír un trozo de un archivo, suelto en una fila o con aro junto a una onda. Con `progress` el aro se cierra según se prepara lo que va a sonar, sin apagar el botón, y con `stops` un cuadrado retira el play que espera. No lleva barra ni porcentaje al lado | `AuditionButton` | `components/AuditionButton.tsx` |
| Botón principal de una ventana | `PRIMARY_BUTTON` | `lib/buttons.ts` |
| Botón principal dentro de un panel | `PRIMARY_BUTTON_SMALL` | `lib/buttons.ts` |
| Acción secundaria de una ventana, junto al botón principal | `SECONDARY_BUTTON` | `lib/buttons.ts` |
| Acción secundaria dentro de un panel | `SECONDARY_BUTTON_SMALL` | `lib/buttons.ts` |
| Acción secundaria en Ajustes, alineada con su rótulo | `SETTINGS_ACTION` | `components/settings/SettingsPrimitives.tsx` |
| Una casilla. Su texto lo pone cada sitio | `Checkbox` | `components/Checkbox.tsx` |
| Una casilla con su texto en Ajustes | `CheckboxRow` | `components/settings/CheckboxRow.tsx` |
| Un menú o algo que flota | `MENU_SURFACE`, `FLOAT_SURFACE` | `lib/floatSurface.ts` |
| Una fila que lleva otras dentro, como una cara y sus canciones. La flecha va junto al nombre, las hijas entran 24 px con la misma altura de fila y el aro de ajuste propio tiene su hueco siempre (un aro de 8 px en acento, nunca un punto lleno, que es lo que llevan los cambios sin guardar) | Fila con hijas, con `sideInfo` y `onFoldSide` | `components/TrackList.tsx` |
| Devolver un ajuste de una canción al de su cara, con su hueco siempre reservado | `FollowSide` | `components/FollowSide.tsx` |
| Preguntar a qué sitio de una playlist va una pista, por número o por la pista que irá delante, al moverla o al añadirla desde otra. Es un paso de la paleta de comandos y se abre igual, sin animación ni cabecera | `MoveToModal` | `components/MoveToModal.tsx` |
| Una ventana | `ModalShell` | `components/ModalShell.tsx` |
| Pintar algo entre el velo y una ventana, como la luz de la carátula ampliada | `ModalShell`, con `behind` | `components/ModalShell.tsx` |
| Lo que se desplaza dentro de una ventana | `WINDOW_SCROLL`, `WINDOW_SCROLL_BLEED` | `lib/windowScroll.ts` |
| Avisar de que hay más abajo | `ScrollFade`, con `useScrollAffordance` | `components/ScrollFade.tsx` |
| Título y cierre de una ventana | `ModalHeader`, `ModalCloseButton` | `components/ModalHeader.tsx` |
| Preguntar antes de algo sin vuelta atrás | `ConfirmDialog` | `components/ConfirmDialog.tsx` |
| Decir paso a paso cómo recuperar una biblioteca que un guardado dejó a medias | `RecoveryDialog` | `components/RecoveryDialog.tsx` |
| Una pista que el programa conoce y no tiene archivo, con la ruta donde estaba en el sitio de la onda. Solo se repara o se quita | `LostFilesList` | `components/LostFilesList.tsx` |
| Contar una selección de varias pistas, una fila por estado | `BatchRow` | `components/BatchRow.tsx` |
| Una sección a toda la ventana | `MaximizedSection` | `components/MaximizedSection.tsx` |
| Decir de qué pista es lo que tapa la lista y el editor | `TrackHeading` | `components/TrackHeading.tsx` |
| La canción entera sobre una onda con zoom, con su caja para moverse | `WaveOverview` | `components/WaveOverview.tsx` |
| Decir lo que hizo un lote, con su Deshacer | `BatchDoneLine` | `components/BatchDoneLine.tsx` |
| Decir cuántos cambios esperan a que se cierre un programa DJ y lo que no guardó. Una sola para todos, con su icono y la suma, y lo de cada programa en su `Tooltip` y en su menú | `QueuePill` | `components/QueuePill.tsx` |
| Algo pendiente que se contesta cuando se quiera, en la barra. Una marca, una cifra como mucho y una acción a mano, con el resto en su menú | `Pill`, con `PILL_ACTION` y `PillClose` | `components/Pill.tsx` |
| Una versión ya descargada, o que no se ha podido buscar | `UpdatePill` | `components/UpdatePill.tsx` |
| Una grabación que sigue sin su ventana, con su punto y su tiempo | `RecorderPill` | `components/RecorderPill.tsx` |
| Las pistas nuevas de una carpeta cargada | `NewTracksPill` | `components/NewTracksPill.tsx` |
| El USB recién conectado, cómo va la exportación y cómo acabó | `UsbExportPill` | `components/UsbExportPill.tsx` |
| Abrir y cerrar el menú de una pastilla | `usePillMenu` | `hooks/usePillMenu.ts` |
| Decir lo último que se hizo, con su acción, y guardar un fallo hasta que se ve | `ActionLine`, con `useActionLine` | `components/ActionLine.tsx`, `lib/actionLine.ts` |
| Decir lo mismo que la barra en una sección a toda la ventana, que la tapa. Lleva la línea y, en el editor de cues, la cola de su programa | `MaximizedBarSlot` | `components/MaximizedBarSlot.tsx` |
| Un control en la cinta de una sección sin plegar | `SectionTitle`, con `trailing` | `components/SectionStrip.tsx` |
| Decir en la fila por qué un filtro la enseña, como los «15 ms» de «Cues mal». `soft` va en gris si es una sugerencia, y `side` pone la flecha del inicio o del final de la pista. Con dos notas en una lista estrecha cede el formato | `GridNote`, con `noteOf` | `lib/gridNote.ts`, `components/TrackList.tsx` |
| Decir en una línea lo que ha fallado, donde ha fallado. Va en un hueco que guarda su alto, y si no cabe se lee entero al pasar por encima. Con `mild` lleva el triángulo de aviso, para lo que se ha hecho de otra manera, como grabar en la carpeta de siempre | `FailureNote`, con `useFailureHere` | `components/FailureNote.tsx`, `hooks/useFailureHere.ts` |
| Ofrecer la sesión de la última vez en la lista vacía de Pistas, bajo sus dos líneas. Es hermana del botón que ocupa toda la pantalla y cae en el aire que ya tiene debajo, así que nada se mueve al llegar ni al irse. Con solo grabaciones recuperadas en la lista, que no las ha puesto el DJ, se ofrece en la barra, como acción de la línea que dice que se han recuperado. Esa línea vuelve cada vez que otra la deja libre (`returns` en `lib/actionLine.ts`), y de lo que les pase a las grabaciones dice solo lo más grave (`recoveredNote` en `lib/recording.ts`), porque al lado de la acción no cabe más | `ReopenSession` | `components/ReopenSession.tsx` |
| Elegir la impresora de etiquetas y la medida de su rollo. Buscar una es la última opción del menú, no un botón aparte | `LabelPrinterPicker` | `components/LabelPrinterPicker.tsx` |
| Elegir entre pocas formas de escribir algo, cada una enseñada con un ejemplo de verdad. Fondo `strip`, la elegida en `accent-soft`, sin borde ni marca. Las opciones de detalle van debajo, en las mismas columnas y a 32 px de alto | Las tarjetas de formato y sus `Choices` | `components/VinylFormatPane.tsx` |
| Contar con el teclado, una tecla por cada cosa. Lo que se cuenta va con fondo `strip` y su tecla delante, y lo que corrige o deshace es una palabra sin caja. Lo contado se dibuja en `fg` | Las teclas de la ventana | `components/VinylLabelModal.tsx` |
| Elegir la entrada de la que se graba, cada par con su nivel en vivo | `RecorderInputMenu` | `components/RecorderInputMenu.tsx` |
| El nivel en vivo de un canal, en decibelios y en acento. Se pinta con `useLevels`, sin volver a dibujar la ventana | `RecorderMeter` | `components/RecorderMeter.tsx` |
| Lo que solo ajusta un experto, sin cargar la ventana de los demás. Un icono `SlidersHorizontal` al final de su fila, en acento si algo no está como viene y con «con cambios» en su nombre. Abre hacia arriba un panel flotante de 368 px con una fila por opción, el rótulo a la izquierda y un `Select` de 208 px a la derecha. Nada de la ventana se mueve, y mientras graba o espera está apagado | `RecorderOptions` | `components/RecorderOptions.tsx` |
| La onda de lo que se está grabando, que entra por la derecha y en pausa se queda en `fg-faint`. Su fondo es `spectrum-floor`, el del espectro, porque `field` en claro es el blanco de la ventana y vacía no se vería | `RecorderWave` | `components/RecorderWave.tsx` |
| Un botón que cambia de palabra al pulsarlo, como Grabar y Parar. Las dos comparten celda y mide siempre lo que la más larga | El botón principal de la ventana | `components/RecorderModal.tsx` |
| Oír un archivo entero en una ventana, con su onda para moverse por él | `AuditionButton` sin aro y `Waveform` con `tall` | `components/RecorderDone.tsx` |
| Lo que hay que saber de un resultado, cuando puede ser más de una cosa. Una `FailureNote` por cosa, en dos columnas que guardan su alto también vacías | El pie de la grabación terminada | `components/RecorderDone.tsx` |
| Que no se ha podido hacer lo que pedía un botón del pie, o que aún no ha terminado. Una `FailureNote` a la derecha de ese botón, en el hueco que ya separa los dos lados del pie, suave mientras sigue en marcha. Los botones del pie se apagan hasta que termina | `RecorderDone` | `components/RecorderDone.tsx` |
| Explicar un control | `Tooltip` | `components/Tooltip.tsx` |

## Dónde se dice cada cosa

Se aplica la primera regla que encaje.

1. **El resultado ya se ve, o es copiar algo.** No se dice nada. Si se copió con un botón, su icono es un ✓ durante 1,5 s.
2. **Es de una pista.** Se dice en su fila y en el pie de su editor. Ver «Lo que le pasó a una pista».
3. **Es de una sección, un deck o una ventana.** Se dice ahí.
4. **Queda pendiente.** Una pastilla de la barra. Ver «Las pastillas de la barra».
5. **Lo demás.** La línea de la barra, `ActionLine`.

La línea dice una sola cosa, la última, en pocas palabras y con el nombre al final, que es lo que se corta. Lo que ya dice una sección con `BatchDoneLine` no se repite aquí. El texto cede el ancho y se lee entero en su `Tooltip`. La acción y las cifras nunca se cortan y nada de la barra se mueve al llegar un mensaje. En un lote, el texto se quita entero antes de cortar su cifra (`dropsBelow`).

Tiene su propio fondo (`line-surface`), que dice lo que importa. Gris si salió bien o no hizo nada, ámbar si algo se quedó fuera, rojo si falló. En un lote el fondo es gris y el color lo lleva cada cifra. El gris es `panel-2` en oscuro y `source-selected` en claro, donde `panel-2` casi es la barra. Se dibuja sobre `ink` en la barra y sobre `panel` a toda la ventana. Llega con el tinte cargado y lo suelta en 1,4 s (`line-in`, `line-wash`), una sola vez por mensaje. Ninguna otra pieza entra así.

- **Con acción**, se queda hasta que llega otro mensaje o se usa. Un Deshacer se dice con `reportUndo`, que deja también el paso para ⌘Z, y los dos gastan el mismo.
- **Lo deshecho** se dice sin acción, «Deshecho · 3 pistas quitadas», con el botón o con ⌘Z. Si el programa no lo ha dejado volver, solo se dice eso. Si para entonces la línea ofrece otro Deshacer, se queda él y lo deshecho solo se lee en voz alta.
- **Un Deshacer que ⌘Z no alcanza**, el de las pistas que un lote quita solo (`onlyWayBack`), se queda hasta que se usa, hasta que haces otra cosa que se dice en la línea o hasta el resumen del lote siguiente. Lo que ⌘Z o ⇧⌘Z devuelven solo se lee en voz alta. Lo que llega por su cuenta se dice con `arrive`, como una cola aplicada al cerrar el programa o una playlist que ya no está. Si salió bien o no hizo nada, solo se lee en voz alta. Un aviso espera y sale en cuanto ese mensaje se va. También espera detrás de otro aviso, por orden de llegada. Si lo que ocupa su sitio es otra cosa que has hecho, sale cuando esa ha tenido su tiempo, aunque lleve Deshacer o cifras.
- **Sin acción**, se va a los 6 s, a los 8 si pasa de 60 letras. Lleva ✓ solo si algo ha salido bien, también en un lote con pistas que fallaron. Lo que no hizo nada va sin marca. El reloj se para con el puntero o el foco encima y mientras la tapa una ventana.
- **Es un aviso** lo que pediste y se quedó fuera, como una pista sin archivo en el tracklist copiado. Si no hacía falta hacer nada, va sin marca.
- **Un aviso sin acción** se queda hasta cerrarlo o hasta que haces otra cosa. Con él en la línea, lo deshecho solo se lee en voz alta. Si repetir lo mismo y que salga bien no dice nada, como copiar otro tracklist o importar más archivos, el aviso se retira al empezar. Lo que llega por su cuenta y salió bien no lo quita y solo se lee en voz alta. Si una misma pulsación hace una parte y deja otra fuera, se queda el aviso, que lo hecho ya se ve en la lista.
- **Una importación** puede tener varias cosas que decir. Van en un solo mensaje, separadas por «·», con Revisar si hay algo que revisar (`createImportLine`). Si nada de lo que soltaste era audio es un aviso, y no se cuenta además cuántos archivos se han saltado.
- **Un lote** dice cuántas pistas hizo y, detrás, las que saltó, las que quedaron con avisos y las que fallaron, cada cifra un botón que lleva a sus filas (`counts`). Si están en la lista que tienes delante, se filtran ahí. Si no, en la lista donde empezó el lote. Si tampoco están ya, se abre Actividad con la fila de ese lote desplegada (`countPlace`). En Music se va con lo último que dijo, sin esperarla, y si al volver a leerla ya no tiene ninguna, se abre Actividad entonces y se quita el filtro. Si mientras tanto has hecho otra cosa, no se abre nada y la cifra sigue en la línea. Lo que tapa la lista se cierra. Pulsada en la revisión de pistas una a una, la termina ahí, sin volver a la búsqueda y al filtro de antes, y los cues a medias siguen sin guardar en su pista. La cifra baja con cada una que se convierte bien o se quita, y se va con la última. Con alguna, se queda hasta que llega otro mensaje. Si además vacía la lista, lleva Deshacer. Al empezar otro lote, el resumen sin Deshacer se va y el que lo lleva se queda hasta el resumen nuevo. Donde no caben las palabras quedan la marca y la cifra, antes cuantas más cifras y acciones haya juntas. Cuando a la línea le falta sitio cede la barra entera, haya mensaje o no. Por debajo de 90rem Comandos es un icono con su atajo en el `Tooltip`, la pastilla de trabajos deja un icono y su tanto por ciento (los iconos de los demás trabajos, desde 95rem) y hay la mitad de aire entre ellas. Por debajo de 77rem los tres botones de la izquierda pierden la palabra y ninguna pastilla lleva las suyas. Son anchos de la barra, 108 px menos que la ventana. Con menos de 18rem para la línea, el Deshacer de un lote es su icono, y su palabra sigue en el `Tooltip` y en el nombre. Una pista convertida sola que falla o queda con un aviso se dice igual, como un lote de una, y si sale bien no se dice nada.
- **Un fallo** se queda hasta cerrarlo o hasta que la misma operación sale bien. Con un mensaje en la línea se encoge a su marca, en su propio fondo rojo, que abre un menú con cada fallo. Dice qué ha fallado en una línea y el porqué en otra debajo, en gris (`text` y `why`), y después lo que dijo el sistema y Copiar. Lo que dijo el sistema nunca es el qué. Dos fallos distintos tienen cada uno su clave y no se tapan. Un Deshacer que no ha salido y es el único camino de vuelta, como el de unos cortes, lleva su Deshacer en el fallo, uno por cada lado, y cerrarlo suelta los archivos que guardaba. Lo que un programa DJ no ha aceptado de una edición se dice con `tellEdit`, también desde el editor. Si es cosa de una sola lista, como un nombre repetido, la línea dice cuál. Se va entonces cuando acepta otra de la misma, y con cualquiera si no podía escribir su biblioteca. Si el cambio solo espera a que se cierre, no es un fallo y se lee en voz alta. Si uno vuelve a ocurrir entra otra vez, y el foco sigue en su botón. Actividad guarda todos, cada vez que pasan, y la fila la escribe la propia línea (`fail`, o `record` si el fallo se dibuja en su sitio).

La línea se dibuja en un solo sitio a la vez. Una sección a toda la ventana tapa la barra y la lleva en la fila de la pista, antes de sus botones, con el hueco reservado siempre. En la revisión de pistas una a una va abajo a la izquierda, para que el motivo se lea entero, y sus menús se abren hacia arriba. Una sección sin fila de pista la lleva en lo alto de la ventana, donde se queda aunque la sección se desplace por debajo. En el editor de cues, Intro, Espacio, Tab y Esc son de la línea y de sus menús mientras tienen el foco. Con uno de esos menús abierto, esté donde esté el foco, las teclas sin ⌘ ni Ctrl no marcan, mueven, borran ni deciden nada, y Esc cierra primero el menú. Al acabar el foco vuelve al editor.

Lo que se dice en una fila, una sección o un deck no lleva región hablada propia. Lo lee `ActionLineAnnouncer`, la única.

### Las pastillas de la barra

De izquierda a derecha van los trabajos, la grabación, las pistas nuevas, la actualización, el USB, lo que rekordbox tiene sin analizar y la cola. Una que aparece empuja solo a las de su izquierda y los botones de la derecha no se mueven nunca. Una nueva se mide con las otras puestas, en los ocho idiomas.

- **Ninguna caduca.** Se va cuando se contesta, con su ✕ o cuando deja de ser verdad, como un USB que se desconecta. Lo que dice al llegar se lee en voz alta una vez.
- **Ámbar** si algo se quedó fuera, **rojo** si falló, con la marca de la línea (`Mark`) y su fondo (`line-surface`). Sin tono, solo su borde.
- **El foco no se pierde.** Cuando un menú se cierra o un botón de la pastilla se va, también porque llega otra a su derecha, vuelve a la pastilla. Si se va la pastilla entera, pasa al botón de Actividad, que está siempre.
- **Su nombre y su `Tooltip`** dicen la frase entera. La acción y la ✕ salen a mano solo si no hay otra pastilla a su derecha y la barra pasa de 77rem. Si no, queda en icono y cifra (`PILL_WORDS`, `PILL_FIGURE`) y están en el menú.
- **La cola** enseña solo su icono y un número a cualquier ancho. Mientras el programa está abierto su botón es «Cerrar ahora», en rekordbox, Traktor y Engine DJ, y con él cerrado es «Aplicar ahora». Si no se cierra, el menú lo dice y el cambio sigue esperando. Si con él cerrado tampoco se puede guardar, porque un archivo suyo está en uso, dice que sigue esperando, sin prometer cuándo. Lo que el programa no guardó se queda en el menú hasta cerrarlo, también con la cola vacía, con sus filas e «Ir al cue». Cada texto va en una línea y se lee entero al pasar por encima. Un fallo dice primero qué no se guardó y debajo lo que sí entró. Una cola parada, porque lo último no se pudo ni guardar ni deshacer, lo dice en una línea con «Ver pasos», que cierra el menú y abre `RecoveryDialog`. Si falta altura ceden las filas, que tienen su propio scroll. Los títulos, los avisos y los botones de cada programa se quedan a la vista, y una tanda larga de avisos cede después de las filas.
- **La actualización** lleva la versión y Reiniciar. Si buscar otra falla, se pone ámbar con Reintentar en su menú y la versión descargada sigue ahí.
- **La grabación** sale solo sin su ventana ni la de la etiqueta abiertas, y al pulsarla vuelve a la grabadora. Guarda desde el principio el ancho de la hora, así que no cambia al pasar de 9:59 a 10:00 ni de 59:59 a 1:00:00.
- **El USB** enseña su tanto por ciento mientras exporta, que no cambia de ancho, y las pistas que lleva en su `Tooltip`. Ofrece exportar al conectar uno que ya tiene una exportación, solo si tienes rekordbox. Con varios, cada uno tiene su «Exportar» y su «Ignorar». Después dice cómo acabó, hasta que se abre, se cierra o empieza otra. Si acabó bien, también se va al desconectarlo y deja su sitio al siguiente USB que conectes. El que ya estaba puesto mientras se exportaba espera en el menú, que dice cuál puedes expulsar. Si algo se quedó fuera, en ámbar, o falló, se queda, y el siguiente USB se ofrece en su menú. Con su ventana abierta la pastilla no está, que ya lo dice ella, y el resultado sigue ahí aunque saques el USB.

### Lo que falla en una sección, un deck o una ventana

Se dice en el sitio de lo que ha fallado, con una marca y pocas palabras, y se lee en voz alta con `announce`. Ocupa un hueco que ya estaba o que se reserva, así que nada se mueve al salir ni al irse. Se va al volver a intentarlo.

- **Un deck** que no puede abrir su pista se queda vacío, y donde pone cómo cargar una dice qué pista no se abre y qué mirar, hasta la siguiente carga. El otro deck sigue sonando igual, y si seguía a este pasa a llevar él el tempo.
- **El reproductor pequeño** lo dice donde van el artista y el tiempo, debajo del título, hasta que se vuelve a dar a Play o se cambia de pista. Una pista que ya sonaba dice que se ha cortado y conserva el tiempo, que es lo que hace falta para saltar más allá del daño.
- **Un botón de solo icono** (Guardar informe, en Calidad) cambia su icono por la marca, en su misma caja. Sus palabras salen debajo una vez, con `Tooltip` y `useRaisedWords`, y luego al pasar por encima. Dejar, en la revisión de una en una, pone la marca en el sitio de su tecla.
- **Compartir**, en Ajustes › Estadísticas, lo dice debajo de sus botones, en una línea que siempre guarda su alto.
- **Una imagen arrastrada que no sirve de carátula** lo dice debajo de ella, en el espacio que ya la separa de los campos, hasta que se prueba otra o cambia la carátula.
- **Una copia que no se restaura o no se elimina**, en Copias, lo dice en su fila, en el sitio de la línea que cuenta por qué está ahí. Si la fila ya no está, y si lo que falla es vaciarlas, en la cabecera de Archivos de música, en el sitio de sus cifras. Si viene de un Deshacer, en la línea.
- **Una biblioteca que no se pudo ni guardar ni deshacer** abre sola `RecoveryDialog`, con los pasos numerados, el texto que se puede seleccionar y Copiar. Si no caben se desplazan los pasos, y Copiar y Cerrar se quedan en su sitio. Se abre una vez por parada de la cola, y otra si vuelves a aplicar y falla. Si estás escribiendo o hay otra ventana delante, no se abre y lo dicen la línea y la cola. Las dos llevan «Ver pasos» (`useRecovery`). Los pasos salen solo de lo que dice la cola que se rompió (`lib/recovery.ts`), con la ruta entera de la copia de ese guardado, y no de quién lo cuenta. Cada ruta va en su línea. Hechos al pie de la letra en el Finder no destruyen nada, y por eso cada paso saca primero de su carpeta lo que haya y después pone la copia, nunca una cosa encima de otra. `master.db` va siempre con su `-wal` y su `-shm` en el mismo paso. Mientras dura la parada ningún paso se quita y ninguna copia que nombre se pisa ni se limpia. Un intento que falla y se deshace no cambia nada. Un cambio que entra suelta solo los archivos que ha escrito enteros, y la parada acaba con el último. Si alguno ya no lo va a escribir nada, la acaba Descartar, y es lo que dice entonces el último paso. Las pistas que cambian de archivo mientras dura salen de la cola como siempre. Debajo de los pasos, sin número, porque se hace en el programa cuando ya han acabado, se dicen por su nombre, uno por línea, para quien ponga una copia, que es de antes de ese cambio. Van aparte las reescritas en su sitio, que solo piden revisar los cues. Cuando la parada acaba quedan en Para revisar como fuera de esa biblioteca, también si no hacía falta, porque Surco no sabe si se puso la copia. Si otro vuelve a dejarla a medias, el paso da todas las copias, de la más antigua a la más nueva, cada una con la fecha de su fallo en `fg` y sus rutas debajo en `fg-dim`, como todas las rutas. Cuál toca se dice una vez, antes de la lista. De las copias de ese paso es la más antigua posterior a la última vez que el DJ recuperó la biblioteca, o la abrió y estaba bien, y la más antigua si nunca hizo ninguna de las dos cosas. Surco no lo adivina. Si la parada viene de una versión que no lo apuntaba, se dan las dos copias de VirtualDJ y cómo saber cuál es. Entonces también dice que la copia no vale si desde ese día se quitaron o se sustituyeron pistas. Sin nada en la cola el último paso es solo Descartar, y no se habla de lo que espera. Quitar o sustituir pistas en Serato o VirtualDJ no pasa por la cola, y si se queda a medias la para igual, con sus pasos. Mientras dura, nada más escribe en esa biblioteca. Una conversión o una reparación esperan en la cola como con el programa abierto, y lo que no puede esperar se rechaza antes de tocar ningún archivo, con el mismo fallo y sin abrir los pasos otra vez (`held` en `LibraryHost`). El fallo se va cuando la cola deja de estar parada, y Actividad guarda los pasos enteros.
- **Una biblioteca que no se ha podido leer** lo dice en «En tu biblioteca», en el sitio del estado de su programa, con la marca de aviso. Plegada también lo dice, salvo que a esa pista le falte su copia o no se pueda leer ni medir, que va antes. Como atañe a toda la lista, es además un fallo en la línea (`useLibraryCheckFailure`). Los dos se van solos cuando se vuelve a leer bien, y no antes.
- **Una carpeta sin audio, o una sesión de la que no se ha podido abrir nada,** lo dice en la pantalla vacía, en el sitio de su segunda línea, hasta que se prueba otra vez. La última sesión se sigue ofreciendo debajo. Un archivo que Surco ya ha leído y se ha borrado no cuenta aquí, porque su pista vuelve a la lista marcada como sin archivo. Si esa pantalla no está delante, lo dice la línea.
- **Una Revisada que no se ha podido guardar** lo dice en el aviso de la rejilla, en el sitio de su frase, y con el editor plegado, o donde la frase no cabe, lo dice su píldora en `warn`, con las palabras debajo una vez (`useRaisedWords`). La de una conversión lo dice en su botón, con la marca en el sitio de su ✓. Con varias pistas, cuántas han quedado, debajo de sus dos respuestas, en una línea que siempre guarda su alto.

`useFailureHere` guarda el fallo y lo lee en voz alta. Si esa parte ya no está en pantalla cuando llega, o ya enseña otra pista, lo dice la línea.

### Lo que le pasó a una pista

Son notas de su última conversión, o de un archivo suyo que no se quitó, en `outcomes` (`lib/trackOutcomes.ts`). La siguiente conversión las borra al tener su propio resultado, no si se cancela o no llega a empezar, y la sesión no las guarda. Cada una tiene dos partes, qué ha pasado, en menos de 60 letras, y por qué.

- **En la fila** solo marcan un aviso (`TriangleAlert` en `warn`) y un fallo (`CircleAlert` en `danger`), con el motivo en el `Tooltip`. Una nota neutra no marca la fila. Con «Vaciar la lista al terminar un lote», una pista con aviso se queda en la lista y una con notas neutras se va.
- **En el pie** va una, la que más importa, en la misma línea del resultado, que sigue siendo una. Manda lo que la comprobación encontró mal, luego un aviso, luego un programa por cerrar y al final una nota neutra. Un fallo va en la fila de error del pie.
- **En `VerifiedPopover`** están todas con su motivo, antes de los sitios comprobados. El escudo sale también en una pista sin comprobar si tiene notas.
- **En Actividad**, la fila del lote da el motivo de cada pista con aviso o fallo, y también el de dos notas neutras que tocan archivos, que Surco solo hiciera una copia o que el original siga en su carpeta. La pista puede haber salido ya de la lista.
- **Con varias pistas seleccionadas** el pie no las detalla.

## Una sección del editor

De arriba abajo:

1. **La cinta**, con el título, lo encontrado y los botones a la derecha. Lo encontrado va antes de los botones para no empujarlos al llegar.
2. **Lo que se ve**, la onda o la gráfica, a todo el ancho y siempre en el mismo sitio.
3. **Lo que Surco propone**, si hay algo útil que hacer.
4. **Los controles.**
5. **Los datos**, en `FactList`.

### Cerrada

La cinta da el veredicto de la sección, y leídas de arriba abajo las secciones forman una columna.

- **Acaban en la misma línea.** La ⓘ va junto al título. Una sección sin botón de ampliar guarda su hueco (`section-maximize-place`).
- **En el editor más estrecho, cerrada solo lleva título y veredicto.** La ⓘ y el botón de ampliar vuelven al abrirla, y la ⓘ solo si la sección no lleva otras herramientas en la cabecera.
- **Gris es lo encontrado y acento lo que se le hará al convertir**, en ese orden. Lo que está apagado o no tiene nada que decir baja a `fg-faint`. Si lo encontrado ya deja claro que no se hará nada, no se dice «Desactivada».
- **Las dos partes salen de `SectionVerdict`.** Cuando falta sitio cede antes lo encontrado. Una cifra de más, como el techo de pico del volumen, va en `planDetail` y se ve entera o no se ve.
- **El ámbar y el rojo van solo en el problema.** «Buena calidad» en gris y «Pico alto» en ámbar, nunca la frase entera.
- **El veredicto no repite el título.** En tu biblioteca dice «No la tienes».
- **Matching** dice el título de las parejas, no cuántas son.
- **Cues** solo dice que no hay ninguno.
- **Metadatos** dice de quién son las etiquetas, o el campo obligatorio que falta.

Mientras se analiza, el esqueleto se dibuja con las mismas piezas y mide lo mismo que el resultado.

### A toda la ventana

De arriba abajo, como el editor de cues:

1. **La pista**, con la línea de la barra (`MaximizedBarSlot`) y el botón de reducir a la derecha. Si falta sitio, cede el título.
   En el editor de cues, los cambios sin guardar son un punto en `warn` y Descartar un icono, con su nombre y su `Tooltip`. Los dos tienen su hueco siempre, y al marcar el primer cue no se mueve nada.
2. **El nombre de la sección y lo que ha encontrado**, con sus cifras a la derecha.
3. **La canción entera** en una tira de 40 px, si debajo hay una onda. Su caja sale con zoom, y en Recorte hay una por carril.
4. **La onda o la gráfica**, con todo el alto que sobra. Su lienzo se mide con `useBoxRaster`.
5. **Los controles**, al pie, con el zoom a la derecha. Los datos van en una fila, con `FactList` y `row`.

Una selección de varias pistas no tiene onda y conserva la composición de la columna.

## Una ventana

- Una ventana de tarea abre con `ModalHeader`, su título sin icono delante y la línea de lado a lado.
- La cabecera no lleva pestañas ni acciones. Lo que cambia la vista va encima de ella, nunca en el pie. Lo que se configura una vez se abre con un engranaje arriba a la derecha del contenido, y dentro se vuelve con «‹» y el nombre de la vista, arriba a la izquierda.
- A la derecha lleva `ModalCloseButton`, que cierra igual que Cancelar, Esc o un clic fuera. Si algo en curso no deja cerrar, el ✕ tampoco cierra.
- Lo que la ventana pide o explica va en `below`, bajo el título.
- Una alerta no lleva cabecera ni ✕. Es una pregunta y sus respuestas, como en macOS, o un resultado con su botón. Lo son `ConfirmDialog`, la de salir, las de Revisar y la de comentarios enviados.
- En una pantalla baja se desplaza el contenido y los botones del pie siguen a la vista.
- El asistente de configuración pone el título de cada paso dentro del paso. Solo lleva ✕ y Esc cuando se vuelve a abrir, y así se cierra sin guardar.
- Quedan fuera la paleta de comandos y su paso «Mover a…», la carátula ampliada y Ajustes, cuya barra de pestañas llega hasta arriba.

## Botones

- Un solo botón relleno en acento por vista, el de la acción principal.
- Lo demás es una palabra en acento, sin caja, o un icono con su `Tooltip` y su `aria-label`.
- Ningún botón secundario lleva borde, tampoco en una ventana. Cancelar, Atrás o Rehacer son `SECONDARY_BUTTON` o `SECONDARY_BUTTON_SMALL`, a la altura del botón principal que tienen al lado.
- Solo conservan el borde los controles que no son esa palabra, como un campo, una muestra de color, una pastilla o un pad vacío.
- Lo que tiene Deshacer se hace sin preguntar. Solo se pregunta por lo que no tiene vuelta atrás.
- En Ajustes, lo que depende de otra opción se atenúa y no desaparece.

## Antes de darlo por hecho

- Mirarlo en la app compilada, en oscuro y en claro.
- Con la ventana en su tamaño mínimo, mediana y grande.
- Con el editor estrecho y en los idiomas de palabras más largas, alemán e italiano.
- En densidad normal y compacta.
- Medir que nada cambia de sitio al llegar un dato ni al cambiar de pista.

## Lo que aún se sale de la guía

Repaso del 25/12/2026. Al arreglar uno, se borra de esta lista.

- [ ] **La ventana de donar** lleva la cifra como título y no tiene ✕, porque no hay un texto de título en los catálogos.
- [ ] **`SETTINGS_ACTION`** sirve para toda la app, pero su nombre y su sitio dicen que es solo de Ajustes.
