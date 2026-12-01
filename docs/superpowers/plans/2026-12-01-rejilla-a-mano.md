# Rejilla a mano Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ajustar la rejilla del editor de cues con botones que repiten, arrastrando, con imán al golpe, lupa y doble clic, sin que la onda parpadee.

**Architecture:** La lógica pura (ritmo de repetición, imán, muelle, desvío pendiente) va en `lib/gridDrag.ts`. `CueWaveDetail` detecta el gesto y dibuja etiqueta y lupa. `CuesSection` convierte el gesto en `set-grid` agrupado en un solo paso de deshacer. La auditoría mide una rejilla «asentada» para no lanzarse en cada paso.

**Tech Stack:** Electron, React 19, TypeScript, Tailwind v4, TanStack Query, Vitest, Biome.

**Spec:** `docs/superpowers/specs/2026-12-01-rejilla-a-mano-design.md`. Boceto: https://claude.ai/artifact/XC4NKKvGhKfcmepKfYiYJd

## Global Constraints

- Todo se trabaja en el worktree `/Users/vicent/code/surco-rejilla-a-mano`, rama `rejilla-a-mano`. Las rutas de abajo cuelgan de `apps/desktop/`.
- TDD estricto. Ver el test fallar antes de implementar. Selectores por `data-testid`, nunca clases CSS.
- Suite entera con `npm test` desde `apps/desktop` (nunca filtrar por ruta desde la raíz) y mirar el código de salida. Tras `npm ci`, ejecutar antes `node -e "require('electron')"`.
- Tipos con los tres: `npx tsc -p tsconfig.web.json --noEmit`, `npx tsc -p tsconfig.node.json --noEmit`, `npx tsc -p tsconfig.scenarios.json --noEmit`. Lint con `npm run lint`.
- Comentarios solo para explicar un porqué (norma del CLAUDE.md de Surco). Nada de comentarios que repiten el código.
- Si hay que invertir o borrar una aserción existente, parar y decir qué deja de hacer la app antes del commit.
- Ningún control cambia de ancho por un estado. Estados como icono o color con `aria-label`, sin texto nuevo visible salvo la etiqueta de ms del arrastre.
- Textos en los 8 idiomas (`en, es, ca, de, fr, it, ja, pt-BR`), con tuteo, sin guion largo ni dos puntos. Usar en cada idioma la misma palabra para «rejilla» que ya usa `editor.cues.grid.*`.
- No subir namespaces de caché ni forzar reanálisis. Los ajustes nuevos son opcionales con valor por defecto.
- Un commit por tarea, título descriptivo en inglés, sin cuerpo ni prefijos, sin `--no-verify`.
- Valores del diseño: repetición 380 ms, luego 70 ms, luego 32 ms a partir de 1800 ms. ⇧ = 1 ms. Margen de agarre 6 px. Imán 7 px. ⇧ en arrastre = sin imán y ×0,25. Lupa ±45 ms. Muelle sin rebote, respuesta 0,3 s. La línea del tiempo 1 siempre en `var(--color-danger)`.

## Review Focus

- Arrastrar la onda sin ⌥ ni modo, empezando cerca de una línea por accidente. Debe poderse mover el cabezal con normalidad lejos de los 6 px, y un clic sin movimiento sobre una línea no cambia la rejilla ni crea paso de deshacer.
- Rejilla con varias zonas de tempo. El arrastre mueve solo la zona de la línea agarrada.
- Sin `gridFit` o sin onda fina. No hay imán ni lupa y nada falla.
- Soltar el ratón fuera de la ventana, o perder el foco a mitad de arrastre o de repetición. El gesto termina y la repetición para.
- Modo «colocar cue» activo (`onPlace`). El doble clic no salta la rejilla y un clic sigue colocando el cue.

---

### Task 1: La onda fina no se suelta y la auditoría mide la rejilla asentada

**Files:**
- Modify: `src/renderer/src/hooks/useTrackCues.ts` (`useCueWaveFine`)
- Create: `src/renderer/src/lib/gridDrag.ts`, `src/renderer/src/lib/gridDrag.test.ts`
- Create: `src/renderer/src/hooks/useSettled.ts`, `src/renderer/src/hooks/useSettled.test.ts`
- Modify: `src/renderer/src/components/CuesSection.tsx` (~líneas 633-690 y donde se pinta `CueGridStrip`), `src/renderer/src/components/CueGridStrip.tsx`
- Test: `src/renderer/src/components/CuesSection.maximized.test.tsx`, `src/renderer/src/components/CueGridStrip.test.tsx`

**Interfaces:**
- Produces: `useSettled<T>(value: T, delayMs: number): T` devuelve el último valor que lleva `delayMs` sin cambiar (el primero, de inmediato).
- Produces: `pendingShiftMs(settled: EditableGrid | null, live: EditableGrid | null): number` devuelve `live.anchorMs - settled.anchorMs` si ninguna tiene `zones` y el `bpm` coincide, y `0` en cualquier otro caso.
- Produces: prop opcional `shiftMs?: number` en `CueGridStrip`, sumada al desvío mostrado.

- [ ] **Step 1: Reproducir.** En `CuesSection.maximized.test.tsx`, test «keeps the fine wave drawn while a grid step is being measured»: con la onda fina ya cargada y la auditoría resuelta, pulsar `cues-grid-right` con la consulta de auditoría pendiente y afirmar que la fuente del detalle sigue siendo la fina (misma comprobación que usen los tests vecinos para saber qué onda se pinta). Ver que falla.
- [ ] **Step 2: `useCueWaveFine`.** Con `enabled` en falso, devolver el dato ya cacheado si existe y `null` solo si no hay dato. Ver el test pasar.
- [ ] **Step 3: Tests de `useSettled` y `pendingShiftMs`.**

```ts
expect(pendingShiftMs({ bpm: 141, anchorMs: 100 }, { bpm: 141, anchorMs: 115 })).toBe(15)
expect(pendingShiftMs({ bpm: 141, anchorMs: 100 }, { bpm: 141.01, anchorMs: 115 })).toBe(0)
expect(pendingShiftMs({ bpm: 141, anchorMs: 100, zones: [] }, { bpm: 141, anchorMs: 115 })).toBe(0)
expect(pendingShiftMs(null, { bpm: 141, anchorMs: 115 })).toBe(0)
```

`useSettled` con timers falsos: tres cambios en 100 ms dan el valor viejo, y a los 250 ms del último, el nuevo.

- [ ] **Step 4: Implementar ambos.**
- [ ] **Step 5: Auditoría asentada.** En `CuesSection`, `useGridAudit` y `gridAuditQuery` reciben los beats de `useSettled(ctx.beats, 250)`. `CueGridStrip` recibe `shiftMs` con `pendingShiftMs` entre la rejilla asentada y `state.grid`. Antes de fijar el signo, leer `auditNear` en `src/shared/gridAudit.ts` y escribir en `CueGridStrip.test.tsx` «shows the offsets moved by a shift still being measured» con un audit conocido: mover la rejilla +5 ms debe mostrar el mismo número que daría la auditoría real tras ese desplazamiento.
- [ ] **Step 6: Test de integración.** En `CuesSection.maximized.test.tsx`, «measures the grid once after a burst of steps»: cinco clics seguidos en `cues-grid-right` con timers falsos llaman a `window.api.cues.gridAudit` una sola vez más.
- [ ] **Step 7: Suite, tipos, lint. Commit** `Keep the fine wave and measure the grid once it settles, so stepping it does not flicker`

### Task 2: Un gesto de rejilla es un solo paso de deshacer

**Files:**
- Modify: `src/renderer/src/lib/cueDraft.ts`
- Test: `src/renderer/src/lib/cueDraft.test.ts`

**Interfaces:**
- Produces: `{ type: 'set-grid'; grid: EditableGrid; gesture?: number }`. `CueDraft` gana `gridGesture?: number`. Un `set-grid` cuyo `gesture` coincide con `state.gridGesture` cambia rejilla y cues sin añadir a `past`. Cualquier otra acción que cambie el estado deja `gridGesture` sin definir.

- [ ] **Step 1: Tests que fallan.** «one grid gesture is one step back»: tres `set-grid` con `gesture: 1` y un `undo` vuelven a la rejilla y cues iniciales. «a new gesture is its own step»: `gesture: 1`, `gesture: 2`, un `undo` deja la rejilla del gesto 1. «an edit between two steps of the same id splits them»: `set-grid` gesto 1, `add-call`, `set-grid` gesto 1, dos `undo` no llegan al inicio. «set-grid without gesture keeps stepping one by one» (comportamiento de hoy).
- [ ] **Step 2: Implementar** en la rama `fit-grid`/`set-grid` del reductor y en el punto común donde se limpia `gridGesture`. Los cues se llevan desde la rejilla anterior como hoy.
- [ ] **Step 3: Suite, tipos, lint. Commit** `Group the grid steps of one gesture into one undo`

### Task 3: Botones de mover que repiten

**Files:**
- Modify: `src/renderer/src/lib/gridDrag.ts`, `gridDrag.test.ts`
- Create: `src/renderer/src/hooks/useHoldRepeat.ts`, `useHoldRepeat.test.tsx`
- Modify: `src/renderer/src/components/CueGridControls.tsx`, `CueGridControls.test.tsx`, `src/renderer/src/components/CuesSection.tsx` (`setGrid`, rama `grid-shift` de `run`)

**Interfaces:**
- Consumes: `gesture` de Task 2.
- Produces: `repeatDelayMs(heldMs: number): number` → `380` si `heldMs < 50`, `70` si `< 1800`, `32` después.
- Produces: `useHoldRepeat(step: (shiftKey: boolean) => void): { onMouseDown, onMouseUp, onMouseLeave, onClick }`. Da un paso al bajar el botón izquierdo y repite según `repeatDelayMs`. Para al soltar, al salir, y con `blur` de la ventana. `onClick` solo actúa con `e.detail === 0` (teclado).
- Produces: `onChange: (grid: EditableGrid, gesture?: number) => void` en `CueGridControls`. `setGrid(next, gesture?)` en `CuesSection`.

- [ ] **Step 1: Tests.** `repeatDelayMs(0) → 380`, `(400) → 70`, `(1800) → 32`. Hook con timers falsos: bajar da 1 paso, a 379 ms sigue en 1, a 380 ms 2, a 450 ms 3, soltar y avanzar 1 s no suma. `blur` de ventana para. En `CueGridControls.test.tsx`: «holding the button keeps moving the grid» afirma varias llamadas a `onChange`, todas con el mismo `gesture`, y que una segunda pulsación usa otro. «⇧ steps by 1 ms». «Enter on the button steps once».
- [ ] **Step 2: Implementar.** El paso lee la rejilla más reciente por ref, porque la prop cambia entre pasos. El id de gesto es un contador que sube en cada `mousedown`. Quitar `onClick={shift(±1)}`.
- [ ] **Step 3: Teclado.** En `run`, `grid-shift` reutiliza el id de gesto si el anterior `grid-shift` fue hace menos de 600 ms. Test en `CuesSection.maximized.test.tsx`: mantener ⌥→ (varios `keydown`) y un ⌘Z vuelve al inicio.
- [ ] **Step 4: Suite, tipos, lint. Commit** `Repeat the grid step while its button is held, as one undo`

### Task 4: La línea del tiempo 1 en rojo

**Files:**
- Modify: `src/renderer/src/components/CueWaveDetail.tsx` (spans `cue-detail-bar`)
- Test: `src/renderer/src/components/CueWaveDetail.test.tsx`

- [ ] **Step 1: Test** «draws the first beat of each bar in red»: cada `cue-detail-bar` tiene `data-first="true"` y `style.backgroundColor` `var(--color-danger)`. Si algún test existente afirma el color anterior, aplicar la regla de avisar antes del commit.
- [ ] **Step 2: Implementar.** Conservar `BAR_LINE_OPACITY` salvo que el rojo no se lea sobre la onda en claro y oscuro. Comprobarlo en la app en la Task 9.
- [ ] **Step 3: Suite, tipos, lint. Commit** `Draw the first beat of each bar in red in the cue editor`

### Task 5: Arrastrar la rejilla

**Files:**
- Modify: `src/renderer/src/lib/gridDrag.ts`, `gridDrag.test.ts`
- Modify: `src/renderer/src/components/CueWaveDetail.tsx`, `CueWaveDetail.test.tsx`
- Modify: `src/renderer/src/components/CueGridControls.tsx`, `CueGridControls.test.tsx`
- Modify: `src/renderer/src/components/CuesSection.tsx`, `CuesSection.maximized.test.tsx`
- Modify: `src/renderer/src/i18n/locales/*.json` (8)

**Interfaces:**
- Produces en `gridDrag.ts`: `lineWithin(lines: number[], ms: number, reachMs: number): number | null` (la línea más cercana si está a `reachMs` o menos).
- Produces prop de `CueWaveDetail`:

```ts
gridDrag?: {
  armed: boolean
  onMove: (lineMs: number, deltaMs: number) => void  // deltaMs desde el inicio del gesto
  onEnd: (cancelled: boolean) => void
}
```

- Produces props de `CueGridControls`: `dragArmed: boolean`, `onDragArmed: (armed: boolean) => void`. Botón `data-testid="cues-grid-drag"` con `aria-pressed`, en el grupo `cues-grid-move`, mismo estilo `ICON` y fondo de acento cuando está activo.
- Claves i18n: `editor.cues.grid.drag`. en «Drag the grid», es «Arrastrar la rejilla», ca «Arrossega la graella», de «Raster ziehen», fr «Faire glisser la grille», it «Trascina la griglia», ja «グリッドをドラッグ», pt-BR «Arrastar a grade». Ajustar la palabra de rejilla a la que ya use cada idioma.

- [ ] **Step 1: Tests de `lineWithin`.** Dentro del margen devuelve la línea, fuera `null`, lista vacía `null`.
- [ ] **Step 2: Tests de `CueWaveDetail`.** Con `gridDrag` y un stage de ancho conocido:
  - «⌥ drag moves the grid by what the mouse moved»: `mousedown` con `altKey`, `mousemove` de N px llama `onMove(lineMs, N px en ms)` y no llama `onScrub`.
  - «armed, a plain drag moves the grid».
  - «grabbing a line moves the grid without a mode»: `mousedown` a 4 px de una línea. A 10 px, el arrastre llama `onScrub` como hoy.
  - «a click on a line that does not move changes nothing»: sin superar `DRAG_PX`, ni `onMove` ni `onEnd`.
  - «Escape cancels the drag»: `onEnd(true)`. Soltar normal: `onEnd(false)`. `blur` de ventana: `onEnd(false)`.
  - «shows how far the grid has moved»: `cue-detail-grid-delta` con el texto con signo y `ms`, usando el formateador de ms con signo que ya usa `CueGridStrip`.
  - «keeps the first beat red while dragging»: la línea agarrada lleva `data-grabbed="true"` y las `cue-detail-bar` siguen en `var(--color-danger)`.
  - Sin `gridDrag` nada de lo anterior ocurre (rejilla no editable).
- [ ] **Step 3: Implementar en `CueWaveDetail`.** Mismo patrón de `mousedown` en el stage más `mousemove`/`mouseup`/`blur`/`keydown` en `window` que usa `markDrag`. La línea agarrada es la del grid más cercana al punto de `mousedown`. Durante el arrastre las líneas de pulso y la etiqueta usan el acento. Cursor `ew-resize` con ⌥, con `armed`, o a 6 px de una línea (el ms del margen sale de `span` y el ancho del stage). La etiqueta va en `position: absolute` junto al ratón, con `pointer-events: none`.
- [ ] **Step 4: Cablear en `CuesSection`.** Solo con `maximized && gridOff === null && state.grid`. Al primer `onMove` guardar la rejilla de inicio y un id de gesto nuevo. Cada `onMove` hace `setGrid(editAt(inicio, lineMs, (zone) => shiftGrid(zone, deltaMs)) ?? inicio, gesto)`. `onEnd(true)` despacha `undo` si hubo algún `onMove`. Estado `dragArmed` local, apagado con Esc y al cerrar el editor.
- [ ] **Step 5: Tests de integración** en `CuesSection.maximized.test.tsx`: «a whole drag is one step back» (varios `mousemove`, un ⌘Z), «drags only the tempo zone of the grabbed line» con rejilla de dos zonas, y «the drag button arms and Escape disarms it».
- [ ] **Step 6: Botón e i18n.** Test en `CueGridControls.test.tsx` y el test que ya compruebe que los 8 idiomas tienen las mismas claves.
- [ ] **Step 7: Suite, tipos, lint. Commit** `Drag the grid on the wave, with ⌥, a mode button or by grabbing a line`

### Task 6: Imán al golpe

**Files:**
- Modify: `src/renderer/src/lib/gridDrag.ts`, `gridDrag.test.ts`
- Modify: `src/renderer/src/components/CueWaveDetail.tsx`, `CueWaveDetail.test.tsx`, `CueGridControls.tsx`, `CueGridControls.test.tsx`, `CuesSection.tsx`
- Modify: `src/shared/types.ts`, `src/main/settings.ts`, `src/main/settings.test.ts`, locales (8)

**Interfaces:**
- Produces: `magnetDelta(input: { lineMs: number; rawDeltaMs: number; kickNear: (ms: number) => number | null; reachMs: number }): { deltaMs: number; snapped: boolean }`. Si el golpe más cercano a `lineMs + rawDeltaMs` está a `reachMs` o menos, `deltaMs` deja la línea exactamente en el golpe.
- Produces en `gridDrag` de `CueWaveDetail`: `kickNear?: (ms: number) => number | null` (sin él no hay imán).
- Produces: ajuste `cueGridMagnet: boolean`, por defecto `true`, con el mismo patrón que `cueLettersByTime` en `settings.ts`.
- Produces props de `CueGridControls`: `magnet: boolean`, `onMagnet: (on: boolean) => void`, `magnetReason: string | null` (no nulo = deshabilitado y atenuado, nunca oculto). Botón `data-testid="cues-grid-magnet"`.
- Clave `editor.cues.grid.magnet`. en «Snap to the kick», es «Imán al golpe», ca «Imant al cop», de «Am Kick einrasten», fr «Aimanter sur le kick», it «Calamita sul colpo», ja «キックにスナップ», pt-BR «Ímã na batida».

- [ ] **Step 1: Tests de `magnetDelta`.** Golpe en 1000, línea en 960, `reachMs` 20: `rawDeltaMs` 25 → `{ deltaMs: 40, snapped: true }`. `rawDeltaMs` 10 → `{ deltaMs: 10, snapped: false }`. `kickNear` que devuelve `null` → sin cambio.
- [ ] **Step 2: Tests de `CueWaveDetail`.** «the grabbed line sticks to a kick within 7 px» (el `onMove` lleva el delta clavado y la etiqueta tiene `data-snapped="true"`). «⇧ lets go of the magnet and moves four times finer»: con ⇧, 40 px de ratón cuentan como 10 px y no se clava. El delta fino se acumula por tramo, de modo que pulsar o soltar ⇧ a mitad de arrastre no da un salto.
- [ ] **Step 3: Implementar.** El alcance en ms es `7 px` convertido con `span` y el ancho del stage. Con imán clavado, líneas de pulso y etiqueta en `var(--color-good)`. La de tiempo 1 sigue roja.
- [ ] **Step 4: Ajuste.** Tests en `settings.test.ts` como los de `cueLettersByTime` (por defecto `true`, se guarda, valor inválido cae al defecto).
- [ ] **Step 5: Cablear.** En `CuesSection`, `kickNear = gridFit ? (ms) => detectedBeatNear(gridFit, ms, programBeats) : undefined`, pasado solo si `settings.cueGridMagnet`. Botón con `magnetReason` cuando no hay `gridFit`, reutilizando un texto existente de «sin medir» si lo hay.
- [ ] **Step 6: Suite, tipos, lint. Commit** `Snap the dragged grid line to the kick it comes near`

### Task 7: Lupa

**Files:**
- Create: `src/renderer/src/components/CueGridLoupe.tsx`, `CueGridLoupe.test.tsx`
- Modify: `src/renderer/src/components/CueWaveDetail.tsx`, `CueWaveDetail.test.tsx`

**Interfaces:**
- Produces: `CueGridLoupe({ source, centreMs, lineMs, tone }: { source: DetailSource; centreMs: number; lineMs: number; tone: 'bar' | 'snapped' | 'beat' })`. Caja de 168 × 104 px, `data-testid="cue-grid-loupe"`, pinta `centreMs ± 45 ms` con `waveColumns` y `paintWave` de `lib/cueDetail`, y la línea en su sitio con `data-tone`.

- [ ] **Step 1: Tests.** En `CueWaveDetail.test.tsx`: «shows the attack magnified while the grid is dragged» (aparece al superar `DRAG_PX`, desaparece al soltar), «no loupe without a fine wave» (fuente `words` u overview), y `centreMs` es el golpe de `kickNear` o, sin él, la propia línea. En `CueGridLoupe.test.tsx`: la línea queda a `(lineMs - (centreMs - 45)) / 90` del ancho y `data-tone="bar"` cuando es tiempo 1.
- [ ] **Step 2: Implementar.** Posición absoluta sobre la línea agarrada, dentro del stage y sin salirse de sus bordes, `pointer-events: none`. Entrada con opacidad y escala desde abajo en 120 ms, sin animación con `prefers-reduced-motion`. Colores de la onda leídos igual que en `CueWaveDetail`.
- [ ] **Step 3: Suite, tipos, lint. Commit** `Show the kick magnified while the grid is dragged`

### Task 8: Doble clic en un golpe

**Files:**
- Modify: `src/renderer/src/lib/gridDrag.ts`, `gridDrag.test.ts`
- Modify: `src/renderer/src/components/CueWaveDetail.tsx`, `CueWaveDetail.test.tsx`, `CuesSection.tsx`, `CuesSection.maximized.test.tsx`

**Interfaces:**
- Produces: `springStep(s: { x: number; v: number }, target: number, dtS: number, responseS = 0.3): { x: number; v: number }`, críticamente amortiguado (`ω = 2π / responseS`, `a = -ω²(x - target) - 2ωv`).
- Produces en `gridDrag` de `CueWaveDetail`: `onJump?: (lineMs: number, deltaMs: number) => void`.

- [ ] **Step 1: Tests.** `springStep` converge a `target` sin pasarse (200 pasos de 1/60 s desde 0 hacia 40 nunca superan 40 y acaban a menos de 0,05). En `CueWaveDetail`: «double click on a kick sends its nearest line there» (`onJump(línea, golpe - línea)`), «no jump while placing a cue» (`onPlace` definido), «no jump without detected kicks».
- [ ] **Step 2: Implementar.** En `CuesSection`, `onJump` anima con `requestAnimationFrame` y `springStep`, emitiendo `setGrid` con un mismo id de gesto, y termina exacto en el destino. Cualquier `mousedown` en la onda, paso de botón o tecla de rejilla corta la animación donde esté. Con `matchMedia('(prefers-reduced-motion: reduce)')` salta de una vez. Test de integración: «the jump is one step back».
- [ ] **Step 3: Suite, tipos, lint. Commit** `Send the nearest grid line to a kick on double click`

### Task 9: Puertas finales

- [ ] `npm test` en `apps/desktop` con código de salida 0 y sin tests saltados. `npm run lint` de escritorio y de web, `tsc --build` y build de la web, como pide la CI.
- [ ] Quitar cualquier código que haya quedado sin uso.
- [ ] Probar en la app empaquetada con ratón real, en Escritorio 2 y sin activar la ventana, con Traktor de prueba o una copia de `master.db`: mantener un botón, arrastrar con ⌥, con el modo y agarrando una línea, imán, ⇧ fino, lupa, doble clic, ⌘Z de cada gesto, mover la onda sin querer agarrar líneas, rojo del tiempo 1 en claro y oscuro, y que la onda no parpadea. Medir que ningún paso bloquea más de 100 ms.
- [ ] Revisar la UI con `/apple-design` y medir los controles nuevos en los 5 idiomas más largos al ancho real.
- [ ] `/code-review` sobre la rama antes del merge a main local. Sin push.
