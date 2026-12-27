# Fiabilidad de Auto marcar, tanda 1

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Que Auto marcar no ponga cues donde no suena nada ni deje cues de inicio duplicados o cojos, con el banco de rejilla y cues como puerta.

**Architecture:** Cuatro arreglos pequeños en las reglas de flujo y en el marcado de pistas nuevas. Cada uno entra con su test en rojo primero y, cuando una receta del banco lo mide, con su marca `knownGap` retirada y la línea base regenerada.

**Tech Stack:** TypeScript, vitest, el banco en `apps/desktop/src/scenarios/gridCueBench/`.

**Spec:** `docs/banco-rejilla-cues.md` (fallos conocidos de cues y su causa) y el /code-review del 15/12 recogido en cada tarea.

## Global Constraints

- Una pista sin silencio inicial y marcada hoy no cambia: ningún cue se mueve en una pista cuyo primer golpe suena.
- Lo que Auto marcar hace desde la lista, desde el editor y en pistas nuevas coincide: el mismo cue en el mismo golpe.
- No se sube ningún namespace de caché ni se fuerza reanálisis.
- Un test existente cuya aserción haya que invertir o borrar se reporta al coordinador ANTES del commit, diciendo qué deja de hacer la app.
- La línea base del banco solo se regenera con `SURCO_BENCH_ACCEPT=1 npm run bench:update` tras leer cada línea impresa; cada línea se explica en el informe.
- No se tocan `src/main/beatGrid.ts`, `src/renderer/src/lib/gridAdjust.ts`, `cueGridBatch.ts`, `gridBatchRun.ts`, `gridReviewActions.ts`, `CuesSection.tsx`, `src/renderer/src/lib/cueExample.ts` ni la línea de `mismatchOf` en `src/shared/learnFlow.ts`: otra rama sin mergear (`rejilla-redondeada`) los cambia.
- El motor privado (`apps/desktop/brain`) no se edita ni se describe; sus fallos conocidos viven en `brain/bench-gaps.json`.

## Review Focus

- Pista cuya rejilla empieza varios golpes antes de la música: el cue de inicio va al primer golpe que suena en los tres caminos.
- Pista ya marcada por una versión anterior con el inicio en el primer golpe de la rejilla, en silencio: al replanificar queda UN cue de inicio.
- Cuenta atrás que cae antes de donde empieza el sonido: no se pone hot cue ahí; el CALL del drop se conserva.
- Pista sin `soundFromMs` (programa que no lo da): todo se comporta como hoy.
- Flujo legacy «My flow» con un segundo drop marcado: el cue de inicio conserva hot cue y CALL.

---

### Task 1: El marcado de pistas nuevas respeta dónde empieza el sonido

**Files:**
- Modify: `apps/desktop/src/main/autoMarkNew.ts` (rama analizada de `readingOf`, alrededor de :54-64)
- Modify: `apps/desktop/src/shared/cueRules.ts` (el `oldPlan` de `flowOutcome`, alrededor de :576)
- Test: los tests vecinos de esos ficheros

Hoy `readingOf` solo añade `soundFromMs` en la rama de rejilla propia y lo deja fuera de la rama analizada por rekordbox, que es la única que lo trae; y `flowOutcome` planifica su `oldPlan` sin `soundFromMs`. Resultado: una pista nueva con golpes vacíos antes de la música recibe el cue de inicio en silencio, y la misma pista marcada desde la lista lo recibe en el primer golpe que suena.

- [ ] Test en rojo: pista analizada con tres golpes antes de `soundFromMs` y un flujo con regla de primer golpe; el cue de inicio encolado cae en el primer golpe que suena, igual que por `acceptOnDraft` desde la lista.
- [ ] Test en rojo para `oldPlan`: replanificar no mueve un cue de inicio que ya está en el primer golpe que suena.
- [ ] Pasar `soundFromMs` en los dos sitios. Tests en verde. Romper la implementación una vez por test.
- [ ] Puerta del banco (`npx vitest run src/scenarios/gridCueBench/gridCueBench.test.ts`): decir qué se mueve.
- [ ] Commit.

### Task 2: Un solo cue de inicio al replanificar

**Files:**
- Modify: `apps/desktop/src/shared/cueRules.ts` (`flowOutcome`, alrededor de :600-640; `START_MS` en :13)
- Modify: `apps/desktop/src/shared/learnFlow.ts` (`hotBefore`, alrededor de :125)
- Test: `cueRules.test.ts`, `learnFlow.test.ts`

Una pista marcada por una versión anterior tiene el inicio en `beats[0]`, en silencio. El plan pone ahora el inicio en el primer golpe que suena y `flowOutcome` conserva cualquier hot cue por debajo de `START_MS` que no coincida con el plan: quedan dos cues de inicio y las letras se corren. `hotBefore` deja además de reconocer el antiguo como de primer golpe al aprender un flujo.

- [ ] Test en rojo: pista con dos golpes vacíos, A en `beats[0]` puesto por Surco (con origen, no a mano); se marca otro break; queda un cue de inicio, en el primer golpe que suena, y las letras de los demás no cambian.
- [ ] Test: un hot cue de inicio puesto A MANO por el DJ en `beats[0]` no se toca ni se duplica (lo suyo manda).
- [ ] Test en rojo de `hotBefore`: reconoce como regla de primer golpe tanto `beats[0]` como el primer golpe que suena.
- [ ] Implementar. Romper una vez por test.
- [ ] Puerta del banco. Commit.

### Task 3: Ninguna cuenta atrás en silencio

**Files:**
- Modify: `apps/desktop/src/shared/cueRules.ts` (el recorrido de la cuenta atrás, alrededor de :319-325)
- Modify: `apps/desktop/src/scenarios/gridCueBench/recipes.ts` (quitar `knownGap.cuesBasic` de `silence-then-early-drop` si pasa a cumplir), `baseline.json`
- Test: `cueRules.test.ts`

El recorrido solo rechaza índices por debajo de 0, así que una cuenta atrás desde un drop temprano cae en golpes de la rejilla anteriores a `soundFromMs`. Lo esperado, escrito a mano en la receta `silence-then-early-drop`: ese hot cue no se pone y el CALL del drop se conserva.

- [ ] Test en rojo en `cueRules.test.ts`: drop en el compás 12 con el sonido empezando en el compás 0 verdadero y golpes de rejilla antes; «Mix in 64» no pone hot cue antes de `soundFromMs`, sí el CALL; con «Mix in 32» el cue cae en sonido y se pone.
- [ ] Test: sin `soundFromMs`, el recorrido se comporta como hoy.
- [ ] Implementar: un golpe anterior a `soundFromMs` se trata como fuera de la pista, igual que un índice negativo. Romper una vez por test.
- [ ] Puerta del banco: `silence-then-early-drop` debe pasar a cumplir con el motor público; quitar su marca, regenerar la línea base leyendo cada línea, actualizar la tabla de `docs/banco-rejilla-cues.md`. Si con el motor privado también cumple, quitar su entrada de `brain/bench-gaps.json`.
- [ ] Commit del arreglo; commit aparte de la línea base.

### Task 4: El cue de inicio de «My flow» conserva su CALL

**Files:**
- Modify: `apps/desktop/src/shared/cueRules.ts` (`flowOutcome`, alrededor de :551-554 y :637-642) o `apps/desktop/src/shared/cueDraft.ts` (alrededor de :298-301), donde esté la causa
- Modify: `recipes.ts` (marca de `silent-beats-before-music`), `baseline.json`, la doc del banco
- Test: `cueRules.test.ts` o `cueDraft.test.ts`

Con el flujo legacy `mine` (regla de primer golpe con `place: 'both'`), al marcar un segundo drop el cue de inicio conserva el hot cue y pierde el CALL: `cueDraft.ts:298-301` deja fuera de `existing` el hot cue de inicio que el flujo dibujó, el CALL de inicio cuenta entonces como drop actual y se quita (`cueRules.ts:551-554`), y al replanificar el gemelo se salta porque `memory` no se filtra por `removed` (`:637`). No depende del silencio inicial: afecta a cualquier cue de inicio por debajo de 3 s.

- [ ] Test en rojo sin silencio inicial: flujo `mine`, un drop marcado, se marca un segundo; el cue de inicio sigue siendo hot cue más CALL.
- [ ] Implementar en la causa, no en el síntoma. Romper una vez por test.
- [ ] Puerta del banco: `silent-beats-before-music` debe pasar a cumplir; quitar marca (pública y, si aplica, la entrada privada), regenerar línea base, actualizar la doc (fallo conocido y la mutación de `soundFromMs`, que ahora debe tumbar el veredicto: repetir esa mutación y apuntarlo).
- [ ] Commit del arreglo; commit aparte de la línea base.

### Cierre (coordinador)

Los tres `tsc -p`, lints, `tsc --build`, build web y suite entera bajo el cerrojo; `/code-review fiabilidad-cues`; pasada de corpus de muestra para comparar «cues donde no suena nada» antes y después; merge a main local sin push.
