# Fiabilidad de Auto (rejilla), tanda 1

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Que el Auto del editor nunca deje en pantalla una rejilla que no mejora la que había, empezando por la que ya está bien.

**Architecture:** Hoy el botón Auto del editor aplica el ajuste en pantalla y solo después lo juzga, para decidir si lo guarda sin preguntar. Lo que no pasa el juicio se queda en pantalla sin guardar, y el DJ lo guarda creyendo que es bueno. El lote juzga antes y no toca lo que ya está bien. Esta tanda hace que el editor juzgue antes de aplicar, con el mismo juicio que el lote.

**Tech Stack:** TypeScript, React, vitest, el banco en `apps/desktop/src/scenarios/gridCueBench/`.

**Spec:** `docs/banco-rejilla-cues.md` (fallo conocido «el Auto del editor no comprueba si ya estaba bien») y la norma del dueño del 15/12/2026: en Auto, no empeorar pesa más que arreglar; ante la duda, no tocar.

## Global Constraints

- Auto solo cambia la rejilla en pantalla cuando el juicio da `adjusted`. Con cualquier otro resultado la rejilla en pantalla queda exactamente como estaba, cues incluidos.
- El juicio del editor y el del lote son el mismo código (`src/renderer/src/lib/gridAdjust.ts`): no se duplica la regla.
- Una rejilla que la comprobación lee como bien no se toca, ni en pantalla.
- Cuando Auto no cambia nada, el DJ lo ve: el motivo se dice con los textos que ya usa el lote (`editor.cues.gridBatch.*`), sin textos nuevos si los existentes sirven; tuteo en todos los idiomas si hace falta alguno.
- Ningún control cambia de tamaño ni se mueve al mostrar ese estado. Selectores de test con `data-testid`.
- No se sube ningún namespace de caché ni se fuerza reanálisis.
- Un test existente cuya aserción haya que invertir o borrar se reporta al coordinador ANTES del commit, diciendo qué deja de hacer la app.
- La línea base del banco solo se regenera con `SURCO_BENCH_ACCEPT=1 npm run bench:update` tras leer cada línea; cada línea se explica en el informe.

## Review Focus

- Rejilla ya bien y el DJ pulsa Auto: nada cambia en pantalla, nada se guarda, y se le dice que ya está en los golpes.
- El ajuste no mejora la medida, movería un cue más de medio golpe, o Surco oye otro tempo: nada cambia en pantalla y se dice cuál de los tres.
- El DJ tiene cambios sin guardar, sugerencias en pantalla o un guardado en cola: Auto sigue sin guardar por su cuenta, y solo aplica en pantalla si el juicio da `adjusted`.
- La comprobación aún no ha medido la pista (sin golpes que medir): Auto no aplica nada.
- El DJ toca algo mientras Surco mide: lo que hizo el DJ no se pisa.

---

### Task 1: El Auto del editor juzga antes de aplicar

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/CuesSection.tsx` (`autoFit`, alrededor de :1898-1960, y el botón `cues-fit-grid`)
- Modify si hace falta: `apps/desktop/src/renderer/src/lib/gridAdjust.ts` (exponer el juicio sin duplicarlo)
- Modify: `apps/desktop/src/scenarios/gridCueBench/gridRun.ts` (`editorPass`, para que el banco siga haciendo lo que hace el editor), `recipes.ts` (marcas `knownGap.grid` que dejen de aplicar), `baseline.json`, `docs/banco-rejilla-cues.md`
- Test: `CuesSection.test.tsx`, tests del banco

- [ ] Leer `autoFit`, `judgeFitted`, `adjustGrid` y cómo el lote decide `fine`; leer cómo el bloque del lote enseña sus motivos; estudiar tres tests vecinos del editor.
- [ ] Tests en rojo, uno por línea del Review Focus.
- [ ] Implementar: calcular el ajuste, juzgarlo, y aplicar en pantalla solo con `adjusted` (y guardar como hoy cuando se cumplen las condiciones de guardar sin preguntar). Romper una vez por test.
- [ ] Enseñar el motivo cuando no cambia nada, en el sitio donde el editor ya enseña el estado de la rejilla.
- [ ] Banco: `editorPass` refleja el nuevo orden; correr la puerta; quitar las marcas de fallo conocido de las recetas que pasen a cumplir por este arreglo y regenerar la línea base explicando cada línea.
- [ ] Commits: el arreglo; aparte, marcas + línea base + doc.

### Cierre (coordinador)

Mirar el botón en la app compilada (recorte 3×) en los estados nuevos; los tres `tsc -p`, lints, suite entera bajo el cerrojo; `/code-review`; después, tanda 2: el tempo estimado (140,21 por 140,00 en `src/main/tempo.ts`) y el empalme con pocas lecturas (`src/shared/gridEdit.ts`), con el banco ampliado para reproducirlos.
