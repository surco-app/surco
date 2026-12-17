# Salto de casi medio golpe: plan

Rama `salto-medio-golpe`, worktree `.claude/worktrees/salto-medio-golpe`.

## Por qué

Caso real «Music After Death (Di Carlo Roller Mix)», 151 BPM. Tras una pausa antes del Chorus (~2:44) los bombos vuelven 175 ms tarde respecto a la línea de antes (0,44 de golpe). Hoy Surco pliega medio golpe toda lectura a más de un cuarto de golpe en tres sitios:

- la comprobación, en `foldOf` dentro de `kickedWindows` (`src/main/beatGrid.ts`);
- el chequeo, en `heardWindows` (`src/shared/gridAudit.ts`);
- las lecturas del ajuste, con `offbeatFolded` en `measuredSteady` (`src/shared/gridEdit.ts`).

Plegado, el salto de +175 ms se lee como −24 ms. Auto pone la segunda mitad sobre los charles y, con un solo tempo, guarda una rejilla peor porque la comprobación tampoco ve el error.

La receta `near-half-beat-phase-jump` (`src/scenarios/gridCueBench/recipes.ts`) lo reproduce. Con zonas en el editor sale un error p90 de 197 ms, y con un solo tempo el lote y el editor guardan peor.

## Regla medida

El pliegue existe porque el detector a veces elige el contratiempo. Se midió sobre 189 rejillas con candado de la colección real, sin plegar. En 4 % de pistas hay rachas de 10 a 21 ventanas en el otro medio golpe. Pero en una confusión el contratiempo cae justo a medio golpe, así que la racha plegada queda al mismo nivel que lo de alrededor (diferencia < 4 ms en todas las rachas largas).

Regla, «asentar los medios golpes» (`settleHalves`):

- Lecturas en orden con su desfase crudo `d` en (−P/2, P/2] respecto a la línea de referencia, P el periodo.
- Una lectura está «en el otro medio» si |d| > P/4. Su valor plegado es `d − sign(d)·P/2`.
- Se parten en rachas máximas consecutivas del mismo lado.
- Una racha del otro medio que abarca al menos `MIN_RUN_BEATS = 56` golpes (de la primera a la última lectura; son 8 ventanas de la comprobación) se compara con la racha del lado propio más cercana antes y después que abarque al menos 16 golpes (3 ventanas). Si hay al menos un lado y el nivel plegado de la racha (mediana) difiere de TODOS los lados en más de `SAME_LEVEL_MS = 10`, la racha no se pliega. Cada lectura queda `plegado + s·P/2`, con un mismo signo `s` para toda la racha, el que deja el nivel más cerca del lado de antes (si no hay, del de después).
- Todo lo demás se pliega como hoy.

Con L = 56 golpes y 10 ms, de 189 rejillas buenas solo 2 cambian de lectura, y las dos están mal de verdad: Number One (Euro Mix) de Alexia (tempo que deriva hasta medio golpe) y Show Me The Light de DJ Rosell (desde 3:53 a 116 ms). Música After Death se lee bien.

## Tareas

Toda suite entera, `tsc --build` o build va con `lockf /tmp/surco-heavy.lock`. Los tests de un solo fichero no lo necesitan. Comandos desde `apps/desktop`. Nunca filtrar vitest por ruta desde la raíz.

### Task 1: `settleHalves` en `src/shared/halfBeat.ts`

Función pura con la regla de arriba y sus constantes. Tests en `src/shared/halfBeat.test.ts`, que digan por qué importa cada caso.

- Un salto de 0,44 golpe sostenido tras un hueco se lee crudo.
- Una racha de confusión de 20 lecturas al mismo nivel plegado se pliega.
- Una racha corta (menos de 56 golpes) a otro nivel se pliega.
- Las lecturas que dan la vuelta entre −P/2 y +P/2 dentro de una racha quedan del mismo lado.
- Sin lado propio largo (toda la pista en el otro medio, como Number One) decide el nivel del lado que haya, y si no hay ninguno se pliega.

### Task 2: Comprobación y chequeo

- `kickedWindows`: promediar las 12 lecturas por ventana módulo un golpe entero en vez de medio, sin `foldOf`, y pasar las ventanas que pasan la prueba del bombo por `settleHalves` antes de devolverlas.
- `heardWindows`: el mismo criterio frente a los golpes del programa, en lugar del pliegue por ventana. El envoltorio a ±medio golpe entre vecinas tiene que seguir funcionando.
- `GRID_DETECTOR` de 3 a 4, con su sí del 16/12 noche (volver a medir una vez en segundo plano con `renew`).
- Tests en `beatGrid.test.ts` y `gridAudit.test.ts`: con audio sintético, una rejilla puesta a medio golpe de un tramo largo se lee a medio golpe, y una confusión al mismo nivel sigue leyéndose bien.

### Task 3: Lecturas del ajuste

- `measuredSteady`: desfases crudos respecto a la línea del ajuste y `settleHalves` en vez de `offbeatFolded`.
- `followed` (solo con zonas): una racha de lecturas que no se arrastra desde las anteriores, pero que se sostiene entre sí (vecinas a menos de `JUMP_MS`) durante al menos 56 golpes, abre un nivel nuevo aunque esté a más de P/8 de la línea.
- Con un solo tempo nada cambia: se siguen tomando las lecturas a menos de P/8, y la segunda mitad desplegada se queda fuera.
- Puerta: `near-half-beat-phase-jump` cumple lo que espera sin marca de fallo conocido. Si `fixed-tempo-phase-jump` o `mid-drop-phase-jump` pasan también, se les quita la marca. Si no, se actualiza el texto de la marca.

### Task 4: Línea base y medida real

- `npm run bench:update`, leer cada línea y aceptar con `SURCO_BENCH_ACCEPT=1` nombrando el commit que explica cada cifra.
- `scripts/measure-grid-cues.mjs` sobre una copia de master.db y del share, antes (main) y después, con la misma muestra. Ninguna rejilla buena puede pasar a guardarse peor.
- Pasar Music After Death por el camino del lote y del editor con el script de la scratchpad.

### Task 5: Aviso de análisis de otro audio

Se diseña aparte con boceto. No entra en este plan.
