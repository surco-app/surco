# Cuadrar siempre compacto Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cuadrar se dibuja siempre en su forma compacta (icono del estado en su tono + la palabra Cuadrar), sin la caja de 192 px ni el estado en palabras.

**Architecture:** `GridFitControl` deja de leer `SLOT_ROOM`: la palabra se ve siempre y las palabras del estado nunca. Lo que solo existía para la caja (`SLOT_ROOM`, `DECK_LINE.wordsFolded/wordsInline`, la prop `told` de `GridReviewNotice`, `GridResultView.words` y las claves `editor.cues.grid.result.words`) se borra en el commit que lo deja sin uso.

**Tech Stack:** React 19 + TS + Tailwind v4 + Vitest + Testing Library (apps/desktop, Electron).

**Spec:** `docs/superpowers/specs/2026-12-18-cuadrar-compacto-design.md`

## Global Constraints

- Trabajo en el worktree `.claude/worktrees/cuadrar-compacto`, rama `cuadrar-compacto`.
- Comentarios: los de «por qué» se actualizan para que digan la verdad nueva; ninguno que repita el código (CLAUDE.md de Surco).
- Ningún control cambia de ancho entre estados (el compacto ya lo cumple: la palabra es fija).
- Descuadrada: relleno de acento con el icono `grid` (barras), como el compacto de hoy.
- Antes de cada commit que invierta o borre una aserción existente, decir a Vicent qué deja de hacer la app.
- Suites, builds y apps de prueba con `lockf /tmp/surco-heavy.lock`; vitest desde `apps/desktop`, nunca filtrando por ruta desde la raíz.
- Commit: título descriptivo en inglés, sin cuerpo, `git add` de rutas exactas.

## Review Focus

- Otro audio y programas cerrados (botón deshabilitado): el motivo ya no se escribe en el botón; el aviso de revisión debe mostrar siempre su línea y el tooltip la frase. Test en Task 1.
- Ratón encima de un veredicto: siguen volviendo las barras de la acción. Lo cubre el test existente de peek, que debe seguir pasando sin cambios de intención.
- Lector de pantalla: el anuncio de cada veredicto y la descripción (frase completa) no cambian. Tests existentes de announce y accessible description se mantienen.
- Editor plegado y pantalla completa dibujan el mismo botón: test de un solo `className` en todos los estados, en ambos modos, sin `w-[192px]`.
- Línea del deck a pantalla completa en japonés y alemán: con el compacto siempre, la línea nunca pasa de la ventana entre 1.080 y 1.600 px (room test reescrito en Task 1).

---

### Task 1: El botón siempre compacto

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/GridFitControl.tsx` (quitar `SLOT_ROOM`, `wordsFolded`/`wordsInline` de `DECK_LINE`, el `<span data-testid="${testid}-slot-words">`, `room.box`/`room.told`; actualizar los comentarios de cabecera)
- Modify: `apps/desktop/src/renderer/src/components/GridReviewNotice.tsx` (quitar la prop `told`, `saidBeside` y el import de `SLOT_ROOM`)
- Modify: `apps/desktop/src/renderer/src/components/CuesSection.tsx` (dejar de pasar `told`; los `@container` de `cues-header-room` y del aviso se quedan solo si algo dentro usa `@[`; si no, fuera con su comentario)
- Modify: `apps/desktop/src/renderer/src/components/CueGridControls.tsx:299-305` (comentario: Cuadrar ya no cede nada)
- Test: `GridFitControl.test.tsx`, `GridFitControl.room.test.ts`, `GridReviewNotice.test.tsx`, `flowPickerRoom.test.ts`, `CuesSection.gridFit.test.tsx`, `CuesSection.serato.test.tsx`, `CueGridControls.test.tsx` (todos en `components/`)

**Interfaces:**
- Produces: `export const DECK_LINE = { fineFold: 1362 }`; `GridReviewNotice` sin prop `told`; `GridFitControl` con las mismas props de hoy.
- Deja sin uso `GridResultView.words` (Task 2 lo borra).

- [ ] **Step 1: Cambiar los tests al comportamiento nuevo (rojo)**

En `GridFitControl.test.tsx`:
- `keeps the button in one box through every state, %s`: la caja no lleva `w-[192px]` (`expect(box).not.toMatch(/w-\[/)`).
- `tells %s inside the button…` pasa a `shows %s as the icon's tone beside the word Cuadrar…`: nombre accesible `Cuadrar`, descripción `view.sentence`, `fit-slot` con `data-kind` y `data-tone`, `fit-label` visible sin clases de ocultar (`not.toHaveClass('hidden')`, sin `min-[`), y `screen.queryByTestId('fit-slot-words')` es `null` en todos los estados.
- `asks to align a grid off the beats…`: `toHaveTextContent(/^Cuadrar$/)` y `fit-slot-icon` con `data-icon="grid"`.
- Measuring y otro audio: en vez de leer `fit-slot-words`, comprobar `fit-slot-icon` con `data-icon` `working` / `other` y el tono en `data-tone`.

En `GridReviewNotice.test.tsx`: los casos con `told` pasan a uno solo, `keeps the line and the pill visible in every width` (ni `@[734px]:hidden` ni `min-[1530px]:hidden` en `grid-review-line` ni en la pastilla de otro audio).

En `GridFitControl.room.test.ts`: `lineAt` usa siempre el compacto (`CUADRAR.padding + icon + gap + word`), `CUADRAR.box` fuera, `room()` solo con `fineIn`; se borra `writes those widths in the classes…`. Los otros dos tests se quedan.

En `flowPickerRoom.test.ts`: se borra `leaves Cuadrar’s words their line wherever the button shows them in %s` y lo que solo él usaba (`wordsLine`, `SLOT_ROOM`).

En `CuesSection.gridFit.test.tsx`, `CuesSection.serato.test.tsx`, `CueGridControls.test.tsx`: cada aserción sobre `fit-slot-words`, `w-[192px]` o clases de `SLOT_ROOM` pasa a leer el estado por `data-kind`/`data-icon` del slot o desaparece si solo comprobaba el ancho.

- [ ] **Step 2: Ver los tests en rojo**

Run (desde `apps/desktop`): `lockf /tmp/surco-heavy.lock npx vitest run src/renderer/src/components/GridFitControl src/renderer/src/components/GridReviewNotice src/renderer/src/components/flowPickerRoom`
Expected: FAIL en las aserciones de `fit-slot-words` nulo, sin `w-[` y en la línea siempre visible; el room test falla en compilación por `SLOT_ROOM` si aún se importa.

- [ ] **Step 3: Implementar**

`GridFitControl`: la etiqueta siempre visible (solo `opacity-40` si `disabled && !busy`), sin el span de palabras, sin `room`. `GridReviewNotice`: sin `told`/`saidBeside`. `CuesSection`: sin `told={…}`. Comentarios al día.

- [ ] **Step 4: Ver en verde**

Run el mismo comando del Step 2. Expected: PASS.
Run: `npx tsc -p tsconfig.web.json --noEmit` y `npx biome check src/renderer/src/components`. Expected: sin errores.

- [ ] **Step 5: Avisar y commit**

Decir a Vicent qué deja de hacer la app: el botón ya no escribe el estado («Already on», «Midiendo», «Otro audio», «18 ms») en ningún ancho, y el aviso de revisión ya no oculta su línea.

```bash
git add <rutas exactas de esta tarea>
git commit -m "Keep Cuadrar compact, telling its state by the icon alone"
```

### Task 2: Quitar las palabras del estado sin uso

**Files:**
- Modify: `apps/desktop/src/renderer/src/lib/gridResultView.ts` (quitar `words` del tipo y de cada rama, y el helper `words`)
- Modify: `apps/desktop/src/renderer/src/i18n/locales/{ca,de,en,es,fr,it,ja,pt-BR}.json` (quitar `editor.cues.grid.result.words`)
- Delete: `apps/desktop/src/renderer/src/i18n/gridResultWordsLength.test.ts`
- Test: `apps/desktop/src/renderer/src/lib/gridResultView.test.ts`

**Interfaces:**
- Consumes: Task 1 dejó `GridResultView.words` sin lectores (comprobar con `grep -rn "\.words" src/renderer/src | grep -i grid`).
- Produces: `GridResultView = { kind, tone, icon, sentence }`.

- [ ] **Step 1:** En `gridResultView.test.ts`, quitar las aserciones sobre `words` y añadir `it('carries no words, only the sentence', …)` que comprueba `'words' in view === false` para `idle`, `on` y `off`.
- [ ] **Step 2:** Run (desde `apps/desktop`): `lockf /tmp/surco-heavy.lock npx vitest run src/renderer/src/lib/gridResultView`. Expected: FAIL en el test nuevo.
- [ ] **Step 3:** Quitar `words` del tipo, las ramas y las claves en los 8 idiomas; borrar `gridResultWordsLength.test.ts`. `editor.cues.unsaved` se queda si algo más lo usa (grep).
- [ ] **Step 4:** Mismo comando + tests de i18n (`npx vitest run src/renderer/src/i18n`) + `tsc -p tsconfig.web.json --noEmit`. Expected: PASS, sin claves huérfanas en los tests de paridad de idiomas.
- [ ] **Step 5:** Avisar de que se borra el test de longitudes (ya no hay palabras que medir) y commit `Remove Cuadrar's state words now nothing shows them`.

### Task 3: Puerta

- [ ] Recortes 3× de la app compilada en en y de, editor plegado y pantalla completa, estados: reposo, descuadrada, midiendo, ya estaba, ya estaba con el ratón, otro audio (perfil temporal con `rekordboxDbPath` inexistente, app sin activar).
- [ ] Suite entera con `caffeinate -dims` y `lockf`, mirando el código de salida; lint escritorio y web; `tsc` de `tsconfig.web`, `.node` y `.scenarios`; tests y build de `apps/web`.
- [ ] `/code-review low`, arreglar lo que salga.
- [ ] Merge local a main sin push; revisar tras el merge que las líneas de `GridFitControl.tsx` quedaron como en la rama.
