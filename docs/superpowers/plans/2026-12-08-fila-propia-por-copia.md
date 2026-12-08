# Fila propia por copia

Rama `pistas-repetidas`, worktree `/Users/vicent/code/surco-buscar-texto`. Rutas relativas a `apps/desktop/src/renderer/src` salvo que se diga otra cosa.

## Objetivo

Una playlist de un programa DJ puede tener la misma pista varias veces. Cada copia es una fila independiente, como en rekordbox: se selecciona, enfoca, arrastra, mueve con el teclado y quita por separado.

## Decisiones de Vicent (08/12/2026)

1. La misma pista se puede añadir dos veces «en todas partes»: pegar tracklist, arrastrar y «Añadir a».
2. «Fila propia por copia», aunque obligue a rehacer selección, arrastre y navegación.
3. Los contadores cuentan filas, como rekordbox.

## Decisiones de implementación (de Claude, pendientes de su sí)

- Las copias se muestran como filas en las playlists reales de un programa (lo que `openPlaylistEditsOf` llama `playlistOpen`), con cualquier orden de columna. Con otro orden también se ven todas, como en rekordbox, y así el contador coincide con la lista.
- Matching sigue como estaba: repite la pista por bloque, pero selección y borrado van por pista.
- «Todas las pistas», «Añadidas recientemente», listas inteligentes, «Para revisar», Pistas y Music muestran una fila por pista.
- Engine DJ y Serato no admiten repetidas (clave única, crate), así que no cambian.

## Estado de partida

Ya en la rama: bandera `repeats` en las ediciones `add`/`create` (rekordbox, Traktor, VirtualDJ), rekordbox quita solo los enlaces nombrados, `playlistView` enseña cada copia y expone `rowLinkOf` (clave de fila a enlace), el menú de una fila quita solo esa copia, el árbol de rekordbox cuenta filas.

Claves de fila: `rowKeys(tracks)` da `id` a la primera copia y `id~1`, `id~2` a las siguientes. Los ids de pista son UUID y nunca llevan `~`.

## Pasos

Cada paso es un commit o varios, con TDD, y deja la suite verde. Ningún paso cambia nada para una playlist sin repetidas.

### 1. Ayudantes puros de clave de fila
`lib/playlistView.ts`: `trackIdOfKey(key)`. Solo tests.

### 2. Arrastre por fila
`components/TrackList.tsx`, `lib/reorderDrag.ts`, `App.tsx` (`dropOnRekordbox`, drop de ventana), `components/SourceTree.tsx` (`dropCount`).
- `data-reorder-key={rowKey}` (hoy `t.id`: soltar sobre la segunda copia apunta a la primera).
- `startDragOut` registra claves de fila: las seleccionadas, o solo la agarrada. `grabbed` sigue siendo el id de pista (lo usan los decks).
- `onReorderDrop` filtra `orderKeys` por esas claves.
- Arrastrar a otra playlist del árbol: una fila agarrada añade una pista, no dos; dos copias seleccionadas añaden dos.
- Tests: arrastrar la ÚLTIMA copia en `App.test.tsx` (el test actual solo arrastra la fila 0) y en `TrackList.test.tsx`.

### 3. Registro de filas por clave
`rowRegistry` (TrackList ~1218), `revealRowRef`, `refocusId`, `useListNavigation`, `focusWhenMounted`, App `focusListFromSearch`/`removeAndStep`. Sin cambio visible sin repetidas.

### 4. Selección por clave de fila (el paso de más riesgo)
- `Selection.ids/anchor` guardan claves de fila. `selectedId` pasa a ser una clave; nuevo `selectedTrackId = trackIdOfKey(anchor)`; `selectedTracks` son pistas distintas.
- Lectores de PISTA (editor, reproductor, auto-match, acciones en lote, cues, filtros, Matching) usan `selectedTrackId`/`selectedTracks`. Pasar de una copia a la otra no debe recargar el editor ni reiniciar la reproducción.
- TrackList: `selected={selectedIds.has(keys[i])}`, `primary={keys[i] === selectedId}`, `onSelect(rowKey)`. El orden de rangos es `rowKeys(visibleRows)`.
- Selecciones programáticas (revealCue, pareja de Matching, parecidas) pasan el id de pista, que es la clave de la primera copia.
- `usePruneSelection`, efecto de `playlistIds`, `selectionBySource`, `heldSelection` comparan con claves.

### 5. Teclado sobre filas
`useListNavigation` recorre `visibleRows` con sus claves. `extendViaKeyboard`, seleccionar todo, reproducción continua (suena la segunda copia). Cabecera: total y posición cuentan filas.

### 6. Mover y quitar por fila
- `moveSelectedRows` (⌥⌘↑/↓) por claves seleccionadas.
- `menuTargets`, `removeFromPlaylist`, `removeFromList` (⌫), `removeAndStep` (⌘⌫), `onRemoveSelected` quitan las filas seleccionadas, no todas las copias.
- Menú: `onInsertSeparator`/`onRemoveSeparatorAbove` con `rowLinkOf.get(rowKey)`/`separatorBefore.get(rowKey)`; borrar `linkOf` si queda sin uso.
- Matching conserva el borrado por pista.

### 7. Dónde se repiten las filas, contadores y limpieza
- Predicado `rowsRepeat` en `openPlaylistEditsOf`; fuera de él `playlistView` muestra una fila por pista (Matching aparte).
- Con otro orden de columna las playlists reales siguen mostrando todas las copias (quitar `distinctById` de ese camino) y Renumerar va por fila.
- Contadores por filas: cabecera de la lista, recuentos del árbol de Traktor y VirtualDJ si no lo hacen ya, y quitar la corrección `distinctTracks` de Music si deja de tener sentido.
- `rowsOnScreen` con recuento por fila.

### 8. Hallazgos que no son de identidad de fila
- Pegar tracklist: dos líneas DISTINTAS que caen en el mismo candidato dudoso no deben añadir la pista dos veces por defecto; solo se repite cuando las líneas nombran la misma pista o la elección fue a mano.
- Cola de rekordbox: comprobar si un reintento tras `write-unknown` puede repetir un `add` con `repeats`, y cerrarlo si es así.

### 9. Verificación final
Suite entera, lint, `tsc --build`, build web. App compilada sobre una COPIA de `master.db` con gesto real: seleccionar, arrastrar y mover con teclado la segunda copia, quitar una copia con ⌫, separadores sobre la segunda copia, contadores. `/code-review` antes del merge.

## Normas para quien ejecute

- TDD con título que diga el porqué; mutar para comprobar que el test nuevo falla.
- Avisar antes de invertir una aserción existente: decir qué deja de hacer la app.
- Comentarios solo de porqué, en inglés, sin guion largo.
- Tests sueltos de un fichero desde `apps/desktop` con `node ../../node_modules/vitest/vitest.mjs run <fichero>`. Suite entera, `tsc --build`, builds y apps de prueba solo con `lockf /tmp/surco-heavy.lock`.
- `git add` de rutas exactas, sin `-a`. Sin push.
- Nunca borrar ni mover nada bajo el home ni `~/Library/Pioneer`. rekordbox solo en copia.
