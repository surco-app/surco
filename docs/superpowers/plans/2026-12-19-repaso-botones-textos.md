# Repaso de botones y textos Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aplicar las 6 decisiones y los 4 arreglos del repaso apple-design del 19/12 sin quitar funcionalidad.

**Architecture:** Diez cambios pequeños e independientes en el renderer (React 19 + Tailwind v4 + i18next). Cada tarea es un commit con su test en rojo primero.

**Tech Stack:** Electron, React 19, TypeScript, Tailwind v4, i18next, Vitest + Testing Library.

**Spec:** informe https://claude.ai/artifact/6H93YQrLW11WJXRqPoyeu8 y memoria `repaso-botones-textos-19-12`. Decididas por Vicent: todas las opciones recomendadas.

## Global Constraints

- Worktree `/Users/vicent/code/surco-repaso-botones`, rama `repaso-botones`. Nunca tocar el árbol de `/Users/vicent/code/surco`.
- Tests desde `apps/desktop`: `npx vitest run <ruta>`. Toda suite entera, build o app de prueba va con `lockf /tmp/surco-heavy.lock` y nunca dos a la vez.
- Selectores de test: `data-testid` siempre. Nunca clases CSS.
- Comentarios solo para explicar por qué (norma del proyecto). Ninguno que repita el código.
- Textos nuevos o cambiados en los 8 catálogos: en, es, de, fr, pt-BR, ca, it, ja (`apps/desktop/src/renderer/src/i18n/locales/*.json`). Tuteo en todos. Sin guion largo ni dos puntos de explicación.
- Nada cambia de tamaño. Si un elemento cambia de aspecto, conserva su alto y ancho.
- Deshabilitado = `opacity-40`.
- Código que el cambio deja sin uso se borra en el mismo commit (props, claves i18n, funciones, tests de lo borrado).
- Si un test existente se invierte o se borra, anotarlo en el informe de la tarea con qué deja de hacer la app.
- Commit: título descriptivo en inglés, sin cuerpo, sin prefijos, `git add` de rutas exactas (nunca `-a`).
- `npx biome check <ficheros>` limpio y `npx tsc --noEmit -p tsconfig.web.json` limpio antes de cada commit.

## Review Focus

- Tema claro y modo compacto: los cambios visuales (Set up, botón atenuado, Copias) deben leerse igual en ambos temas y en compacto.
- Ventana estrecha (1080 × 620): Copias en una fila no debe partir el nombre del programa ni el enlace del pie.
- Windows: «Get Info» es un nombre de Mac; en Windows el menú dice «Properties».
- Lector de pantalla: el botón atenuado sigue anunciando qué falta (aria-label o aria-describedby), y el progreso que se quita no era el único anuncio de nada.
- Exportación a USB y revisión de Music siguen con su línea de progreso, que no tiene otro indicador.

---

### Task 1: Barra superior con tres iconos

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/Toolbar.tsx` (botones `open-stats` y `open-feedback`, props `onStats`, `onFeedback`)
- Modify: `apps/desktop/src/renderer/src/App.tsx` (props que se pasan a `<Toolbar>`; `onOpenStats` solo si queda sin uso)
- Test: `apps/desktop/src/renderer/src/components/Toolbar.test.tsx`, `apps/desktop/src/renderer/src/App.test.tsx:20818`

Stats sigue en Ajustes › Stats, en ⌘K (`commands.stats`) y en el menú Ver (`main/appMenu.ts`). Send feedback sigue en el menú de la app, en ⌘K y en Ayuda (`help-write-me` en `HelpModal`).

- [ ] **Step 1: Test en rojo** en `Toolbar.test.tsx`: `it('keeps three app icons, since Stats lives in Settings and feedback in Help')` que renderiza el Toolbar y comprueba que `open-activity`, `open-settings` y `open-help` existen y que `queryByTestId('open-stats')` y `queryByTestId('open-feedback')` son null. Borra los tests de las líneas ~384 y ~401 que pulsaban esos botones. Cambia `App.test.tsx:20818` para abrir Stats por el camino que queda (⌘K o el atajo `stats` del keymap) y que su aserción siga igual.
- [ ] **Step 2:** `npx vitest run src/renderer/src/components/Toolbar.test.tsx` falla porque `open-stats` existe.
- [ ] **Step 3:** quita los dos botones y las props `onStats` y `onFeedback` del Toolbar y de App. El espaciador `w-2` y su comentario se quedan antes de Activity.
- [ ] **Step 4:** pasan `Toolbar.test.tsx` y el test de Stats de `App.test.tsx`.
- [ ] **Step 5:** commit `Leave Activity, Settings and Help as the only app icons in the toolbar`.

### Task 2: Un solo indicador de progreso

**Files:**
- Modify: `apps/desktop/src/renderer/src/App.tsx:7375-7386` (`progress = topBarProgress(...)`) y `:7446`
- Modify: `apps/desktop/src/renderer/src/lib/progress.ts` (`topBarProgress`, solo si cambia su firma o queda sin uso)
- Test: `apps/desktop/src/renderer/src/lib/progress.test.ts`, `apps/desktop/src/renderer/src/App.test.tsx` (tests con `top-progress`)

Regla: la línea `TopProgressBar` no se pinta mientras la pastilla del Toolbar muestra una tarea (`sweepTasks(...)` no vacío) ni mientras el botón principal cuenta un lote (`batchProgress`). Se sigue pintando para la exportación a USB (`UsbTopProgress`), para la revisión de Music (`MusicReviewTopProgress`) y para la lectura de ficheros sin total todavía (`anyLoadingMeta` sin tarea de importar en la pastilla).

- [ ] **Step 1: Tests en rojo.** En `App.test.tsx`, junto a los tests existentes de `top-progress`: `it('shows a sweep once, in the toolbar pill, without the line repeating it')` que arranca un análisis (como ya hacen los tests de la pastilla) y comprueba que la pastilla está y `queryByTestId('top-progress')` es null. Mantén o añade uno que compruebe que `top-progress` sigue con una exportación USB en marcha. Los tests que esperaban la línea durante un análisis o un lote se invierten (anotarlo).
- [ ] **Step 2:** fallan porque la línea aparece.
- [ ] **Step 3:** deja de pasar las tareas de la pastilla y `batchProgress` a la línea. Si `topBarProgress` se queda con un solo caso, simplifícalo o bórralo con sus tests.
- [ ] **Step 4:** pasan `progress.test.ts` y los tests de `top-progress` de `App.test.tsx`.
- [ ] **Step 5:** commit `Show background progress once, in the toolbar pill`.

### Task 3: El botón principal siempre dice su verbo

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/ExportButton.tsx:285-295, 480-540` (`shownBlocked`, `lastBlocked`, `faceBlocked`)
- Test: `apps/desktop/src/renderer/src/components/ExportButton.test.tsx`, `apps/desktop/src/renderer/src/components/Editor.test.tsx:3214`

Cuando falta un campo obligatorio (`softBlocked && blockedLabel`), la cara del botón muestra el verbo de siempre (`label`) al 40 % (`opacity-40`) en vez de «● Missing Artist». El texto `blockedLabel` pasa a su Tooltip y sigue en el nombre accesible (`${blockedLabel} · ${label}`, como ya hace la línea ~490). Pulsarlo sigue llamando a `onBlockedPress` (foco al campo que falta) y el temblor se queda. Se borra la cara que rodaba (`lastBlocked` y su marcado) si queda sin uso. El punto ámbar del campo no se toca.

- [ ] **Step 1: Test en rojo** en `ExportButton.test.tsx`: `it('keeps the verb on its face while a field is missing, and names the field in its tooltip')` con `incomplete`, `softBlocked` y `blockedLabel="Missing Artist"`: el botón principal contiene el verbo (`tr('editor.convert')` o el que dé ese estado), no contiene «Missing Artist» como texto visible, su `aria-label` incluye «Missing Artist» y al pulsar se llama `onBlockedPress`. Ajusta `Editor.test.tsx:3214` y cualquier otro test que buscara el texto en la cara para que lo busque en el nombre accesible (anotarlo).
- [ ] **Step 2:** falla porque la cara dice «Missing Artist».
- [ ] **Step 3:** implementa. El botón conserva su ancho y alto.
- [ ] **Step 4:** pasan `ExportButton.test.tsx`, `ConvertFooter.test.tsx` y `Editor.test.tsx`.
- [ ] **Step 5:** commit `Keep the verb on the main button while a field is missing`.

### Task 4: Copias en una fila por programa

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/CopiesScreen.tsx` (`Fact`, `ProgramSection` 179-335, `MusicSection` 566-646, pie `copies-reveal` ~738)
- Modify: los 8 catálogos, bloque `copies`
- Test: `apps/desktop/src/renderer/src/components/CopiesScreen.test.tsx`

Cada programa es una fila: icono, nombre y debajo una sola línea tenue con el estado (`copies.state.*`, o el punto verde con `sr-only` cuando es `ok`), y si hay copias « · Last backup {when} · {count} saved» (`copies.savedCount_one/_other`, clave nueva, «{{count}} saved» en inglés). Sin etiquetas en mayúsculas (se borra `Fact` y `copies.facts.*` si quedan sin uso). Sin número cuando es 0. Los botones Show backups / Restore… y todo lo que se despliega no cambian. «Change in Settings» desaparece de cada programa (`copies-settings-${program}`) y aparece una sola vez en el pie, a la izquierda de Reveal in Finder, con `data-testid="copies-settings"` y `openSettings('programs')`. Music files sigue el mismo formato de fila.

- [ ] **Step 1: Tests en rojo** en `CopiesScreen.test.tsx`: `it('links to Settings once, from the footer, not from every program')` (un solo `copies-settings`, ningún `copies-settings-engine`); `it('says how many backups only when there are some')` (programa con 0 copias no muestra número; con 2 muestra «2 saved»); `it('shows no capitalised fact labels')` (no aparece el texto de `copies.facts.state` ni `copies.facts.kept`). Ajusta los tests que buscaban `copies-kept-*` o `copies-settings-*` (anotarlo).
- [ ] **Step 2:** fallan.
- [ ] **Step 3:** implementa con las clases del lenguaje plano (`--color-line` entre filas, sin cajas nuevas) y añade `savedCount` a los 8 catálogos.
- [ ] **Step 4:** pasan `CopiesScreen.test.tsx` y el test de catálogos (`i18n` parity, el que exista en `src/renderer/src/i18n/*.test.ts`).
- [ ] **Step 5:** commit `Show each program on one line in Backups and link to Settings once`.

### Task 5: El editor empieza en Metadata

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/Editor.tsx:2660-2668` (el `SectionGroupHeading` de `editor.groupMetadata` con `first`)
- Test: `apps/desktop/src/renderer/src/components/Editor.test.tsx`

Se quita el título de fase «File» del principio del editor. Los títulos Audio y Output de más abajo se quedan. Si `first` o `editor.groupMetadata` quedan sin uso, se borran (la línea ~3094 usa `groupMetadata` para otra cosa: comprobar antes de borrar la clave).

- [ ] **Step 1: Test en rojo**: `it('opens on the Metadata section with no File heading above it')`, `queryByTestId('editor-group-metadata')` null con una pista y los encabezados de Audio y Output siguen presentes. Invierte el test que esperaba `editor-group-metadata` (anotarlo).
- [ ] **Step 2:** falla.
- [ ] **Step 3:** implementa. Comprueba que la primera sección no pierde su margen superior.
- [ ] **Step 4:** pasa `Editor.test.tsx`.
- [ ] **Step 5:** commit `Open the editor on Metadata without a File heading above it`.

### Task 6: «Corrected» pasa a «Automatic»

**Files:**
- Modify: los 8 catálogos, `settings.bitDepths.corrected`, `settings.sampleRates.corrected` y los textos que lo citan entre comillas (`settings.bitDepthHint`, la pista de sample rate, `qualityBitsPaddedNote` y cualquier otra que nombre la opción)
- Modify: `apps/web/src/i18n/locales/*.json` donde la web nombre esa opción (no el changelog histórico)
- Test: `apps/desktop/src/renderer/src/components/settings/*.test.tsx` que nombre la opción

Solo cambia el nombre visible. El valor guardado (`corrected`) no cambia. Nombres: en «Automatic», es «Automático» (bit depth) y «Automática» (sample rate, frecuencia), y en los demás el equivalente de macOS concordando con su sustantivo.

- [ ] **Step 1: Test en rojo**: en el test de la pestaña Audio, `it('names the per-file choice Automatic, as macOS does')` comprobando que la opción de bit depth y la de sample rate tienen texto `i18n.t('settings.bitDepths.corrected')` y que en inglés es «Automatic».
- [ ] **Step 2:** falla.
- [ ] **Step 3:** cambia los catálogos de escritorio y web. `grep -rn "Corrected\|Corregid\|Korrigiert\|Corrigé\|Corretta\|Corregit"` en `src/renderer/src/i18n` y `apps/web/src/i18n/locales` no debe dejar ninguna mención a la opción.
- [ ] **Step 4:** pasan los tests de settings y de la web (`cd apps/web && npx vitest run` de los ficheros afectados).
- [ ] **Step 5:** commit `Call the per-file bit depth and sample rate choice Automatic`.

### Task 7: «Set up» como acción en texto

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/PlaylistsField.tsx:160-172` (botón `playlists-set-up`)
- Test: `apps/desktop/src/renderer/src/components/PlaylistsField.test.tsx`

El botón pierde el borde y el aspecto de campo y pasa a texto en acento (`text-[var(--color-accent)] hover:underline`, como `SETTINGS_ACTION` de `settings/SettingsPrimitives.tsx:24`), alineado a la izquierda y con el mismo alto `h-[34px] compact:h-[30px]`. Tooltip y destino no cambian.

- [ ] **Step 1: Test en rojo**: no se pueden comprobar clases. Comprueba lo que sí se ve en jsdom: `it('reads as an action, not as a value typed in a field')` que verifica que `playlists-set-up` no tiene `role` de combobox, tiene el texto `editor.playlists.setUp` y que al pulsarlo se llama `openSettings('programs', library)`; si eso ya pasa, el rojo se hace con la captura (Step 4) y se dice en el informe.
- [ ] **Step 2–3:** implementa.
- [ ] **Step 4:** pasa el test; recorte 3× en la app compilada en oscuro y claro.
- [ ] **Step 5:** commit `Show Set up in the editor as an accent action instead of a field`.

### Task 8: «Get Info» en el menú de la fila

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/TrackContextMenu.tsx:806-812`
- Modify: los 8 catálogos, `trackList.context.info` y nueva `trackList.context.infoWin`
- Test: `apps/desktop/src/renderer/src/components/TrackContextMenu.test.tsx`

En Mac la entrada dice el nombre del Finder (en «Get Info», es «Obtener información», de «Informationen», fr «Lire les informations», it «Ottieni informazioni», pt-BR «Obter Informações», ca «Obtenir informació», ja «情報を見る»). En Windows dice el del Explorador (en «Properties», es «Propiedades», de «Eigenschaften», fr «Propriétés», it «Proprietà», pt-BR «Propriedades», ca «Propietats», ja «プロパティ»), con `isWin` como ya hace `reveal`/`revealWin`.

- [ ] **Step 1: Tests en rojo**: `it('names the info entry as the Finder does on a Mac')` y `it('names it as Explorer does on Windows')`, siguiendo cómo el test existente simula Windows para `revealWin`.
- [ ] **Step 2:** fallan.
- [ ] **Step 3:** implementa.
- [ ] **Step 4:** pasan.
- [ ] **Step 5:** commit `Name the track info entry after Finder and Explorer`.

### Task 9: «Choose…» cuando no hay ruta

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/PathField.tsx:55-65`
- Modify: los 8 catálogos, clave nueva `common.choose` («Choose…»; es «Elegir…»; de «Auswählen…»; fr «Choisir…»; it «Scegli…»; pt-BR «Escolher…»; ca «Tria…»; ja «選択…»)
- Test: `apps/desktop/src/renderer/src/components/PathField.test.tsx` (crear si no existe)

Con `value` vacío el botón dice `common.choose`; con ruta sigue diciendo `common.change`. Afecta a todos los `PathField` (Traktor, VirtualDJ, carpeta de salida…), que es lo que se busca.

- [ ] **Step 1: Test en rojo**: `it('asks to choose when nothing is set yet, and to change once there is a path')` con `value=""` (botón `${testid}-change` dice «Choose…») y con una ruta (dice «Change»).
- [ ] **Step 2:** falla.
- [ ] **Step 3:** implementa.
- [ ] **Step 4:** pasan `PathField.test.tsx` y los tests de `settings/DestinationTab`.
- [ ] **Step 5:** commit `Say Choose on a path field that has nothing set yet`.

### Task 10: El contador sin selección dice el total

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/FilterBar.tsx:670-676` (el `span` con `‒/${total}`)
- Test: `apps/desktop/src/renderer/src/components/FilterBar.test.tsx`

Sin pista seleccionada el contador muestra solo el total (`formatCount(visibleCount)`), sin «‒/». Sigue a la derecha (`ml-auto`), así que nada a su lado se mueve al seleccionar.

- [ ] **Step 1: Test en rojo**: `it('shows just the total while no track is selected, not a placeholder that reads as a glitch')` con `selectedPosition={null}` y `visibleCount={297}`: el texto de `${counterTestId}-position` es «297». Invierte el test que esperaba «‒/297» (anotarlo).
- [ ] **Step 2:** falla.
- [ ] **Step 3:** implementa.
- [ ] **Step 4:** pasa.
- [ ] **Step 5:** commit `Show the list total alone when no track is selected`.

### Cierre (lo hace el controlador, no un implementador)

- [ ] Suite entera con `lockf /tmp/surco-heavy.lock caffeinate -dims npx vitest run` desde `apps/desktop`, código de salida 0.
- [ ] CI local: lint escritorio y web, `tsc --build`, build y tests de `apps/web`.
- [ ] Build y recorte 3× en la app compilada de: barra superior, pastilla sin línea, botón atenuado, Copias, editor sin File, Ajustes › Audio, Set up, menú de la fila, Choose…, contador. Oscuro y claro.
- [ ] `/code-review low`, arreglar lo que salga, merge local a main sin push.
