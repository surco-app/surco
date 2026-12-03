# Marcar solo al guardar

Pendiente de aprobación de Vicent (03/12/2026). Revisado por un constructor independiente.

## Por qué

Vicent guarda una pista nueva en Surco (etiquetas, formato) y Surco la mete en Apple Music y en sus programas DJ. Después tiene que ir al programa, abrir el editor de cues, esperar las sugerencias de Auto marcar, aceptarlas y guardar. Quiere saltarse todo eso. Lo siguiente que haga Surco tras guardar la pista debe ser ponerle sus cues y su CALL con el flujo por defecto, para que al abrir la pestaña del programa la pista ya esté preparada.

## Objetivo

Con el ajuste encendido, toda pista que Surco añade a un programa DJ sale de ahí con los cues de su flujo activo **guardados en ese programa** y aparece en To review de ese programa para repasarla.

## Decisiones de Vicent (03/12)

1. Los cues se **guardan** en el programa, no se quedan como borrador en Surco.
2. Las pistas marcadas así se repasan en **To review**, la misma lista de las convertidas, con el mismo «Revisada».
3. En Traktor, Engine DJ y Serato, que necesitan su propio análisis para poner cues, la pista se **marca cuando el programa la ha analizado**, no se omite.
4. «Ya tiene cues» = algún hot cue o cue de memoria, incluidos los que trae una copia desde su original. **No** cuentan los que pone el programa solo al analizar (marcador AutoGrid de Traktor, cue automático del primer golpe de rekordbox).
5. Enfoque **A**: todo vive en el proceso principal, con una lista en disco, como «Completar cues al cerrar rekordbox» (`main/rekordboxCompleteOnClose.ts`).

## Decisiones mías (propuestas a Vicent, corregibles)

- Ajuste nuevo en Ajustes → Cues, **apagado de serie**, sincronizado como el resto de ajustes de cues. Nombre orientativo «Marcar las pistas nuevas con mi flujo».
- Solo pistas **añadidas** al programa por Surco y **sin cues** en ese programa al llegar su turno. Una sustitución (repoint) de una pista que ya existe no entra, porque conserva sus cues.
- Se usa el flujo **activo** en el momento de marcar (`activeCueFlow`). Con flujo Manual no se hace nada y la pista sale de la lista de pendientes.
- Si el DJ tiene en Surco un borrador sin guardar de esa pista, no se escribe encima. Se espera, como hace `completeOnClose` con `unsaved`.
- Las pistas ya añadidas antes de encender el ajuste no se tocan. Para esas está el Auto marcar en lote.
- Entran las altas que hace el guardado o la conversión de Surco (`flushConversionBatch`), que es lo que Vicent describió («una vez guardada en Apple Music y en los programas»). Añadir a una playlist desde el menú contextual no es guardar y no entra.
- La fila aparece en To review cuando la cola del programa **ha aplicado** los cues, no al encolarlos. Así no se puede marcar «Revisada» algo que aún no está escrito. El ajuste posterior de los cues provisionales de rekordbox (≤ 1/4 de golpe) no la vuelve a meter.
- Una entrada de Traktor, Engine o Serato que el programa nunca analiza espera en silencio, sin interfaz ni caducidad. Sale cuando la pista ya no está en el programa o se apaga el ajuste.

## No objetivos

- No cambia el Auto marcar del editor ni el del lote.
- No marca pistas que el DJ añade a mano a su programa por fuera de Surco.
- No reanaliza nada ni sube namespaces de caché.
- No lleva cues de un programa a otro. Cada programa se marca con su propia lectura. Los gemelos (`cueTwins`) siguen igual.

## Anti-objetivos

- Que aparezcan cues en una pista que el DJ ya había marcado o tocado.
- Que se pierda una pista pendiente porque Surco se cerró o el programa estaba abierto.
- Que la pista marcada no sea visible en To review. Nada se escribe sin dejar rastro revisable.
- Bloquear el hilo principal de la ventana. Todo el trabajo va fuera del renderer o en reposo.

## Cómo funciona hoy (lo que toca)

- Las altas en los programas ocurren al final de la tanda de conversión, en `flushConversionBatch` (`main/libraryFlushes.ts:753`). rekordbox crea la fila al aplicar su cola (`insertContent`, `main/rekordboxPlaylistWrite.ts:486`, que devuelve `contentId`). Los demás programas también reciben sus altas por cola (`libraryTrackOps`, `main/rekordboxQueueFromRun.ts:82`). Una cola espera mientras su programa está abierto.
- El flush solo devuelve las **rutas** añadidas, no el contentId por programa. `libraryTracksOf(path)` (`main/libraryFileUse.ts:447`) resuelve ruta → contentId por biblioteca una vez escrita.
- La detección de drops está en `shared/autoCue` y la aplicación del flujo en `flowOutcome` (`shared/cueRules`). `completeOnClose` ya aplica un flujo desde el proceso principal.
- Lectura por programa: rekordbox usa ANLZ (rejilla, frases, palabras de onda). Sin analizar, el editor usa la rejilla de Surco (`rekordbox:surcoGrid`) y guarda como `provisional`, y `adjustProvisional` (`main/index.ts:886`) ajusta los cues a la rejilla de rekordbox cuando la analiza. Traktor, Engine, Serato y VirtualDJ usan `dropInput` (`main/traktorDropInput.ts`, `main/engineDropInput.ts`). VirtualDJ admite cues sobre rejilla de Surco. Traktor, Engine y Serato no (`engineCuesWrite.ts:145`, `traktorCueSource.ts:112`, `seratoCueSource.ts:45`).
- Guardar cues = `CuesOp` en la cola del programa (`main/cuesIpc.ts:125-144`).
- To review = `ReplacedEntry` en `main/replacedStore.ts` (con `pending: DjProgram[]`), listado por `toReviewEntriesFor` (`renderer/src/lib/toReview.ts`).

## Diseño

### 1. Pendientes por marcar

Una lista persistente en `userData` (como `rekordbox-provisional.json`), con entradas `{ path, program, addedAt }`. Se rellena en `flushConversionBatch` con las rutas añadidas a cada programa, solo si el ajuste está encendido en ese momento. Sobrevive a cerrar Surco.

### 2. Cuándo se intenta marcar

Para cada entrada se intenta en cuanto el programa puede recibir cues de esa pista.

- **rekordbox**: cuando su cola ha aplicado el alta (la fila existe) y rekordbox está cerrado, o al arrancar Surco. Si la pista está analizada, con su ANLZ. Si no, con la rejilla de Surco y el guardado `provisional`, que ya se ajusta al analizar.
- **VirtualDJ**: igual que rekordbox, con rejilla de Surco si hace falta.
- **Traktor, Engine DJ, Serato**: cuando Surco lee la biblioteca y ve la pista analizada (al cerrarse el programa y al arrancar Surco). Mientras no lo esté, la entrada sigue esperando.

Al intentar: se resuelve ruta → contentId con `libraryTracksOf`. Si la pista ya no está en el programa, la entrada se borra sin más. Si ya tiene cues, la entrada se borra y no se escribe. Si hay borrador sin guardar en Surco, se espera.

### 3. Marcar

Mismo resultado que Auto marcar + Aceptar en el editor: drops con `shared/autoCue` sobre la lectura del programa (o la de Surco) y el flujo activo con `flowOutcome`, con las reglas de Auto mark (no las de punto a mano). Se encola un `CuesOp` por pista y programa. Si el flujo no propone nada, no se escribe nada y la entrada se borra.

### 4. To review

Cada pista marcada entra en To review de ese programa. `ReplacedEntry` hoy describe una sustitución (oldPath, newPath, shift), así que hace falta un tipo de entrada que diga «Surco la marcó» sin inventar una sustitución. «Revisada» la saca igual que a las convertidas. Si la misma pista además se convirtió, se ve una sola fila.

### 5. Ajuste

Interruptor en Ajustes → Cues. Apagarlo vacía la lista de pendientes; lo ya marcado se queda. Con flujo Manual activo, el interruptor queda visible y atenuado.

## Enfoques considerados

- **A, proceso principal con lista en disco (elegido).** Esperar al análisis de Traktor, Engine y Serato obliga a guardar el pendiente y a reaccionar a eventos de los programas, y eso ya vive en el proceso principal (`completeOnClose`, `adjustProvisional`).
- **B, ventana con el Auto marcar en lote.** Menos código nuevo, pero lo pendiente se pierde al cerrar Surco y el lote no entiende pistas sin analizar.
- **Solo borrador en Surco.** Descartado por Vicent: si no abre la pista, el programa (y su USB) no tiene los cues.

## Queda al constructor

- La forma exacta de la lista de pendientes y de la nueva entrada de To review.
- Cómo devuelve el flush las altas por programa.
- Qué piezas de la detección (perfil aprendido, palabras de onda) se pueden leer en el proceso principal y cuáles hay que llevar de la ventana.
- Textos del ajuste en los idiomas de la app, cortos y medidos en los cinco idiomas.

## Pruebas

- TDD en cada pieza: pendientes (persistencia, borrado por pista que ya no está o con cues), disparadores por programa, marcado (mismo resultado que el editor para la misma lectura y flujo) y To review.
- Pruebas en la app con la copia de rekordbox y Traktor, Engine, Serato y VirtualDJ de prueba, nunca en el rekordbox real. HOME falso en las suites.
