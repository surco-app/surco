# Banco de pruebas de rejilla y cues

Fecha 15/12/2026. Rama `banco-rejilla-cues`. Primer proyecto de la mejora grande de rejilla automática y Auto marcar.

## Intención

La rejilla automática y Auto marcar son las dos funciones estrella de Surco y Vicent quiere que sean perfectas. Hoy su calidad se mide con scripts sueltos que viven en carpetas temporales y con la colección privada de Vicent. Las constantes del detector están calibradas con pistas concretas (Symbol, Arnika, Blackhole, Eternity, Jetlag, Do iT) y nada en el repo avisa si arreglar una rompe otra. Auto marcar no tiene ni un escenario.

Este proyecto deja en el repo un banco que dice, con cifras y en cada cambio, cuánto aciertan las dos funciones. Es la puerta por la que pasarán todos los arreglos de fiabilidad, los flujos nuevos y la UI que vienen después.

## Objetivos

1. Un generador de pistas sintéticas con semilla que devuelve el audio y la verdad exacta de la pista.
2. Un corredor que pasa cada pista por el camino real de la rejilla y por el camino real de Auto marcar y saca métricas.
3. Recetas con nombre que reproducen los fallos reales conocidos. Las que hoy fallan quedan anotadas como fallo conocido.
4. Una línea base commiteada y un test que falla si cualquier métrica empeora.
5. Un script opcional de solo lectura para pasar las mismas métricas sobre una copia de `master.db`.

## Fuera de alcance

- Arreglar el detector, el ajuste, el juicio, la detección de drops o las reglas de flujo. Aquí no cambia el comportamiento de la app.
- UI.
- Audio real o datos de la colección dentro del repo.
- Cambiar un namespace de caché.
- Medir Serato y VirtualDJ en rejilla, que hoy no tienen Auto.

## Lo que sería un fracaso aunque funcione

- Un banco verde porque está afinado al comportamiento de hoy. Cada receta de fallo conocido tiene que fallar hoy por el mismo motivo que la pista real, y la verdad de cada pista sale del generador, nunca de lo que devuelve Surco.
- Un banco que no detecta cambios. Se comprueba mutando constantes del detector y viendo moverse las cifras.
- Un banco tan lento que se deja de pasar.

## Restricciones

- Una sola tarea pesada a la vez con `lockf /tmp/surco-heavy.lock`; suites largas con `caffeinate -dims`.
- Nada toca `~/Library`, `~/Library/Pioneer` ni la colección real. El script de corpus solo abre copias que se le pasan por argumento y solo imprime cifras, nunca títulos ni rutas.
- El motor privado de drops (`apps/desktop/brain`, fuera de git) puede no existir. El banco tiene que funcionar con el motor público y con el privado.
- Comentarios solo de por qué, en inglés como el resto del código.

## Caminos considerados

**A. Un solo generador de audio que alimenta las dos funciones (elegido).** La pista sintética es PCM a 44.100 Hz hecha de secciones. La rejilla la oye remuestreada a 11.025 Hz, como en la app. Auto marcar recibe la onda que Surco ya calcula del audio para los programas sin rekordbox (`traktorDropInput`). Una receta sirve para medir la rejilla, el 1 del compás y los cues a la vez, que es donde las dos funciones se rompen juntas (Carte Blanche tenía cues en el tiempo 3 por el 1).

**B. Dos generadores, uno de audio para la rejilla y otro de `DropInput` para los cues.** Ya existen los dos en pequeño (`danceTrack` en `beatGrid.test.ts`, `track()` en `brain/src/dropDetect.test.ts`). Es más barato, pero no mide la cadena entera y el de cues se salta justo lo que falla, que es pasar del audio a la onda y a la rejilla.

**C. Solo corpus real.** Es la medida más fiel, pero no puede vivir en el repo ni correr en la CI, y no se puede pedir la colección a un DJ.

Se elige A, con C como segunda medida opcional. Lo de B que ya existe se queda donde está.

## Diseño

### La pista sintética

Una receta describe la pista y el generador devuelve `{ pcm, sampleRate, truth }`. El audio se sintetiza a 44.100 Hz, porque la onda de los cues se calcula a la frecuencia del fichero y a 11.025 Hz los hats la colorean distinto. El detector de rejilla recibe ese mismo audio remuestreado a 11.025 Hz.

Parámetros de la receta:

- Tempo, posición del primer golpe y duración.
- Secciones en compases, cada una de un tipo (silencio, intro de pads, intro con bombo, break, subida, drop, outro) que decide qué suena: bombo, bajo, hats, pad.
- Carácter de la percusión: bajo a contratiempo, bajo una semicorchea después más fuerte que el bombo, hats en semicorcheas, percusión densa fuera del bombo, shuffle.
- Tempo que cambia: deriva lineal, rampa, zonas con otro BPM, empalme de N ms en un punto.
- Compás: 4/4 por defecto, 3/4 y 6/8.
- Anacrusa: golpes antes del primer 1.
- Silencio al principio y al final.
- Semilla del ruido.

La verdad que devuelve:

- Todos los golpes en ms, cada uno con su número dentro del compás.
- Las zonas de tempo.
- Dónde empieza y dónde acaba de sonar.
- Primer y último bombo.
- Las fronteras de sección y los drops (el 1 del compás donde entra cada sección de tipo drop).

La rejilla del programa, que en la app viene de rekordbox, Traktor o Engine, se deriva de la verdad con una alteración elegida en la receta: exacta, desplazada N ms, medio golpe fuera, el 1 en otro golpe, BPM a la mitad o al doble, un solo tempo en una pista con deriva. Así se mide tanto que Auto arregle lo malo como que no toque lo bueno.

### El corredor de rejilla

Para cada receta, por las mismas funciones que usa la app (`fitBeatGrid`, `auditGrid`, `checkOfAudit`, `autoFitGrid`, `judgeFitted`, y `ownBeatGrid` con sus `GridSignals`):

- Error de cada golpe de la rejilla ajustada contra la verdad: p50, p90 y máximo.
- Si el 1 del compás queda en su sitio.
- Veredicto de la auditoría antes del ajuste, contra el que tocaba (bien, desplazada, parcial, tempo, sin medir).
- Qué decide el juicio (guardar, revisar y por qué) contra lo que tocaba. Guardar algo peor que lo que había es la falta más grave y se cuenta aparte.
- Si una segunda pasada de Auto vuelve a mover la rejilla.

Entradas del juicio:

- El borrador de cada receta lleva cues puestos sobre la verdad (un hot cue en el 1 de cada drop y de cada cambio de sección), para que el motivo «un cue se sale de su golpe» pueda saltar.
- Tolerancia de 10 ms, que es la de serie. El barrido ancho pasa también 5 y 20.
- Se reproducen las dos llamadas tal como son hoy. La del editor pasa el cabezal y la rejilla del programa como `bars` y solo juzga si la comprobación ya está medida (`CuesSection.tsx:1865`, `:2336`). La del lote pasa cabezal 0 y sin `bars` (`gridAdjust.ts:52`).
- De `ownBeatGrid` se mide el error de golpe y el 1, y se anotan sus `GridSignals` sin veredicto, porque `gridIsSure` hoy devuelve siempre falso.

Se pasa con zonas (como rekordbox) y con un solo tempo (como Traktor y Engine), y en este segundo caso con el cabezal en 0 y a mitad de pista, porque hoy editor y lote no llaman igual.

### El corredor de cues

Para cada receta, y para cada flujo de serie (`BUNDLED_FLOWS`):

- La onda sale del audio. En la app las tres bandas (cortes a 150 y 400 Hz) las separa un grafo de filtros de ffmpeg (`src/main/cueWaveWords.ts:70-78`) y `createCueWaveWords` hace el resto. El banco no puede lanzar ffmpeg en cada receta, así que lleva un gemelo de esos filtros en TypeScript que alimenta al `createCueWaveWords` real. Un test de paridad escribe una receta a WAV, la pasa por el camino real con ffmpeg y exige que las dos ondas coincidan. Si el grafo de la app cambia, ese test lo delata.
- La rejilla que recibe el motor es, por turnos, la verdad y la rejilla alterada de la receta.
- Las frases de rekordbox son opcionales en la receta, y pueden venir bien o mal etiquetadas (un break marcado como estribillo).
- Motores. El público (`src/shared/autoCue/basic.ts`) no oye el audio, solo propone desde frases `chorus` y nunca da una propuesta por segura. Con él el banco mide las reglas de flujo, el silencio, el 1 y las frases mal etiquetadas, y se pasa siempre. El privado (`apps/desktop/brain`, repo aparte ignorado por git) es el que llevan las builds y el que de verdad detecta drops. El banco lo carga con un import dinámico cuando la carpeta existe, sin tocar el alias de `vitest.config.ts`, que seguirá apuntando al público para el resto de la suite. En el worktree `brain` no está, así que se enlaza con un symlink a la del checkout principal y solo se lee.
- Las propuestas se aceptan por el camino de la app (`dropsOnGrid`, `acceptOnDraft` con `mark-drop`, `flowOutcome`), una vez solo las seguras y otra todas, que es lo que hace hoy el marcado de pistas nuevas.
- Contexto de aceptación fijo: casillas de rekordbox (A a H y CALL), cuantización de serie, `strong` de serie y `soundFromMs` sacado de la onda con la misma regla que usa la app (altura mayor que 0).

De dónde salen los cues esperados:

- Para todas las recetas, de pasar las mismas reglas de flujo reales sobre la rejilla verdadera y los drops verdaderos. Eso mide la detección y la rejilla.
- Además, propiedades que tienen que cumplirse siempre y no dependen de las reglas: ningún cue donde no suena nada, ninguno fuera de la pista, ningún cue de flujo fuera de un 1 verdadero.
- Y esperados escritos a mano solo en la receta de manual, donde no hay duda (el drop menos 16, 32 y 48 compases según el flujo), para que un fallo de las propias reglas no pase sin verse.

Métricas sobre los cues finales, contra los que el flujo debería haber dejado según la verdad:

- Exactos.
- En el compás correcto pero otro golpe.
- A 8, 16 o 32 compases del sitio.
- En silencio.
- De sobra y que faltan.
- Pistas con todos sus cues perfectos.
- De los drops: encontrados, acertados, y acierto entre los que el motor da por seguros.

### Recetas con nombre

Cada una lleva el nombre del caso real en un comentario y lo que se espera. Lista mínima:

Rejilla
- Limpia a varios tempos de 80 a 180. Tiene que quedar perfecta y sin tocar.
- Desplazada 15 ms, medio golpe fuera, BPM a la mitad.
- Bajo una semicorchea después más fuerte que el bombo (Jetlag).
- Percusión densa con bombo claro, que hoy sale «sin medir» (las 6 de MDT-2).
- Break largo sin bombo en medio (Carte Blanche, +50 ms de ruido).
- Empalme real en un hueco sin bombo y final desplazado (Symbol).
- Deriva analógica (Rachel Auburn) y tramo largo a otro tempo (Eternity).
- Hueco largo con ruido (Arnika).
- Intro larga de pads de más de 4 minutos.
- Tempo de 70 y de 190.
- 3/4.
- Pista de 40 minutos.
- Sin bombo en toda la pista. Tiene que salir «sin medir», no «perfecta».

Cues
- Intro, break, drop, break, drop, outro de manual.
- Silencio de 5 s al principio con el drop pronto, para que la cuenta atrás caiga antes de que suene nada.
- Intro que tarda en subir.
- El 1 de la rejilla en el tiempo 3 (Carte Blanche).
- Dos roturas a 8 y 16 compases una de otra.
- Break etiquetado como estribillo por rekordbox.
- Pista sin drop. El motor no debería proponer nada.
- Intro corta donde no caben 16 compases.
- Rejilla desplazada 15 ms.

El plan puede añadir recetas. No puede quitar estas sin decirlo.

### Línea base y puerta

- Un JSON commiteado con las métricas de cada receta y un resumen.
- Un test compara la pasada con la línea base. Falla si una métrica empeora más allá de una holgura pequeña y fija, y también si mejora sin que se actualice la línea base, para que la mejora quede registrada en su commit.
- Las recetas que hoy fallan llevan `knownGap` con el motivo. Un fallo conocido que pasa a acertar obliga a quitar la marca.
- Si la versión sintética de un fallo real resulta que hoy acierta, se anota como «no reproducido» en el informe y se deja acertando. No se retuerce la receta hasta que falle. Esos casos quedan para el script de corpus, que es quien los puede confirmar con las pistas reales.
- La línea base se regenera con un script de `package.json`, nunca a mano.
- La línea base del repo lleva la rejilla entera y los cues con el motor público. La de los cues con el motor privado vive dentro de `brain/`, se regenera con el mismo script y se compara igual cuando la carpeta existe.

### Dónde corre

- Un núcleo de recetas cortas entra en `npm test` y tiene que tardar menos de 20 s en total.
- El barrido ancho (cada receta por una rejilla de tempos, desplazamientos y semillas) va detrás de un script propio, como los `sweep` que ya hay.
- El generador y los corredores viven junto al código que miden, en `apps/desktop/src`, sin entrar en el bundle de la app.

### Script de corpus real

Como `scripts/measure-fit.mjs`: empaqueta el TypeScript de la app en memoria, abre en solo lectura una copia de `master.db` y la carpeta de análisis que se le pasen, y saca las mismas métricas donde hay verdad disponible (rejillas bloqueadas por Vicent para tempo y el 1; arranque del bombo en el audio para desfases de pocos ms; hot cues guardados para los cues). Aplica el adelanto de códec de los MP3, que el arnés anterior no aplicaba. Imprime solo recuentos y porcentajes. No corre en la CI.

- Una rejilla bloqueada por Vicent es `Analysed = 233` en `djmdContent`.
- Lee el audio de las pistas a las que apunta la copia, solo en lectura, como ya hicieron las mediciones del 08/12 y el 14/12. No escribe junto a ellas.
- Es la última tarea del plan y no bloquea el resto. Sus métricas son el mismo módulo que usa el banco, ya probado. Se da por bueno cuando corre sobre una base de datos de fixture sintética en un test y cuando yo lo paso una vez sobre una copia real con rekordbox cerrado y las cifras cuadran con `docs/rejilla-propia-medicion.md`.

### Comprobación del propio banco

Antes de darlo por bueno:

- Cada receta de fallo conocido falla por el motivo del caso real. Se comprueba leyendo qué ventana o qué regla la tumba, no solo el número.
- Mutación a mano de al menos seis constantes y el banco tiene que moverse con cada una: `FINE_SURE_RATIO`, `KEPT_SHARE`, `KICK_RISE_SHARE`, los dos `JUMP_MS` (`gridEdit.ts:360` y `gridAudit.ts:24`, que son distintos), `MIN_BARS_APART` del motor público y, con el privado presente, su umbral de «segura».
- Dos pasadas seguidas dan cifras idénticas.

## Decisiones tomadas por mí

- Audio sintetizado a 44.100 Hz mono y remuestreado a 11.025 Hz para la rejilla. Solo el test de paridad de la onda escribe un fichero y lanza ffmpeg, así que los adelantos de códec se miden solo en el script de corpus.
- Las bandas de la onda van por un gemelo en TypeScript vigilado por un test de paridad, en vez de lanzar ffmpeg en cada receta.
- El motor privado se mide cuando está, con su línea base dentro de `brain/`. En el repo público la parte de cues mide reglas, silencio, el 1 y frases, no la detección.
- Los cues esperados salen de las reglas reales sobre la verdad, más propiedades fijas, más esperados a mano solo en la receta de manual.
- Un fallo real que no se reproduce en sintético se anota y no se fuerza.
- La puerta es un trinquete contra la línea base y no un listón absoluto. El listón («cero fallos entre las que Surco declare seguras») lo pondrá cada proyecto de fiabilidad sobre estas cifras.
- 3/4 y 6/8 entran como fallo conocido, porque hoy todo es 4/4.

## Lo que queda al constructor

- Nombres de ficheros y forma exacta de los tipos.
- Cómo sintetizar cada instrumento, partiendo de `danceTrack`, `kickThenBass` y `spikeAudioFixture.ts`.
- La holgura del trinquete.
- Qué recetas entran en el núcleo rápido.
