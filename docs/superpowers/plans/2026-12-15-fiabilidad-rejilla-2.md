# Fiabilidad de Auto (rejilla), tanda 2: el tempo que Surco oye

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Que Surco oiga el tempo correcto en una pista de tempo fijo y no parta en tramos una rejilla con dos puñados de lecturas.

**Architecture:** En una pista real de tempo fijo (140,000 BPM comprobado por autocorrelación independiente) la estimación gruesa de `detectBpm` da 140,208. El refinamiento por múltiplos del golpe (`src/main/tempo.ts:149-162`) busca el pico en una ventana de ±4 retardos; la autocorrelación de la envolvente alterna de signo en cada retardo, un diente 3,5 retardos antes gana en k=64 y a partir de k=128 el pico verdadero ya queda fuera de la ventana. Con ese tempo todas las lecturas finas derivan 1,5 ms/s, `zonedStretches` (`src/shared/gridEdit.ts:318-389`) se queda con tres grupos sueltos, `splicesOf` (`:686`) corta un escalón en mitad de un hueco de 227 s sin lecturas y un tramo sale de 7 lecturas en 12 s. La tanda 1 ya impide que ese ajuste llegue a pantalla; esta arregla la causa.

**Tech Stack:** TypeScript, vitest, el banco en `apps/desktop/src/scenarios/gridCueBench/`.

**Spec:** `docs/banco-rejilla-cues.md` y la norma del dueño del 15/12/2026: en Auto, no empeorar pesa más que arreglar; en una pista de tempo fijo Auto no puede quedar por debajo del reanálisis de rekordbox.

## Global Constraints

- No se sube ningún namespace de caché ni se fuerza reanálisis: lo ya analizado sigue valiendo; el cambio se nota en lo que se analice o se ajuste a partir de ahora. Si el arreglo no puede cumplirlo, se para y se reporta.
- Ninguna receta del banco que hoy cumple puede dejar de cumplir. Una cifra que empeore en cualquier receta se reporta sin aceptar.
- La línea base solo se regenera con `SURCO_BENCH_ACCEPT=1 npm run bench:update` tras leer cada línea, y cada línea se explica.
- Nada de audio real ni nombres de pistas en el repo. Los tests se construyen con señales sintéticas.
- Un test existente cuya aserción haya que invertir o borrar se reporta al coordinador ANTES del commit.
- Tareas pesadas de una en una bajo `lockf /tmp/surco-heavy.lock`.

## Review Focus

- Envolvente cuya autocorrelación alterna de signo en cada retardo (un peine con dientes a 2 retardos): el tempo sale a menos de 0,01 % del verdadero.
- Pista de 6 minutos a tempo exacto con lecturas finas escasas (dos tercios de las ventanas sin lectura segura): Auto propone un solo tempo o nada, nunca un empalme.
- Rip de vinilo con deriva real y lecturas densas: Auto sigue partiendo en tramos como hoy (las recetas de deriva y empalme del banco no cambian de estado).
- Hueco largo sin lecturas (un break de minutos) entre dos tramos que SÍ están desplazados de verdad y bien medidos a ambos lados: el empalme se conserva.
- Tempo real fuera de la octava o a medio tempo: el refinamiento no salta de octava.

---

### Task 1: El refinamiento del tempo no pierde el pico

**Files:**
- Modify: `apps/desktop/src/main/tempo.ts` (el recorrido por múltiplos, alrededor de :149-162)
- Test: el test vecino de `tempo.ts`
- Modify: `apps/desktop/src/scenarios/gridCueBench/synth.ts` y `recipes.ts` si se consigue un ingrediente sintético que reproduzca el peine

- [ ] Leer `detectBpm` entero y sus tests; instrumentar en un test el recorrido k=2…256 sobre una envolvente sintética con el peine (alternancia de signo por retardo) hasta ver en rojo el salto de 140,000 a ~140,2.
- [ ] Arreglar el recorrido para que siga al pico verdadero (ventana que no se queda corta al doblar k, elección del pico por consistencia con los múltiplos ya resueltos, o ajuste conjunto por mínimos cuadrados sobre todos los múltiplos: elegir lo más simple que pase los tests y explicar por qué).
- [ ] Tests del Review Focus 1 y 5. Romper una vez por test.
- [ ] Si el peine se puede producir desde audio sintético (por ejemplo un bajo a tercios de golpe con armónicos cada 7 Hz, o contenido a la mitad de la tasa de la envolvente), añadir el ingrediente al sintetizador con su test y una receta `fixed-tempo-comb-envelope` que espere rejilla sin tocar. Si no se consigue, decirlo y dejar el test a nivel de función.
- [ ] Puerta del banco; commits.

### Task 2: Un tramo necesita apoyo, y un hueco sin lecturas no es un empalme

**Files:**
- Modify: `apps/desktop/src/shared/gridEdit.ts` (`zonedStretches`, `withoutExcursions`, `splicesOf`, `bentFit`, alrededor de :318-390 y :686-806)
- Test: `gridEdit.test.ts`; recetas y línea base del banco

- [ ] Tests en rojo con las lecturas del caso real reducidas a números sintéticos: tres grupos (13 lecturas en 24 s, 4 en 14 s, 7 en 12 s) con 227 s de hueco, derivando 1,5 ms/s respecto a un tempo 0,15 % rápido: hoy sale un empalme a mitad del hueco y un tramo a 139,96.
- [ ] Regla: antes de empalmar, se prueba si UN tempo explica todos los grupos dentro de la tolerancia (plegando la deriva); si lo explica, no hay empalme. Un tramo cuyo tempo salga de menos lecturas o menos segundos que un mínimo razonado no fija tempo propio. Los mínimos se eligen midiendo en las recetas del banco, no a ojo, y se explican.
- [ ] Tests del Review Focus 2, 3 y 4. Romper una vez por test.
- [ ] Puerta del banco: ninguna receta de deriva o empalme cambia de estado; línea base explicada línea a línea.
- [ ] Commits: arreglo; aparte, línea base + doc.

### Cierre (coordinador)

Pasar el código de la app por las dos pistas reales (solo lectura, script en el scratchpad) y confirmar: la primera sale `fine` en lote y editor con el tempo oído a 140,00; la segunda se mide igual que antes. Suite entera, CI, `/code-review`, muestra de corpus en una copia para contar cuántas rejillas que hoy leen bien cambiarían de veredicto.
