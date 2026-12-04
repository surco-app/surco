# Ocultar «Para revisar» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un ajuste `toReviewShown` que oculta la fila «Para revisar» de la barra lateral. Se cambia desde Ajustes › Cues, con un ⓘ que explica para qué sirve la lista, y desde el clic derecho sobre la fila.

**Architecture:** Es un ajuste sincronizado más, con el mismo recorrido que `cueAutoMarkNew`: tipos, valores por defecto, normalización en main, borrador, contexto, índice de búsqueda, fake de `test/api.ts` y locales. `useSourceBrowser` recibe `toReviewShown` y no añade el nodo `TO_REVIEW_ID` cuando vale `false`. `SourceTree` abre un menú con «Ocultar» sobre ese nodo, y el menú llama a una prop nueva que App conecta a la escritura del ajuste.

**Tech Stack:** Electron, React 19, TS, Tailwind v4, Vitest, react-i18next.

**Spec:** `docs/superpowers/specs/2026-12-04-ocultar-para-revisar-design.md`

## Global Constraints

- Ajuste `toReviewShown: boolean`, por defecto `true`. Un valor que falte o no sea booleano se lee como `true`, no como `false`.
- No se toca `replacedStore`, ni ningún namespace de caché, ni cómo se apuntan o revisan las entradas.
- Textos en los 8 locales (en, es, ca, de, fr, it, ja, pt-BR). Con tuteo, sin «—» y sin dos puntos explicativos. Usa el nombre de la lista tal como sale en cada locale (`sources.toReview`).
- Copia (es / en):
  - `settings.cueFlows.toReviewShown`: «Mostrar Para revisar» / «Show To review»
  - `settings.cueFlows.toReviewShownHint`: «Aquí van las pistas que cambiaron de formato al convertirlas y las que Surco marcó con tu flujo, para que compruebes sus cues. Si la ocultas, Surco las sigue apuntando.» / «Tracks that changed format in a conversion and tracks Surco marked with your flow go here, so you can check their cues. If you hide it, Surco keeps listing them.»
  - `sources.tree.hideToReview`: «Ocultar» / «Hide»
- Tests con `data-testid`. En el código, solo comentarios que expliquen por qué.
- Tareas pesadas (suite entera, `tsc --build`, build) con `lockf /tmp/surco-heavy.lock`. Los tests de un fichero suelto se lanzan desde `apps/desktop` sin el candado. No filtres vitest por ruta desde la raíz del repo.
- Ningún test borra ni mueve rutas de `homedir()`, `$HOME` o `~/Library`.

## Review Focus

- Desde un perfil viejo, sin `toReviewShown` en settings.json, la lista se sigue viendo. Lo cubre el test de normalización de la tarea 1.
- Ocultar la lista con «Para revisar» abierta en el navegador deja la vista en la playlist de inicio, no en blanco. Lo cubre un test de la tarea 2.
- Ocultar no borra entradas: el editor de cues sigue mostrando `cues-replaced-pill` en una pista pendiente. Lo cubre un test de la tarea 2.
- La casilla de Ajustes no se deshabilita aunque «Marcar pistas nuevas» esté apagado o el flujo sea manual. Lo cubre un test de la tarea 1.
- El menú contextual de «Para revisar» no ofrece renombrar, borrar ni pegar. Lo cubre un test de la tarea 2.

---

### Task 1: Ajuste `toReviewShown` y su casilla en Ajustes › Cues

**Files:**
- Modify: `apps/desktop/src/shared/types.ts`, `src/main/settings.ts` (default y normalización), `src/renderer/src/lib/settingsDraft.ts`, `src/renderer/src/lib/settingsContext.tsx`, `src/renderer/src/lib/settingsSearchIndex.ts`, `src/renderer/src/test/api.ts`, `src/renderer/src/components/settings/CuesTab.tsx` y los 8 `src/renderer/src/i18n/locales/*.json`
- Test: `src/main/settings.test.ts`, `src/renderer/src/components/settings/CuesTab.test.tsx`

Sigue en cada fichero el rastro de `cueAutoMarkNew`.

- [ ] **Step 1: Tests que fallan**
  - `settings.test.ts`: los defaults traen `toReviewShown === true`. Normalizar `{}` da `true`, `{ toReviewShown: false }` da `false` y `{ toReviewShown: 'x' }` da `true`.
  - `CuesTab.test.tsx`:
    - La casilla `settings-to-review-shown` sale marcada cuando `toReviewShown` es `true`.
    - Al pulsarla se llama a `patch('toReviewShown', false)`.
    - Sigue habilitada con `activeCueFlow === MANUAL_CUE_FLOW` y con `cueAutoMarkNew: false`.
    - `settings-to-review-shown-hint` tiene el texto del hint en su sr-only.
- [ ] **Step 2: Comprobar que fallan.** Desde `apps/desktop`, ejecuta `node ../../node_modules/vitest/vitest.mjs run src/main/settings.test.ts src/renderer/src/components/settings/CuesTab.test.tsx`. Tienen que fallar por la falta de `toReviewShown`.
- [ ] **Step 3: Implementar.** En CuesTab, la fila va en el grupo `cue-manual`, justo después de `cueFlows.autoMarkNew`. Lleva `data-search-id="cueFlows.toReviewShown"` y el mismo marcado que la fila de autoMarkNew (CheckboxRow + botón ⓘ con Tooltip), sin `disabled`. Añade las claves de copia a los 8 locales.
- [ ] **Step 4: Mismo comando. Tiene que pasar.**
- [ ] **Step 5: Commit** «Add a To review shown setting to the Cues tab»

### Task 2: Ocultar la fila y el clic derecho «Ocultar»

**Files:**
- Modify: `src/renderer/src/hooks/useSourceBrowser.ts`, `src/renderer/src/components/SourceTree.tsx`, `src/renderer/src/App.tsx` y los 8 locales (`sources.tree.hideToReview`)
- Test: `src/renderer/src/components/SourceTree.test.tsx` y el test de App que hoy cubre la fila de To review (busca `TO_REVIEW_ID` o `toReview` en `App*.test.tsx`)

**Interfaces:**
- Consume: `settings.toReviewShown` de la tarea 1.
- Produce: `useSourceBrowser({ ..., toReviewShown?: boolean })`, por defecto `true`. `SourceTree` recibe una prop `onHideToReview?: () => void`.

- [ ] **Step 1: Tests que fallan**
  - Test de App (con el fake de api y una entrada pendiente):
    - Con `toReviewShown: false`, no existe la fila del nodo `TO_REVIEW_ID`.
    - Con `true`, sí existe.
    - Con la lista abierta, al pasar el ajuste a `false` el navegador queda en la playlist de inicio.
    - Con `false`, al abrir la pista pendiente en el editor sigue saliendo `cues-replaced-pill`.
  - `SourceTree.test.tsx`:
    - El clic derecho sobre el nodo `TO_REVIEW_ID` con `onHideToReview` abre `source-tree-menu`. El menú tiene solo el elemento `source-tree-hide-to-review`, y al pulsarlo se llama a `onHideToReview` y el menú se cierra.
    - Sin `onHideToReview`, el clic derecho sobre ese nodo no abre menú.
- [ ] **Step 2: Comprobar que fallan.** Ejecuta esos dos ficheros con el comando de vitest de la tarea 1.
- [ ] **Step 3: Implementar.**
  - En `shownTree`, el nodo `TO_REVIEW_ID` entra solo si `toReviewShown && filas > 0`.
  - La vuelta a la playlist de inicio usa el mismo camino que cuando la lista se vacía. Busca cómo se resuelve hoy una playlist seleccionada que ya no está en el árbol, y no añadas otro.
  - En SourceTree, el `onContextMenu` del nodo review abre el menú cuando hay `onHideToReview`. El menú de ese nodo solo lleva el elemento «Ocultar», con la misma clase que los demás elementos.
  - App pasa `toReviewShown: settings?.toReviewShown !== false` a `useSourceBrowser`, y como `onHideToReview` un callback que escribe `toReviewShown: false` por la misma vía con la que App ya escribe otros ajustes sincronizados.
- [ ] **Step 4: Mismo comando. Tiene que pasar.**
- [ ] **Step 5: Puerta.** Desde `apps/desktop`, ejecuta con `lockf /tmp/surco-heavy.lock` la suite entera, `tsc` con los tres tsconfig (web, node y scenarios) y el lint del proyecto. Mira el código de salida de cada uno.
- [ ] **Step 6: Commit** «Hide To review from the sidebar with its setting or a right click»
