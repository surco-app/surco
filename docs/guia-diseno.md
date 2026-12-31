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

Verde, ámbar y rojo (`good`, `warn`, `danger`) solo dicen un estado. Nunca adornan ni rellenan una gráfica. Cada uno lleva además su forma, círculo, triángulo y cuadrado, para que se distinga sin ver el color (`GRADE_MARK`).

## Letra, esquinas y movimiento

| Tamaño | Para qué |
|---|---|
| `text-label` | Rótulos y marcas sobre una gráfica |
| `text-xs` | Etiquetas de campo, unidades y ayudas |
| `text-section` | Título de una sección |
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
| Lo que ha encontrado una sección, en su cinta | `SectionPill` | `components/SectionPill.tsx` |
| Rótulo de un grupo dentro de una sección | `SectionSubhead` | `components/SectionSubhead.tsx` |
| Datos de la pista, etiqueta y valor | `FactList` y `Fact` | `components/FactList.tsx` |
| Un campo que se escribe | `Field` | `components/Field.tsx` |
| Elegir uno entre pocos valores. Con `snug` se queda en una fila en un panel estrecho, cediendo aire y luego letra | `SegmentedControl` | `components/SegmentedControl.tsx` |
| Elegir en un menú, también cuando unas opciones acotan la elegida, como los años bajo «Reproducciones». `checked` marca la segunda opción, `stays` deja el menú abierto si se pueden marcar varias, `shown` dice en el botón lo acotado y `room` le guarda el ancho desde antes | `Select` | `components/Select.tsx` |
| Escribir una fecha | El campo de texto de siempre con `type="date"` y `max="9999-12-31"`, como en la regla «Añadida» de `SmartListModal.tsx`. El calendario es el del sistema |
| Subir o bajar un número pequeño de uno en uno | `CountStepper` | `components/CountStepper.tsx` |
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
| Una pista que el programa conoce y no tiene archivo, con la ruta donde estaba en el sitio de la onda. Solo se repara o se quita | `LostFilesList` | `components/LostFilesList.tsx` |
| Contar una selección de varias pistas, una fila por estado | `BatchRow` | `components/BatchRow.tsx` |
| Una sección a toda la ventana | `MaximizedSection` | `components/MaximizedSection.tsx` |
| Decir de qué pista es lo que tapa la lista y el editor | `TrackHeading` | `components/TrackHeading.tsx` |
| La canción entera sobre una onda con zoom, con su caja para moverse | `WaveOverview` | `components/WaveOverview.tsx` |
| Decir lo que hizo un lote, con su Deshacer | `BatchDoneLine` | `components/BatchDoneLine.tsx` |
| Un control en la cinta de una sección sin plegar | `SectionTitle`, con `trailing` | `components/SectionStrip.tsx` |
| Decir en la fila por qué un filtro la enseña, como los «15 ms» de «Cues mal». `soft` va en gris si es una sugerencia, y `side` pone la flecha del inicio o del final de la pista. Con dos notas en una lista estrecha cede el formato | `GridNote`, con `noteOf` | `lib/gridNote.ts`, `components/TrackList.tsx` |
| Explicar un control | `Tooltip` | `components/Tooltip.tsx` |

## Una sección del editor

De arriba abajo:

1. **La cinta**, con el título, lo encontrado y los botones a la derecha. Lo encontrado va antes de los botones para no empujarlos al llegar.
2. **Lo que se ve**, la onda o la gráfica, a todo el ancho y siempre en el mismo sitio.
3. **Lo que Surco propone**, si hay algo útil que hacer.
4. **Los controles.**
5. **Los datos**, en `FactList`.

Mientras se analiza, el esqueleto se dibuja con las mismas piezas y mide lo mismo que el resultado.

### A toda la ventana

De arriba abajo, como el editor de cues:

1. **La pista**, con el botón de reducir a la derecha.
2. **El nombre de la sección y lo que ha encontrado**, con sus cifras a la derecha.
3. **La canción entera** en una tira de 40 px, si debajo hay una onda. Su caja sale con zoom, y en Recorte hay una por carril.
4. **La onda o la gráfica**, con todo el alto que sobra. Su lienzo se mide con `useBoxRaster`.
5. **Los controles**, al pie, con el zoom a la derecha. Los datos van en una fila, con `FactList` y `row`.

Una selección de varias pistas no tiene onda y conserva la composición de la columna.

## Una ventana

- Una ventana de tarea abre con `ModalHeader`, su título sin icono delante y la línea de lado a lado.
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
