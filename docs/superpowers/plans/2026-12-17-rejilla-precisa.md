# Rejilla precisa Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que la lectura que Surco hace de una rejilla no cambie de veredicto por menos de un milisegundo, que lea la rejilla de rekordbox con la precisión con que rekordbox la guarda, y que lo ya analizado se vuelva a medir una sola vez con todo eso dentro.

**Architecture:** La auditoría (`auditGrid`, `src/main/beatGrid.ts`) mide a saltos de período/192 y su resumen puede saltar un paso entero, o decenas de ms, por un cambio de menos de 1 ms en los golpes. Primero se hace estable la lectura, después se le dan los golpes con sus fracciones (PQT2) solo para oír, y al final se sube el detector una vez y se remide en segundo plano conservando la lectura vieja hasta tener la nueva.

**Tech Stack:** TypeScript, vitest, banco `src/scenarios/gridCueBench`.

**Spec:** `.superpowers/sdd/2026-12-17-rejilla-precisa/investigacion.md` (medidas del 17/12/2026) y la decisión del dueño del 17/12/2026, volver a medir si es lo más fiable, «esto tiene que ser super preciso».

## Global Constraints

- Auto nunca empeora una rejilla. Ante la duda no toca.
- La huella de una rejilla (`gridFingerprint`) no cambia: las fracciones no entran en ella, o se pierden los «aceptado» del DJ.
- Surco sigue escribiendo ceros en PQT2: es la señal de «candado puesto por Surco» que usa el lote.
- Un solo cambio de detector para toda la tanda, en la última tarea. Ninguna tarea anterior sube `GRID_DETECTOR` ni un namespace de caché.
- Remedir no toca bpm, tonalidad, loudness, onda, espectro, cues ni `accepted`.
- Nada de audio real, títulos ni rutas en el repo. Motor privado fuera del árbol público.
- El banco es la puerta. La línea base solo se acepta leyendo lo retenido, agrupado.
- Tests desde `apps/desktop`, un fichero cada vez. Lo pesado bajo `lockf /tmp/surco-heavy.lock`.

## Review Focus

- Una rejilla desplazada 9,6 ms y la misma a 10,4 ms: el veredicto cambia solo ahí, y la lectura cambia 0,8 ms, no un paso.
- Golpes exactos, truncados a ms y redondeados a ms de la misma rejilla: la misma lectura con medio milisegundo de margen.
- Una pista con un break largo o percusión densa: la lectura no salta decenas de ms por 1 ms de cambio en los golpes.
- Una rejilla escrita por Surco (fracciones a cero) lee igual antes y después.
- Una colección ya medida: mientras se remide, los recuentos no bajan a cero ni se deshabilita «Ajustar» para lo ya leído.

---

### Task 1: La lectura de una rejilla no salta por menos de un milisegundo

**Files:**
- Modify: `apps/desktop/src/main/beatGrid.ts` (`auditGrid` y lo que resume su lectura)
- Test: `apps/desktop/src/main/beatGrid.test.ts`

- [ ] Reproducir con el sintético del banco los dos fenómenos medidos: (a) truncar los golpes a ms mueve la lectura un paso entero de 2 a 3 ms en el 17,5 % de los casos; (b) el caso real de un salto de decenas de ms por menos de 1 ms (buscar qué lo produce: el plegado a medio golpe, la elección entre dos picos, la mediana sobre pocas lecturas). Decir la causa de cada uno con cifras antes de tocar nada.
- [ ] Tests en rojo: para una rejilla y la misma con cada golpe movido menos de 1 ms (exactos, truncados, redondeados), la lectura difiere menos de 1 ms, en un barrido de desplazamientos 0 a 15 ms y tempos 120 a 175 con semillas; y el caso (b) no salta.
- [ ] Implementar la lectura continua: interpolar el pico entre pasos (la autocorrelación del tempo ya interpola así en `tempo.ts`) o medir sobre los golpes con resolución de muestra, lo que el código admita con el cambio menor. Sin cambiar el significado de la tolerancia.
- [ ] Banco: pasar la puerta SIN aceptar. Traer lo retenido agrupado: cambios de estado (cada uno explicado), rejillas guardadas que empeoran más de 1 ms, resto. Las cifras se moverán porque la lectura cambia: eso se acepta al final de la tanda, no aquí, salvo que la puerta impida seguir.
- [ ] No subir `GRID_DETECTOR`.

### Task 2: Oír la rejilla de rekordbox con sus fracciones

**Files:**
- Modify: `apps/desktop/src/main/anlz.ts`, `apps/desktop/src/main/rekordboxCues.ts` y quien pide la auditoría de la rejilla guardada
- Test: los vecinos

- [ ] PQT2 guarda un u16 por golpe con los µs por debajo del ms de PQTZ (medido en 1.581 pistas). Leer la rejilla para OÍR como PQTZ + PQT2 cuando el número de golpes, el primero y el último cuadran; si no cuadran, PQTZ solo. La huella y todo lo que identifica la rejilla siguen saliendo de PQTZ.
- [ ] Tests con los fixtures existentes: fracciones presentes, a cero (rejilla de Surco: misma lectura que hoy), y recuento que no cuadra.
- [ ] La señal de «candado puesto por Surco» no cambia. Anotar en la doc el hallazgo de que el análisis propio de Surco escribe fracciones y parece «de rekordbox» para esa señal, y que rekordbox vacía PQT2 al fijar una rejilla.

### Task 3: Volver a medir una vez, sin que la lista se quede a ciegas

**Files:**
- Modify: `apps/desktop/src/main/beatGrid.ts` (`GRID_DETECTOR`), `apps/desktop/src/main/beatGridCache.ts` (`heardAgain`), el barrido de la lista (`useGridChecks`), el registro de Para revisar
- Test: los vecinos

- [ ] Subir el detector una vez. Invalida el ajuste de tempo (`beat-grid-v4`) y la auditoría; no toca bpm, tonalidad, loudness, onda, espectro, cues ni `accepted`.
- [ ] La lectura vieja se conserva y se enseña hasta tener la nueva: los recuentos no bajan a cero y «Ajustar» no se deshabilita por lo ya leído. El barrido de la lista remide en segundo plano con su prioridad baja, no solo al abrir la pista.
- [ ] Las entradas de Para revisar con motivo `tempo` o `noBetter` se vuelven a juzgar con la lectura nueva: las que ya leen bien salen solas, las demás se quedan.
- [ ] Medir en una copia de la colección el tiempo total y que la app no se bloquea más de 100 ms.
- [ ] Banco: aceptar la línea base de la tanda leyendo lo retenido.
