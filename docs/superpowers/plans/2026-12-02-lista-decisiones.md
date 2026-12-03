# Lista de pistas: 12 decisiones aprobadas. Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aplicar a la lista de pistas de Surco las 12 decisiones de diseño que aprobó el dueño (menú de fila, gestos, atajos, scroll, cursor, tooltip, orden y reordenar con teclado).

**Architecture:** Cada decisión es un cambio pequeño en la fila (`TrackList.tsx`), su menú (`TrackContextMenu.tsx`), la tabla de atajos (`shared/shortcutDefaults.ts`, `lib/keymap.ts`, `lib/commands.ts`) o `App.tsx`, que compone el menú y los comandos. La lógica pura nueva (dirección inicial del orden, el paso de reordenar, si el texto de la fila está cortado) va en `lib/` con su test unitario; lo demás se prueba en `TrackList.test.tsx`, `TrackContextMenu.test.tsx` y `App.test.tsx`.

**Tech Stack:** Electron + React 19 + TypeScript + Tailwind v4 + Vitest (jsdom) + Testing Library + Biome.

**Spec:** las 12 decisiones del dueño, copiadas en la sección «Decisiones» de abajo. No hay documento aparte.

Todas las rutas de código son relativas a `apps/desktop/src/renderer/src/` salvo que empiecen por `apps/` o `src/shared`, `src/main` (estas, relativas a `apps/desktop/`).

## Global Constraints

- TDD estricto: el test se ve en rojo antes del código. Tests por data-testid o rol, nunca por clases CSS.
- Comentarios solo para explicar por qué, nunca para repetir lo que hace el código.
- Toda clave i18n nueva va en los 8 catálogos (`i18n/locales/{ca,de,en,es,fr,it,ja,pt-BR}.json`), con tuteo (tú, du, tu, você).
- Ningún control cambia de tamaño mientras carga.
- UI minimalista: el menor texto posible.
- Lo que tiene Deshacer no pide confirmación.
- Nada de animar acciones de teclado.
- Un commit por tarea, solo con título y sin co-autor.
- Si un test existente cambia lo que comprueba, hay que decirlo en el informe (qué deja de comprobar y por qué).
- Suite entera desde `apps/desktop` con código 0 (`npx vitest run; echo $?`), los tres tsc (`npx tsc --noEmit -p tsconfig.web.json`, `-p tsconfig.node.json`, `-p tsconfig.scenarios.json`) y `npx biome lint src` limpio.
- Los tests se lanzan siempre desde `apps/desktop` (desde la raíz del repo se salta el setup y salen fallos falsos).
- Código que el cambio deja sin uso se borra en el mismo commit (imports, props, claves i18n).
- En textos nuevos de UI o web, ni guion largo ni dos puntos de explicación.

## Review Focus

1. **Menú abierto sobre una selección que la búsqueda oculta entera.** `menuTargets` cae entonces en la fila del clic; «Convertir» desde el menú debe convertir solo esa fila, no la selección oculta. Test en la Tarea 1.
2. **⌥⌘↑ en la primera fila o ⌥⌘↓ en la última.** No debe escribir nada en la playlist del programa DJ (ninguna llamada a `editPlaylist`). Test en la Tarea 10.
3. **Título recortado por el centro** (`track-title-fit`, el recorte propio de Surco): cuenta como cortado aunque `scrollWidth === clientWidth`, así que el tooltip sale. Test en la Tarea 7.
4. **Reabrir el menú en otra fila y cerrarlo con Escape.** El foco vuelve a la fila nueva, no a la del primer menú. Test en la Tarea 12.
5. **⌘F con el foco en un campo de metadatos.** Lleva al buscador de la lista (es un acorde con ⌘, vivo mientras se escribe); ⌥⌘F abre buscar y reemplazar también desde un campo. Test en la Tarea 3.

---

## Decisiones (spec)

1. Menú contextual de fila con las mismas entradas para una o varias pistas. Arriba Reproducir y el verbo principal (Convertir/Actualizar, el mismo que el botón). Después Buscar coincidencias, Copiar y Pegar metadatos y Añadir a playlist ›. Después Mostrar en Finder (Explorador en Windows). Al final Quitar de Surco / Quitar de «playlist» y Mover a la papelera. Desaparece el submenú «Vista». Con varias pistas, cada acción actúa sobre las seleccionadas visibles (`menuTargets`). Si una acción no tiene sentido con varias, se queda visible y desactivada.
2. Deslizar con dos dedos para quitar solo funciona en la lista de trabajo de Surco. En las playlists de los programas DJ el gesto no hace nada y no aparece el botón que destapa.
3. ⌘F lleva al buscador de la lista (como hace hoy /). Buscar y reemplazar pasa a ⌥⌘F. En Windows y Linux, Ctrl en vez de ⌘. Se actualizan ayuda de atajos, paleta, menú nativo y textos que lo nombren.
4. Retorno en una fila reproduce la pista con el foco, como el doble clic, sin cambiar la selección. ⌘Enter y los demás atajos globales siguen funcionando.
5. Navegar con el teclado salta al instante, sin scroll suave. El scroll suave solo se mantiene al ir a la seleccionada con un clic. Respeta focusWhenMounted.
6. Cursor de flecha en las filas de las listas (pistas, resultados, árbol de playlists). La regla global `button:not(:disabled){cursor:pointer}` se queda para los botones.
7. Tooltip «título · artista» de la fila solo cuando el título o el artista están cortados, medido al pasar el ratón, sin coste en el render.
8. El segundo ⌘A no deselecciona. Escape sigue deseleccionando. No se añade ⌘⇧A.
9. Al elegir un orden, Añadida, Estrellas, BPM, Calidad y Loudness empiezan en descendente; los demás, en ascendente.
10. ⌥⌘↑ y ⌥⌘↓ mueven la selección un puesto en las listas reordenables, por el mismo camino que soltar al arrastrar. Salen en la paleta y en la ayuda de atajos.
11. Selección salteada con teclado: en Mac pasa de ⌘Espacio a ⇧Espacio. Fuera del Mac no se rompe lo que hay.
12. Clic derecho en otra fila con el menú abierto cierra el menú y lo abre en la fila nueva en el mismo gesto.

## Lo que el código dice hoy (comprobado)

- **«Vista» del menú de fila** (`App.tsx:4402-4421`, `TrackContextMenu.tsx:669-713`) contiene Mostrar barra lateral, Mostrar ondas y Mostrar números. Las tres tienen equivalente en la barra de la lista: el clic derecho en la cabecera abre `ViewMenu` con las mismas tres (`TrackListHeader.tsx:298-306` y `580-606`), y también están en el menú nativo Vista (`src/main/appMenu.ts:103-121`). Desaparecen del menú de fila sin pregunta abierta. La clave `view.submenu` queda sin uso y se borra de los 8 catálogos.
- **Retorno en la fila** hace `preventDefault` y nada más (`TrackList.tsx:796-799`). `onActivate` es `toggleTrack` de `usePlayer` (`App.tsx:5439`, `hooks/usePlayer.ts:445`): reproduce, o para si ya es la que suena.
- **Scroll de teclado**: `selectIndex` en `hooks/useListNavigation.ts:84-115` hace `scrollTo({ behavior: scrollBehavior() })`, que es `smooth` salvo con movimiento reducido. Lo usan flechas, Inicio/Fin, RePág/AvPág, el salto desde la paleta (`revealSelection`) y la reproducción continua (`onTrackEnded`). `scrollToSelected` (botón «ir a la seleccionada» y el ⤓ del reproductor) es el único con clic. En lista larga la fila sin montar va por `revealRowRef` → `virtualizer.scrollToIndex(i, { align: 'center' })`, que ya es instantáneo, y luego `focusWhenMounted`.
- **⌘A** (`App.tsx:1929-1948`) alterna: si ya está todo lo visible seleccionado, deselecciona. ⌘⇧A existe pero es `analyze-quality` (`src/shared/shortcutDefaults.ts:75`), no deseleccionar; no se añade nada.
- **⇧Espacio** hoy reproduce o para: `keyToCommandId` (`lib/keymap.ts:174-181`) quita el ⇧ de los acordes de tecla sola cuando nadie tiene el acorde con ⇧, así que ⇧Espacio cae en `play`. ⌘Espacio en Mac es Spotlight.
- **⌘F** es hoy `find-replace` (`src/shared/shortcutDefaults.ts:32`); `search` es `/` (línea 47). El menú nativo toma los aceleradores de esta tabla (`appMenu.ts` → `keymapItem`), y la paleta y Ajustes → Atajos también. La web nombra ⌘F para buscar y reemplazar en `guide.sections[17].points[0]` y `useCases.cases[13].steps[1].text` de `apps/web/src/i18n/locales/*.json`, y el vídeo de marketing en `apps/desktop/.claude/skills/marketing-video/cases/titulos/lines.json`. El changelog no nombra ninguno de los atajos que cambian.
- **Reordenar**: solo existe en playlists editables de programas DJ, en su propio orden y sin nada oculto (`reorderEnabled`, `lib/playlistView.ts:429-430`; `reorder` en `App.tsx:4294-4298`). La lista de trabajo de Surco no tiene orden manual ni arrastre para reordenar.
- **Cursor**: las filas de MusicReview son `div role="option"` y ya llevan `cursor-default`. Filas `<button>` en listas: `track-row` (`TrackList.tsx`), `discogs-result` (`DiscogsPanel.tsx:403-421`) y `source-node-*` (`SourceTree.tsx:502-540`).
- **Menú abierto**: un telón (`track-menu-backdrop`, `TrackContextMenu.tsx:466-476`) cubre la ventana; su `onContextMenu` solo cierra.

## Resoluciones del planificador

- **R1 (decisión 1).** Las entradas que la decisión no nombra (Buscar en Google, Descartar cambios, Sesión desde esta pista, las de Matching, Insertar separador, Quitar separador de arriba, Abrir archivo, Copiar ruta, Información, Restaurar la copia) se quedan, cada una en el grupo que le toca. Pegar metadatos sigue sin salir cuando no hay nada copiado (esa regla no depende de una o varias pistas). Ver pregunta abierta P1.
- **R2 (decisión 1).** Reproducir llama a `onActivate` (`toggleTrack`), igual que el doble clic y Retorno. Con varias pistas está desactivada.
- **R3 (decisión 2).** «Lista de trabajo» se lee como «no es un programa DJ» (`sourceProgram === null`). La pestaña de Apple Music no es un programa DJ y conserva su deslizar (que es el Eliminar que pregunta). Ver P2.
- **R4 (decisión 3).** `search` pasa a ⌘F en la tabla y `/` se queda como alias fijo no reasignable (como j/k), nombrado en el texto `settings.shortcuts.fixedNav`.
- **R5 (decisión 10).** La lista de trabajo no tiene orden manual ni arrastre de reordenar, así que no hay «mismo camino que soltar»: allí ⌥⌘↑/↓ salen en la paleta desactivados y no hacen nada. Ver P3.
- **R6 (decisión 11).** ⇧Espacio con el foco en una fila lo atiende la fila (alterna la selección) y lo marca con `preventDefault`, así el atajo global `play` no corre. Con el foco fuera de una fila, ⇧Espacio sigue reproduciendo. En Mac, ⌘Espacio y Ctrl+Espacio dejan de alternar. Fuera del Mac, Ctrl+Espacio sigue igual y ⇧Espacio no cambia.
- **R7 (decisión 6).** La flecha se pone con un atributo `data-list-row` en los `<button>` de fila y una regla `button[data-list-row] { cursor: default; }` en `index.css` tras la de `cursor: pointer` (misma especificidad, gana por orden). Así el test comprueba el atributo y la regla, no clases.

## Preguntas abiertas para el dueño (respondidas 02/12)

- **P1.** Respuesta: se quedan, cada una en su grupo (R1 confirmada).
- **P2.** Respuesta: se queda en Music (R3 confirmada).
- **P3.** Respuesta: no; ⌥⌘↑/↓ solo en playlists DJ (R5 confirmada).
- **P4.** Respuesta: sí, como el doble clic. Además la entrada del menú dice «Pausa» (no «Reproducir») cuando esa pista es la que suena; reutiliza la clave de pausa del reproductor si existe.

## Mapa de ficheros

| Fichero | Tareas |
|---|---|
| `components/TrackContextMenu.tsx` (+ test) | 1, 12 |
| `components/TrackList.tsx` (+ test) | 2, 4, 6, 7, 10 (refactor de `orderKeys`), 11, 12 |
| `App.tsx` (+ `App.test.tsx`) | 1, 2, 8, 9, 10 |
| `src/shared/shortcutDefaults.ts` (+ test), `lib/keymap.ts` (+ test), `lib/commands.ts` | 3, 10 |
| `hooks/useListNavigation.ts` (+ test) | 5 |
| `components/Tooltip.tsx`, `lib/rowTextCut.ts` (nuevo, + test) | 7 |
| `lib/triage.ts` (+ test) | 9 |
| `lib/playlistView.ts`, `lib/playlistEdits.ts` (+ tests) | 10 |
| `index.css` (+ `index.css.test.ts`), `components/DiscogsPanel.tsx`, `components/SourceTree.tsx` | 6 |
| `i18n/locales/*.json` (8) | 1 (borrar `view.submenu`), 3 (`fixedNav`), 10 (`commands.moveUp/moveDown`) |
| `apps/web/src/i18n/locales/*.json` (8), `apps/desktop/.claude/skills/marketing-video/cases/titulos/lines.json` | 3 |

Orden: 1 antes que 12 (los dos tocan el telón del menú). 10 después de 3 (los dos tocan la tabla de atajos). El resto es independiente.

---

### Task 1: Menú de fila con las mismas entradas para una o varias pistas

**Files:**
- Modify: `components/TrackContextMenu.tsx` (props, grupos y cuerpo del menú, líneas 25-58 y 449-762)
- Modify: `App.tsx` (`renderTrackMenu`, 4353-4426; handler nuevo junto a `onPasteMetaMenu`, ~3245)
- Modify: `i18n/locales/*.json` (8): borrar `view.submenu`
- Test: `components/TrackContextMenu.test.tsx`, `components/TrackList.test.tsx` (solo la composición del menú en `renderList`), `App.test.tsx`

**Interfaces:**
- Produces (props nuevas de `TrackContextMenu`):
  - `onPlay: (track: TrackItem) => void`
  - `convertLabel: string`
  - `canConvert: boolean`
  - `onConvert: () => void`
- Se borran: prop `view`, import `ViewMenuItem`, import `Check`, el tipo `'view'` de `openSub`/`hoverSub`, `groupShown` y `dividerBefore`.
- Produces (App): `convertFromMenu(track: TrackItem): void`.

Orden y estado de las entradas (testids). Separador `<hr>` entre los cuatro grupos, que ahora siempre se ven:

| Grupo | Entrada (testid) | Se muestra si | Con varias |
|---|---|---|---|
| 1 | `track-menu-play` (`player.play`) | siempre | desactivada |
| 1 | `track-menu-convert` (`convertLabel`) | siempre | activa; desactivada si `!canConvert` |
| 2 | `track-menu-search` | siempre | desactivada |
| 2 | `track-menu-search-web` | siempre | desactivada |
| 2 | `track-menu-copy-meta` | siempre | desactivada |
| 2 | `track-menu-paste-meta` | `canPasteMeta` | activa |
| 2 | `track-menu-startover` | siempre | desactivada |
| 2 | `track-menu-add-to` › | `playlist` | activa |
| 2 | `track-menu-insert-separator` | `playlist.openName !== null` | desactivada (sin `hint`); con una, como hoy |
| 2 | `track-menu-remove-separator` | `playlist.openName !== null && onRemoveSeparatorAbove` | desactivada |
| 2 | `track-menu-start-session` | `onStartSession` | desactivada |
| 2 | Matching (`matching`, `unmatch`, `reverse-match`, `leave-match`, `merge-match`) | su handler definido, como hoy | como hoy (App ya decide) |
| 3 | `track-menu-reveal` | siempre | desactivada |
| 3 | `track-menu-open` | siempre | desactivada |
| 3 | `track-menu-copy` | siempre | desactivada |
| 3 | `track-menu-info` | siempre | desactivada |
| 3 | `track-menu-backup` | `hasBackup && onOpenBackup` | desactivada |
| 4 | `track-menu-remove` / `track-menu-remove-from` / `track-menu-delete` + `track-menu-trash` | como hoy | activas |

- [ ] **Step 1: Escribir los tests en rojo** en `TrackContextMenu.test.tsx`. Añadir `onPlay`, `convertLabel: 'Convert'`, `canConvert: true`, `onConvert` a `renderMenu`.

```tsx
it('opens with play and the convert verb, then the work, the file and the removal groups', () => {
  renderMenu({ canPasteMeta: true })
  expect(shownIds()).toEqual([
    'track-menu-play', 'track-menu-convert',
    'track-menu-search', 'track-menu-search-web', 'track-menu-copy-meta',
    'track-menu-paste-meta', 'track-menu-startover',
    'track-menu-reveal', 'track-menu-open', 'track-menu-copy', 'track-menu-info',
    'track-menu-remove', 'track-menu-trash',
  ])
  expect(screen.getAllByRole('separator')).toHaveLength(3)
})

it('keeps the same entries over a selection and greys out the ones that act on one track', () => {
  renderMenu({ ...everything, multi: true })
  expect(shownIds()).toEqual(singleIdsOf(everything))
  for (const id of ['track-menu-play', 'track-menu-search', 'track-menu-search-web',
    'track-menu-copy-meta', 'track-menu-startover', 'track-menu-start-session',
    'track-menu-insert-separator', 'track-menu-remove-separator',
    'track-menu-reveal', 'track-menu-open', 'track-menu-copy', 'track-menu-info',
    'track-menu-backup'])
    expect(screen.getByTestId(id)).toHaveAttribute('aria-disabled', 'true')
  for (const id of ['track-menu-convert', 'track-menu-paste-meta', 'track-menu-add-to',
    'track-menu-unmatch', 'track-menu-remove-from', 'track-menu-trash'])
    expect(screen.getByTestId(id)).not.toHaveAttribute('aria-disabled')
})

it('plays the right-clicked track and closes', () => { /* click play → onPlay(track), onClose */ })
it('runs the convert verb under the label the button shows', () => {
  /* convertLabel 'Update' → getByTestId('track-menu-convert') toHaveTextContent('Update'); click → onConvert, onClose */
})
it('greys out the verb when the convert button cannot run', () => { /* canConvert false → aria-disabled; click → onConvert not called */ })
it('offers no View submenu', () => { expect(screen.queryByTestId('track-menu-view')).toBeNull() })
```

`singleIdsOf(everything)` es la lista esperada con una pista (la del test «keeps every item for a single track» reescrito con el orden nuevo).

- [ ] **Step 2: Test de App en rojo** en `App.test.tsx`, bloque nuevo `describe('App row menu', …)`:

```tsx
it('converts the visible selection from the row menu, with the verb the button shows', async () => {
  const processTrack = vi.fn().mockResolvedValue({ outputPath: '/m/a.aiff', inPlace: false })
  setApi({ processTrack })
  await renderApp()
  const rows = await addTwoTracks()
  fireEvent.click(rows[0]); fireEvent.click(rows[1], { metaKey: true })
  fireEvent.contextMenu(rows[1])
  const convert = await screen.findByTestId('track-menu-convert')
  expect(convert).toHaveTextContent(screen.getByTestId('process-btn').textContent ?? '')
  fireEvent.click(convert)
  await waitFor(() => expect(processTrack).toHaveBeenCalledTimes(2))
})

it('converts only the clicked row when the search hides the rest of the selection', async () => {
  // Review Focus 1: seleccionar las dos, buscar el título de la primera, clic derecho en ella,
  // Convertir → processTrack una sola vez, con la ruta de esa fila.
})

it('plays the right-clicked row from its menu', async () => {
  // contextMenu en la fila → click track-menu-play → findByTestId('player')
})
```

- [ ] **Step 3: Ver los tests en rojo.** Run: `npx vitest run src/renderer/src/components/TrackContextMenu.test.tsx src/renderer/src/App.test.tsx -t "row menu|convert verb|same entries|play"` Expected: FAIL (no existe `track-menu-play`).

- [ ] **Step 4: Implementar el menú** en `TrackContextMenu.tsx` según la tabla. `MenuItem` ya acepta `disabled`; con varias pistas pasar `disabled={multi}` sin `hint`. `insert-separator` combina `disabled={multi || !playlist.canInsertSeparator}` y conserva su `hint` solo para el segundo motivo. Las entradas desactivadas no llaman a su acción (ya lo garantiza `ignoreDisabledClick`). Actualizar el comentario de cabecera del componente al orden nuevo.

- [ ] **Step 5: Componer en App.** En `renderTrackMenu`: quitar `view`; `onPlay={toggleTrack}`; `convertLabel={editorConvertLabelRef.current || tr('commands.processCurrent')}`; `canConvert={targets.length > 1 ? canProcessAll : canProcessSelected}`; `onConvert={() => convertFromMenu(menu.track)}`. `convertFromMenu` (con `useStableCallback`): `const targets = menuTargets(track.id)`; con más de una, `askConvertAll(targets, editorFormatRef.current ?? undefined, editorNormalizeRef.current ?? undefined, editorDestinationPickRef.current ?? undefined, editorDeclickRef.current ?? undefined)`; con una, `editorLibraryRunRef.current?.()` si existe, y si no `processOne(track.id, editorFormatRef.current ?? undefined, editorNormalizeRef.current ?? undefined, editorDestinationRef.current ?? undefined, editorDeclickRef.current ?? undefined)`. Sin avanzar la selección (eso es del ⌘⏎). En `TrackList.test.tsx`, añadir los props nuevos a la composición de `renderList` (no cambia ninguna aserción).

- [ ] **Step 6: Borrar `view.submenu`** de los 8 catálogos.

- [ ] **Step 7: Tests en verde.** Run: el comando del Step 3. Expected: PASS.

- [ ] **Step 8: Tests existentes que cambian (decirlo en el informe).** En `TrackContextMenu.test.tsx`: «lists metadata actions first…» (orden nuevo), «keeps only what acts on the whole selection…», «offers pasting the copied tags onto the whole selection…», «separates the paste from…» (los dos), «keeps merging blocks…», «opens on an item, not on a divider…», «keeps every item for a single track» (ahora con Reproducir, Convertir y sin Vista), `describe('TrackContextMenu view submenu')` (se borra) y «opens the view submenu as soon as the pointer rests on its item» / «closes it a beat after…» (pasan a usar el submenú de playlists). Qué deja de comprobarse: que con varias pistas el menú oculta lo que actúa sobre una; ahora comprueba que lo desactiva.

- [ ] **Step 9: Suite, tsc y lint** (Global Constraints). Expected: código 0, sin avisos.

- [ ] **Step 10: Commit.** `git commit -m "Give the row menu the same entries for one track or many"`

---

### Task 2: Deslizar para quitar solo en la lista de trabajo

**Files:**
- Modify: `components/TrackList.tsx` (prop `onSwipeRemove` opcional; `rowFor` ~1753; `onWheel` de la fila 713; botón destapado 1348)
- Modify: `App.tsx:5441`
- Test: `components/TrackList.test.tsx` (`describe('TrackList swipe to remove')`), `App.test.tsx` (junto a `openFactory`, ~5729)

**Interfaces:**
- Produces: `TrackList` prop `onSwipeRemove?: (id: string) => void`. Sin ella la fila no escucha el deslizar horizontal (`onWheel` undefined) y nunca pinta el botón destapado.

- [ ] **Step 1: Tests en rojo.**

```tsx
// TrackList.test.tsx: renderList acepta swipe: false y entonces no pasa onSwipeRemove
it('does nothing on a swipe where the list cannot remove by swiping', () => {
  renderList([track({ id: 'a' })], null, [], { swipe: false })
  swipe(400)
  expect(screen.getByTestId('track-row').style.transform).toBe('')
  expect(screen.queryByRole('button', { name: i18n.t('trackList.remove') })).toBeNull()
})

// App.test.tsx, dentro del describe que define openFactory
it('keeps the rows of a DJ playlist under a two-finger swipe', async () => {
  await openFactory()
  const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300)
  for (let i = 0; i < 7; i++) fireEvent.wheel(rowWrapper(0), { deltaX: 80 })
  width.mockRestore()
  await act(async () => { await new Promise((r) => setTimeout(r, 400)) })
  expect(screen.getAllByTestId('track-row')).toHaveLength(3)
  expect(screen.queryByRole('button', { name: i18n.t('trackList.remove') })).toBeNull()
})
```

- [ ] **Step 2: Ver rojo.** Run: `npx vitest run src/renderer/src/components/TrackList.test.tsx src/renderer/src/App.test.tsx -t "swipe"` Expected: FAIL.
- [ ] **Step 3: Implementar.** En App: `onSwipeRemove={sourceProgram === null ? removeOne : undefined}` (R3). En `TrackList`, `rowFor` pasa `onSwipeRemove={onSwipeRemove ? removeBySwipe : undefined}`; `RowProps.onSwipeRemove` pasa a opcional; la fila usa `onWheel={onSwipeRemove ? onSwipeWheel : undefined}`.
- [ ] **Step 4: Verde.** Mismo comando. Expected: PASS (los tests de deslizar que ya había siguen pasando sin cambios).
- [ ] **Step 5: Suite, tsc y lint.**
- [ ] **Step 6: Commit.** `git commit -m "Swipe to remove only in Surco's own track list"`

---

### Task 3: ⌘F busca en la lista, ⌥⌘F busca y reemplaza

**Files:**
- Modify: `src/shared/shortcutDefaults.ts:32,47`
- Modify: `lib/keymap.ts:183-187` (alias fijo `/`)
- Modify: `lib/commands.ts:242` (comentario «the `/` shortcut focuses this» → ⌘F)
- Modify: `i18n/locales/*.json` (8): `settings.shortcuts.fixedNav`
- Modify: `apps/web/src/i18n/locales/*.json` (8): `guide.sections[17].points[0]`, `useCases.cases[13].steps[1].text`
- Modify: `apps/desktop/.claude/skills/marketing-video/cases/titulos/lines.json` (línea `find`)
- Test: `src/shared/shortcutDefaults.test.ts`, `lib/keymap.test.ts`, `src/main/appMenu.test.ts`, `App.test.tsx`

**Interfaces:**
- Produces: `search` → `['mod', 'f']`; `find-replace` → `['mod', 'alt', 'f']` (orden canónico mod, alt; en Mac se muestra ⌥⌘F, fuera Ctrl+Alt+F).

- [ ] **Step 1: Tests en rojo.**

```ts
// shortcutDefaults.test.ts (sustituye las dos aserciones de las líneas 33 y 36)
expect(matchChord(b, ['mod', 'f'], false)).toBe('search')
expect(matchChord(b, ['mod', 'alt', 'f'], false)).toBe('find-replace')
// Review Focus 5: siguen vivas con un campo enfocado
expect(matchChord(b, ['mod', 'f'], true)).toBe('search')
expect(matchChord(b, ['mod', 'alt', 'f'], true)).toBe('find-replace')

// keymap.test.ts (línea 144 y vecinas)
expect(press(key('f', { metaKey: true }), false)).toBe('search')
expect(press(key('ƒ', { metaKey: true, altKey: true, code: 'KeyF' }), false)).toBe('find-replace')
expect(press(key('/'), false)).toBe('search')        // alias fijo, sigue (R4)
expect(press(key('/'), true)).toBeNull()              // no mientras se escribe
```

En `App.test.tsx`: test nuevo «focuses the track search on ⌘F, also from a metadata field» (`fireEvent.keyDown(field-title, { key: 'f', metaKey: true })` → `track-search` tiene el foco). Y el test de la línea 14435 pasa a `{ key: 'ƒ', code: 'KeyF', metaKey: true, altKey: true }`.

- [ ] **Step 2: Ver rojo.** Run: `npx vitest run src/shared/shortcutDefaults.test.ts src/renderer/src/lib/keymap.test.ts src/main/appMenu.test.ts` Expected: FAIL.
- [ ] **Step 3: Implementar.** Cambiar los dos acordes. En `keyToCommandId`, junto a j/k: `if (chord[0] === '/') return 'search'`, dentro del bloque `!typing && chord.length === 1`. Comentario de por qué: el `/` era la tecla de buscar antes de ⌘F y se conserva para quien ya la usa.
- [ ] **Step 4: Textos.** `fixedNav`: añadir al final una frase en cada idioma.
  - es «/ también lleva al buscador de la lista.» · en «/ also takes you to the list search.» · ca «/ també porta al cercador de la llista.» · de «/ führt ebenfalls zur Suche in der Liste.» · fr «/ mène aussi à la recherche de la liste.» · it «/ porta anche alla ricerca nell'elenco.» · ja «/ でもリストの検索へ移動します。» · pt-BR «/ também leva à busca da lista.»
  - Web: sustituir «⌘F» por «⌥⌘F» y «Ctrl+F» por «Ctrl+Alt+F» (de: «Strg+Alt+F») en las dos claves de los 8 catálogos, sin tocar el resto de la frase.
  - `lines.json`: `"say": "Pulsas comando opción efe. …"`, `"sub": "Pulsas ⌥⌘F. …"`.
- [ ] **Step 5: Verde.** Comando del Step 2 más `npx vitest run src/renderer/src/App.test.tsx -t "⌘F|find & replace"` y los tests de la web desde `apps/web` (`npx vitest run`). Expected: PASS. Comprobar en `appMenu.test.ts` que «Buscar» lleva `CmdOrCtrl+F` y «Buscar y reemplazar» `CmdOrCtrl+Alt+F`; si ese test fija el acelerador viejo, cambia (decirlo).
- [ ] **Step 6: Tests existentes que cambian (informe).** `shortcutDefaults.test.ts:33,36`, `keymap.test.ts:144`, `App.test.tsx:14435`: dejan de comprobar ⌘F = buscar y reemplazar y `/` como acorde de la tabla; ahora comprueban ⌘F = buscar, ⌥⌘F = reemplazar y `/` como alias.
- [ ] **Step 7: Suite, tsc y lint** (también `npx biome lint src` en `apps/web`).
- [ ] **Step 8: Commit.** `git commit -m "Search the list with Cmd+F and move find and replace to Opt+Cmd+F"`

---

### Task 4: Retorno en una fila la reproduce

**Files:**
- Modify: `components/TrackList.tsx:793-799`
- Test: `components/TrackList.test.tsx` (junto a «keeps a multi-selection when Enter is pressed on a row of it», ~1183)

- [ ] **Step 1: Test en rojo.**

```tsx
// Retorno es el doble clic del teclado, y suena la fila con el foco aunque no sea la del editor.
it('plays the focused row on Enter without touching the selection', () => {
  const { onActivate, onSelect } = renderList([track({ id: 'a' }), track({ id: 'b' })], 'a', ['a'])
  const row = screen.getAllByTestId('track-row')[1]
  const notPrevented = fireEvent.keyDown(row, { key: 'Enter' })
  if (notPrevented) fireEvent.click(row)
  expect(onActivate).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }))
  expect(onSelect).not.toHaveBeenCalled()
})
```

- [ ] **Step 2: Ver rojo.** Run: `npx vitest run src/renderer/src/components/TrackList.test.tsx -t "Enter"` Expected: FAIL (onActivate no llamado).
- [ ] **Step 3: Implementar.** En la rama de Enter sin modificadores, tras `preventDefault()`, `onActivate(t)`. Ajustar el comentario: el clic que el navegador sintetiza colapsaría la selección, así que Retorno reproduce en su lugar.
- [ ] **Step 4: Verde.** Mismo comando; los dos tests de Enter que ya había siguen pasando. Expected: PASS.
- [ ] **Step 5: Suite, tsc y lint.**
- [ ] **Step 6: Commit.** `git commit -m "Play the focused row on Return"`

---

### Task 5: El teclado mueve la lista al instante

**Files:**
- Modify: `hooks/useListNavigation.ts:113-114` (`selectIndex`)
- Test: `hooks/useListNavigation.test.tsx`

- [ ] **Step 1: Tests en rojo.** Nuevo `describe('useListNavigation scrolling')` con un contenedor `clientHeight` 400 y `scrollTo = vi.fn()`, filas t0 en (0,0,300,36) y t1 en (0,900,300,36):

```tsx
it('jumps to the next row at once when the keyboard moves the selection', () => {
  const { result, container } = scrollSetup('t0')
  act(() => result.current.moveSelection(1))
  expect(container.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'instant' }))
})
it('still glides back to the selected row when asked with a click', () => {
  const { result, container } = scrollSetup('t1')
  act(() => result.current.scrollToSelected())
  expect(container.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }))
})
```

- [ ] **Step 2: Ver rojo.** Run: `npx vitest run src/renderer/src/hooks/useListNavigation.test.tsx` Expected: FAIL (`smooth` en el primero).
- [ ] **Step 3: Implementar.** En `selectIndex`, `container.scrollTo({ top, behavior: 'instant' })` y cambiar el comentario «Ease into the new page…» por el porqué: una tecla mantenida no debe esperar a una animación. `scrollToSelected` no cambia. El camino de `revealRowRef` + `focusWhenMounted` no cambia (ya es instantáneo). Si `scrollBehavior` de `lib/motion.ts` queda con un solo uso, se deja.
- [ ] **Step 4: Verde.** Mismo comando. Expected: PASS, también los tests de End y paleta con filas sin montar.
- [ ] **Step 5: Suite, tsc y lint.**
- [ ] **Step 6: Commit.** `git commit -m "Move the list at once when the keyboard moves the selection"`

---

### Task 6: Cursor de flecha en las filas de las listas

**Files:**
- Modify: `index.css` (bloque `@layer base`, tras la regla de `cursor: pointer`, ~208-213)
- Modify: `components/TrackList.tsx` (botón `track-row`), `components/DiscogsPanel.tsx:403` (`discogs-result`), `components/SourceTree.tsx:502` (`source-node-*`)
- Test: `index.css.test.ts`, `components/TrackList.test.tsx`, `components/DiscogsPanel.test.tsx`, `components/SourceTree.test.tsx`

**Interfaces:**
- Produces: atributo `data-list-row` en los `<button>` de fila (R7).

- [ ] **Step 1: Tests en rojo.**

```ts
// index.css.test.ts
it('draws the arrow over list rows, as Finder and Music do, while buttons keep the hand', () => {
  const pointer = css.indexOf('button:not(:disabled)')
  const rows = css.search(/button\[data-list-row\]\s*\{\s*cursor:\s*default;?\s*\}/)
  expect(rows).toBeGreaterThan(pointer)
})
```

Y en cada test de componente: `expect(<la fila por su testid>).toHaveAttribute('data-list-row')`, usando el render que ya tiene cada fichero.

- [ ] **Step 2: Ver rojo.** Run: `npx vitest run src/renderer/src/index.css.test.ts src/renderer/src/components/TrackList.test.tsx src/renderer/src/components/DiscogsPanel.test.tsx src/renderer/src/components/SourceTree.test.tsx -t "arrow|list-row"` Expected: FAIL.
- [ ] **Step 3: Implementar** la regla y el atributo en los tres botones. MusicReview no cambia (sus filas son `div` y ya llevan `cursor-default`).
- [ ] **Step 4: Verde.** Mismo comando. Expected: PASS.
- [ ] **Step 5: Suite, tsc y lint.**
- [ ] **Step 6: Commit.** `git commit -m "Show the arrow cursor over list rows"`

---

### Task 7: Tooltip de la fila solo si el título o el artista están cortados

**Files:**
- Create: `lib/rowTextCut.ts`, `lib/rowTextCut.test.ts`
- Modify: `components/Tooltip.tsx` (prop nueva; `onEnter` ~118 y `onFocus` ~150)
- Modify: `components/TrackList.tsx` (ref en el `span data-fit`, 898-902; los dos `<Tooltip label={rowTooltip(t, tr)} />`, 914 y 940)
- Test: `components/TrackList.test.tsx` (~469-489), `components/Tooltip.test.tsx`

**Interfaces:**
- Produces: `rowTextCut(text: Element | null): boolean` en `lib/rowTextCut.ts`: `true` si dentro de `text` hay `[data-testid="track-title-fit"]` (recorte por el centro), o si `[data-testid="track-title"]` o `[data-testid="track-artist"]` tienen `scrollWidth > clientWidth`.
- Produces: `Tooltip` prop `showIf?: () => boolean`, leída por ref en el momento del evento (no en el render). Con `false`, ni el `pointerenter` ni el `focusin` la muestran.

- [ ] **Step 1: Tests en rojo.**

```ts
// lib/rowTextCut.test.ts (jsdom)
it('reads a title Surco cut in the middle as cut, though it fits its box')
it('reads an artist wider than its box as cut')
it('reads text that fits whole as not cut')
```

```tsx
// TrackList.test.tsx, sustituye «reveals the label and artist by hovering either the title or the artist»
const cut = (el: HTMLElement) => {
  Object.defineProperty(el, 'scrollWidth', { value: 300, configurable: true })
  Object.defineProperty(el, 'clientWidth', { value: 100, configurable: true })
}
it('names the row on hover only when its title or artist is cut', () => {
  renderList([track({ id: 'a', listLabel: 'Frozen Name', meta: { artist: 'Boards of Canada' } })])
  expect(hoverTooltip(screen.getByTestId('track-title'))).toBeNull()
  cut(screen.getByTestId('track-artist'))
  expect(hoverTooltip(screen.getByTestId('track-title'))).toBe('Frozen Name · Boards of Canada')
  expect(hoverTooltip(screen.getByTestId('track-artist'))).toBe('Frozen Name · Boards of Canada')
})

// Tooltip.test.tsx
it('stays hidden when its trigger says there is nothing to reveal', () => { /* showIf: () => false → hover y focusin sin tooltip */ })
```

- [ ] **Step 2: Ver rojo.** Run: `npx vitest run src/renderer/src/lib/rowTextCut.test.ts src/renderer/src/components/Tooltip.test.tsx src/renderer/src/components/TrackList.test.tsx -t "cut|nothing to reveal"` Expected: FAIL.
- [ ] **Step 3: Implementar.** `rowTextCut` como se describe. En `Tooltip`, `const showIfRef = useRef(showIf); showIfRef.current = showIf`; al principio de `onEnter` y de `onFocus`, `if (showIfRef.current && !showIfRef.current()) return`. En `TrackRow`, `textRef` en el `span data-fit` y `showIf={() => rowTextCut(textRef.current)}` en los dos tooltips de la fila. Actualizar el comentario de las líneas 893-898 (por qué: como Finder, el nombre solo se repite cuando no se lee entero).
- [ ] **Step 4: Verde.** Mismo comando. Expected: PASS.
- [ ] **Step 5: Test existente que cambia (informe).** «reveals the label and artist by hovering either the title or the artist» dejaba ver el tooltip con el texto entero; ahora solo sale si algo está cortado.
- [ ] **Step 6: Suite, tsc y lint.**
- [ ] **Step 7: Commit.** `git commit -m "Name the row on hover only when its title or artist is cut"`

---

### Task 8: El segundo ⌘A no deselecciona

**Files:**
- Modify: `App.tsx:1935-1940` (`selectAll`)
- Test: `App.test.tsx:13431-13442`

- [ ] **Step 1: Test en rojo.** Reescribir «toggles between selecting every track and clearing the selection»:

```tsx
// ⌘A es «todo lo que ves», siempre; deseleccionar es Escape. Un segundo ⌘A que vaciaba la
// selección deshacía el trabajo de quien lo pulsaba por si acaso.
it('keeps every track selected on a second select-all, and Escape clears it', async () => {
  await renderApp(); await addTwoTracks()
  runMenu('select-all'); runMenu('select-all')
  for (const row of screen.getAllByTestId('track-row')) expect(row).toHaveAttribute('aria-selected', 'true')
  fireEvent.keyDown(window, { key: 'Escape' })
  for (const row of screen.getAllByTestId('track-row')) expect(row).toHaveAttribute('aria-selected', 'false')
})
```

- [ ] **Step 2: Ver rojo.** Run: `npx vitest run src/renderer/src/App.test.tsx -t "select all"` Expected: FAIL.
- [ ] **Step 3: Implementar.** Borrar la rama que deselecciona y su comentario. La entrada «Seleccionar todo» del menú «…» de la cabecera usa la misma función y deja de alternar (es lo que pide la decisión).
- [ ] **Step 4: Verde.** Mismo comando. Expected: PASS.
- [ ] **Step 5: Test existente que cambia (informe).** El test de arriba comprobaba que el segundo select-all vaciaba la selección; ahora comprueba lo contrario.
- [ ] **Step 6: Suite, tsc y lint.**
- [ ] **Step 7: Commit.** `git commit -m "Keep the selection on a second Select All"`

---

### Task 9: Dirección inicial del orden según el campo

**Files:**
- Modify: `lib/triage.ts` (junto a `TrackSort`, ~475)
- Modify: `App.tsx:642-647` (`setSortBy` y su comentario)
- Test: `lib/triage.test.ts`, `App.test.tsx`

**Interfaces:**
- Produces: `initialSortDir(sort: TrackSort): SortDir` en `lib/triage.ts`. `'desc'` para `dateAdded`, `rating`, `bpm`, `quality`, `loudness`; `'asc'` para el resto.

- [ ] **Step 1: Tests en rojo.**

```ts
// triage.test.ts
it.each(['dateAdded', 'rating', 'bpm', 'quality', 'loudness'] as const)(
  'starts %s from the top, where the newest, best rated, fastest, best and loudest are', (s) =>
    expect(initialSortDir(s)).toBe('desc'))
it.each(['import', 'name', 'artist', 'album', 'duration', 'format', 'trackNumber', 'key', 'year'] as const)(
  'starts %s ascending', (s) => expect(initialSortDir(s)).toBe('asc'))
```

```tsx
// App.test.tsx
it('starts BPM descending and Name ascending when picked', async () => {
  await renderApp(); await addTwoTracks()
  fireEvent.click(screen.getByTestId('track-sort'))
  fireEvent.click(screen.getByTestId('track-sort-option-bpm'))
  expect(screen.getByTestId('track-sort-direction')).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(screen.getByTestId('track-sort'))
  fireEvent.click(screen.getByTestId('track-sort-option-name'))
  expect(screen.getByTestId('track-sort-direction')).toHaveAttribute('aria-pressed', 'false')
})
```

- [ ] **Step 2: Ver rojo.** Run: `npx vitest run src/renderer/src/lib/triage.test.ts src/renderer/src/App.test.tsx -t "starts"` Expected: FAIL.
- [ ] **Step 3: Implementar.** `setSortBy` hace `store.setState({ sortBy: v, sortDir: initialSortDir(v) })`; comentario con el porqué (en esos campos lo que se busca está arriba).
- [ ] **Step 4: Verde.** Mismo comando. Expected: PASS. Si algún test existente fija `asc` tras elegir uno de esos cinco campos, cambia (decirlo).
- [ ] **Step 5: Suite, tsc y lint.**
- [ ] **Step 6: Commit.** `git commit -m "Start date added, rating, BPM, quality and loudness sorts descending"`

---

### Task 10: ⌥⌘↑ y ⌥⌘↓ mueven la selección un puesto

**Files:**
- Modify: `lib/playlistView.ts` (función nueva junto a `rowKeys`, ~79)
- Modify: `lib/playlistEdits.ts` (función nueva junto a `moveBefore`, ~15)
- Modify: `components/TrackList.tsx:1460-1466` (usar la función de `playlistView`; refactor sin cambio de conducta)
- Modify: `src/shared/shortcutDefaults.ts` (dos entradas tras `prev-in-field`)
- Modify: `lib/commands.ts` (dep nueva en `CommandDeps`; dos comandos junto a `select-all`, ~661)
- Modify: `App.tsx` (handler junto a `moveInRekordbox`, ~4237; pasarlo en las deps de comandos, ~4706)
- Modify: `i18n/locales/*.json` (8): `commands.moveUp`, `commands.moveDown`
- Test: `lib/playlistView.test.ts`, `lib/playlistEdits.test.ts`, `src/shared/shortcutDefaults.test.ts`, `App.test.tsx` (junto a `openFactory`)

**Interfaces:**
- Produces: `orderKeysOf(keys: readonly string[], separatorBefore?: ReadonlyMap<string, readonly string[]>, trailing?: readonly string[]): string[]` en `lib/playlistView.ts` (lo que hoy calcula `orderKeys` en `TrackList`).
- Produces: `stepBefore(order: readonly string[], moving: ReadonlySet<string>, dir: -1 | 1): string | null | undefined` en `lib/playlistEdits.ts`. Devuelve la clave antes de la que soltar (como el arrastre), `null` para el final, `undefined` si no se puede mover (selección vacía, ya arriba del todo con -1, ya abajo del todo con +1).
  - dir -1: `i` = índice del primer movido; `i === 0` → `undefined`; si no, `order[i - 1]`.
  - dir +1: `j` = índice del último movido; `j === order.length - 1` → `undefined`; si no, `order.slice(j + 2).find((k) => !moving.has(k)) ?? null`.
- Produces: atajos `{ id: 'move-up', chord: ['mod', 'alt', 'up'], suppressWhileTyping: true }` y `{ id: 'move-down', chord: ['mod', 'alt', 'down'], suppressWhileTyping: true }`.
- Produces: `CommandDeps.moveRows: ((dir: -1 | 1) => void) | null`; comandos `move-up` / `move-down`, `group: 'library'`, `title: tr('commands.moveUp' | 'commands.moveDown')`, `hint: hintFor(id)`, `enabled: moveRows !== null && selectedTracksCount > 0`, `run: () => moveRows?.(-1 | 1)`.
- Produces (App): `moveSelectedRows(dir: -1 | 1): void`. Con `order = orderKeysOf(rowKeys(visibleRows), shownSeparators, playlistScope?.trailingSeparators)` y `moving = order.filter((k) => selectedIdSet.has(k))` (las mismas claves que toma el arrastre), `before = stepBefore(order, new Set(moving), dir)`; si `before !== undefined`, `reorder.onMove(moving, before)`. A los comandos se pasa `moveRows: reorder ? moveSelectedRows : null`.

Textos (`commands.moveUp` / `commands.moveDown`): es «Subir un puesto» / «Bajar un puesto» · en «Move Up» / «Move Down» · ca «Puja una posició» / «Baixa una posició» · de «Nach oben verschieben» / «Nach unten verschieben» · fr «Monter d’un cran» / «Descendre d’un cran» · it «Sposta su» / «Sposta giù» · ja «1つ上へ移動» / «1つ下へ移動» · pt-BR «Mover para cima» / «Mover para baixo».

- [ ] **Step 1: Tests unitarios en rojo.**

```ts
// playlistEdits.test.ts
const order = ['a', 's1', 'b', 'c']
it('moves a row above the one before it', () => expect(stepBefore(order, new Set(['c']), -1)).toBe('b'))
it('moves a row past a separator, one place at a time', () => expect(stepBefore(order, new Set(['a']), 1)).toBe('b'))
it('moves the last but one row to the end', () => expect(stepBefore(order, new Set(['b']), 1)).toBeNull())
it('does not move past the top', () => expect(stepBefore(order, new Set(['a']), -1)).toBeUndefined())
it('does not move past the bottom', () => expect(stepBefore(order, new Set(['c']), 1)).toBeUndefined())
it('moves a block of rows together', () => expect(stepBefore(order, new Set(['b', 'c']), -1)).toBe('s1'))

// playlistView.test.ts
it('puts each separator before its row and the trailing ones last', () =>
  expect(orderKeysOf(['a', 'b'], new Map([['b', ['s1']]]), ['s2'])).toEqual(['a', 's1', 'b', 's2']))

// shortcutDefaults.test.ts
expect(matchChord(b, ['mod', 'alt', 'up'], false)).toBe('move-up')
expect(matchChord(b, ['mod', 'alt', 'down'], true)).toBeNull()
```

- [ ] **Step 2: Tests de App en rojo** (dentro del describe de `openFactory`; `edit = vi.fn().mockResolvedValue(...)` como en el test de arrastre de la línea ~6700):

```tsx
it('moves the selected row one place up with Opt+Cmd+Up, writing where a drag would', async () => {
  await openFactory({ dj: djReads({ rekordbox: { editPlaylist: edit } }) })
  fireEvent.click(screen.getAllByTestId('track-row')[2])
  fireEvent.keyDown(window, { key: 'ArrowUp', metaKey: true, altKey: true })
  await waitFor(() => expect(edit).toHaveBeenCalledWith(
    { kind: 'move', playlistId: 'f', linkIds: ['l3'], beforeLinkId: 'l2' }, 'Factory'))
})
it('writes nothing when the first row is moved up', async () => {   // Review Focus 2
  /* click fila 0, ⌥⌘↑ → act → edit no llamado */
})
it('leaves Surco\'s own list as it is', async () => {
  /* addTwoTracks, click fila 0, ⌥⌘↓ → títulos en el mismo orden (R5) */
})
```

- [ ] **Step 3: Ver rojo.** Run: `npx vitest run src/renderer/src/lib/playlistEdits.test.ts src/renderer/src/lib/playlistView.test.ts src/shared/shortcutDefaults.test.ts src/renderer/src/App.test.tsx -t "stepBefore|orderKeysOf|place|move-up|move-down|Opt\+Cmd|own list"` Expected: FAIL.
- [ ] **Step 4: Implementar** según Interfaces. En `TrackList`, `orderKeys` pasa a `useMemo(() => orderKeysOf(keys, separatorBefore, trailingSeparators), [...])`. Ajustes → Atajos toma las filas nuevas solo (su grupo sale de la paleta y su nombre de `commands.moveUp/moveDown`); comprobarlo con el test de `ShortcutsTab` que liste filas, si lo hay.
- [ ] **Step 5: Verde.** Comando del Step 3. Expected: PASS, y los tests de arrastre de `TrackList.test.tsx` siguen en verde sin cambios.
- [ ] **Step 6: Suite, tsc y lint.**
- [ ] **Step 7: Commit.** `git commit -m "Move the selected rows one place with Opt+Cmd+Up and Down"`

---

### Task 11: ⇧Espacio alterna la fila en la selección (Mac)

**Files:**
- Modify: `components/TrackList.tsx:786-792`
- Test: `components/TrackList.test.tsx:1987-1995`

- [ ] **Step 1: Tests en rojo.** Sustituir «toggles the focused row in or out of the selection with Cmd/Ctrl+Space»:

```tsx
// ⌘Espacio es Spotlight en el Mac, así que allí la selección salteada va con ⇧Espacio, que
// Finder ya usa para ampliar. Con el foco en la fila, el ⇧ ya no cae en reproducir.
it('toggles the focused row in or out of the selection with Shift+Space on the Mac', () => {
  const { onSelect } = renderList([track({ id: 'a' }), track({ id: 'b' })], 'a')
  const rows = screen.getAllByTestId('track-row')
  expect(fireEvent.keyDown(rows[1], { key: ' ', shiftKey: true })).toBe(false)
  expect(onSelect).toHaveBeenCalledWith('b', { meta: true })
  fireEvent.keyDown(rows[1], { key: ' ', metaKey: true })
  expect(onSelect).toHaveBeenCalledTimes(1)
})
it('keeps Ctrl+Space for it on Windows and Linux', () => {
  api.platform = 'win32'
  const { onSelect } = renderList([track({ id: 'a' }), track({ id: 'b' })], 'a')
  const rows = screen.getAllByTestId('track-row')
  fireEvent.keyDown(rows[1], { key: ' ', ctrlKey: true })
  expect(onSelect).toHaveBeenCalledWith('b', { meta: true })
  expect(fireEvent.keyDown(rows[1], { key: ' ', shiftKey: true })).toBe(true)
})
```

- [ ] **Step 2: Ver rojo.** Run: `npx vitest run src/renderer/src/components/TrackList.test.tsx -t "Space"` Expected: FAIL.
- [ ] **Step 3: Implementar** (R6). La condición se evalúa con `isMacOS()` en el momento de la tecla, no con la constante de módulo `isMac` (se calcula al importar, antes de que haya plataforma en los tests): en Mac `e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey`; fuera, `e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey`. Actualizar el comentario de la rama.
- [ ] **Step 4: Verde.** Mismo comando. Expected: PASS.
- [ ] **Step 5: Test existente que cambia (informe).** El test de ⌘/Ctrl+Espacio comprobaba ⌘Espacio en Mac; ahora comprueba ⇧Espacio en Mac y Ctrl+Espacio fuera.
- [ ] **Step 6: Suite, tsc y lint.**
- [ ] **Step 7: Commit.** `git commit -m "Toggle a row in the selection with Shift+Space on the Mac"`

---

### Task 12: Clic derecho en otra fila con el menú abierto

**Files:**
- Modify: `components/TrackContextMenu.tsx` (ref en la raíz `fixed inset-0`; `onContextMenu` del telón, ~470-473; limpieza del efecto de foco, ~393-397)
- Modify: `components/TrackList.tsx` (`onContextMenu` de la fila, 808-814; `{menu && renderMenu(...)}`, 1833)
- Test: `components/TrackList.test.tsx`

**Interfaces:**
- Consumes: el `track-menu-backdrop` de la Tarea 1 (sin cambios de nombre).

- [ ] **Step 1: Tests en rojo.**

```tsx
describe('TrackList menu on another row', () => {
  afterEach(() => { Reflect.deleteProperty(document, 'elementsFromPoint') })
  it('opens the menu on the row right-clicked while another menu is open', () => {
    const { onSelect, onCopyPath } = renderList([track({ id: 'a' }), track({ id: 'b' })])
    const rows = screen.getAllByTestId('track-row')
    fireEvent.contextMenu(rows[0], { clientX: 5, clientY: 5 })
    const backdrop = screen.getByTestId('track-menu-backdrop')
    document.elementsFromPoint = vi.fn(() => [backdrop, rows[1]])
    fireEvent.contextMenu(backdrop, { clientX: 5, clientY: 60 })
    expect(screen.getAllByTestId('track-menu')).toHaveLength(1)
    expect(onSelect).toHaveBeenLastCalledWith('b', {})
    fireEvent.click(screen.getByTestId('track-menu-copy'))
    expect(onCopyPath).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }))
  })
  it('hands the focus back to the new row when that menu closes', () => {   // Review Focus 4
    /* mismo arranque; fireEvent.keyDown(getByTestId('track-menu'), { key: 'Escape' }); expect(rows[1]).toHaveFocus() */
  })
})
```

(Si `renderList` no devuelve `onCopyPath`, añadirlo a lo que devuelve.)

- [ ] **Step 2: Ver rojo.** Run: `npx vitest run src/renderer/src/components/TrackList.test.tsx -t "another row"` Expected: FAIL.
- [ ] **Step 3: Implementar.**
  - Telón: `const under = document.elementsFromPoint(e.clientX, e.clientY).find((el) => !rootRef.current?.contains(el))`; `onClose()`; si hay `under`, `under.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY }))`. Comentario del porqué (el telón tapa la fila y sin esto el gesto se perdía en cerrar).
  - Fila: en `onContextMenu`, `e.currentTarget.focus({ preventScroll: true })` antes de seleccionar y abrir.
  - Foco del menú al cerrarse: devolverlo al que lo abrió solo si el foco no está ya en otro sitio (`document.activeElement` es `body` o `null`), para no quitárselo a la fila nueva.
  - `TrackList`: `{menu && <Fragment key={`${menu.rowKey}@${menu.x},${menu.y}`}>{renderMenu(menu, closeMenu)}</Fragment>}`, para que el menú nuevo monte de cero (posición, submenú cerrado, foco en su primera entrada).
- [ ] **Step 4: Verde.** Mismo comando más `npx vitest run src/renderer/src/components/TrackContextMenu.test.tsx` (el test «returns focus to the element that opened it when it closes» sigue en verde). Expected: PASS.
- [ ] **Step 5: Suite, tsc y lint.**
- [ ] **Step 6: Commit.** `git commit -m "Reopen the row menu on the row right-clicked while one is open"`

---

## Autorrevisión

- **Cobertura:** decisión 1 → T1; 2 → T2; 3 → T3; 4 → T4; 5 → T5; 6 → T6; 7 → T7; 8 → T8; 9 → T9; 10 → T10; 11 → T11; 12 → T12.
- **Tipos:** `orderKeysOf`, `stepBefore`, `moveRows`, `initialSortDir`, `rowTextCut`, `showIf`, `onPlay`/`convertLabel`/`canConvert`/`onConvert` se usan con el mismo nombre y firma en todas las tareas.
- **Review Focus:** cada punto tiene su test en T1, T10, T7, T12 y T3.
