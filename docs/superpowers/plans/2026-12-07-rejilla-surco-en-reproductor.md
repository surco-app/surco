# Rejilla de Surco en el reproductor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un deck con una pista que rekordbox no ha analizado pinta su onda y deja usar loop, salto, sync y cuantizar sobre la rejilla que calcula Surco.

**Architecture:** `useMixDecks` sigue cargando el audio como hoy. Si la lectura llega sin rejilla y el programa de la pista admite rejilla de Surco, pide `cues.surcoGrid` aparte y la mete en el deck vivo cuando llega, con el compás inferido por `withBars`. El deck guarda que su rejilla es provisional y `MixDecks` lo marca con el anillo discontinuo junto al BPM.

**Tech Stack:** React 19, TypeScript, Web Audio, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-esperan-a-rekordbox-design.md` (Pieza 2), en la rama `esperan-a-rekordbox`.

## Global Constraints

- El reproductor vive en la rama `mezcla-matching` (worktree `/Users/vicent/code/surco/.claude/worktrees/similar-show-more`), donde hay otro hilo trabajando, y Vicent ya ha dicho que va a main. Antes de empezar, preguntar a Vicent si el reproductor ya está en main. Si está, worktree nuevo desde main. Si no, esperar. No trabajar en el worktree de otro hilo.
- El deck no espera a la rejilla para sonar.
- Un deck conserva la rejilla con la que cargó hasta la siguiente carga. Nada la cambia al vuelo.
- La marca de provisional es el anillo discontinuo, sin texto ni caja, y no encoge ningún control del deck.
- En los programas sin rejilla de Surco (`surcoGrid: false` en `lib/cuePrograms.ts`) no cambia nada.
- No subir ningún namespace de caché de análisis.
- Resto de normas, las del plan `2026-12-07-pastilla-esperan-a-rekordbox.md` (TDD, `data-testid`, suite entera con `lockf`, tres `tsc`, lint, commits de ruta exacta, comentarios solo de porqué, nada sobre la colección real).

## Review Focus

1. La rejilla llega cuando el DJ ya ha expulsado la pista o cargado otra en ese deck. No puede caer en el deck equivocado. Test en Task 1.
2. La rejilla llega con el deck sonando y con sync pedido. Los controles se encienden sin saltos de posición. Test en Task 1.
3. Surco no consigue rejilla (`null`). El deck se queda con la frase de hoy y sin esqueleto eterno. Test en Task 2.
4. «Probar la mezcla» con una pista analizada y otra no. Espera a las dos rejillas antes de alinear, y si la de Surco no llega, arranca sin alinear en vez de quedarse colgado. Test en Task 1.
5. rekordbox analiza la pista mientras suena en el deck. La rejilla del deck no cambia. Test en Task 1.

---

### Task 1: El motor pide la rejilla de Surco

**Files:**
- Modify: `apps/desktop/src/renderer/src/hooks/useMixDecks.ts` (`DeckInfo` ~79, `MixDeckControls` ~90, carga ~700-720, `tryMix` ~1108, `alignDrops` ~1161)
- Test: `apps/desktop/src/renderer/src/hooks/useMixDecks.test.ts` (o el fichero de test del hook que exista)

**Interfaces:**
- Consumes: `window.api.cues.surcoGrid(contentId): Promise<SurcoGrid | null>`, `cueProgramOf(contentId).surcoGrid` de `lib/cuePrograms.ts`, `withBars(grid, words)` de `shared/barPhase.ts`.
- Produces: en `DeckInfo` y en `MixDeckControls`, `provisional: boolean` (la rejilla es de Surco) y `measuring: boolean` (se pidió y aún no ha llegado).

Regla. Tras `trackCues`, si `read` existe, `read.analysed` es falso o `read.grid` está vacía, y el programa admite rejilla de Surco, el deck queda con `measuring: true` y se pide `surcoGrid`. Al llegar, con la misma guarda `live(deck)` que ya protege la carga, se pone `grid = withBars(surco.grid, surco.words)`, `bpm = surco.bpm`, `provisional: true`, `measuring: false`. Si llega `null` o falla, `measuring: false` y nada más. `tryMix` espera a que ninguno de los dos decks esté en `measuring` antes de alinear.

- [ ] **Step 1: Tests que fallan.**

```ts
it('plays a track rekordbox has not analysed before Surco has measured its grid')
it('takes Surco\'s grid once measured and says it is provisional')            // grid.length > 0, provisional true, bpm el de Surco
it('numbers the bars of Surco\'s grid')                                        // algún beat === 1
it('drops a grid that arrives after the deck was ejected or loaded again')
it('keeps the grid it loaded with when rekordbox analyses the track meanwhile')
it('stops measuring and stays without a grid when Surco cannot measure one')
it('does not ask Surco for a grid when the program has none to give')          // contentId de Traktor
it('waits for both grids before aligning a pair to try, and starts unaligned when one never comes')
it('lets a loop, a beat jump and sync work on Surco\'s grid')
```

- [ ] **Step 2:** Suite entera con `lockf`, ver fallar los nueve.
- [ ] **Step 3:** Implementar la regla.
- [ ] **Step 4:** Suite verde, `tsc` web.
- [ ] **Step 5:** Mutar (quitar la guarda `live(deck)` en la llegada de la rejilla) y ver caer el test 4. Deshacer.
- [ ] **Step 6:** Commit `Give a deck Surco's own grid when its program has not analysed the track`.

### Task 2: La vista del deck

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/MixDecks.tsx` (`analysed` ~254, `loading` ~254, frase `cueWave.notAnalysed` ~372, cabecera con el BPM)
- Modify: el componente del anillo compartido si ya existe (lo saca la Task 5 del plan de la pastilla); si esa rama aún no está en main, usar el marcado de `track-unanalyzed-mark` de `RowWave.tsx` sacándolo aquí a un componente
- Modify: `apps/desktop/src/renderer/src/i18n/locales/*.json`
- Test: `apps/desktop/src/renderer/src/components/MixDecks.test.tsx`

**Interfaces:**
- Consumes: `deck.provisional`, `deck.measuring` (Task 1).

`loading` pasa a ser verdadero también mientras `deck.measuring`, para que se vea el esqueleto y no la frase. El anillo va pegado al BPM de la cabecera, `data-testid="deck-{letter}-provisional"`, con `aria-label` y tooltip «Rejilla de Surco. rekordbox aún no ha analizado esta pista» (nombre del programa con `LIBRARY_NAME`, ocho idiomas, tuteo). El hueco del anillo está reservado siempre, haya anillo o no, para que el BPM no se mueva.

- [ ] **Step 1: Tests que fallan.**

```tsx
it('draws the wave of a track rekordbox has not analysed on Surco\'s grid')
it('marks a deck on Surco\'s grid as provisional beside its tempo')
it('does not mark a deck on the program\'s own grid')
it('shows the deck loading while Surco measures, not the not analysed sentence')
it('says the track is not analysed when Surco could not measure a grid')
it('keeps the tempo where it is whether the mark is there or not')   // mismo left del BPM en los dos estados
```

- [ ] **Step 2:** Suite, ver fallar.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Suite verde, los tres `tsc`, `npm run lint`.
- [ ] **Step 5: En la app compilada.** Con el driver y una copia de `master.db` con una pista propia sin analizar. Cargarla en un deck con ratón real, ver la onda, usar loop, salto y sync contra una pista analizada. Recorte 3× de la cabecera del deck con y sin anillo, en `es` y `de`, al ancho mínimo del deck. Escuchar que el sync cuadra a oído no se puede comprobar con el driver, lo prueba Vicent.
- [ ] **Step 6:** Commit `Mark a deck on Surco's grid as provisional and show it loading while the grid is measured`.
- [ ] **Step 7:** `/code-review` sobre la rama. No mergear. Decir a Vicent lo que queda por probar a oído.
