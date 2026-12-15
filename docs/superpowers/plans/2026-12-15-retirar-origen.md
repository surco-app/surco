# Retirar el fichero de origen: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un ajuste, apagado por defecto, que retira a Originales el fichero de origen de una pista suelta cuando ya está en la carpeta de salida.

**Architecture:** `planDestination` (main/processTrack.ts) decide si el trabajo retira el origen (`retiresSource`). `runProcessTrack` lo retira por el camino que ya usa el cambio de formato en sitio (`deps.removeRenamedOriginal`, que guarda en Originales con `untilChecked`) y lo dice en el resultado (`sourceRetired`). El renderer trata ese resultado como una pista movida y apunta la fila al fichero nuevo.

**Tech Stack:** Electron, TypeScript, React 19, Vitest, i18next.

**Spec:** `docs/superpowers/specs/2026-12-15-retirar-origen-design.md`

## Global Constraints

- Todo desde `apps/desktop` en el worktree `.claude/worktrees/retirar-origen`, rama `retirar-origen`.
- Nombre del ajuste: `removeSourceAfterOutput: boolean`, por defecto `false`.
- Motivo en Originales: `'renamed'`, el existente. No se añade ninguno a `TrashReason`.
- Ningún namespace de caché cambia.
- Comentarios solo de por qué (CLAUDE.md del proyecto). Selectores de test por `data-testid`.
- TDD: cada test se ve fallar antes de implementar, y se muta la implementación para ver que el test la caza.
- Tests sin filtrar por ruta. Suite entera, builds y app de prueba con `lockf /tmp/surco-heavy.lock` y `caffeinate -dims`. Nunca dos tareas pesadas a la vez.
- Ningún test borra ni mueve rutas de `homedir()`, `$HOME` o `~/Library`. Solo carpetas temporales.
- Comprobación de tipos con los tres: `tsc -p tsconfig.web.json`, `tsconfig.node.json` y `tsconfig.scenarios.json`.
- Commits de título solo, en inglés, `git add` de rutas exactas, sin `-a`.
- Textos de UI sin guion largo ni dos puntos de explicación, con tuteo en todos los idiomas.

## Review Focus

1. La comprobación del fichero nuevo falla (no decodifica). El origen sigue en su carpeta. Test en Tarea 2.
2. El origen y el destino son el mismo fichero por otra ruta (symlink, otro montaje). Nada se retira. Test en Tarea 2.
3. Un programa DJ o Music lista el origen. Es pista de biblioteca y no se retira. Test en Tarea 2.
4. El retiro falla (permiso, volumen de solo lectura). La conversión queda bien, el origen se queda y el resultado lo dice con `originalKept`. Test en Tarea 2.
5. Dos filas de la lista cargan el mismo origen. Tras retirarlo, la otra fila no queda apuntando a un fichero que no existe. Test en Tarea 3.

---

### Task 1: El ajuste y la decisión en `planDestination`

**Files:**
- Modify: `src/shared/types.ts` (interfaz `Settings`, junto a `convertBesideOriginal`)
- Modify: `src/main/settings.ts:76` (valor por defecto)
- Modify: `src/renderer/src/lib/settingsDraft.ts:25,154`
- Modify: `src/renderer/src/test/api.ts:44`
- Modify: `src/main/processTrack.ts` (`planDestination`, línea 576)
- Test: `src/main/processTrack.test.ts`, `src/main/settings.test.ts` si existe

**Interfaces:**
- Produces: `Settings.removeSourceAfterOutput: boolean`; `planDestination(...)` devuelve además `retiresSource: boolean`.

`retiresSource` es cierto cuando se cumple todo esto: el ajuste está encendido, la pista no es de biblioteca (`!library`), el destino efectivo es la carpeta de salida (ni `overwriteOriginal`, ni `besideOriginal`, ni `shouldAddToAppleMusic(...)`, ni `musicReplaces`), y el origen no está ya dentro de la carpeta de salida (`!insideFolder(job.inputPath, settings.outputDir) && !inOutputFolder`). Vale tanto si cambia el formato como si no.

- [ ] **Step 1: Tests que fallan** en `processTrack.test.ts`, bloque `describe('planDestination retiresSource')`. Una aserción `expect(plan.retiresSource).toBe(...)` por caso:
  - ajuste apagado, suelta AIFF a AIFF con carpeta de salida → `false`
  - ajuste encendido, suelta AIFF a AIFF → `true`
  - ajuste encendido, suelta WAV a AIFF → `true`
  - ajuste encendido, `library` → `false`
  - ajuste encendido, `addToAppleMusic` en darwin → `false`
  - ajuste encendido, `overwriteOriginal` → `false`
  - ajuste encendido, `convertBesideOriginal` → `false`
  - ajuste encendido, origen dentro de `outputDir` → `false`
  - ajuste encendido, `inOutputFolder` cierto → `false`
- [ ] **Step 2:** `npx vitest run` y ver que fallan por `retiresSource` indefinido.
- [ ] **Step 3:** Añadir el ajuste en los cuatro ficheros y `retiresSource` en `planDestination`, con un comentario en `types.ts` que diga por qué Apple Music queda fuera (Music puede apuntar al fichero).
- [ ] **Step 4:** `npx vitest run` en verde y los tres `tsc`. Mutar una condición (quitar `!library`) y ver un test rojo; restaurar.
- [ ] **Step 5:** Commit `Add the setting that removes a loose source once it is in the output folder`.

### Task 2: Retirar el origen en `runProcessTrack`

**Files:**
- Modify: `src/main/processTrack.ts` (`runProcessTrack`, línea 1221; el retiro existente está en 1548 a 1586 y la comprobación del fichero en 1739 a 1821)
- Modify: `src/shared/types.ts` (`ProcessResult`, junto a `originalKept` en 1605)
- Test: `src/main/processTrack.test.ts`

**Interfaces:**
- Consumes: `retiresSource` de la Tarea 1; `deps.removeRenamedOriginal(input, output)`; `deps.librariesKeepingOriginal`; `deps.isSameFile`.
- Produces: `ProcessResult.sourceRetired?: true`, presente solo cuando el origen ya no está en su ruta.

Orden obligado: el retiro va después de la comprobación del fichero nuevo (`fileCheck`) y solo si esa comprobación da ok. Si `deps.isSameFile(job.inputPath, outputPath)` es cierto no se retira nada. Antes de retirar se pregunta `deps.librariesKeepingOriginal(job.inputPath, outputPath, false)`; si alguna biblioteca lo usa o la lectura falla, el origen se queda y el resultado lleva `originalHeldBy` u `originalKept` como hace hoy `retireOriginal`. Un fallo de `removeRenamedOriginal` no tumba la conversión: se registra con `log.warn` y el resultado lleva `originalKept: true`. Cada origen que debía retirarse y no se retira deja `retire: kept <ruta>: <motivo>` en el log, como los demás.

`removeRenamedOriginal` ya guarda con `untilChecked`, así que con Originales en «Nunca» la copia queda retenida hasta que `settleHeldOriginal` recibe el veredicto final. El plan no toca eso.

- [ ] **Step 1: Tests que fallan**, bloque `describe('removes the loose source once it is in the output folder')`, con `removeRenamedOriginal` como `vi.fn()` en `deps`:
  - ajuste encendido, WAV suelto a AIFF, comprobación ok → `removeRenamedOriginal` llamado con `(inputPath, outputPath)` y `result.sourceRetired === true`
  - lo mismo con AIFF a AIFF (copia)
  - ajuste apagado → no llamado, `result.sourceRetired` indefinido
  - comprobación del fichero no ok → no llamado
  - `isSameFile` cierto → no llamado
  - `librariesKeepingOriginal` devuelve `['rekordbox']` → no llamado, `result.originalHeldBy` igual a `['rekordbox']`
  - `removeRenamedOriginal` rechaza → la promesa de `runProcessTrack` resuelve, `result.originalKept === true`, `result.sourceRetired` indefinido
  - orden: `removeRenamedOriginal` se llama después de la comprobación (comparar `mock.invocationCallOrder`)
- [ ] **Step 2:** `npx vitest run`, ver los fallos esperados.
- [ ] **Step 3:** Implementar en `runProcessTrack` y añadir `sourceRetired` a `ProcessResult` con un comentario que diga qué significa para el renderer.
- [ ] **Step 4:** `npx vitest run` en verde, los tres `tsc`. Mutar (retirar antes de la comprobación; ignorar `isSameFile`) y ver rojo; restaurar.
- [ ] **Step 5:** Commit `Remove a loose source once its copy in the output folder is checked`.

### Task 3: La fila sigue al fichero nuevo

**Files:**
- Modify: `src/renderer/src/hooks/useTrackProcessing.ts:662-722`
- Test: `src/renderer/src/hooks/useTrackProcessing.test.tsx`

**Interfaces:**
- Consumes: `ProcessResult.sourceRetired`.

Con `sourceRetired` la fila se trata como movida: `movedTo` es `result.outputPath`, se quitan las consultas de análisis de la ruta vieja y no se llama a `reclaimFile` sobre ella. Las otras filas que cargaban el mismo origen salen de la lista con `removeTracks(ids, true)`, igual que tras un cambio de formato en sitio (ver cómo lo hace hoy el camino de `inPlace`).

- [ ] **Step 1: Tests que fallan:**
  - resultado con `sourceRetired: true` y `outputPath` distinto → la pista queda con `inputPath === outputPath` del resultado y `reclaimFile` no se llama con la ruta vieja
  - dos filas con el mismo `inputPath`, una convierte con `sourceRetired` → la otra ya no está en la lista
  - resultado sin `sourceRetired` → comportamiento de hoy (la fila conserva su `inputPath`)
- [ ] **Step 2:** `npx vitest run`, ver los fallos.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npx vitest run` en verde, `tsc -p tsconfig.web.json`. Mutar y ver rojo; restaurar.
- [ ] **Step 5:** Commit `Point the row at the output file when its source was removed`.

### Task 4: La casilla en Ajustes > Destino

**Files:**
- Modify: `src/renderer/src/components/settings/DestinationTab.tsx:198-219` (entre `DestinationPicker` y la casilla de `clearListAfterConvert`)
- Modify: `src/renderer/src/components/settings/SettingsPrimitives.tsx:181` solo si `SettingsCheckboxField` no admite `disabled`
- Modify: `src/renderer/src/i18n/locales/{ca,de,en,es,fr,it,ja,pt-BR}.json`
- Test: `src/renderer/src/components/settings/DestinationTab.test.tsx` (añadir `removeSourceAfterOutput: false` al borrador de la línea 54)

**Interfaces:**
- Consumes: `synced.removeSourceAfterOutput`, `patch('removeSourceAfterOutput', v)`.

`data-testid="settings-remove-source"`, `searchId="removeSourceAfterOutput"`. Deshabilitada y atenuada cuando `destination !== 'folder'`; nunca oculta. Al deshabilitarse no cambia el valor guardado.

Textos (claves `settings.removeSourceAfterOutput` y `settings.removeSourceAfterOutputHint`):

| | Etiqueta | Ayuda |
|---|---|---|
| en | Remove the source file | It goes to Originals once the copy is checked. |
| es | Retirar el fichero de origen | Va a Originales cuando la copia está comprobada. |

Los otros seis idiomas se traducen de esos dos usando la palabra que cada idioma ya usa para «Originals» en su fichero y su vocabulario de pista (fr morceaux, it brani).

- [ ] **Step 1: Tests que fallan:**
  - con destino carpeta, la casilla está sin marcar y habilitada; al pulsarla `patch` recibe `('removeSourceAfterOutput', true)`
  - con `overwriteOriginal: true`, con `convertBesideOriginal: true` y con `addToAppleMusic: true` la casilla sigue en el documento y está `disabled`
  - con `removeSourceAfterOutput: true` y otro destino, aparece marcada y `patch` no se llama al renderizar
  - el test de claves de traducción existente pasa con las ocho lenguas
- [ ] **Step 2:** `npx vitest run`, ver los fallos.
- [ ] **Step 3:** Implementar la casilla y los textos.
- [ ] **Step 4:** `npx vitest run` en verde, `tsc -p tsconfig.web.json`, lint de escritorio.
- [ ] **Step 5:** Commit `Show the remove source option under the output destination`.

### Task 5: Escenario, prueba en la app y cierre

**Files:**
- Modify: `src/scenarios/matrix/` (una celda nueva siguiendo el patrón de `cells.ts` y `oracle.ts` para «suelta, carpeta de salida, ajuste encendido»)
- Sin más ficheros de producto.

- [ ] **Step 1:** Añadir la celda a la matriz con su oráculo: tras convertir, el origen no existe en su carpeta, el fichero nuevo existe en la de salida, y Originales tiene una entrada `renamed`. Verla fallar con el ajuste apagado en la celda y pasar encendido.
- [ ] **Step 2:** Suite entera con `lockf /tmp/surco-heavy.lock caffeinate -dims npx vitest run`. Mirar el código de salida, no solo el recuento.
- [ ] **Step 3:** Pasos de la CI: lint de escritorio y web, `tsc --build`, build web.
- [ ] **Step 4:** App empaquetada con perfil temporal (`rekordboxDbPath` inexistente en su `settings.json`, sin activar la ventana). Carpeta de entrada y de salida temporales con un AIFF y un WAV propios. Comprobar en disco: con el ajuste encendido el AIFF se copia y el WAV se convierte, los dos orígenes desaparecen de la entrada y aparecen en Originales, y Restaurar los devuelve. Con el ajuste apagado los orígenes se quedan. Con Originales en «Nunca» los orígenes desaparecen y no hay entrada.
- [ ] **Step 5:** Recorte 3× de la casilla en Ajustes en los ocho idiomas, habilitada y atenuada, y revisión con /apple-design.
- [ ] **Step 6:** Revisión de la rama con /code-review, arreglar todo lo que salga, merge a main local sin push.
- [ ] **Step 7:** Commit de la celda `Cover the removed source in the scenario matrix`.
