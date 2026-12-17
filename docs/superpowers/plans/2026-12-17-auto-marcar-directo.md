# Auto marcar coloca directamente Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pulsar Auto marcar en el editor de cues coloca lo encontrado en el borrador en un clic; las propuestas que llegan solas (al abrir o dejadas por un lote) siguen esperando revisión.

**Architecture:** El botón marca que su lectura debe aceptarse; cuando las propuestas de esa lectura llegan al render, se ejecuta el mismo `acceptProposals` del botón Aceptar. Si `acceptProposals` no coloca (arrastre, otro audio, límite de CALLs, juicio en curso), quedan como propuestas, como hoy. El ajuste de rejilla más los cues pasan a deshacerse con un solo ⌘Z.

**Tech Stack:** React 19 + TS, Vitest + Testing Library, Electron renderer (`apps/desktop`).

**Spec:** `docs/superpowers/specs/2026-12-17-auto-marcar-directo-design.md`

## Global Constraints

- Worktree `.claude/worktrees/auto-marcar-directo`, rama `auto-marcar-directo`. Nunca commitear en main.
- Suites, builds y apps de prueba con `lockf /tmp/surco-heavy.lock`; una tarea pesada a la vez. Suites largas con `caffeinate -dims`.
- vitest no se filtra por ruta desde la raíz: correr desde `apps/desktop`.
- tsc con los tres: `tsconfig.web`, `tsconfig.node`, `tsconfig.scenarios`.
- Comentarios: solo el porqué (norma de Surco). Nada de copia nueva en i18n.
- Commits: título descriptivo en inglés, sin cuerpo, `git add` de rutas exactas (nunca `-a`).
- Las propuestas al abrir y las del lote no cambian. Auto marcar con varias pistas no cambia.
- Un test existente cuya aserción se invierta se lista en el informe de la tarea con qué deja de hacer la app.

## Review Focus

1. Pulsar y cambiar de pista antes de que acabe la lectura: no se coloca nada en ninguna pista y la otra pista no hereda nada.
2. Pulsar con 10 CALLs (límite) o en otro audio: no coloca; las propuestas quedan con Aceptar atenuado.
3. Pulsar en flujo Manual: coloca CALLs (`add-call`), como hace Aceptar allí.
4. Pulsar mientras se arrastra la rejilla: quedan como propuestas al soltar, sin colocarse solas después.
5. Propuestas que llegaron solas al abrir y luego se pulsa ⌘Z tras aceptar: no vuelven a lanzarse solas (comportamiento actual, no debe romperse).

---

### Task 1: Ajuste de rejilla y cues de un Aceptar se deshacen con un ⌘Z

**Files:**
- Modify: `apps/desktop/src/shared/cueDraft.ts` (acción `batch` y su reducción, ~l. 96 y ~l. 640-647)
- Modify: `apps/desktop/src/renderer/src/components/CuesSection.tsx` (efecto de `fitThenAccept`, ~l. 1348-1357)
- Test: `apps/desktop/src/shared/cueDraft.test.ts`
- Test: `apps/desktop/src/renderer/src/components/CuesSection.autoGrid.test.tsx` (l. 212 y l. 226)

**Interfaces:**
- Produces: acción `{ type: 'batch'; actions: DraftAction[]; whole?: boolean; joinLast?: true }`. Con `joinLast`, la reducción no añade una instantánea a `past`: el paso anterior (el `set-grid` del ajuste) y los cues son un solo paso de deshacer. `future` se vacía igual.

- [ ] **Step 1: Test de reductor que falla**

En `cueDraft.test.ts`: `it('undoes a fit and the cues it carried in one step, as one press placed both')`. Partiendo de un borrador con rejilla, aplicar `set-grid` y luego `{ type: 'batch', actions: [mark-drop a un beat], joinLast: true }`; tras un `undo` el estado tiene `cues` y `grid` iguales a los del inicio y `past` igual al inicial.

- [ ] **Step 2: Cambiar los dos tests de autoGrid**

`'takes two undos to go back, the cues first and then the grid'` pasa a `'takes one undo to go back, cues and grid together, as one Accept laid both'`: tras `undo()` una vez, `placed()` es `[]` y `cues-unsaved` ya no está. `'does the same with Return'` igual (leerlo; si hace dos undos, una sola). Apuntar en el informe: «dos ⌘Z dejaban la rejilla ajustada sin cues; ahora un ⌘Z vuelve a como estaba antes de Aceptar».

- [ ] **Step 3: Verlos fallar**

Run (desde `apps/desktop`): `lockf /tmp/surco-heavy.lock npx vitest run src/shared/cueDraft.test.ts src/renderer/src/components/CuesSection.autoGrid.test.tsx`
Expected: FAIL en los tres tests nuevos/cambiados.

- [ ] **Step 4: Implementar**

`joinLast` en el tipo y en la reducción de `batch`. En el efecto de `fitThenAccept` de `CuesSection.tsx`, pasar `joinLast: true` solo cuando `fit` es true (el `set-grid` lo puso el propio Aceptar); con `fit: false` la rejilla es la de un salto o arrastre del DJ y sigue siendo su propio paso. `batchOf` admite el flag como segundo parámetro opcional.

- [ ] **Step 5: Verlos pasar**

Mismo comando. Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/shared/cueDraft.ts apps/desktop/src/shared/cueDraft.test.ts apps/desktop/src/renderer/src/components/CuesSection.tsx apps/desktop/src/renderer/src/components/CuesSection.autoGrid.test.tsx
git commit -m "Undo a grid fit and the cues Accept placed on it in one step"
```

### Task 2: El botón Auto marcar acepta lo que encuentra

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/CuesSection.tsx` (`proposeFrom` ~l. 1231, `autoMark` ~l. 1250, botón `autoControl` ~l. 2797)
- Test: `apps/desktop/src/renderer/src/components/CuesSection.autoMark.test.tsx`
- Test (migrar): `CuesSection.autoGrid.test.tsx`, `CuesSection.maximized.test.tsx`, `CuesSection.engine.test.tsx`, `CuesSection.otherAudio.test.tsx`, `CuesSection.gridFit.test.tsx`, `CuesSection.traktor.test.tsx`, `CuesSection.serato.test.tsx`, `CuesSection.virtualdj.test.tsx`, `CuesSection.folded.test.tsx`, `Editor.test.tsx`, `App.test.tsx`, todos en `apps/desktop/src/renderer/src`

**Interfaces:**
- Consumes: `joinLast` de Task 1 (indirectamente, vía `acceptProposals`).
- Produces: nada que otra tarea use.

- [ ] **Step 1: Tests nuevos que fallan, en `describe('Auto marcar')`**

  - `'places what it finds at once, sure and doubtful, since pressing it is already asking for the marks'`: plegado, pulsar `cues-auto-mark`; espera hasta que `realMarks()` incluya un `cue-wave-call-` por cada drop del fixture (seguro y dudoso); `cues-auto-review` y `cues-auto-accept` no están; `saveRekordboxCues` no se llama; `autoMarkAnswered('103')` es true.
  - Lo mismo en pantalla completa con `cueAutoMarkOnOpen: false` (para que no lleguen solas antes).
  - `'takes the whole press back with one undo'`: tras pulsar y colocarse, un clic en `cues-step-back` deja `realMarks()` vacío y sin `cues-unsaved`.
  - `'leaves what it finds proposed when no CALL fits, as Accept would'`: fixture con diez CALLs (mismo montaje que `'greys out accepting at ten CALLs…'`); tras pulsar, `cues-auto-review` está y `cues-auto-accept` tiene `aria-disabled="true"`.
  - `'places CALLs in Manual'`: flujo Manual (montaje de `'places a CALL on each proposal in Manual…'`); tras pulsar, un `cue-wave-call-` por drop.
  - `'places nothing on the track opened next when the read ends after leaving'`: con `waveDetail` retenido por una promesa que se resuelve a mano, pulsar, `changeTrack(...104...)`, resolver; ni `cue-wave-call-` ni `cues-auto-review` en la 104.
  - Arrastre de rejilla: en `CuesSection.autoGrid.test.tsx`, dentro del `describe` de arrastre (~l. 811), `'leaves what the button found proposed when it lands mid drag'`: empezar arrastre, pulsar Auto marcar, soltar; `cues-auto-review` sigue y no hay cues colocados.
  - En autoGrid: `'fits the grid and places the cues on its beats with the Auto mark press alone'`: pulsar el botón con `LATE` y sin tocar Aceptar acaba como el test de l. 194.

- [ ] **Step 2: Verlos fallar**

Run: `lockf /tmp/surco-heavy.lock npx vitest run src/renderer/src/components/CuesSection.autoMark.test.tsx src/renderer/src/components/CuesSection.autoGrid.test.tsx`
Expected: FAIL en los nuevos (aparece la barra de revisión en vez de cues).

- [ ] **Step 3: Implementar en `CuesSection.tsx`**

  - `const acceptWhenFound = useRef(false)`; `autoMark(silent)` lo pone a `!silent` al empezar.
  - Tras el render en que llegan las propuestas de esa lectura: si `acceptWhenFound.current && proposals.length > 0`, ponerlo a false y llamar a `acceptProposals` por un `useLatest` (mismo patrón que `proposeNow`). Hacerlo en un efecto que dependa de `proposed`, no en `proposeFrom`, porque `acceptProposals` lee `proposals`/`acceptAll` del render y en `proposeFrom` aún son los viejos.
  - Cualquier otra fuente de propuestas (al abrir, lote) no toca el ref. Al cambiar de pista (`cue.contentId`) se pone a false. Si la lectura no encuentra nada o da nota (`none`/`marked`/`unanalysed`), se pone a false.
  - Comentario de porqué en el ref: el botón ya es la petición; solo lo que llega solo espera revisión.

- [ ] **Step 4: Migrar los tests que pulsan el botón para revisar propuestas**

Regla: un test que pulsa `cues-auto-mark` para probar la revisión (pastillas, ✓/✕, barra, Aceptar, Quitar, fantasmas, confianza, foco tras ✓/✕) consigue las propuestas por un camino que sigue proponiendo:
  - plegado: `keepAutoMark('103', { kind: 'proposed', proposals: found(...) })` antes de `setup()` (patrón de `describe('pending proposals')`, l. 1095);
  - pantalla completa: llegan solas al abrir (`cueAutoMarkOnOpen` activo), como ya hace el helper `autoMark` cuando el botón no está.
  Cambiar los helpers `autoMark` (`autoMark.test.tsx` l. 162) y `suggest` (`autoGrid.test.tsx` l. 147) a esos caminos en vez de pulsar. Los tests que prueban la detección (qué lee, perfil aprendido, sin sonido antes del inicio, `none`, `marked`, `unanalysed`, lectura de audio en Engine/Traktor/Serato/VirtualDJ) siguen pulsando el botón y comprueban los cues colocados (`cue-wave-call-…`) o la nota, no las propuestas. Tests que solo miran el botón (habilitado, spinner, tooltip, clases) no cambian.
  Para cada test cuya aserción cambia de «hay propuesta» a «hay cue», anotarlo en el informe como «el botón ya no deja propuestas; las coloca».

- [ ] **Step 5: Suite entera de escritorio y comprobaciones de tipos**

Run (desde `apps/desktop`): `lockf /tmp/surco-heavy.lock caffeinate -dims npx vitest run; echo EXIT=$?`
Expected: todo verde y `EXIT=0` (Unhandled Errors también cuenta como fallo).
Run: `npx tsc --noEmit -p tsconfig.web.json && npx tsc --noEmit -p tsconfig.node.json && npx tsc --noEmit -p tsconfig.scenarios.json && npx biome check .`
Expected: sin errores ni avisos.

- [ ] **Step 6: Commit**

```bash
git add <rutas exactas de los ficheros tocados>
git commit -m "Place what Auto mark finds with the press itself, leaving review to suggestions that come on their own"
```

### Task 3: Probarlo en la app compilada

- [ ] **Step 1:** Lanzar la app de prueba con el skill `run-desktop` del proyecto, perfil temporal con `rekordboxDbPath` inexistente (nunca la biblioteca real), sin activarla (escritorio 2). Con `lockf`.
- [ ] **Step 2:** Pista sintética sin cues, pantalla completa con `cueAutoMarkOnOpen` apagado: un clic en Auto marcar coloca cues; un ⌘Z los quita. Recorte a 3× de la cabecera antes y después.
- [ ] **Step 3:** Con `cueAutoMarkOnOpen` encendido: al abrir salen las propuestas con Aceptar y ✕ como hoy. Recorte a 3×.
- [ ] **Step 4:** Si el audio sintético no da propuestas, decirlo en el informe en vez de dar el paso por hecho.
