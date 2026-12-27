# Repaso rápido de las pistas apartadas · diseño

Boceto aprobado: `boceto.html`, pestañas 1 a 4, variante V1, avance solo. Las pestañas 5 (clic sobre los golpes) y 6 (bloque único) quedan fuera. Decisiones del dueño en `.superpowers/sdd/repaso-rapido/progress.md`.

## Intención

Hoy, una pista que el lote apartó cuesta 3 o 4 gestos con el ratón: abrirla, pulsar Cuadrar, mirar, ⌘S o «Revisada». No hay nada dibujado al llegar. El repaso convierte esa lista en una cola con dos teclas. Llegas, ya ves la rejilla del programa y la propuesta, decides con A o D y pasas sola a la siguiente.

## Metas

- Una cola con solo las pistas que el lote apartó sin tocar (entradas `aside`), en el orden de Para revisar.
- Al llegar, la rejilla del programa (tenue, discontinua) y la propuesta (normal) ya están dibujadas, con la cifra de ms, la pastilla del motivo y «3 de 11». Nadie pulsa Cuadrar.
- **Aceptar (A)** coloca la propuesta y guarda. **Dejar (D)** la da por revisada sin tocar la rejilla. Las dos tienen Deshacer (⌘Z) y ninguna pide confirmación.
- Tras decidir, el hueco dice «Cuadrada» o «Sin tocar» y a los 600 ms pasa sola a la siguiente.
- «Siguiente» es instantáneo. Al llegar a cada pista se precarga la siguiente.

## No metas (esta tanda)

- Clic o metrónomo sobre los golpes (pestaña 5).
- El bloque único «Cuadrar y marcar» (pestaña 6). Espera a `seleccion-multiple`.
- Cues dudosos en la cola.
- Proponer rejilla para «otro tempo» o para «un cue se movería». Hoy el juicio de Cuadrar no la da: ver la tabla.
- Avance automático en la lista Para revisar. Solo lo tiene el repaso.
- Precargar el audio de la siguiente (un segundo `HTMLAudioElement`).

## Anti-metas (lo que el repaso no puede hacer nunca)

- Guardar una rejilla que «Cuadrar + ⌘S» del editor no guardaría. Aceptar pasa por `judgeAuto` (`lib/gridAdjust.ts`), la misma función y los mismos veredictos que el botón Cuadrar (`judgeOnScreen` en `CuesSection.tsx`). Solo un veredicto `adjusted` se puede aceptar.
- Inventar otro camino de guardado. Aceptar usa `saveDraft` y `saveTaken` del editor, con la cola de rekordbox y la barrera de otro audio tal como están.
- Que suene algo fuera de pantalla. Cambiar de pista desmonta el editor como hoy. Salir cierra el maximizado como Esc hoy.
- Subir un namespace de caché o reanalizar. El campo nuevo es opcional.
- Que algo cambie de tamaño entre estados.

## Lo decidido (no se reabre)

- Pantalla completa sobre el editor de cues maximizado.
- Entrada: «Repasar» en el pie del bloque del lote, en lugar de «Verlas» cuando hay apartadas. Y un único «Repasar» junto al título de la lista Para revisar.
- Acciones abajo (V1): ‹ · Dejar `D` (palabra) · Aceptar `A` (único botón con caja) · ›. Deshacer `⌘Z` en un hueco reservado a la derecha.
- Aceptar coloca y guarda. Dejar marca revisada. El hueco dice «Cuadrada» o «Sin tocar» y avanza a los 600 ms. Cualquier tecla corta la espera. ⌘Z deshace la última decisión y vuelve a esa pista. ← y → se mueven sin decidir. Esc o ✕ salen.
- Final: «N repasadas · N cuadradas · N sin tocar» y Salir.
- Sin propuesta posible: Aceptar se queda en su sitio, deshabilitado y atenuado. Solo queda Dejar o pasar.

## Motivo → ¿tiene propuesta colocable?

Regla: hay propuesta solo si el juicio de Cuadrar (`judgeAuto`) daría `adjusted` sobre la rejilla del editor (`squareAt`, `watched: true`).

| Motivo (`GridAside.kind`) | Propuesta | Por qué, en el código |
|---|---|---|
| `split` (la parte en tramos) | **Sí** | `adjustGrid` recibe `adjusted` de `judgeAuto` y lo aparta solo por `splitsOneTempo` (`gridAdjust.ts:94`). El editor la coloca sin guardar (`autoFit`, «The DJ sees the split…»). En el repaso, Aceptar es el DJ guardándola, que es lo que pide la norma. |
| `editor` (cuádrala en el editor) | **Sí, si el juicio lo confirma** | El lote lo aparta porque su ajuste sin `watched` no mejora, pero el de Cuadrar (`watched: true`) se lee sobre sus propias líneas (`gridAdjust.ts:98-105`). Ese ajuste aún no se ha juzgado: se juzga al guardarlo en el lote (tarea 2) o al llegar. |
| `unsaved` (el programa no guardó) | **Sí, calculada al llegar** | El lote lo había dado por `adjusted` y el programa no tomó la escritura (`cueGridBatch.ts:317-321`). Aceptar vuelve a intentarlo por el camino del editor. Si vuelve a fallar, el hueco da el fallo de guardado de hoy y no avanza. |
| `cueJump` (un cue se movería) | No | `judgeFitted` lo rechaza también en el editor (`gridAdjust.ts:228-231`). Cuadrar no coloca nada. |
| `noBetter` (no la mejora) | No | Es el propio veredicto de `judgeFitted`. Si el ajuste de Cuadrar sí mejorase, el lote ya lo habría convertido en `editor`. |
| `tempo` (otro tempo) | No | `autoFitGrid` devuelve la misma rejilla cuando el tempo oído no es pariente (`gridEdit.ts:974`), y `leftForTempo` da `tempo`. Con tempo pariente y cues que saltan, `judgeFitted` da `tempo`. **No sale gratis.** |
| `locked` (bloqueada por el DJ) | No | El editor sí la cuadraría, pero un repaso de tecla rápida escribiría sobre el candado del DJ. Decisión del plan, se marca para el dueño. |
| `otherAudio` | No | `gridGate` cierra Cuadrar (`gridGate.ts:28`) y la barrera de guardado manda. |
| `shiftedAudio` | No | El lote la deja (`surcoLeavesAlone`). Dejar aquí es `reviewShiftedAudio`, como hoy «Revisada». |
| `gate` (provisional, borrador sobre la rejilla de Surco, varios tempos, sin medir, Serato o VirtualDJ) | No | `gridOff` deshabilita Cuadrar en el editor. |

Hay una diferencia con el boceto. La pestaña 3 dibuja propuesta para «otro tempo» («lleva la rejilla a 138») y para «movería un cue» («Aceptar lo mueve con la rejilla»). Con el mismo juicio que Cuadrar, las dos caen en «sin propuesta».

## Estados de la pantalla

Las medidas son las del boceto a 1232 px. En la app se miden en la tarea 9 y deben ser idénticas entre estados.

| Estado | Cabecera (48) | Onda | Hueco de Cuadrar | Barra (64) |
|---|---|---|---|---|
| Midiendo la propuesta | ✕ · N de M · nombre · pastilla | Solo la rejilla del programa | Lo de hoy («Midiendo los golpes…») | Aceptar deshabilitado con el giro dentro, mismo ancho |
| Con propuesta | igual | Programa tenue y discontinua, propuesta normal, cifra de ms en la esquina | Lo de hoy | Aceptar activo |
| Sin propuesta | igual | Solo la del programa, normal | Lo de hoy | Aceptar deshabilitado y atenuado |
| Guardando (tras A) | igual | La propuesta ya colocada | «Midiendo» de hoy (`fitSaving`) | Aceptar ocupado, mismo ancho |
| Decidida, avanzando | igual; la línea de progreso crece 600 ms | Lo colocado o lo de antes | «Cuadrada» (acento, ✓) o «Sin tocar» (tenue, ○) | Deshacer visible en su hueco |
| Final | ✕ · M de M, sin nombre ni pastilla (hueco reservado) | Recuento centrado en el mismo alto | n/a | Dejar y Aceptar deshabilitados, ‹ activo, › no, Deshacer si hay historia |

El nombre, la pastilla y Deshacer tienen siempre su hueco. Los que no tocan quedan invisibles, no fuera del árbol.

## Teclas

| Tecla | En el repaso | Antes, en el editor maximizado | Resolución |
|---|---|---|---|
| A | Aceptar | `trim-start-audition` (global, ya callado con cues maximizado por `HIDDEN_SECTION_KEYS`) y `swallow` en `cueKeys` | El repaso la toma antes de `cueKeyAction` |
| D | Dejar | `trim-start-zoom-out` (callado igual) y `swallow` | Igual |
| ← → | Pista anterior / siguiente | `jump` (saltar compases) en `cueKeys`, y `seek-back/forward` en la app | En el repaso ganan las pistas. Para buscar quedan ⇧←/→ (un golpe) y el clic en la onda |
| ⌘Z | Deshacer la última decisión | `undo` del borrador y `undo-meta` | Si el borrador tiene pasos (`state.past.length > 0`), deshace el editor. Si no, el repaso |
| Esc | Salir | Cierra el maximizado (`Editor.tsx:750-760`) | Lo mismo: cerrar el maximizado termina el repaso |
| ↑ ↓ j k Inicio Fin AvPág RePág | Nada | Pasan a la lista (`LIST_KEYS`) y cambian de pista | Se tragan: sacarían la selección de la cola |
| ⌘S con «Guardar y siguiente» | Guarda y se queda | Guarda y pasa a la fila siguiente de la lista | En el repaso no hay paso de lista |
| Cualquier tecla durante los 600 ms | Pasa ya a la siguiente (salvo ⌘Z y Esc) | n/a | ⌘Z deshace y se queda. Esc sale |

Escribir en un campo (BPM, menús, listbox) no dispara nada: el repaso mira `ownsKeystroke` antes, como `onKey` hoy.

## Qué se guarda y dónde

- **`grid-reviews.json` (`userData`, `version: 1`)**: en las entradas `aside` entra un campo opcional, `state.proposed = { grid, heardBpm, on }`. `on` es el `gridFingerprint` sobre el que se ajustó.
  - Lo escribe el lote solo para `split` y `editor`, y solo si `judgeAuto` da `adjusted` sobre la rejilla de Cuadrar.
  - Un fichero viejo se lee igual. Una versión vieja lo conserva al reescribir, porque el store guarda la entrada tal cual.
  - Un `proposed` mal formado se ignora y la entrada sigue valiendo.
  - `rejudgeAside` reescribe `state` sin él, y está bien: la lectura cambió.
- **Al llegar**:
  - Hay `proposed`, su `on` es la huella actual y no hay borrador: se juzga esa rejilla. Las lecturas ya las dejó en caché el lote, en `grid-audit-v1`.
  - Si no (entrada vieja, `unsaved`, huella cambiada): se calcula como Cuadrar (`squareAt` en 0 ms con el `gridFit` que el editor ya pide) y se juzga. Mientras, «Midiendo».
  - Coste: el repo no tiene ninguna medida de «abrir una apartada» ni de «pulsar Cuadrar». La tarea 9 lo mide.
- **Aceptar**: guarda con el mismo camino que el autoguardado de Cuadrar (`saveDraft(…, false)` y `saveTaken`). Guardar quita la entrada `aside` (`forgetGridReviews`). La forma de volver (`GridBefore`) se queda en la historia del repaso, en memoria.
- **Dejar**: `reviewGrid` de hoy. Apunta la huella como aceptada, o el audio en `shiftedAudio`.
- **Deshacer**:
  - De Aceptar: `putGridsBack` y luego `restoreGridReview(entry)`.
  - De Dejar: `restoreGridReview(entry)`. El `add` del store ya quita la aceptación.
- **La cola y la historia** viven en un módulo del renderer, como `gridBatchRun`. Se pierden al cerrar Surco, y las entradas siguen en Para revisar.

## Límites conocidos

- La propuesta guardada es la de Cuadrar en 0 ms. Si al pulsar el motor pide volver a escuchar (`wantsMeasure`), el editor colocaría otra. En el repaso Aceptar juzga lo dibujado, y lo dibujado nunca se guarda sin pasar por `judgeAuto`.
- Una pista con borrador propio del DJ o con un guardado suyo en la cola no se acepta con A: Aceptar sale deshabilitado (la regla `alone` del autoguardado). El DJ guarda o descarta con lo de siempre.
- ⌘S en el repaso guarda y deja la pista fuera de Para revisar, pero no cuenta en el recuento final.
- Salir desde el bloque te devuelve a la lista y la selección de antes, no a Para revisar. El boceto decía «te deja en Para revisar» y eso solo vale si entraste desde allí.
- Tras deshacer un Aceptar, rekordbox puede guardar la rejilla devuelta con otra huella. La propuesta se recalcula al volver.
- No hay repaso en el modo Reproductor, porque allí el editor está oculto.
