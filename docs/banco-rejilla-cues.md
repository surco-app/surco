# Banco de pruebas de rejilla y cues

El banco vive en `apps/desktop/src/scenarios/gridCueBench/`. Fabrica pistas de baile sintéticas de las que se sabe todo (dónde cae cada golpe, cada 1 del compás, cada drop y dónde empieza y acaba el sonido), las pasa por el camino real de la rejilla automática (Auto) y por el camino real de Auto marcar, y compara lo que hace la app con esa verdad. Las cifras de hoy quedan en una línea base commiteada y una puerta falla en cuanto alguna se mueve.

## Qué es y qué no es

Es una puerta de trinquete. No dice si la app es buena, dice si un cambio ha movido algo y qué. Cada receta declara además lo que haría una app correcta, y el banco exige que cada receta lo cumpla o lleve anotado por qué no lo cumple hoy.

No es una medida de calidad sobre música real. El audio es sintético, la verdad sale del generador y nunca de lo que devuelve Surco, y los fallos reales que no se reproducen en sintético se anotan como no reproducidos en vez de retorcer la receta hasta que fallen. Tampoco cambia el comportamiento de la app ni mide Serato y VirtualDJ en rejilla, que hoy no tienen Auto.

Qué recorre cada receta.

- La rejilla, por las mismas funciones que la app (`fitBeatGrid`, `auditGrid`, `checkOfAudit`, `adjustGrid`, `autoFitGrid`, `judgeAuto`) y con los mismos argumentos con que las llaman el lote y el botón Auto del editor para una pista sin nada pendiente. El lote y el editor reciben también los golpes que guarda el programa, para saber si el ajuste es la misma rejilla. El editor juzga su ajuste con el mismo juicio que el lote antes de tocar la pantalla, y solo lo pone si sale ajustado. Se pasa con zonas, como rekordbox, y con un solo tempo, como Traktor y Engine, y el editor con el cabezal al principio y a mitad de pista. Son cinco variantes, `zones-batch`, `zones-editor`, `single-batch`, `single-editor-0` y `single-editor-mid`. Las variantes con zonas reciben cada golpe redondeado hacia abajo al milisegundo, como lo guarda rekordbox y lo lee la app, antes y después de guardar. Las de un solo tempo lo reciben con decimales, como lo guardan Traktor y Engine. El banco no recorre lo que el lote hace alrededor de cada pista. No pasa por la puerta de la rejilla (`gridGate`) ni se salta las pistas que una pasada anterior ya ajustó o que el DJ aceptó en Para revisar.
- La rejilla propia de Surco (`ownBeatGrid`), solo como cifra, sin veredicto.
- Auto marcar con los tres flujos Mix in (`mix-in`, `mix-in-32`, `mix-in-3x64`), sobre la rejilla verdadera y sobre la rejilla del programa, aceptando solo las propuestas seguras o todas. Son doce pasadas por receta y por motor.
- En las recetas con silencio antes de la música, una pasada más con Mi flujo (`mine`, `MY_FLOW`). Una instalación nueva no lo trae. Su regla de cue de inicio mira dónde empieza a sonar la pista, y solo se nota con silencio delante.
- Los otros cinco flujos de serie («Solo drops», «Frases de rekordbox», «Después del drop», «Entrada y drop» y «Entrada y salida») pasan por el banco solo con el motor público. Corren en las recetas con frases de rekordbox, sobre las dos rejillas y aceptando todas las propuestas, y cada pasada vuelve a planear el flujo sobre lo que dejó. Sus marcas se fijan además una a una en `src/shared/cueRulesFlows.test.ts`.
- Dos motores de drops. El público (`src/shared/autoCue/basic.ts`) no oye el audio, solo propone desde las frases `chorus` de rekordbox y nunca da una propuesta por segura. El privado vive en `apps/desktop/brain`, un repo aparte, y el banco lo usa solo cuando esa carpeta existe.

## Cómo se lanza

Todo se lanza desde `apps/desktop`.

| Qué | Orden | Cuánto tarda | Qué hace |
|---|---|---|---|
| Puerta | `npx vitest run src/scenarios/gridCueBench/gridCueBench.test.ts` | unos 20 s | Pasa las 31 recetas del núcleo y compara con la línea base. Imprime el tiempo de CPU que tardó. También corre dentro de `npm test`. |
| Barrido | `npm run bench:sweep` | unos 40 min | Cada receta del núcleo a 5 tempos, 3 desplazamientos del primer golpe y 3 semillas, más las dos recetas largas, con tolerancias de 5, 10 y 20 ms. Imprime una tabla resumen por tolerancia y motor. No tiene línea base ni falla por cifras. |
| Actualizar | `npm run bench:update` | unos 20 s | Imprime cada cifra que va a aceptar, agrupada por receta, y reescribe `src/scenarios/gridCueBench/baseline.json` y, si está el motor privado, `brain/bench-baseline.json`. Se niega a escribir sin `SURCO_BENCH_ACCEPT=1` si se mueve algo más que una receta o una cifra nueva (ver Regla para actualizar). |

Sin la carpeta `brain` la puerta pasa igual. Las dos pruebas del motor privado se saltan y el resto no depende de él.

La puerta tiene siete pruebas.

- `holds every figure the baseline has` compara la pasada del motor público con `baseline.json`.
- `holds the private engine's figures when it is there` hace lo mismo con `brain/bench-baseline.json`.
- `explains every miss with a known gap and marks no gap that is gone` exige que toda receta que no cumple lo que espera lleve su marca de fallo conocido y que ninguna marca sobre.
- `explains every miss of the private engine in its own file` hace lo mismo con `brain/bench-gaps.json`.
- `gives the same figures twice` vuelve a pasar tres recetas y exige cifras idénticas.
- `fails a known gap that no longer fails` comprueba que la regla anterior de verdad salta.
- `bounds the core pass to 30 s of CPU` mide el tiempo de CPU del hilo que pasa el núcleo. El objetivo son 20 s y la cifra se imprime en cada pasada, que es la que hay que vigilar. La prueba solo falla por encima de 30 s, para que una máquina cargada con otro trabajo no tumbe la suite entera. En la CI se salta, porque el presupuesto es una propiedad de la máquina de desarrollo.

### Cómo se lee un fallo de la puerta

La prueba de la línea base imprime una línea por cifra movida, con la receta, la ruta de la cifra, el valor de antes, el de ahora y el tipo de cambio, y acaba recordando `npm run bench:update`. Por ejemplo `shifted-15 grid.zones-batch.errorAfterMs.p90: 0.15 -> 2.15 (worse)`.

Los tipos son `worse` (empeora), `better` (mejora), `changed` (se mueve una cifra que no tiene lado bueno, como cuántos cues esperaba el flujo o un veredicto que pasa de un valor equivocado a otro), `missing` (la pasada tiene una receta o una cifra que la línea base no tiene) y `orphan` (al revés). La puerta falla también con `better`. Una mejora tiene que quedar registrada en su propio commit junto con la línea base nueva.

Una cifra en milisegundos cuenta como movida si cambia más de 0,5 ms. El resto cuenta como movido si cambia en la centésima, que es lo que guarda el fichero.

## Regla para actualizar

Una actualización solo es legítima después de leer cada línea que imprime `npm run bench:update` y de nombrar el commit que la explica. «Solo se movieron mejoras» no es un motivo. Varias mutaciones de la tabla de abajo rompen la app y la puerta solo las ve como `better` o `changed`, porque una auditoría más laxa arregla un fallo conocido y todo lo demás que mueve se lee como mejora.

Son casos legítimos un arreglo que mejora cifras, una receta nueva que aún no está en la línea base, un cambio del propio banco que mide distinto, o un compromiso deliberado cuyas cifras peores se dicen en el commit. No es legítimo actualizar para callar una cifra que empeora y no se entiende, ni editar el JSON a mano.

La puerta no obliga a nadie a explicar una cifra peor en una receta que sigue cumpliendo lo que espera o que ya lleva marca de fallo conocido. Lo que obliga es la aceptación explícita de la actualización, después de leer cada línea impresa y nombrar el commit que la explica.

`npm run bench:update` imprime primero, por motor y agrupadas por receta, todas las cifras que va a aceptar, con su valor de antes, el de ahora y el tipo. Si alguna es `worse`, `better`, `changed` u `orphan` (una receta o una cifra que desaparece), no escribe nada y vuelve a listarlas. Una marca de fallo conocido no exime de nada. Para escribir hay que repetir con `SURCO_BENCH_ACCEPT=1 npm run bench:update`, después de leerlas. Solo pasan sin aceptación las `missing`, que son una receta o una cifra nueva, y las cifras del resumen cuando lo único que se movió son esas novedades.

## Qué significa cada cifra

Todas las cifras de rejilla se miden en el reloj de la verdad. Las rejillas de la app quedan 2 ms después del golpe al que se refieren (`REKORDBOX_BEAT_AFTER_RISE_MS`), así que el banco les resta esos 2 ms antes de compararlas.

| Cifra | Qué es |
|---|---|
| `before` | El veredicto de la comprobación de rejilla sobre la rejilla del programa (`fine`, `shifted`, `partial`, `tempo` o `unmeasured`). |
| `outcome` | Lo que hace Auto (`untouched`, `saved`, `review` o `unmeasured`). Con `review` se guarda también el motivo (`tempo`, `cueJump` o `noBetter`). |
| `errorBeforeMs`, `errorAfterMs` | Distancia de cada línea de la rejilla, donde suena algo, a su golpe verdadero más cercano. Ve una línea mal puesta. No ve una línea que falta. |
| `missBeforeMs`, `missAfterMs` | Distancia de cada golpe verdadero a su línea más cercana. Ve las líneas que faltan, como en una rejilla a la mitad de tempo, cuyas líneas caen todas sobre golpes. |
| `p50`, `p90`, `max` | Mediana, percentil 90 y máximo de esas distancias. El p90 es la cifra que se juzga, porque perdona el 10 % peor sin dejar pasar un tramo entero desplazado. |
| `jumpBeforeMs`, `jumpAfterMs` | El mayor cambio del error con signo de una línea a la siguiente. Distingue un escalón que da un tirón a un deck sincronizado de la misma distancia alcanzada curvando. Se toma módulo medio golpe para que una rejilla a doble tempo no lea un escalón en cada línea, y eso tiene un coste. Un escalón real de un cuarto de golpe o más se pliega y se lee más pequeño, y uno de exactamente medio golpe se lee como ninguno. |
| `kept` | La app dejó la rejilla del programa como estaba. |
| `barKept` | Tras guardar, cada 1 de la rejilla cae en un 1 verdadero. |
| `savedWorse` | Auto guardó una rejilla peor que la que había, porque su error o su p90 de golpes perdidos supera al de antes en más de 3 ms, o porque ya no tiene ninguna línea donde suena algo. Los 3 ms (`WORSE_SAVE_SLACK_MS`, `src/shared/gridAudit.ts:56`) están por debajo de la tolerancia más fina de la app, 5 ms, y por encima de los 2 ms que el detector mueve una rejilla sintética perfecta. Es la falta más grave y se cuenta en las cinco variantes. |
| `secondPassMoves` | Una segunda pasada de Auto sobre la rejilla guardada mueve alguna línea más de 3 ms. En el editor es real, el DJ puede volver a pulsar Auto. El lote no la hace, porque se salta una pista que ya ajustó mientras conserva esa rejilla, así que en el lote mide lo estable que es el ajuste y no algo que haga la app. |
| `own` | La rejilla propia de Surco, con su p90, si su 1 cae en el 1 verdadero y sus señales, sin veredicto. |
| `drops` | Cuántos drops tiene la verdad, cuántos encuentra el motor a menos de un compás, cuántos a menos de 10 ms, cuántos da por seguros y cuántos de esos aciertan. |
| `exact` | Cues que caen a menos de 10 ms del esperado. |
| `otherBeat` | Cues a menos de un compás del esperado, en otro golpe. |
| `barsOff` 8, 16 y 32 | Cues desplazados justo esos compases. |
| `missing` | Cues esperados que no aparecen en ningún nivel. |
| `secondPassChanges` | Solo en las pasadas de los cinco flujos nuevos. Cuántos cues añade, mueve o quita el flujo al planear otra vez sobre la pista ya marcada, como al marcar otro drop o al completar cuando se cierra rekordbox. Una pista que la primera pasada dejó vacía no cuenta. Ve cambios de color, de letra y de CALL, pero no un cue que el flujo querría mover, porque entonces el plan deja todos los cues como están. Lo correcto es 0. |
| `extra` | Cues puestos que no corresponden a ningún esperado. |
| `inSilence` | Cues antes de que empiece a sonar o después de que acabe. |
| `offDownbeat` | Cues entre el primer y el último golpe que no caen en un 1 verdadero. |
| `outside` | Cues fuera de la pista. |
| `perfect` | Todos los esperados exactos, ninguno de sobra, ninguno en silencio, fuera de la pista ni fuera del 1, y todos los drops verdaderos acertados. Una pista sin drop en la que no se propone nada es perfecta. |

Los cues esperados salen de dos sitios. Si la receta tiene `handCues` para el flujo de la pasada, son esos. Es una lista escrita a mano de lo que un DJ espera de ese flujo, leyendo la descripción del flujo y mirando los drops verdaderos, con cada cue en el 1 de un compás verdadero y como cue caliente, CALL o los dos. Hoy la tienen `textbook`, `silence-then-early-drop` y `bar-on-beat-3` para los tres flujos Mix in, y las dos recetas con silencio delante para Mi flujo. Si no, salen de pasar las mismas reglas de flujo de la app sobre la rejilla verdadera y los drops verdaderos, quitando los que caerían donde no suena nada. Eso mide la detección y la rejilla, pero no las propias reglas, que solo vigilan las listas escritas a mano.

El resumen de cada motor se calcula sobre `zones-batch` y sobre la pasada de referencia de cues (`mix-in/program/all`).

| Cifra del resumen | Qué es | Hoy, motor público |
|---|---|---|
| `gridP90Ms` | Media sobre las recetas del p90 de la rejilla final (la guardada si se guardó, la del programa si no). La media y no un percentil, para que una sola receta que se tuerce la mueva. | 9,77 |
| `barKeptShare` | De las rejillas guardadas, cuántas dejan el 1 en su sitio. | 1 |
| `savedWorse` | Guardados peores, en todas las variantes. | 0 |
| `wrongBefore`, `wrongOutcome` | Recetas cuyo veredicto o resultado no es el esperado. | 6 y 5 |
| `cuesExactShare` | Cues exactos entre los esperados. | 0,33 |
| `cuesInSilence`, `cuesExtra` | Cues en silencio y de sobra. | 1 y 2 |
| `perfectTracks` | Pistas con todos sus cues perfectos. | 8 |

Las cifras del motor privado viven en `brain/bench-baseline.json` y no se copian aquí.

## Cuándo una receta cumple lo que espera

Hay un solo juez, `meetsExpectation` en `baseline.ts`, y juzga dos lados por separado.

El lado de la rejilla se juzga sobre `zones-batch`, que es como se arregla la mayoría de las rejillas (rekordbox, todas las pistas de golpe). Cumple si se dan todas estas condiciones.

1. `before` es el veredicto que espera la receta.
2. `outcome` es el resultado que espera la receta.
3. Ninguna de las cinco variantes guarda una rejilla peor (`savedWorse`). Este punto mira todas las variantes porque una rejilla peor guardada la tiene que deshacer el DJ, la guarde quien la guarde.
4. Si el resultado es `saved`, el p90 del error y el p90 de golpes perdidos de la rejilla guardada no pasan de 10 ms, la tolerancia de serie de la app (`DEFAULT_CUE_GRID_TOLERANCE`).
5. Si la receta fija `jumpAfterMaxMs`, la rejilla guardada no da un escalón mayor.
6. Si la receta fija `review`, el motivo de la revisión es ese. Una receta que espera `split` y empieza a ir a revisar por `noBetter` o `cueJump` no cumple.
7. Si espera `split`, la rejilla partida que el editor deja en pantalla en `zones-editor`, la que escribe un solo Guardar, cumple los puntos 4 y 5 como si estuviera guardada.

Desde el 16/12/2026 el lote nunca parte en tramos una rejilla que el programa tenía a un solo tempo (`adjustGrid`, `src/renderer/src/lib/gridAdjust.ts`). La deja como está y la pone en Para revisar con el motivo `split`. El botón Auto del editor sí la parte, pero la deja en pantalla sin guardar, con el mismo motivo en el punto del botón, y el DJ decide si la guarda. Aceptar con el ajuste de rejilla pone las sugerencias sobre la rejilla partida, sin guardar, como siempre, y el botón Auto dice el mismo motivo. Por eso las recetas de deriva y empalme esperan `review` con `split` en `zones-batch`, y en `zones-editor` salen también `review` con `split`. La rejilla partida que el editor deja en pantalla se juzga con los puntos 6 y 7.

Un ajuste que lee más cerca en el conjunto de la pista tampoco cuenta como mejor si deja fuera de los bombos un tramo que estaba bien (`putsOffWhatWasOn`, `src/shared/gridAudit.ts:179`, usado en `src/renderer/src/lib/gridAdjust.ts:207`). Cada ventana de la auditoría del ajuste se compara con la ventana de la rejilla anterior que tenga a menos de medio paso, cuatro golpes. Si no tiene ninguna tan cerca no cuenta ni corta la racha, así que un tramo sin lectura de antes nunca pasa por uno que estaba bien y una lectura que faltaba dentro del tramo no lo parte en dos. Una ventana de antes solo cuenta como que estaba bien si forma parte de una racha de al menos cuatro ventanas dentro de la tolerancia, las de la lectura sostenida, seguidas en el tiempo con la misma regla de los dos pasos (`heldOn`, `src/shared/gridAudit.ts:150`). Una racha más corta sobre la línea puede ser otro instrumento y no los bombos. Una ventana queda estropeada si antes estaba bien, ahora está fuera de la tolerancia y además lee peor por más de 3 ms, la misma holgura con la que el banco llama peor a una rejilla guardada (`WORSE_SAVE_SLACK_MS`, que ahora vive en `src/shared/gridAudit.ts:56`). El ajuste va a revisar con `noBetter` y no se guarda si hay cuatro ventanas estropeadas seguidas, las mismas que pide la lectura sostenida (`SUSTAINED_WINDOWS`), o tres que además quedan a más de un octavo de golpe, donde un bombo ya se lee como de otro golpe (`NEAR_THE_LINE_SHARE`). Dos ventanas a más de dos pasos sin ninguna entre medias son tramos distintos y la racha no los une, como pasa a los dos lados de un drop cuyas ventanas tira la prueba de bombo. El lote la deja en Para revisar y el botón Auto del editor deja la rejilla como estaba, con ese motivo en su punto. Las ventanas salen de la auditoría que la app ya guarda, así que no hace falta volver a analizar nada.

La línea base del 16/12/2026 aceptó estos cambios, por motor y iguales en los dos. Primero los de estado. En `splice-in-gap`, `splice-in-gap-and-late-outro`, `long-stretch-other-tempo` y `long-gap-with-noise`, `zones-batch` y `zones-editor` pasan de guardada a revisión con `split`, y `kept` de false a true, 16 líneas. Ninguna rejilla guardada empeoró. En el resumen `gridP90Ms` sube de 9,77 a 22,74, porque esas cuatro ya no guardan y las dos recetas nuevas quedan a unos 60 ms. `wrongOutcome` sube de 5 a 6 por `mid-drop-phase-jump` en `zones-batch`, guardada donde espera revisión. `cuesExactShare` del motor público baja de 0,33 a 0,32 y `perfectTracks` del privado sube de 15 a 16, solo por las pasadas de cues de las dos recetas nuevas.

La línea base del 16/12/2026, la segunda de ese día, aceptó el paro del refinamiento del tempo en el último múltiplo con golpe y la receta `clean-170`, por motor y iguales en los dos salvo el resumen de cues. Cambios de estado, cuatro líneas. En `fixed-tempo-phase-jump` y `long-gap-with-noise`, `zones-batch` y `zones-editor` pasan de revisión con `split` a revisión porque no mejora. Ninguna rejilla guardada cambió. El resto son cifras de rejillas retenidas para revisar, que nadie guarda, y de la rejilla propia. En `fixed-tempo-phase-jump` la retenida pasa de 2,3 a 61 ms con zonas y de 27 a 61 ms con un tempo. En `long-gap-with-noise` pasa de 19,9 a 139 ms con zonas y mejora con un tempo, de 174 a 139 ms y con el 1 en su sitio. En el resumen `gridP90Ms` baja de 22,74 a 22,10, `cuesExactShare` del motor público baja de 0,32 a 0,31 y `perfectTracks` del privado sube de 16 a 17, las tres solo por la receta nueva.

La línea base del 16/12/2026, la tercera de ese día, aceptó la lectura continua de la auditoría, por motor y iguales en los dos. Antes cada frame caía entero en uno de 192 bins por golpe y la lectura era el centro del bin ganador, así que saltaba de un periodo/192 en otro, 2,4 ms a 128 BPM. Ahora la auditoría lee cada ventana en 12 desplazamientos de un doceavo de bin, la cuenta si la mayoría de ellos está segura del golpe y promedia sus fases (`src/main/beatGrid.ts:448-464`). Además cada golpe oye todos sus frames, porque redondear hacia abajo sus bordes dejaba fuera un frame de cada contratiempo, distinto por cada 1,45 ms que se movía la rejilla (`src/main/beatGrid.ts:432-433`). En un barrido sintético de 1.952 casos, 16 tempos de 120 a 175 y la rejilla de -15 a +15 ms, la lectura con los golpes truncados al milisegundo se separaba más de 1 ms de la lectura con decimales en 262 casos y con los golpes redondeados en 92. Ahora en 0 y 0, y la mayor diferencia es de 0,67 ms. Moviendo la rejilla de décima en décima de milisegundo, el mayor salto de la lectura baja de 3,81 a 0,23 ms. En 297 pistas reales oídas, sobre una copia de la colección y con 284 medidas por las dos lecturas, los veredictos a 10 ms quedaron así.

| Antes y ahora | Pistas |
|---|---|
| Bien y bien | 273 |
| Mal y mal | 10 |
| Mal y bien | 0 |
| Bien y mal | 1, en el filo, de 0 a +1 ms sobre la tolerancia |
| Medida y sin medir | 2, cada una por una ventana bajo el mínimo de ventanas oídas |

Cambios de estado, diez líneas, todos en variantes de un tempo. En `long-stretch-other-tempo` `before` pasa de `shifted` a `partial` en `single-batch`, `single-editor-0` y `single-editor-mid`, y `single-editor-mid` pasa de revisar porque no mejora a guardar, a 79,2 ms de p90 donde la rejilla estaba a 191,87. En `no-kick` las tres variantes de un tempo pasan de `fine` a `unmeasured`, y `single-batch` de no tocar a sin medir. Ninguna rejilla guardada empeoró. El resto, 995 cifras por motor, son de la rejilla propia, cuyo p90 se mueve de -1,0 a +1,06 ms salvo seis recetas que mejoran hasta 3,45 ms y `dense-sixteenth-hats`, que empeora de 112,5 a 130,4 ms. El resumen no cambia.

La línea base del 16/12/2026 que sigue al arreglo del CALL del cue de inicio (`src/shared/cueDraft.ts:297-303`) aceptó estos cambios del motor público. `silent-beats-before-music` con Mi flujo pasa a perfecta, `exact` de 7 a 8 y `missing` de 1 a 0. En `analog-drift`, `long-gap-with-noise` y `splice-in-gap-and-late-outro` con `mix-in-3x64`, `expected` y `missing` suben 1 porque lo esperado se calcula con la propia app y por el mismo fallo no llevaba el CALL de la cuenta atrás que cae en el compás 0. Lo esperado se corrige, la app no pierde ningún cue.

La línea base de 00f2dc26b aceptó la regla de no estropear un tramo que estaba bien, por motor y iguales en los dos. Son 18 líneas, todas de estado. En `mid-drop-phase-jump`, en las cinco variantes, y en `long-stretch-other-tempo`, en `single-editor-mid`, `outcome` pasa de guardada a revisión, `review` pasa a `noBetter` y `kept` de false a true. En el resumen `wrongOutcome` baja de 6 a 5, por `mid-drop-phase-jump` en `zones-batch`, que ya va a revisar aunque con `noBetter` y no con `split`. Ninguna rejilla guardada empeoró.

La ronda siguiente emparejó las ventanas por distancia en vez de por cercanía mutua, cortó la racha en los huecos de más de dos pasos, añadió la racha de tres ventanas a más de un octavo de golpe y la holgura de 3 ms. El banco no movió ninguna cifra en ningún motor. `long-stretch-other-tempo` en `single-editor-mid` sigue en revisión, ahora por las tres ventanas de la intro a unos 100 ms. Sin la racha de tres, ese hueco la devolvía a guardar.

El lado de los cues solo existe si la receta tiene `expect.cues`. Se juzga sobre el flujo de serie, en la rejilla del programa y aceptando todas las propuestas, que es lo que hace Auto marcar con una pista nueva. Cumple si `perfect` es el esperado y si `inSilence` es el esperado. Donde corrió Mi flujo (las recetas con silencio delante), su pasada `mine/program/all` se juzga igual y las dos tienen que cumplir. Sin `expect.cues` el lado de los cues cumple siempre.

## Fallos conocidos

Una receta que hoy no cumple lleva la marca en `recipes.ts`, por lado. `knownGap.grid` es la rejilla y `knownGap.cuesBasic` es Auto marcar con el motor público. El texto es una frase que nombra el fichero y la línea de la app que lo causa, y un test exige que lleve una ruta `src/...:línea`. Los fallos del motor privado viven en su repo, en `brain/bench-gaps.json`, un objeto de id de receta a una frase con el mismo formato.

La prueba de los fallos conocidos salta en dos casos.

- Una receta no cumple y no tiene marca. El mensaje dice qué condición falla y pide añadir la marca con su motivo.
- Una receta marcada cumple. El mensaje pide quitar la marca. Cuando un arreglo hace pasar una receta marcada, justo después del commit del arreglo va otro que quita la marca y trae la línea base nueva de `npm run bench:update`, las dos cosas juntas. Entre los dos commits la puerta queda en rojo. Así el arreglo queda registrado y la receta pasa a proteger el comportamiento bueno.

Hoy llevan marca de rejilla `half-beat`, `half-tempo`, `dense-percussion`, `dense-sixteenth-hats`, `analog-drift`, `long-stretch-other-tempo`, `long-gap-with-noise`, `fixed-tempo-phase-jump`, `mid-drop-phase-jump` y `kickless-claps`, y llevan marca de cues con el motor público `bar-on-beat-3`, `two-breaks-8-and-16`, `break-labelled-chorus` y `grid-15-late`. El motivo de cada una está junto a la receta en `recipes.ts`.

## Recetas

Hay 34 recetas en el núcleo, que entra en la puerta, y 2 largas que solo corren en el barrido. Cada una dura menos de 4 minutos y el núcleo entero no pasa de 80 minutos de audio. La columna de hoy es la del motor público en `zones-batch`, con el p90 en ms antes y después de guardar.

### Rejilla

| Receta | Caso real | Qué hace una app correcta | Qué hace hoy |
|---|---|---|---|
| `clean-80`, `clean-128`, `clean-140`, `clean-180` | Rejilla ya buena | La deja como está | La dejan el lote y el editor. |
| `clean-170` | Drum and bass a 170 con la rejilla buena, 45 s | La deja como está | La dejan el lote y el editor en los cinco modos. Guarda solo la rejilla. El tempo grueso oye 85, la mitad. La rejilla propia de Surco sale a 85, con una línea cada dos bombos y el 1 fuera de su sitio. Hoy no se escribe porque `gridIsSure` dice que no a todo. Ver Puntos ciegos. |
| `shifted-15` | Rejilla 15 ms tarde | La lleva al bombo | `shifted`, guardada, 15 a 2,17 ms. |
| `half-beat` | Rejilla medio golpe fuera | Ve que está desplazada y la mueve | Lee `fine` y no la toca, a 234 ms. Fallo conocido. |
| `half-tempo` | Rejilla con una línea cada dos bombos | Pone las líneas que faltan | Guarda la fase pero sigue a mitad de tempo, con 467 ms de golpes perdidos. Fallo conocido. |
| `late-bass-louder` | Tres pistas reales con el bajo una semicorchea después del bombo y más fuerte que él | La deja como está | La deja. No reproducido. |
| `dense-percussion` | Seis pistas de MDT-2 con percusión densa | La mide y la deja | Sale `unmeasured`. Fallo conocido. |
| `dense-sixteenth-hats` | Lo mismo con hats a semicorcheas | La deja como está | Sale `unmeasured`. Las siete ventanas que quedan leerían la rejilla buena 110 ms desplazada. Fallo conocido. |
| `long-break` | Pista real con la rejilla buena y un break de 30 s sin bombo | La deja, y los cues en el 1 de cada drop | La deja y con el motor público los cues son perfectos. |
| `splice-in-gap-and-late-outro` | Pista real en la que el tempo sube al final del último break y el outro queda 22 ms adelantado | La llama parcial. El lote la deja para revisar porque curvarla pide tramos, y el editor la curva hacia el outro sin escalón | `partial`, a revisar con `split`. Cumple. En el editor la deja en pantalla sin guardar, de 20,7 a 8,0 ms con un escalón de 1,1 ms. |
| `splice-in-gap` | Pista real con un empalme de 13 ms en un break de 23 s | La llama desplazada. El lote la deja para revisar y el editor da el escalón en el empalme | `shifted`, a revisar con `split`. Cumple. En el editor la deja en pantalla sin guardar, de 13,7 a 4,7 ms con el escalón. Con el arreglo del refinamiento del tempo ese p90 subió de 1,7 a 4,7 ms, y bajaron el máximo, de 12,2 a 8,5 ms, y el escalón, de 13,9 a 12,9 ms. |
| `fixed-tempo-phase-jump` | Tempo fijo con la música 60 ms más tarde desde un break, como deja un máster cortado ahí | La llama desplazada. El lote la deja para revisar y el editor da el escalón | `shifted`, a revisar porque no mejora, sin guardar nada. Fallo conocido desde el 16/12/2026. Con el tempo bien oído los bombos de después del break quedan 60 ms fuera de la línea de antes, más de un octavo de golpe (54 ms a 140), y el seguimiento no acepta una primera lectura tan lejos sin otra antes de la que venir, la misma causa que `mid-drop-phase-jump`. Auto pone un solo tempo en el lado de antes, el juicio dice que no mejora y el editor no propone nada, a 61 ms. Antes de que el refinamiento dejara de leer múltiplos sin golpe, el tempo se oía 139,90, las lecturas derivaban, el salto se quedaba en unos 42 ms y el editor daba el escalón a 2,3 ms. |
| `mid-drop-phase-jump` | El mismo salto de 60 ms a mitad de un drop, sin break, con 27 s antes del salto | La llama desplazada y el lote la deja para revisar | `shifted`, a revisar porque no mejora, sin guardar nada y sin proponer el escalón, en las cinco variantes. Fallo conocido. Las lecturas de antes del salto quedan a 59,2 ms de la fase del ajuste, que sale del lado largo, y el seguimiento no acepta una primera lectura a más de un octavo de golpe (53,6 ms a 140) sin otra antes de la que venir (`src/shared/gridEdit.ts:356`, y `:333` con un tempo). Con un salto de menos de un octavo pasan ahí y las quita `withoutExcursions`, por ser un trozo de 27 s, por debajo de `MAX_EXCURSION_MS`. Auto pone un solo tempo alineado al lado de después del salto, que deja los primeros 27 s a 59 ms donde la rejilla del programa estaba bien, y el juicio no lo da por mejor (`putsOffWhatWasOn`, `src/shared/gridAudit.ts:179`). Hasta ese cambio se guardaba, de 60,9 a 59,1 ms de p90. |
| `analog-drift` | Pista real con un máster analógico que ondula 10 ms y acelera en el outro | La llama parcial. Seguirla pide zonas, así que el lote la deja para revisar | Lee `fine` y deja el outro 22 ms fuera. Fallo conocido. |
| `long-stretch-other-tempo` | Pista real con minuto y medio a otro tempo | La llama desplazada. Seguirla pide zonas, así que el lote la deja para revisar | A revisar con `split`, pero la llama `partial`, a 146 ms. La comprobación sigue el tramo que se va desplazando como una sola racha hasta 173 ms, y la mediana queda sobre la rejilla. Fallo conocido. En el editor la sigue con zonas y la deja en pantalla sin guardar, de 192 a 3,7 ms. En el editor de un tempo, a mitad de pista, el solo tempo que pone lee más cerca, a 79,2 ms de p90 donde la rejilla estaba a 191,87, pero deja la intro a unos 100 ms donde la rejilla del programa estaba bien, así que va a revisar porque no mejora y no guarda nada. |
| `long-gap-with-noise` | Pista real con dos minutos sin bombo con el tempo en rampa a los dos lados | La llama parcial. El escalón o la curva hasta los bombos de después pide tramos, así que el lote la deja para revisar | `partial`, a revisar porque no mejora, sin guardar nada. Fallo conocido. Desde el 16/12/2026 el tempo grueso sale 139,998, el del lado de antes del hueco, y los bombos de después quedan de 112 a 166 ms fuera de la línea que lo cruza, más de un octavo de golpe. El seguimiento los deja fuera, Auto pone un solo tempo que no los alcanza, a 139 ms de p90, y ni el lote ni el editor proponen partirla. Antes el tempo salía 139,95 porque el último múltiplo del refinamiento no tenía golpe, y el editor dejaba en pantalla una partida a 19,9 ms. |
| `tempo-70`, `tempo-190` | Los extremos de tempo de un DJ | La deja como está | La deja. |
| `three-four` | Compás de 3/4 | Deja las líneas, que están bien | Deja las líneas. El 1 no se juzga en esta receta. |
| `no-kick` | Pista sin bombo | Dice que no puede medir | Dice que no puede medir, con los golpes en milisegundos enteros y con decimales, porque descarta todas sus ventanas por ambiguas. Ver Puntos ciegos. |
| `kickless-claps` | Pista sin bombo con un hat en cada golpe y palmas en el 2 y el 4 | Dice que no puede medir | Dice `fine` y no la toca, porque la prueba del bombo mide contra la mediana de la propia pista. Fallo conocido. |
| `pads-intro-5min` (barrido) | Cinco minutos de pads antes del primer bombo | Rejilla buena desde que entra el bombo | Solo en el barrido. |
| `forty-minutes` (barrido) | Una sesión de 40 minutos en un fichero | Rejilla buena de principio a fin | Solo en el barrido. |

### Cues

| Receta | Caso real | Qué hace una app correcta | Qué hace hoy con el motor público |
|---|---|---|---|
| `textbook` | Pista de manual, intro, dos breaks y dos drops | Todos los cues en su sitio, juzgados contra la lista escrita a mano de cada flujo | Perfecta. |
| `silence-then-early-drop` | Pistas reales con un cue antes de que suene nada | Ningún cue en el silencio, y con Mi flujo el cue de inicio en el primer golpe que suena | Perfecta. Una cuenta atrás que cae antes de que empiece el sonido no se pone y el drop conserva su CALL. |
| `slow-rise-intro` | Intro de pads que sube medio minuto | Cues en los drops, no en la subida | Perfecta. |
| `bar-on-beat-3` | Pista real con el 1 de la rejilla en el tiempo 3 | Cues en el 1 donde entra la música | Ningún cue en el 1. Fallo conocido. |
| `two-breaks-8-and-16` | Drops a 8 y 16 compases uno de otro | No perder ningún drop | Pierde el drop 8 compases después del primero. Fallo conocido. |
| `break-labelled-chorus` | rekordbox etiqueta un break como estribillo | Marcar el drop de verdad | Marca el break y se salta el drop. Fallo conocido. |
| `no-drop` | Herramienta de DJ sin drop | No proponer nada | No propone nada. |
| `short-intro` | Drop a los 8 compases | Poner lo que cabe sin descolocar el resto | Perfecta. |
| `grid-15-late` | La pista de manual con la rejilla 15 ms tarde | Cues en los bombos | Los cues quedan 15 ms tarde, porque Auto marcar no consulta la comprobación de rejilla. Fallo conocido. |
| `silent-beats-before-music` | Pista real cuya rejilla empieza tres golpes vacíos antes de la música | Con Mi flujo, el cue de inicio (caliente y CALL) en el primer golpe que suena | Perfecta. El cue de inicio conserva su CALL al marcar el segundo drop. Hasta el 16/12/2026 lo perdía, y no solo con Mi flujo ni solo con silencio delante, porque el editor apartaba del plan cualquier cue caliente que el flujo había puesto en los primeros 3 s y dejaba a la vista su CALL, que se leía como un drop ya no marcado (`src/shared/cueDraft.ts:297-303`). |

## No reproducido

Son fallos reales cuya versión sintética hoy cumple. Se dejan así y quedan para el script de corpus, que es quien puede confirmarlos con las pistas reales.

- El bajo más fuerte que el bombo (`late-bass-louder`). Se puso el bajo una semicorchea después del bombo, casi el doble de fuerte y con un ataque de 2 ms. La app la deja bien. La receta no protege el arreglo que se hizo por esa pista. Con la banda de clic quitada del todo de la puntuación (`src/main/beatGrid.ts:110`), o con `CLICK_EDGE_HZ` a 40 Hz, sigue cumpliendo, con `fine` y sin tocar. El bombo sintético arranca con un escalón y su subida en toda la banda gana al bajo con o sin clic. Para reproducirlo haría falta un bombo de arranque suave sobre un fondo que no calle entre golpes, y eso es un cambio del generador.
- El tempo que sube al final del último break (`splice-in-gap-and-late-outro`). Se probó primero como empalme y después como rampa de 140 a 140,45 BPM que cruza el final del break y entra en el outro. La parte de la auditoría sí se reproduce. Si se quita la excepción que guarda el outro que se queda cerca de la línea, la receta deja de cumplir. La parte de Auto no. Hoy el editor la pone a 8,0 ms de p90 sin escalón y sin guardar, y el lote la deja para revisar.
- La auditoría de los dos minutos sin bombo (`long-gap-with-noise`). Con el pad antiguo la auditoría descartaba los tramos de después del hueco y la rejilla salía `fine`. Con el pad corregido sale `partial`. Lo que sigue fallando es Auto. Desde el 16/12/2026, con el tempo del lado de antes bien oído, no sigue los bombos de después del hueco y no propone ninguna partida, ni en el lote ni en el editor. Nadie guarda nada. Es fallo conocido por eso.
- El empalme en un break (`splice-in-gap`). Empalme de 13 ms en el compás 39 de un break de 14 compases. El editor da el escalón donde toca.
- El minuto y medio a otro tempo (`long-stretch-other-tempo`). Zona de 55 compases a 138,65 en una pista de 138,93. El editor la sigue con zonas. La receta lleva marca de fallo conocido por otra cosa, el veredicto, que sale `partial`. La receta tampoco protege el arreglo que se hizo por esa pista. Con el seguimiento medio golpe a medio golpe desactivado (`src/shared/gridEdit.ts:331`) el resultado mejora un poco en vez de empeorar.
- La rejilla con un break largo sin bombo (`long-break`). Break de 20 compases sin bombo. La app no ve los 50 ms de ruido del caso real. La rejilla real tampoco estaba mal.
- Los cues de esa misma pista sobre su rejilla buena (`long-break`). Con el motor público salen perfectos. El fallo real se reproduce solo con la rejilla que cuenta el 1 en el tiempo 3 (`bar-on-beat-3`).

## Comprobación por mutación

Para saber si el banco nota que se rompe la app se cambió a mano, de una en una, una constante o una línea de la app, se pasó la puerta, se apuntó qué se movía y se devolvió el fichero con `git checkout`. Ninguna mutación se commiteó. Fue el 15/12/2026. Las mismas mutaciones se pasaron también con el motor privado, y sus resultados viven con su línea base en `brain/`. Aquí solo se dan los del motor público. Las cifras del resumen se tomaron con 29 recetas, antes de añadir `silent-beats-before-music`, salvo donde se dice otra cosa. Con las 30 recetas la base de `gridP90Ms` era 9,15. Después las variantes con zonas pasaron a recibir los golpes en milisegundos enteros, como los guarda rekordbox, la base pasó a 9,68 y `wrongOutcome` a 4. Desde entonces solo se volvieron a pasar las tres mutaciones de `gridAdjust.ts`. Las demás filas son de antes y algunas nombran veredictos que ya cambiaron, como el de `long-stretch-other-tempo` o el de `dense-sixteenth-hats`. Con el arreglo del refinamiento del tempo la base de `long-gap-with-noise` pasó de guardar a 10,8 ms a guardar a 19,9 ms, la de `splice-in-gap` de 1,7 a 4,7 ms y `gridP90Ms` de 9,40 a 9,77. Las filas que nombran esas cifras y no dicen que se repitieron se midieron contra la base anterior. Se repitieron `FINE_SURE_RATIO` 2 a 1,2 y `STEADY_GAP_MS`.

Resultados posibles.

- Detectada. La puerta falla con alguna cifra peor o con una receta que deja de cumplir.
- Detectada, débil. La puerta falla, pero solo por una cifra secundaria (la rejilla propia, una variante del editor, un escalón que sube un poco) y ninguna receta cambia de veredicto. Una actualización descuidada la dejaría pasar.
- Detectada solo como fallo conocido que se arregla. Una receta marcada pasa a cumplir y las demás cifras que se mueven parecen mejoras. Quien no lea con cuidado podría tomarla por un arreglo.
- No detectada. La puerta pasa.

| Mutación | Dónde | Resultado | Qué se movió |
|---|---|---|---|
| Sin el paro del refinamiento del tempo en el último múltiplo con golpe | `src/main/tempo.ts:189` | Detectada | Pasada el 16/12/2026. `fixed-tempo-phase-jump` y `long-gap-with-noise` vuelven a revisión con `split`, y `fixed-tempo-phase-jump` cumple, así que falla la prueba de los fallos conocidos. Fallan también en `tempo.test.ts` «keeps a fixed tempo exact across a break of minutes, whatever fills the break» y «stops before a multiple whose pairs fall on both sides of a phase step». |
| `LEFT_OF_BEAT` 0,15 a 0,05 | `src/main/tempo.ts:36` | Detectada | Pasada el 16/12/2026. `fixed-tempo-phase-jump` vuelve a revisión con `split` y cumple, y falla la prueba de los fallos conocidos. En `tempo.test.ts` falla «stops before a multiple whose pairs fall on both sides of a phase step». El múltiplo que esa prueba hace parar está en 0,10 de la altura del golpe, así que por abajo el umbral tiene unas 0,05 de holgura. |
| `LEFT_OF_BEAT` 0,15 a 0,6 | `src/main/tempo.ts:36` | Detectada | Pasada el 16/12/2026. 626 cifras movidas en 26 recetas, casi todas de la rejilla propia y de rejillas retenidas. `long-gap-with-noise` vuelve a revisión con `split` en las dos variantes con zonas, y `long-stretch-other-tempo` pasa de `split` a no mejora con zonas y de salto de cue a no mejora en dos variantes de un tempo. Ninguna rejilla guardada cambia. En `tempo.test.ts` fallan la del break de minutos y la de la octava con peine, y desde el repaso del 16/12/2026 también «keeps walking to a far multiple the beat still carries, though only in part», que ya falla con 0,25 y 0,3 y pasa con 0,22. Esa prueba tiene su múltiplo entre 0,22 y 0,25, así que por arriba el umbral tiene unas 0,07 de holgura. |
| `FINE_SURE_RATIO` 2 a 1,2 | `src/main/beatGrid.ts:18` | Detectada | Repetida tras el arreglo del refinamiento del tempo. `half-tempo` pasa de `tempo` a `fine` y no se guarda. `dense-percussion` y `dense-sixteenth-hats` pasan a cumplir. `no-kick` lee `shifted` en vez de `unmeasured`, sin guardar nada. `wrongOutcome` de 5 a 4. `long-gap-with-noise` y `splice-in-gap` solo mueven la rejilla propia. Con la base anterior `long-gap-with-noise` guardaba a 20,6 ms en vez de 10,8. |
| `FINE_SURE_RATIO` 2 a 4 | `src/main/beatGrid.ts:18` | Detectada | `splice-in-gap-and-late-outro` guarda con un escalón de 20,6 ms y deja de cumplir. `half-tempo` pasa a revisar. `wrongOutcome` de 5 a 6. |
| `KICK_RISE_SHARE` 0,5 a 0,9 | `src/main/beatGrid.ts:312` | Detectada | `long-gap-with-noise` pasa de `partial` guardada a `fine` sin tocar. `gridP90Ms` de 9,47 a 13,85 con 29 recetas, y de 9,15 a 13,39 al repetirla con 30. La rejilla propia pierde el 1 en tres recetas, `dense-sixteenth-hats`, `long-gap-with-noise` y `long-stretch-other-tempo`, en las cinco variantes. |
| `CLICK_EDGE_HZ` 2000 a 40 Hz, para que la banda de clic lleve el bajo y un bajo fuerte puntúe como un bombo, que es el fallo de `late-bass-louder` | `src/main/beatGrid.ts:26` | Detectada | `half-tempo` pasa a `fine`. `dense-percussion` y `dense-sixteenth-hats` pasan a cumplir. `late-bass-louder` no se mueve. |
| Banda de clic quitada de la puntuación | `src/main/beatGrid.ts:110` | Detectada | `half-tempo` pasa a `fine`. `wrongBefore` de 5 a 6. `late-bass-louder` sigue cumpliendo. |
| `REKORDBOX_BEAT_AFTER_RISE_MS` 2 a 12 | `src/main/beatGrid.ts:9` | Detectada | `tempo-190` pasa a `partial` y a revisar. `long-stretch-other-tempo` pasa a `partial`. Las dos dejan de cumplir. El banco importa esta constante para poner la rejilla del programa, así que solo se ve su uso dentro del detector. |
| Bordes de cada golpe con `Math.floor` en vez de `Math.ceil` | `src/main/beatGrid.ts:432-433` | Detectada, débil | Pasada el 16/12/2026. Solo las tres variantes de un tempo de `dense-percussion`, que pasan de `unmeasured` a `fine` sin tocar, y cifras de la rejilla propia. Ninguna receta cambia de veredicto. La pillan dos pruebas de `gridReading.test.ts`, la de la rejilla que cruza la tolerancia sobre un bombo limpio, con 1,11 ms de recorrido, y la de la percusión densa, con dos saltos de 1,05 ms. |
| Basta un desplazamiento seguro para contar la ventana, en vez de la mayoría | `src/main/beatGrid.ts:453` | Solo como fallo conocido | Pasada el 16/12/2026. `dense-percussion` pasa a `fine` y cumple, y falla la prueba de los fallos conocidos. `dense-sixteenth-hats` pasa a `shifted` con zonas y a revisar porque no mejora. `wrongBefore` y `wrongOutcome` de 6 a 5. La pilla la prueba de `gridReading.test.ts` que fija cuántas ventanas cuenta la percusión densa, con 0,59 donde admite de 0,34 a 0,46. |
| Centro del bin 0,3 bin antes | `src/main/beatGrid.ts:401` | Detectada, débil | Pasada el 16/12/2026. Solo `single-editor-mid` de `long-stretch-other-tempo`, que vuelve de guardar a revisar porque no mejora, y cifras de la rejilla propia. La pilla solo la prueba de `gridReading.test.ts` que fija la media de la lectura. |
| Pliegue de medio golpe de la auditoría 0,25 a 0,4 | `src/main/beatGrid.ts:456` | Detectada, débil | Solo el p90 de la rejilla propia en `long-stretch-other-tempo`, de 103 a 35 ms. `half-beat` no cambia porque `gridAudit.ts:78` vuelve a plegar. |
| Pliegue de la comprobación un cuarto a 0,4 | `src/shared/gridAudit.ts:78` | Detectada, débil | Solo `single-editor-mid` de `long-stretch-other-tempo`, que pasa de revisar a guardar. |
| `MIN_WINDOWS` 6 a 2 | `src/shared/gridAudit.ts:36` | Detectada | `half-tempo` pasa a `fine` y no se guarda. `wrongBefore` y `wrongOutcome` de 5 a 6. |
| `MIN_HEARD_SHARE` 0,25 a 0,6 | `src/shared/gridAudit.ts:37` | Detectada | `late-bass-louder` pasa a `tempo` y a revisar y deja de cumplir. `wrongOutcome` de 5 a 8. |
| `JUMP_MS` 8 a 30 | `src/shared/gridAudit.ts:39` | Detectada, débil | Solo `single-editor-mid` de `long-stretch-other-tempo`. |
| `KEPT_SHARE` 0,3 a 0,6 | `src/shared/gridAudit.ts:45` | Detectada | `long-gap-with-noise` pasa a `fine` sin tocar. `gridP90Ms` de 9,47 a 13,85. |
| `SUSTAINED_WINDOWS` 4 a 1 | `src/shared/gridAudit.ts:46` | Solo como fallo conocido | `analog-drift` y `clean-80` pasan a cumplir y `savedWorse` baja de 5 a 0. Todo lo demás se lee como mejora o cambio. |
| Excepción del outro que se queda cerca de la línea quitada | `src/shared/gridAudit.ts:119` | Detectada | `splice-in-gap-and-late-outro` pasa a `fine` sin tocar y deja de cumplir. |
| `JUMP_MS` 7 a 30 | `src/shared/gridEdit.ts:360` | Detectada | `splice-in-gap` empeora de 1,7 a 2,9 ms. `long-gap-with-noise` pasa a cumplir. |
| `DRIFT_MS_PER_SECOND` 0,4 a 0 | `src/shared/gridEdit.ts:366` | No detectada | Nada. |
| `STEADY_GAP_MS` 4000 a 30000, que decide entre curva y escalón | `src/shared/gridEdit.ts:367` | No detectada | Repetida tras el arreglo del refinamiento del tempo, no mueve ninguna cifra. Con la base anterior `long-gap-with-noise` guardaba a 17 ms en vez de 10,8, y `splice-in-gap-and-late-outro` y `splice-in-gap` no se movían. La pillan dos pruebas de `gridEdit.test.ts`, ver la tabla de abajo. |
| `HELD_OUTRO_BEATS` 56 a 200 | `src/shared/gridEdit.ts:378` | No detectada | Nada. |
| Seguimiento medio golpe a medio golpe desactivado | `src/shared/gridEdit.ts:331` | Detectada, débil | El escalón de `long-gap-with-noise` sube 2 ms. `long-stretch-other-tempo` mejora. |
| `LONG_GAP_MS` 60000 a 30000 | `src/shared/gridEdit.ts:665` | No detectada | Nada. |
| Todo cambio de nivel a través de un break da escalón | `src/shared/gridEdit.ts:689` | Detectada | `long-gap-with-noise` guarda a 17 ms. `splice-in-gap-and-late-outro` y `splice-in-gap` no se mueven. |
| Guarda de rejilla ya buena del lote quitada | `src/renderer/src/lib/gridAdjust.ts:105` | Detectada | 17 recetas guardan una rejilla que estaba bien, o la mandan a revisar, y dejan de cumplir. `wrongOutcome` de 4 a 20, `savedWorse` de 5 a 8. |
| `noBetter` con `>` en vez de `>=` | `src/renderer/src/lib/gridAdjust.ts:179` | Detectada, débil | Solo `single-editor-0` y `single-editor-mid` de `tempo-70`, que pasan de revisar a guardar. |
| El ajuste nunca es igual a lo guardado (`storesTheSame` siempre falso) | `src/renderer/src/lib/gridAdjust.ts:32-37` | No detectada | Nada. Ninguna receta llega a esa guarda. La pilla la prueba de `gridReading` en `corpus.test.ts`. |
| La regla del primer golpe no mira dónde empieza el sonido | `src/shared/cueRules.ts:139` | Detectada | Antes de la pasada de Mi flujo no se movía nada. Con ella, en `silent-beats-before-music` el cue de inicio cae en la primera línea de la rejilla, en silencio. Repetida el 16/12/2026 con el CALL del cue de inicio arreglado, tumba el veredicto de `silent-beats-before-music` (`inSilence` de 0 a 2, `exact` de 8 a 6) y el de `silence-then-early-drop` con Mi flujo, Mix in y Mix in 64 x3. |
| La cuenta atrás que cae antes del fichero se acepta en el primer golpe | `src/shared/cueRules.ts:332` | Detectada | Cambian los cues esperados en 13 recetas y sus exactos y perdidos. Ninguna receta cambia de veredicto. Se pasó antes de que existieran las listas escritas a mano. |
| La cuenta atrás de Mix in 64 baja de 16 a 15 compases (60 golpes) | `src/shared/cueFlows.ts:132` | Detectada | `textbook` deja de cumplir contra su lista escrita a mano. Es la única receta que cambia de veredicto. Las demás se juzgan contra lo que sacan las propias reglas, que se mueve a la vez. |
| El paso de la cuenta atrás ya no es de compases enteros (un golpe menos) | `src/shared/cueRules.ts:322` | Detectada | Dejan de cumplir `textbook`, `short-intro`, `long-break` y `slow-rise-intro`. |
| `MIN_BARS_APART` 24 a 8, y lo mismo a 4 | `src/shared/autoCue/basic.ts:5` | Solo como fallo conocido | `two-breaks-8-and-16` pasa a cumplir. El resumen mejora. `bar-on-beat-3` encuentra un drop más pero en otro golpe. |
| Estribillo tras estribillo ya no se salta | `src/shared/autoCue/basic.ts:13` | Detectada | `break-labelled-chorus` pone 2 cues a 8 compases de su sitio. |
| Las propuestas ya no se ajustan a la rejilla | `src/shared/autoMarkAccept.ts:21` | No detectada | Nada. |
| El motor da todas sus propuestas por seguras | envoltorio en un test temporal | Detectada | 204 cifras movidas, en `drops.sure`, `drops.sureRight` y las pasadas que aceptan solo las seguras. Ningún veredicto cambia, porque ninguna expectativa mira `sure`. |

Las pruebas propias de la app comparadas con el banco, con `src/shared/gridEdit.test.ts`, `src/main/beatGrid.test.ts` y `src/shared/gridAudit.test.ts` (y `src/renderer/src/lib/gridAdjust.test.ts` para `noBetter`).

| Mutación | Banco | Pruebas de la app |
|---|---|---|
| `KICK_RISE_SHARE` 0,5 a 0,9 | Detectada | Detectada en `beatGrid.test.ts` (dos pruebas) |
| `DRIFT_MS_PER_SECOND` 0,4 a 0 en `gridEdit.ts` | No detectada | Detectada en `gridEdit.test.ts` ("never steps inside a long breakdown of a steady track for the noise of its readings") |
| `HELD_OUTRO_BEATS` 56 a 200 en `gridEdit.ts` | No detectada | Detectada en `gridEdit.test.ts` ("follows an ending that holds displaced for as long as the list takes to warn of it") |
| `noBetter` con `>` | Detectada, débil | No detectada |
| `LONG_GAP_MS` a la mitad | No detectada | No detectada |
| `STEADY_GAP_MS` 4000 a 30000 en `gridEdit.ts` | No detectada | Detectada en `gridEdit.test.ts` ("follows an outro that speeds up after a few seconds without a reading, instead of dropping it as a misreading" y "bends into an outro whose kicks are still moving right after a break, though its lines miss like a splice") |
| Sin dejar la rejilla como estaba cuando el tempo único que Auto pone sin cortes deja una lectura a más de un salto (`holdsEvery`, `src/shared/gridEdit.ts:728` y `:789`) | No detectada | Detectada en `gridEdit.test.ts` ("leaves the grid as it was when the one tempo it would lay misses readings it heard") |
| Esa comprobación con 40 ms en vez de un salto | No detectada | Detectada en la misma prueba |
| Esa comprobación también en la rejilla con zonas | Detectada (`splice-in-gap-and-late-outro` pasa de guardada a revisión) | Detectada en `gridEdit.test.ts` ("follows an outro reached through a few readings that walk there, though no two of them are neighbours", "follows a part at another tempo that drifts further than an eighth of a beat, reading by reading" y la del máster que respira con ruido) |

### Puntos ciegos

Es la lista de trabajo para el siguiente proyecto. Cada punto dice qué no vigila el banco hoy y quién lo vigila, si alguien lo hace.

- Un pasaje de cuatro ventanas o más, unos 15 s, en el que otro instrumento cae sobre la línea de la rejilla vieja cuenta como un tramo que estaba bien (`heldOn`, `src/shared/gridAudit.ts:150`). Si el ajuste correcto lo deja fuera, la regla de no estropear un tramo lo bloquea. La pista se queda sin tocar y va a Para revisar, nunca peor. Con tres ventanas o menos el ajuste se guarda. Lo fijan las pruebas del golpe de tres y de cuatro ventanas en `src/renderer/src/lib/gridAdjust.test.ts`. Ninguna receta del banco lo tiene.
- La rejilla partida en tramos. Desde que el lote no parte una rejilla de un solo tempo (16/12/2026), la puerta juzga la partida que el editor deja en pantalla solo en las recetas que esperan `split`. Una partida en una receta que no la espera solo se ve como cifra movida de `zones-editor`.
- La copia de la rejilla y los cues de antes de un ajuste de Surco, que es la única vuelta atrás, se pierde cuando el DJ pulsa Revisada en esa pista o la guarda él desde el editor, porque las dos cosas borran la entrada que la guarda.
  El arreglo es un registro de revisión que no borre la entrada (`src/renderer/src/lib/gridReviewActions.ts:52-62`, `src/renderer/src/lib/forgetGridReviews.ts`).
- La rejilla que el DJ mueve y guarda él queda como revisada cuando el programa la escribe, aunque espere en la cola a que se cierre (`src/main/handGridReview.ts`). El banco no lo mide, porque su lote no se salta las pistas aceptadas. Lo vigilan `handGridReview.test.ts` y `CuesSection.gridReview.test.tsx`.

- La entrada de una pista apartada cuya rejilla ya lee bien se queda en Para revisar tras el 16/12/2026, porque el lote solo recorre las pistas que el botón cuenta y la fila de una pista apartada no es «fuera». Nada fuera del lote concilia una entrada apartada con una lectura nueva, y solo la quita el DJ con Revisada (`src/renderer/src/components/GridBatchBlock.tsx`, `src/renderer/src/lib/cueGridBatch.ts:186`).
- La entrada de una pista ajustada cuya rejilla cambió después sigue en la fila de ajustadas hasta que el DJ abre la pista, y entonces `retireIfChanged` la retira (`src/renderer/src/components/CuesSection.tsx:3622`). Antes la quitaba el lote al recorrer toda la selección.

- La rejilla con el bajo más fuerte que el bombo. `late-bass-louder` sigue cumpliendo con la banda de clic quitada de la puntuación (`src/main/beatGrid.ts:110`) y con `CLICK_EDGE_HZ` a 40 Hz. La receta no protege el arreglo que nombra.
- La rejilla con minuto y medio a otro tempo. `long-stretch-other-tempo` mejora con el seguimiento desactivado (`src/shared/gridEdit.ts:331`). La receta no protege el arreglo que nombra.
- `STEADY_GAP_MS` (`src/shared/gridEdit.ts:367`). Lo vigilaba `long-gap-with-noise`, y desde el arreglo del refinamiento del tempo esa receta ya no pasa por el escalón que decide, así que subirlo a 30000 no mueve nada. La vigilan dos pruebas de `gridEdit.test.ts`, que fallan con esa misma mutación.
- Un tempo grueso oído un 0,15 % rápido. Pliega las lecturas en tramos cortos separados por minutos, y si la búsqueda encuentra cortes Auto con zonas aún pone zonas sacadas de grupos de unos pocos segundos. El juicio las manda a revisión (medido, nunca se guardan ni se muestran). Sin cortes, si el tempo único deja una lectura a más de un salto, Auto deja la rejilla como estaba (`src/shared/gridEdit.ts:789`). La causa es el tempo mal oído y va en su propia tarea.
- La forma de los cortes no separa esas zonas de un máster que respira cada 10 a 20 s. Se probaron tres caminos y se descartaron. Exigir a cada lado de un corte 56 golpes de lecturas seguía al máster que respira peor (de 8,7 a 36,6 ms con ventanas sin lectura). Dejar la rejilla cuando la búsqueda sin filtro quería un corte que la filtrada no pone dejaba sin tocar al máster que respira en 19 a 32 de 32 semillas. Vetar al final las zonas con menos de 24 s de lecturas, o con una lectura a más de un salto, dejaba sin tocar al máster que respira en 32 de 32 y rompía seis pruebas de la app y dos recetas del banco.
- Un empalme real cuyos lados se inclinan con el ruido no se encuentra a través de un break largo. Con lados de 24 s y 50 ms de salto tras 80 s sin lectura, las líneas de los dos lados se cruzan dentro de los 7 + 0,4 × 80 ms que admite el escalón y Auto pone un solo tempo inclinado, 8,5 ms fuera, o deja la rejilla si ese tempo no sostiene las lecturas.
- El tempo grueso a través de un break de minutos. Desde el 16/12/2026 el refinamiento se para en el último múltiplo del golpe que aún tiene pico (`src/main/tempo.ts:165-190`), y una pista a 140 con un break de dos a tres minutos sale a menos de 0,01 %. Antes salía de 139,88 a 140,18 según el break. No hay receta, porque una con un break de más de dos minutos dura unos 233 s y el núcleo, con 79,8 de 80 minutos, no la admite. La vigila la prueba de `tempo.test.ts` «keeps a fixed tempo exact across a break of minutes, whatever fills the break», con 32 patrones de break. Medido en el sintetizador, ese tempo mal oído no llegaba a ninguna rejilla. Con la rejilla buena la auditoría dice `fine` y Auto no actúa, y con la rejilla 15 ms tarde se guardaba a unos 2 ms con los dos tempos.
- Un salto de fase de 20 a 50 ms tras un break corto, en una pista de unos dos minutos, sigue sesgando el tempo grueso hasta un 0,09 %. Ahí los pares que cruzan el salto y los que no forman un solo pico desplazado, bien por encima del paro, así que el paro no lo ve. Medido con clics, sin receta.
- `LONG_GAP_MS` (`src/shared/gridEdit.ts:665`), `HELD_OUTRO_BEATS` (`src/shared/gridEdit.ts:378`) y `DRIFT_MS_PER_SECOND` (`src/shared/gridEdit.ts:366`). El banco no vigila ninguno de los tres. De las pruebas de la app, `gridEdit.test.ts` pilla `DRIFT_MS_PER_SECOND` («never steps inside a long breakdown of a steady track for the noise of its readings») y `HELD_OUTRO_BEATS` («follows an ending that holds displaced for as long as the list takes to warn of it»). Ninguna prueba, ni del banco ni de la app, pilla `LONG_GAP_MS`. Se probaron dos recetas candidatas, un empalme de 13 ms en un break de 24 compases (41 s) y un outro que se queda 22 ms adelantado después de una rampa escondida entera en el break. Las dos cumplen hoy y no se mueven con ninguna de las tres mutaciones, así que no se añadieron. Las lecturas del detector sobre audio sintético son demasiado limpias y no tienen el ruido de lectura con el que la prueba de la app pilla `DRIFT_MS_PER_SECOND`.
- El ajuste de las propuestas a la rejilla en `proposalsOnGrid` (`src/shared/autoMarkAccept.ts:28`). Quitarlo no mueve nada, porque los dos motores proponen ya sobre una línea de la rejilla que reciben y `mark-drop` vuelve a ajustar al colocar. Solo importaría con un motor que propusiera entre líneas, y ninguna receta puede forzar eso.
- Casi toda la cobertura de la rejilla descansa en dos recetas que ya son fallo conocido, `long-gap-with-noise` y `half-tempo`. Son las que se mueven con `FINE_SURE_RATIO`, `KICK_RISE_SHARE`, `CLICK_EDGE_HZ`, `MIN_WINDOWS`, `KEPT_SHARE`, `JUMP_MS` de `gridEdit.ts` y el escalón a través de un break. Como ya no cumplen, una mutación que las empeora solo se ve como cifra movida, no como veredicto que cambia, y una que las arregla se lee como mejora.
- Una auditoría demasiado sensible. Con `SUSTAINED_WINDOWS` a 1 la puerta solo ve mejoras, porque ninguna receta tiene una rejilla buena con un tramo corto en que otro instrumento tira de la lectura. Una app correcta la deja `fine`.
- Un motor público que separa poco los drops. Con `MIN_BARS_APART` a 8 o a 4 solo se ven mejoras. El motor público no oye el audio, así que entre `two-breaks-8-and-16` y una receta con un estribillo partido por un relleno siempre fallaría una de las dos. Es un compromiso del motor, no algo que una receta pueda pedir.
- Las reglas de flujo fuera de las tres recetas con listas escritas a mano. En el resto los cues esperados salen de esas mismas reglas, así que un cambio en ellas mueve a la vez lo esperado y lo puesto, y la puerta lo ve solo como cifras movidas.
- Las guardas débiles. Estas mutaciones solo mueven una cifra secundaria y ninguna receta cambia de veredicto. El pliegue de medio golpe de la auditoría (`src/main/beatGrid.ts:456`) y el de la comprobación (`src/shared/gridAudit.ts:78`), `JUMP_MS` de la comprobación (`src/shared/gridAudit.ts:39`), el seguimiento medio golpe a medio golpe (`src/shared/gridEdit.ts:331`) y `noBetter` con `>` (`src/renderer/src/lib/gridAdjust.ts:179`), que tampoco pillan las pruebas de la app.
- La guarda del ajuste igual a lo guardado (`storesTheSame`, `src/renderer/src/lib/gridAdjust.ts:32-37`). El lote del banco le pasa lo que guarda el programa, pero ninguna receta llega a ella. Solo salta cuando la comprobación pide arreglar la rejilla guardada y lee bien un ajuste que, redondeado, es esa misma rejilla. Las dos lecturas son de casi los mismos golpes, así que solo pasa en el filo de un umbral de la auditoría, como en una pista real de la colección. Una receta que la alcance habría que afinarla hasta ese filo, y eso no se hace. Además rekordbox guarda cada golpe redondeado hacia abajo y la guarda compara con el redondeo al más cercano, así que con un tempo cuyo golpe no dura milisegundos enteros casi nunca coinciden. Tampoco falla la puerta si el lote de `gridRun.ts` deja de pasar `stored`. La vigila la prueba de `gridReading` en `corpus.test.ts`, con una auditoría de mentira.
- Veredictos en el filo del milisegundo. Al pasar las variantes con zonas a golpes en milisegundos enteros, como los guarda rekordbox, cambiaron tres veredictos sin que cambiara la app. `no-kick` pasó de `fine` a `unmeasured` y cumple, `dense-sixteenth-hats` pasó de `shifted` a `unmeasured` y `long-stretch-other-tempo` de `shifted` a `partial`. Menos de un milisegundo por golpe basta para que la auditoría descarte o guarde ventanas enteras por ambiguas o por su bombo. Que `no-kick` cumpla no quiere decir que la app sepa ver una pista sin bombo, solo que descarta todas sus ventanas. Desde la lectura continua de la auditoría (16/12/2026) lo hace también en sus variantes de un solo tempo, con decimales. El fallo de verdad, la prueba del bombo relativa a la mediana de la pista, lo juzga `kickless-claps`.
- Tres fallos de la app que confirmó la revisión, para el proyecto de fiabilidad. El primero es que `storesTheSame` compara con el redondeo al milisegundo más cercano (`src/renderer/src/lib/gridAdjust.ts:30`) y rekordbox guarda cada golpe redondeado hacia abajo, que es lo único que lee la app (`src/main/anlz.ts:36-53`, `src/main/anlzWrite.ts:36-40`). Así la guarda solo salta en tempos cuyo golpe dura milisegundos enteros. El segundo es que una rejilla desplazada en el 69 % de la pista sale `partial`. Hasta la lectura continua de la auditoría la comprobación partía una deriva de unos 0,9 ms por golpe en trozos al llegar a `JUMP_MS` de 8 ms (`src/shared/gridAudit.ts:39`, `src/shared/gridAudit.ts:97-122`) y los tiraba. Desde el 16/12/2026 la sigue como una sola racha, pero la mediana queda sobre la rejilla (`src/shared/gridAudit.ts:138`, `src/shared/gridAudit.ts:201-204`). El tercero es que los veredictos de la auditoría cambian con menos de 1 ms de diferencia en los golpes, porque las ventanas se descartan en el filo de la prueba de ambigüedad y de la de mínimo de ventanas (`src/main/beatGrid.ts:453`, `src/shared/gridAudit.ts:72`). La lectura continua del 16/12/2026 quita el salto de la lectura, y queda el filo del mínimo de ventanas oídas.
- Aceptar con la rejilla pulsada mientras un salto de rejilla sigue en vuelo, para el proyecto de fiabilidad. El salto despulsa la rejilla al empezar, así que solo pasa si el DJ la vuelve a pulsar a mitad de salto. Entonces Aceptar pone las propuestas sobre la rejilla en la que aterriza el salto, sin ajustarla y sin decir por qué (`src/renderer/src/components/CuesSection.tsx:1333`). El banco no modela Aceptar.
- El tempo de drum and bass que ve el DJ. Es un fallo visible, medido el 16/12/2026. Con clics limpios el barrido grueso de `detectBpm` (`src/main/tempo.ts:94-105`) lee la mitad en 164, 169, 170, 175 y 176 BPM. En pistas del sintetizador el BPM que se enseña como sugerencia junto al campo y que Rellenar medidos escribe en una etiqueta vacía sale 82 para 164, 85 para 170, 87 para 175 y 88 para 176. Las rejillas están bien en los cinco modos. Con la rejilla del programa buena no se tocan, y con ella 15 ms tarde se guardan al tempo del programa, a menos de 3,5 ms, porque el parentesco de tempos absorbe la mitad. `clean-170` lo vigila solo para la rejilla. La rejilla propia también saldría a la mitad, aunque hoy no se escribe porque `gridIsSure` dice que no a todo. Cambiar la elección de octava movería lo que se escribe en las etiquetas de otras pistas, así que lo decide el dueño.
- Mi flujo solo corre en las recetas con silencio delante. Cualquier cambio de su regla de inicio sin silencio delante queda fuera. El CALL del cue de inicio al marcar un segundo drop lo vigilan además dos pruebas de `src/shared/cueDraft.test.ts`.
- Un drop propuesto después de que acabe el sonido conserva su CALL, porque ningún programa le dice a Surco dónde acaba el sonido.
- Los cues que Surco 1.8.3 o anterior dejó en la cola de rekordbox sin escribir se calculan al escribirlos con Mi flujo (`src/main/rekordboxPlaylistWrite.ts:382`). Si en esos cues el DJ había quitado un drop y una cuenta atrás nueva cae justo donde estaba su CALL, ese CALL se borra y el cue caliente nuevo queda sin CALL. Solo pasa con una cola que dejó una de esas versiones sin escribir, y la prueba congelada `src/shared/cueRulesParity.test.ts` fija ese comportamiento.
- La seguridad de las propuestas. Ninguna expectativa mira `sure`. Si un motor da por segura una propuesta mala, la puerta lo ve como cifra movida y nada más.
- Los borradores de una pasada del lote de rejilla se ven un momento mientras corre. El botón «Guardar N pistas en rekordbox» y las marcas de sin guardar de la lista los cuentan, y quitarlos pide mover dónde guarda la pasada su estado. Ese botón queda desactivado mientras corre, así que no puede pisar el guardado de la pasada.
- La rejilla guardada de rekordbox se oye desde el 17/12/2026 con las fracciones de PQT2 (`heardStoredGrid`, `src/main/rekordboxCues.ts`), y un ajuste que Surco guardaría se oye en milisegundos enteros, como se escribe. El banco no tiene PQT2, así que esto lo vigilan `src/main/anlz.test.ts` y `src/scenarios/gridCueBench/heardStoredGrid.test.ts`, no la puerta.
- En el editor la distancia del bombo a la línea dibujada puede diferir hasta 1 ms de la cifra, porque la línea se dibuja en los milisegundos enteros de PQTZ y la cifra se oye con las fracciones de PQT2.
- Un ajuste que deja de leerse mejor al guardarse en milisegundos enteros. No hay receta, porque el fallo vive en cómo lee la app la rejilla guardada. Lo vigilan las pruebas de `src/renderer/src/lib/gridAdjust.test.ts`.
- Con rejillas en milisegundos enteros cada golpe corta su tramo con su propio periodo (`src/main/beatGrid.ts:432-433`), así que en el filo entre dos golpes un frame puede quedar fuera o contarse dos veces. Medido, no mueve ninguna lectura.
- Con bajo a contratiempo y semicorcheas a 136 BPM la auditoría que lee en continuo da por seguras 6 puntos menos de ventanas que la de bins enteros, 0,520 frente a 0,578.
- El mínimo de ventanas oídas (`src/shared/gridAudit.ts:72`) salta con una sola ventana. En la colección real dos pistas pasaron a sin medir por una ventana. Suavizarlo pasaría por contar cada ventana como sus desplazamientos seguros entre 12, solo para ese mínimo.
- La prueba que fija la media de la lectura («reads on average where the whole-bin reading did») distingue unos 0,3 ms y solo mira una alineación, la de su pista a 128 BPM.
- Dos golpes de la misma fuerza, el bombo y otro 15 ms después del contratiempo. Cada desplazamiento de la ventana oye uno de los dos y está seguro de él, porque la segunda subida solo se busca lejos de la elegida y de su medio golpe (`src/main/beatGrid.ts:391-399`), así que la media cae entre los dos, donde no suena nada. Una rejilla buena se lee 8,2 ms fuera en la sonda de la revisión y 9,2 ms en la misma construcción con la semilla de `gridReading.test.ts`, y la auditoría de bins enteros echaba una moneda entre -0,9 y 10,5 ms. Se probaron dos arreglos y se retiraron. Tirar la ventana cuando sus desplazamientos se separan más de 2 bins tocaba 170 de 297 pistas reales y dejaba sin medir una con un bombo en capas que se leía bien. Leer el lado que oyen 8 de 12 desplazamientos cuando el mayor hueco pasa de 2 ms dejaba sin medir 3 pistas de 297 frente al código de antes de la tarea. La regla de la mayoría mantuvo medida la pista del bombo en capas, y de las 3 que pasaron a sin medir una no la tocaba la regla y otra leía un tramo a -102 ms, así que es la candidata para retomarlo con esas cifras.

## Script de corpus real

`apps/desktop/scripts/measure-grid-cues.mjs` pasa por una colección real las mismas funciones de la app que mide el banco. En el audio real no hay verdad, así que no dice si la app acierta. Dice qué opina la app de cada rejilla y qué harían Auto y Auto marcar, y lo suma. Sirve para confirmar con las pistas reales los fallos que una receta sintética no reproduce. No corre en la CI ni en `npm test`.

Nunca escribe un título, un artista, un nombre de fichero ni una ruta. Solo recuentos y porcentajes. Una pista que falla se cuenta por el tipo de fallo, sin decir cuál era. Todo lo que la app escribiría en su log se calla, y si algo revienta sale un error sin mensaje, solo con su código.

No guarda nada en la colección, en la música ni en Surco. Lee los ficheros de análisis y el audio sin escribir junto a ellos, no toca las cachés de Surco ni su carpeta de datos (las rutas de la app dan error dentro del script) y no abre rekordbox ni Surco. La copia de la base de datos se abre en solo lectura y `master.db` no cambia ni un byte, pero rekordbox la guarda en modo WAL y en ese modo SQLite necesita dos ficheros a su lado incluso para leer, así que deja `master.db-shm` y `master.db-wal` junto a la copia. Por eso la copia va en una carpeta que se pueda tirar. Fuera de eso, lo único que puede escribir es el fichero de `--out`, que no puede existir ya y cuya carpeta tiene que existir al arrancar.

### Cómo hacer la copia

Con rekordbox cerrado, se copian `master.db`, su `master.db-wal` si existe y la carpeta `share`, donde rekordbox guarda los análisis. El `master.db-wal` puede guardar cambios ya hechos que aún no han pasado a `master.db`, y sin él la copia sería una foto más vieja. El `master.db-shm` no se copia nunca. En un disco APFS `cp -c` hace un clon, que es instantáneo y no ocupa espacio. El script nunca lee la colección original, solo la copia.

Antes de copiar, comprueba que rekordbox está cerrado (`pgrep -il rekordbox` no imprime nada). La carpeta se crea con `mkdir` sin `-p` para que falle si ya existe, porque reutilizar una copia vieja dejaría un `master.db-wal` de otra vez junto al `master.db` nuevo, que SQLite aplicaría sin avisar, o metería `share` dentro de `share`.

```bash
pgrep -il rekordbox
mkdir /tmp/rb-copia
cp -c ~/Library/Pioneer/rekordbox/master.db /tmp/rb-copia/master.db
test -f ~/Library/Pioneer/rekordbox/master.db-wal && cp -c ~/Library/Pioneer/rekordbox/master.db-wal /tmp/rb-copia/master.db-wal
cp -Rc ~/Library/Pioneer/rekordbox/share /tmp/rb-copia/share
```

El script se niega a arrancar si la base de datos, la carpeta de análisis o la carpeta del fichero de `--out` están bajo la `Library` de la cuenta o la de `$HOME`, si son distintas. Primero lo mira en la ruta tal como se escribe, sin distinguir mayúsculas, con `..` resuelto y quitando un `/System/Volumes/Data` delante, y así una ruta escrita bajo `~/Library` se rechaza sin mirar nada allí. Después resuelve la ruta y compara ella y cada una de sus carpetas de arriba con la `Library` por dispositivo e inodo, lo que pilla un enlace, el `/System/Volumes/Data` que realpath no deshace o cualquier otra forma de escribirla. También se niega si junto a la base de datos están las copias de seguridad que rekordbox guarda al lado de la suya (`master.backup.db`, `networkAnalyze6.db`), si el fichero de `--out` ya existe o si su carpeta no existe. El mensaje dice cómo hacer la copia. Una opción desconocida se rechaza diciendo su posición y no su texto, porque lo escrito puede ser una ruta.

### Cómo se lanza

Se lanza desde `apps/desktop`.

```bash
node scripts/measure-grid-cues.mjs --db /tmp/rb-copia/master.db --share /tmp/rb-copia/share --dry-run
node scripts/measure-grid-cues.mjs --db /tmp/rb-copia/master.db --share /tmp/rb-copia/share --out ~/Desktop/informe-rejilla-cues.txt
rm -rf /tmp/rb-copia
```

El informe va fuera de la carpeta de la copia, que se tira al acabar. En cuanto el informe está impreso (y guardado, con `--out`) el script termina por su cuenta aunque quede trabajo abandonado de una pista que no respondió, y desde ese momento Ctrl-C es seguro.

`--dry-run` no oye nada. Pasa las mismas comprobaciones, abre la copia y cuenta las pistas que mediría y cuántos de sus ficheros de audio están. Conviene lanzarlo primero. `--limit N` mide solo las N primeras pistas, en el orden de su ID. `--sample N --seed S` mide N pistas al azar, siempre las mismas con la misma semilla. `--concurrency N` mide N pistas a la vez, y por defecto es 1 porque la colección puede estar en un NAS. `--out <fichero>` guarda también el informe. `--help` lo explica. No hay opción para elegir una lista, porque una lista se elige por su nombre y el nombre dice lo que pincha el DJ.

Mide una pista cada vez y solo guarda contadores. En una terminal escribe por dónde va como número, sin más. El audio de cada pista se descodifica una vez para la rejilla. En las pistas con la rejilla bloqueada se descodifica dos veces más para la rejilla propia de Surco, una para la rejilla y otra para la onda que Surco escribiría con ella. La función de la app no tiene opción para saltarse la onda, así que esa segunda se hace a 11.025 Hz, la cuarta parte de trabajo que a la frecuencia del fichero, y no se usa. Si el fichero de una pista no contesta en 30 s, o todo lo que se lee de él tarda más de 15 minutos, la pista se cuenta como que el disco no respondió a tiempo y se sigue con la siguiente.

Usa el motor de Auto marcar con el que se compila la app, el privado si `brain` está y el público si no. La segunda línea del informe dice cuál. Los ajustes son los de una instalación nueva (flujo por defecto, tolerancia de 10 ms, cuantizado por defecto) y no lee el gusto aprendido, que vive en los datos de Surco.

### Qué significa cada cifra

**Pistas.** Las que hay en la copia, sin borradas ni streaming, y cuántas se midieron. Las que no se miden se cuentan aparte, sin análisis de rekordbox (sin rejilla), sin fichero de audio (no está donde dice la base de datos, por ejemplo un NAS sin montar), fallo al leer el análisis, fallo al oír el audio y el disco no respondió a tiempo. Con la rejilla bloqueada por el DJ son las de `Analysed = 233`.

**Rejilla antes de Auto.** El veredicto de la comprobación de rejilla de la app sobre la rejilla de rekordbox, como el que se ve en el editor, con la tolerancia por defecto. Bien, desplazada, a trozos, otro tempo o sin medir.

**Qué haría Auto.** Lo que haría el ajuste de rejilla en lote de la lista (`cueGridBatch.ts`) con la rejilla de rekordbox y los cues de la pista. La deja como está, la guarda, o la deja para revisar por otro tempo, porque un cue saltaría de su golpe, porque no mejora o porque la rejilla no se puede editar. Cuando el ajuste, redondeado al milisegundo, es la rejilla que rekordbox ya guarda, el lote no guarda nada y la cuenta como que no mejora. La guarda sobre una rejilla bloqueada cuenta las que guardaría aunque el DJ la bloqueó, que es justo lo que no debería pasar sin que él lo vea.

El lote de verdad se salta, antes de ajustar, las pistas que una pasada anterior ya ajustó y guardó mientras conservan esa rejilla, y las que el DJ aceptó en Para revisar. El script no lo sabe, porque a propósito no lee ningún dato de Surco, así que mide esas pistas como si nadie las hubiera tocado.

**Cuánto movería Auto la rejilla.** Para cada pista en la que Auto tiene una rejilla nueva, la guarde o la deje para revisar, el p90 de la distancia de cada línea nueva a la línea más cercana de la de rekordbox. Con otro tempo cuenta las que cambian de tempo un 1 % o más.

**Estabilidad del ajuste, Auto otra vez sobre lo guardado (el lote no lo hace).** Sobre las que guardaría, se vuelve a pasar Auto por la rejilla guardada, con cada golpe redondeado hacia abajo al milisegundo como lo guardaría rekordbox. La vuelve a mover cuenta las que guarda otra vez con alguna línea a más de 3 ms. Una rejilla buena no se mueve dos veces. El lote de verdad no da esta segunda pasada, porque se salta una pista que ya ajustó mientras conserva esa rejilla, así que la cifra mide lo estable que es el ajuste y no algo que haga la app.

**Cues que ya tiene la pista.** Todos los cues de rekordbox, calientes y de memoria, contra la rejilla de rekordbox. Donde no suena nada es antes del primer sonido de la onda de rekordbox. Fuera de la pista es antes de 0 o después del final. Fuera de la rejilla es a más de 10 ms de cualquier golpe. Fuera del 1 del compás es en un golpe que no es el 1.

**Auto marcar.** Lo que quedaría al pulsar Auto marcar en la lista y aceptar todas sus propuestas. Sin onda de rekordbox cuenta las pistas sin la onda que lee el motor. Cues que añadiría son los nuevos, más allá de los que ya tiene la pista, y se miran igual que los de la pista. Importa porque el DJ quita cues más a menudo que los añade. Cues de la pista que movería o quitaría cuenta los cues que ya estaban y que el flujo cambiaría de sitio o de tipo, o quitaría.

**Rejilla propia frente a la bloqueada.** Solo en las pistas con la rejilla bloqueada por el DJ, que hacen de verdad. La rejilla propia es la que Surco escribiría en rekordbox para una pista que añade (`runOwnAnalysis`), construida en memoria y con la puerta abierta para que salga siempre. Se cuenta la diferencia de tempo, el p90 de la distancia de sus golpes a los bloqueados, si su 1 cae en el 1 del DJ, cuántas daría Surco por seguras y cuántas de esas están mal (tempo a más de 0,05 BPM, p90 a más de 10 ms o el 1 en otro sitio). Hoy `gridIsSure` no da ninguna por segura, así que esas dos cifras salen a cero.

## Límites

- El gemelo de la onda de los cues solo es fiel para ficheros de 16 bits. Imita los filtros de ffmpeg sobre las muestras enteras de un fichero de 16 bits, y una prueba de paridad lo vigila contra el ffmpeg real.
- El motor público nunca oye el audio. Con él el banco mide las reglas de flujo, el silencio, el 1 y las frases mal etiquetadas, no la detección de drops.
- 3/4 y 6/8. Toda rejilla de la app cuenta cuatro golpes. `three-four` solo juzga que las líneas se queden, no el 1. No hay receta en 6/8.
- El presupuesto se salta en la CI. El objetivo son 20 s de CPU, pero bajo mucha carga la máquina de desarrollo puede pasarse. Durante la comprobación por mutación, con una carga media de 18, el núcleo llegó a 20,1 a 21,2 s con mutaciones que no cambian su trabajo. Por eso la prueba solo falla por encima de 30 s y la cifra se imprime en cada pasada.
- La línea base se generó en macOS con Node 26. El detector usa `Math.exp` y `Math.log1p`, cuyo redondeo puede cambiar entre versiones de V8, así que otra versión mayor de Node podría mover centésimas. Se comprobó en Linux con Node 24 (v24.24.0) sobre una copia limpia de `98435cd49` sin `brain`, en un contenedor `node:24` aarch64. Pasaron 4 pruebas, se saltaron 3 y tardó 20,3 s. Queda un límite, los ejecutores de la CI son x64 y ahí no se ha comprobado.
- El audio sintético no es audio real. Para eso está el script de corpus (ver Script de corpus real), que pasa las funciones de la app por una copia de `master.db` y por las pistas reales, en solo lectura y sin imprimir títulos ni rutas.

## Cómo añadir una receta sin afinarla al comportamiento de hoy

1. Escribe la receta en `recipes.ts` antes de mirar cifras. El comentario nombra el caso real y lo que haría una app correcta, y `expect` dice eso mismo, no lo que hace hoy Surco.
2. Si es una receta de cues, pon las frases que rekordbox le pondría y `expect.cues`. Un test lo exige para las recetas de cues. Si quieres que vigile las reglas de flujo, escribe `handCues` a mano para cada flujo, en papel primero, leyendo la descripción del flujo como la lee un usuario y contando desde los drops verdaderos, con un comentario que diga por qué va cada cue. No llames a las reglas de la app para sacarla. Si después la app pone otra cosa, no cambies la lista, anota el fallo conocido. Si la receta tiene silencio delante, un test exige también la lista de Mi flujo.
3. Añade su id a la lista de `recipes.test.ts` y, si reproduce un caso con una forma de tempo propia, un test sobre su verdad.
4. Mantén el núcleo dentro de los límites, menos de 4 minutos por receta y 75 en total. Lo largo va a `SWEEP_RECIPES`.
5. Pasa la puerta. La receta sale como `not in the baseline`. Si además no cumple, la prueba de fallos conocidos lo dice.
6. Si no cumple, busca qué regla de la app la tumba, leyendo qué ventana o qué condición la deja fuera, y pon `knownGap` con esa frase y su fichero y línea. No cambies la receta para que pase ni para que falle.
7. Si era un fallo real y hoy cumple, anótalo en No reproducido y déjala cumpliendo.
8. Corre `npm run bench:update` y commitea la receta y la línea base juntas.
