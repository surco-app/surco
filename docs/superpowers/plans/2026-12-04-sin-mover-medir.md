# Medir las conversiones normales Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que «Para revisar» diga la verdad en las conversiones normales: medir la copia vieja contra la nueva y enseñar «cuadran», un desfase o un texto cierto de por qué no se pudo comparar.

**Architecture:** main mide con `measureReplaceShift` cuando el job trae `reviewAgainst` y no trae `replacesPath`. Convierte el resultado en una variante solo informativa de `ReplaceShift` y la devuelve en `written`, y de ahí en el resultado del job, para que `recordReplacement` la guarde. El renderer pinta las variantes nuevas en `ReplacedPill` y `ReplacedReason`.

**Tech Stack:** Electron main (ffmpeg, worker), React 19, Vitest, react-i18next.

**Spec:** `docs/superpowers/specs/2026-12-04-sin-mover-medir-design.md`

## Global Constraints

- `ReplaceShift` gana `{ lined: true }` y `{ offBy: number }`. Ninguna de las dos llega nunca a la escritura de cues de ningún programa: `traktorReplaceShift`, el repoint de rekordbox, el carry de Serato y `replaceCueShiftMs` solo ven el `replaceShift` de `replacesPath`, que no cambia.
- Umbral: |residual| ≤ `REPLACE_TOLERANCE_MS` (2) da `lined`. Si no, `offBy` con el residual redondeado.
- El residual es la medida menos el recorte de inicio ya aplicado (el temporal ya incluye el recorte).
- Una medida que lanza un error, salvo una cancelación, da `{ unmoved: 'unreadable' }` y un `log.warn`. Nunca hace fallar la conversión.
- Textos en los 8 locales (en, es, ca, de, fr, it, ja, pt-BR), con tuteo, sin «—» y sin dos puntos explicativos.
- Copia, es / en:
  - `editor.cues.replaced.lined`: «cuadran» / «in line» (texto de la pastilla verde)
  - `editor.cues.replaced.offByLater`: «El audio nuevo empieza {{ms}} ms después que el viejo. Surco no ha movido los cues. Escúchalos y pulsa Revisada.» / «The new audio starts {{ms}} ms later than the old one. Surco didn't move the cues. Listen to them and press Reviewed.»
  - `editor.cues.replaced.offByEarlier`: igual, con «antes» / «earlier».
  - `noMatch`: «Surco no pudo comparar el fichero nuevo con el viejo. Escucha los cues y pulsa Revisada.» / «Surco couldn't compare the new file with the old one. Listen to the cues and press Reviewed.»
  - `drift`: «El principio y el final se movieron distinto. Escucha los cues y pulsa Revisada.» / «The start and the end moved differently. Listen to the cues and press Reviewed.»
  - `unreadable`: «No se pudo leer el fichero viejo. Escucha los cues y pulsa Revisada.» / «The old file couldn't be read. Listen to the cues and press Reviewed.»
  - Usa en cada locale el texto que ya tiene el botón «Revisada» (`editor.cues.replaced.reviewed`).
- Tareas pesadas con `lockf /tmp/surco-heavy.lock`. Ningún test borra ni mueve rutas del home. En el código, solo comentarios que explican por qué.

## Review Focus

- Una conversión in place no tiene entrada en «Para revisar» (`recordReplacement` sale antes) y no debe gastar tiempo en medir. Lo cubre un test de la tarea 1.
- Con `replacesPath` el comportamiento queda exactamente igual. Lo cubre un test de la tarea 1.
- El recorte no puede leerse como desfase: una conversión con recorte de inicio y el mismo audio da `lined`. Lo cubre un test de la tarea 1.
- Cancelar durante la medida cancela la conversión, como en Sustituir. Lo cubre un test de la tarea 1.
- Las entradas viejas con `{ unmoved: 'noMatch' }` cogen el texto nuevo. Lo cubre un test de la tarea 2.

---

### Task 1: Medir `reviewAgainst` en main

**Files:**
- Modify: `apps/desktop/src/shared/replaceShift.ts`, `src/main/ffmpeg.ts` (la función de conversión que recibe `replacesPath`, alrededor de las líneas 3177 y 3383, y `ConversionWritten`), `src/main/processTrack.ts` (pasa `job.reviewAgainst` y devuelve el shift)
- Test: los tests que ya cubren la medida de Sustituir en ffmpeg y processTrack (busca `measureReplaceShift` y `replaceShift` en los `*.test.ts` de main). Añade los tests nuevos junto a ellos.

**Interfaces:**
- Produce: `ReplaceShift = { moved: number; master?: 'other' } | { unmoved: UnmovedReason } | { lined: true } | { offBy: number }`. La función pura `reviewShiftOf(measured: ReplaceShift, trimmedStartMs: number): ReplaceShift` vive en `shared/replaceShift.ts` o en `main/replaceShiftMeasure.ts`. Con `unmoved` devuelve lo mismo. Con `moved` resta el recorte y clasifica en `lined` u `offBy`. `master: 'other'` se trata igual. El job lleva `reviewAgainst` hasta la conversión como nuevo parámetro opcional final, `reviewAgainst?: string`. El resultado del job lleva la variante en el campo `replaceShift` que ya existe, así que `recordReplacement` no cambia.

- [ ] **Step 1: Tests que fallan**
  - `reviewShiftOf`:
    - `{moved: 1}` con 0 → `{lined:true}`
    - `{moved: 30}` con 0 → `{offBy: 30}`
    - `{moved: -30}` con 0 → `{offBy: -30}`
    - con recorte: medida igual al recorte → `lined`. Fija el signo con un caso real de la medida, no a ojo.
    - `{unmoved:'drift'}` → igual
  - En la conversión:
    - Con `reviewAgainst` y sin `replacesPath`, se llama a la medida y `written.replaceShift` trae su variante.
    - Con `replacesPath`, todo sigue igual.
    - Sin `reviewAgainst`, o con una conversión in place, no se mide.
    - Si la medida lanza un error, da `{unmoved:'unreadable'}` y la conversión acaba bien.
    - Una cancelación durante la medida lanza `conversionCancelled`.
- [ ] **Step 2: Comprobar que fallan.** Desde `apps/desktop`, ejecuta `node ../../node_modules/vitest/vitest.mjs run <ficheros>`.
- [ ] **Step 3: Implementar.** Mantén la variable del shift de `reviewAgainst` separada del `replaceShift` que usa la escritura de cues, y júntalas solo en `written`.
- [ ] **Step 4: Mismo comando. Tiene que pasar.**
- [ ] **Step 5: Commit** «Measure a converted track against the copy its programs held»

### Task 2: Pastilla y textos

**Files:**
- Modify: `src/renderer/src/components/ReplacedPill.tsx`, `src/renderer/src/lib/toReview.ts` (si `shiftLabel` o `shiftShownIn` lo necesitan), los 8 locales
- Test: `ReplacedPill` y `CuesSection` (busca `cues-replaced-pill` en los tests)

**Interfaces:**
- Consume: las variantes de la tarea 1.

- [ ] **Step 1: Tests que fallan**
  - `{lined:true}`: `cues-replaced-pill` con `data-state="lined"`, texto «in line» en en, sin `cues-replaced-reason`.
  - `{offBy:30}`: `data-state="offBy"` en ámbar, con texto `shiftLabel(30)`, y `cues-replaced-reason` con el texto `offByLater` y ms=30.
  - `{offBy:-30}` usa `offByEarlier`, con ms=30.
  - `{unmoved:'noMatch'}` enseña el texto nuevo de noMatch, como en las entradas viejas.
  - `{moved: 12}` queda exactamente igual que hoy.
- [ ] **Step 2: Comprobar que fallan.**
- [ ] **Step 3: Implementar.** Ajusta el comentario del componente («Only an amber pill needs a why») si deja de describir el porqué.
- [ ] **Step 4: Comprobar que pasan.** Después, puerta con `lockf`: suite entera, `tsc` con los tres tsconfig y Biome lint de `src` entero. Mira los códigos de salida.
- [ ] **Step 5: Commit** «Say whether a converted track's cues line up in To review»
