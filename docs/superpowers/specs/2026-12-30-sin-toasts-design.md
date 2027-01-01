# Surco sin toasts

Maqueta aprobada, opción C: https://claude.ai/artifact/3SWtTfzbJpEFKSLwFV1gLC

## Qué se quiere y por qué

Vicent lleva cinco cambios de forma y de sitio en los toasts y siguen sin convencerle. La causa es lo que se les manda. Una sola pieza confirma, explica, da errores y guarda tareas pendientes, desde unos cien puntos del código. Tapa pistas, compite con Convertir, caduca antes de poder leerse y en el reproductor cubre dos filas de una lista muy baja.

Cada resultado pasa a decirse donde ocurre, y `ToastStack` se borra.

**Objetivos**
- Nada flota sobre la lista, los decks ni el editor para contar un resultado.
- Ningún mensaje que explique algo o traiga una acción caduca mientras se lee.
- Todo fallo se ve sin buscarlo y su detalle técnico se puede copiar.
- La Lista, el Reproductor y una sección a toda la ventana siguen la misma regla.

**Fuera de alcance**
- Cambiar qué hace cada operación, salvo el orden de ⌘Z descrito abajo.
- Los diálogos (`ConfirmDialog`), los tooltips y el panel de Actividad como pieza.
- Rehacer la barra o el pie de Convertir.

**Sería un fracaso aunque funcione**
- Que un fallo se pierda por no tener dónde salir.
- Que algo se mueva de sitio al llegar un mensaje.
- Que desaparezca una forma de deshacer que hoy existe.

## Opciones consideradas

| Opción | A favor | En contra |
|---|---|---|
| A. Nota flotante, una a la vez | Poco trabajo, cerca de la lista | Sigue tapando pistas |
| B. Pie de la lista, o línea del título en el reproductor | No tapa el editor ni los decks | Dos sitios según la vista, y no existe en una sección ampliada |
| **C. Sin toasts (elegida por Vicent)** | Nada tapa nada y cada cosa está donde ocurre | Más trabajo, y la barra queda lejos de donde se mira |

## Cómo se decide el sitio

Se aplica la primera regla que encaje.

1. **El resultado ya se ve, o es copiar algo.** No se dice nada. Si se copió con un botón, su icono es un ✓ durante 1,5 s.
2. **Es de una pista.** Se dice en su fila y en el pie de su editor.
3. **Es de una sección, un deck o una ventana.** Se dice ahí.
4. **Queda pendiente.** Una pastilla de la barra.
5. **Lo demás.** La línea de la barra.

## La línea de la barra

Pieza nueva, `ActionLine`. Entra en `docs/guia-diseno.md` en el mismo commit que la crea.

**Sitio.** La primera del grupo derecho de la barra, a la izquierda de `SweepsPill`. Ese grupo está pegado al borde de la ventana, así que lo que aparece a su izquierda no empuja nada. En una sección a toda la ventana va en la fila de la pista, en el hueco antes del botón de reducir, tanto en `MaximizedSection` como en el editor de cues ampliado. Solo se dibuja en un sitio a la vez. La sección ampliada tapa la barra entera, así que esa fila lleva también la pastilla de cola del programa que se está editando, con su mismo menú.

**Dos excepciones medidas a 1080, aprobadas por Vicent.** En la revisión de pistas una a una, la línea y la pastilla van en la celda izquierda de su barra de abajo, para que el motivo se lea entero, y sus menús se abren hacia arriba. En el editor de cues ampliado, «Sin guardar» y «Descartar cambios» pasan al punto y al icono que ya usan la revisión y el editor plegado, para que quepa el título.

**Aspecto.** Rehecho el 31/12, porque sin fondo los mensajes pasaban por un botón más. Maqueta aprobada, «Mensajes que se ven». Cada mensaje tiene su fondo, de 28 px de alto y esquinas de 8. Gris si algo se hizo o no hizo falta nada, ámbar al 18 % (`warn`) si es un aviso y rojo al 20 % (`danger`) si es un fallo. El gris es `panel-2` en oscuro. En claro ese tono casi es el de la barra, así que es `source-selected`, el de lo elegido en la barra lateral. El texto va en `text-section` con peso medio, en `fg`, tras una marca de 14 px, ✓, triángulo o círculo con exclamación, los mismos que llevan las filas y `FailureNote`. Sin marca si no hizo nada. La acción es una palabra en acento seminegrita. En claro es un acento más oscuro, que es el que se lee sobre los tres fondos. Un lote va sobre gris con su ✓ si convirtió alguna, y cada cifra lleva el tinte de su grado, de 22 px de alto en un botón de 28. El texto se corta con puntos suspensivos y se lee entero en su `Tooltip`. La acción y las cifras nunca se cortan.

**Entra** una sola vez, con opacidad y escala de 0,94 a 1 en 200 ms desde el lado que queda fijo, el derecho en la barra y el izquierdo al pie de la revisión. Ya ocupa su ancho final, así que nada se mueve. Llega con su tinte cargado, lo aguanta 350 ms y lo suelta en un segundo. El tinte cargado es el 46 % de su tono, el acento si no hizo nada. En oscuro baja hasta donde el texto se sigue leyendo a 4,5:1, el 43 % en acento, el 36 % en verde, el 38 % en ámbar y el 45 % en rojo. Mientras tanto la acción va en `fg`. No vuelve a entrar al cambiar de sitio ni al bajar una cifra. Un fallo que se repite sí, para que Reintentar se note. Con movimiento reducido, solo el fundido.

**Cuánto dura**

| Tipo | Se va |
|---|---|
| Con Deshacer u otra acción | Cuando llega otra acción o se usa la suya. No caduca |
| Sin acción | A los 6 s, como ya hace el resumen de un lote. A los 8 si pasa de 60 letras |
| Fallo | Cuando se cierra con su ✕ o cuando la misma operación sale bien |

El reloj se para con el puntero o el foco encima.

**Fallo y acción a la vez.** El fallo se encoge a su marca roja, que abre un menú (`MENU_SURFACE`) con el texto completo, el detalle y Copiar. La acción ocupa la línea. Varios fallos comparten la marca y el menú los lista, uno por clave, como hoy hace `key`.

Un fallo puede llevar su acción, como volver a intentar deshacer los cortes de una grabación. Cerrarlo suelta lo que ese intento retenía, como hoy.

**El resumen de un lote** (`batchSummary`) pasa a ser un caso de esta línea. Conserva sus botones de saltadas y fallidas y se queda hasta la siguiente acción si hay alguna. Si el lote vacía la lista, las dos cosas son un solo mensaje, «12 convertidas · 1 fallida» con Deshacer, y ese Deshacer devuelve las pistas a la lista. Hoy ese aviso dura 6 segundos.

**Lectores de pantalla.** Una única región `aria-live="polite"`, siempre montada, lee lo que llega a la línea y también los fallos que se dicen en una fila, una sección o un deck. Los destinos no llevan región propia, para que nada se lea dos veces.

**Con una ventana abierta** la barra queda detrás del velo. Lo que falla dentro de una ventana se dice dentro de ella. Lo que falla fuera espera en la barra, y por eso un fallo no caduca.

## Deshacer

Hoy ⌘Z solo conoce el último aviso (`shortcutUndo.ts`) y los anteriores conservan su botón unos segundos. Con una sola línea ese botón desaparece, así que ⌘Z pasa a recorrer los pasos en orden.

- Una sola pila ordenada con los pasos de etiquetas (`useMetaUndo`) y los demás (quitar de la lista, Preparación, playlists, Revisada, recorte, Copias).
- El último en entrar es el primero en salir. Tope de 20, el que ya tiene `MAX_META_UNDO`.
- El botón de la línea y ⌘Z gastan el mismo paso.
- Un vaciado automático de la lista, que el DJ no pidió, sigue sin tomar ⌘Z. Solo lo deshace el botón.
- Lo que un paso retiene (carátulas, filas, copias) se suelta al gastarse, al salir por el tope o al cerrar.
- **El editor de cues conserva su propio historial.** Dentro de él ⌘Z va por orden de tiempo entre los cambios de cues y los pasos dados desde que se abrió. Nunca alcanza un paso anterior a abrirlo, así que no puede devolver pistas quitadas hace diez minutos.
- Un corte de grabación que no se pudo deshacer sale de la pila, como hoy, y se reintenta desde su fallo en la línea.
- Si un paso ya no se puede deshacer, porque el programa DJ cambió la playlist, lo dice la línea y ⌘Z sigue con el anterior en la siguiente pulsación.
- ⇧⌘Z sigue rehaciendo solo etiquetas, como hoy.
- Tras ⌘Z la línea dice qué ha vuelto, sin acción.

**Este bloque va primero.** Sin él no se puede quitar el montón sin perder un Deshacer.

## Destino de cada mensaje

### No se dice

| Mensaje de hoy | Por qué |
|---|---|
| `copiedMeta`, `copiedPath`, `copiedFilename`, `copiedTracklist`, `copiedActivity` | Copiar no necesita respuesta. El botón de Actividad muestra ✓ |
| `matchingSaved`, `matchingAdded` | La estrella ya cambia |
| `verify.plainLine.tagsUpdated`, `library-copy-updated` | Ya lo dice el pie |
| `sessions.band.kept` | La banda desaparece |
| `trimDetecting` | Es un trabajo en marcha, pasa a la pastilla de trabajos |

### Línea de la barra, con Deshacer

`removedFromList`, `movedToBackups`, `updatedMeta`, `clearedMeta`, `filledMeasured`, `pastedMeta`, `trimApplied`, `reviewed`, `matchingRemoved`, `suggestionDismissed`, `toReviewHidden`, `folderSorted`, `musicReview.ignored`, `prepared`, `unprepared`, `prepareEmptied`, `prepareSaved`, `batchUpdated` de una grabación recortada, y añadir o quitar de una playlist desde el campo del editor, que es donde hoy hay Deshacer. Arrastrar al árbol, el menú y quitar filas de una playlist siguen sin él y dicen su resultado sin acción.

`listReview.notice` va aquí también, con Revisar como acción en vez de Deshacer. Abre la revisión de toda la lista, como hoy.

`numberedTracks`, `titleFormatted` y `titleFormattedPartial` salen hoy a la vez que `updatedMeta`, dos avisos por una acción. Queda uno, el concreto, con el Deshacer. Pegar metadatos gana el Deshacer que ya tenía por ⌘Z.

Cuando el editor ya enseña la frase en `BatchDoneLine`, la barra no la repite.

### Línea de la barra, sin acción

- Lo que vuelve con ⌘Z, `undoneMeta` y `redoneMeta`.
- Lo que no hizo nada, `titleFormatMissing`, `titleFormatApplied`, `regeneratedNames_zero`, `trimApplied_zero`, `alreadyPrepared`, `tracklistNotOnDisk`, `copiedTracklistWithout`, `reorder.hint`, `notInCollection`, `copyQueuedStays` y `confirm.fillNone`. Son avisos `titleFormatMissing`, `tracklistNotOnDisk`, `copiedTracklistWithout`, `notInCollection` y `confirm.fillNone`, porque algo de lo que pediste se quedó fuera. Los demás van sin marca.
- Añadir a una playlist desde el árbol o el menú, con lo que se quedó fuera (`already`). Si no entró ninguna o alguna es ambigua (`noneAdded`, `ambiguous`) es un aviso y se queda hasta cerrarlo.
- Al importar, `duplicatesSkipped` y `notAudioSkipped`.
- Lo que aterriza bien en un programa DJ sin Deshacer, `sources.gone.*`, `trash.restored`, `oldCopyRemoved`.

### La fila y el pie del editor

Una pista guarda las notas de su última conversión (`outcomes`), y la siguiente las borra. Tras convertir, el pie las dice en la línea que ya tiene para el resultado, que no crece. La más importante se lee ahí y todas están en `VerifiedPopover`, que pasa a salir también en una pista sin comprobar si tiene notas. Un error conserva su fila propia del pie, que ya existe. Con varias pistas seleccionadas el pie no las detalla, porque para eso están las filas y el filtro. Se borran al convertir otra vez y no se guardan con la sesión.

| Mensaje | Tono |
|---|---|
| `convertFailed` y su motivo | Fallo. La fila ya lo marca |
| `appleMusicFailedAfterConvert`, `removeOldCopy*` | Aviso |
| `originalHeld`, `originalHeldRenamed`, `nameHeld`, `nameHeldUnread`, `musicNameLeftMarked` | Aviso |
| `normalizeSkipped`, `trimDropped`, `trimReplaced` | Aviso |
| `formatSkipped`, `keptAsIs` | Neutro. La pista no se convierte y el pie sigue enseñando Convertir, así que lo dice la línea de la barra, y la fila con su `skipReason` |
| `confirm.trashKept*` | Aviso en la fila y en la línea, hasta cerrarlo |
| `libraryCopied`, `originalKept`, `declicked` | Neutro |
| `metaReadFailed`, `qualityErrors` | Aviso en la fila. `analyzeFailed` ya existe |

Con «vaciar la lista al convertir», una pista con un aviso o un fallo se queda en la lista. Las que solo llevan notas neutras se van como las demás. Decidido por Vicent el 30/12.

Un aviso o un fallo marca la fila. Lo neutro solo se lee en el pie. La línea de la barra cuenta fallos y avisos («1 sin convertir», «3 con avisos») y su botón filtra la lista a esas pistas, como hoy hacen las saltadas y las fallidas. Esto vale igual para una pista que para un lote.

Los textos largos se reescriben en dos partes, qué ha pasado y por qué, en los ocho idiomas.

### Su sección, su deck o su ventana

| Mensaje | Sitio |
|---|---|
| `player.fileMissing` | El deck, que al fallar queda vacío. Dice qué pista no se abre y por qué, hasta la siguiente carga |
| `libraryCheckFailed`, `libraryCheckFailedEngine` | «En tu biblioteca», en lugar del estado de ese programa. Afecta a toda la lista, así que sale también como fallo en la línea, y los dos se van solos cuando la lectura sale bien |
| `errors.qualityReport` | Junto al botón del informe, en Calidad |
| `errors.draggedCover` | Bajo la carátula |
| `errors.statsImage` | Junto al botón, en Ajustes |
| `trash.restoreFailed`, `removeFailed` | La fila de esa copia, en Copias. Si viene de un Deshacer, la línea de la barra |
| `trash.emptyFailed` | La cabecera de Copias |
| `noAudioFound` | La pantalla vacía si no hay pistas. Si las hay, la línea, como aviso y sin contar además los archivos que no son audio |

### Pastillas de la barra

| Mensaje | Pastilla |
|---|---|
| `update.ready` | Nueva, `UpdatePill`. «1.62.0» y Reiniciar |
| `update.failed`, `update.checkFailed` | La misma, con marca de aviso y Reintentar en su menú. No quita la versión ya descargada |
| `appliesLater` y «Cerrar ahora» | `QueuePill`, una para los cinco programas. `appliesLater` solo se lee en voz alta. «Cerrar ahora» ocupa en su menú el sitio de «Aplicar ahora» mientras el programa está abierto, solo en los de `CLOSE_NOW`. Si no se cierra, el menú lo dice |
| Lo que la cola no pudo guardar (`queueNotice.*`) | La misma pastilla, en ámbar, con las filas y «Ir al cue» en su menú. Se queda hasta cerrarla, y sus botones y sus avisos no salen nunca de la vista. Si falta altura ceden las filas. Los cues que se han movido solos a la rejilla no son un fallo y se dicen en la línea |
| `rekordboxIssue.*`, `engineIssue.*`, y la cola entera rechazada o a medias (`backupFailed`, `writeFailed`, `unreadable`, `appliedPartly`) | La misma pastilla del programa, como fallo. Sale aunque la cola esté vacía. Si rekordbox no sabe si llegó a escribir, su cola queda en pausa y lo dice ella |
| `newTracks.prompt` | Nueva, `NewTracksPill`. «12 nuevas» con Cargar. Su ✕ las descarta y no caduca |
| `usbExport.connected`, `progress.done`, `errors.*` | `UsbExportPill`, que gana esos tres estados. El de conectado se va al desconectarlo, y el de acabado sin fallos también. Uno en ámbar o en rojo se queda hasta abrirlo o cerrarlo, y el siguiente USB se ofrece en su menú. Ahí espera también el que se conectó durante la exportación, aunque acabara bien. Sin rekordbox no se ofrece ninguno |

Un cambio que espera siempre tiene que dejar una entrada en la cola. Si algún camino anuncia `appliesLater` sin dejarla, se corrige ese camino antes de quitar el aviso.

### La lista vacía

`lastSession.prompt` pasa a la pantalla de Pistas vacía, bajo «o elige archivos», como «Reabrir la última sesión, 8 pistas». Tiene su hueco reservado mientras se lee. No caduca y se va al cargar cualquier pista. El panel entero es un botón, así que la oferta es su hermana y no va dentro. La ✕ que hoy la descarta para siempre desaparece, porque ya no estorba.

### Fallos en la línea de la barra

`errors.settingsLoad`, `settingsSave`, `unexpected`, `trash`, `prepareFailed`, `sources.failed.*`, `sources.edit.refused.*`, `musicReview.done.undoFailed`, `cueFlows.notAFlow` y `cueFlows.newerFlow`.

`refused.writeUnknown` es una instrucción de recuperación de 288 letras. No cabe en una línea ni debe perderse, así que pasa a ser un diálogo.

## Actividad

Todo fallo y todo aviso dejan su fila, con el mensaje y el detalle técnico que hoy copia `copyText`. Lo que se hizo bien sigue como está.

## Límites conocidos

- **Ventana mínima, 1080 × 620.** Por debajo de 1340 px los tres botones de la izquierda se quedan en icono, también «Añadir token», que lleva su punto ámbar encima. La línea cede primero su texto y después las pastillas el suyo. Nunca ceden las acciones.
- **La cola, en corto.** Medido el 30/12, con un trabajo y la frase de la cola a la vez no queda sitio para la línea a 1080 ni a 1280. Aprobado por Vicent, la cola enseña siempre solo el reloj y el número, a cualquier ancho. La frase va en su `Tooltip`, en su nombre accesible y en su menú. Hay una sola pastilla para todos los programas, con la suma, y su menú separa los cambios de cada uno con sus propios botones.
- **Todas las pastillas a la vez.** Son seis, y con sus palabras no caben en ningún portátil. Comandos es un icono por debajo de 1548 px de ventana, una pastilla deja sus palabras en cuanto hay otra a su derecha, y todas por debajo de 1340 px. Donde la línea queda estrecha, el Deshacer de un lote es su icono. Nada de esto depende del mensaje.
- **Idiomas.** Se mide en alemán e italiano, con una pastilla de cola, un trabajo en marcha y un Deshacer a la vez. Si no cabe, se corrige el diseño antes de seguir y Vicent ve la captura.
- **18 de noviembre.** Los avisos arriba no convencieron. Aquellos flotaban sobre la barra. Vicent sabe que esto vuelve arriba y lo ha elegido.

## Orden de trabajo

Cada paso deja la app entera funcionando y con los toasts que queden. Todo se queda en la rama `sin-toasts` hasta el final.

1. La pila única de ⌘Z.
2. `ActionLine` en la barra y en la sección ampliada, con `batchSummary` dentro. Aquí se mide la ventana mínima.
3. Deshacer y resultados sin acción.
4. Fila y pie del editor.
5. Secciones, decks y ventanas.
6. Pastillas y lista vacía.
7. Fallos y Actividad.
8. Se borran `ToastStack`, `toastQueue`, `toastContext`, `importNotices`, `shortcutUndo`, sus estilos, los atributos `data-toast-*` y los textos sin uso. Se actualizan `docs/guia-diseno.md` y `docs/funcionalidades.md`.

## Cómo se sabe que está bien

- Ninguna referencia a toast en el código del renderer.
- Un test por mensaje que compruebe su destino, escrito antes que el cambio. Los tests de hoy que miran un toast se cambian con su mensaje, y se avisa a Vicent de lo que deja de hacer la app.
- Ningún elemento cambia de posición al llegar un mensaje, medido en la app compilada a 1080, 1280 y 1440, en claro y oscuro.
- Un DJ que quita pistas tres veces seguidas y edita etiquetas en medio lo recupera todo con ⌘Z.
- Vicent lo prueba antes del merge.

## Lo que queda a criterio de quien lo construya

Los nombres internos, la forma del almacén de la línea y el texto exacto de los avisos cortos, siempre en los ocho idiomas, de tú y sin guion largo.
