# Análisis propio de Surco en rekordbox

Fecha 08/12/2026. Rama `analisis-propio-rekordbox`. Sin boceto, la única pieza visible es una fila de Ajustes.

## Por qué

Una pista que Surco da de alta en rekordbox queda sin analizar hasta que el DJ abre rekordbox. El diseño del 07/12 («Pistas que esperan a rekordbox») hizo visible esa espera, pero no la quitó. Vicent quiere que quien lo elija pueda prescindir de ese paso. Surco analiza la pista y rekordbox la encuentra ya lista.

Ese mismo diseño descartó escribir análisis propio porque la rejilla de Surco falla en una de cada seis pistas. Este diseño lo recupera con dos condiciones que cambian el riesgo. Es opcional, y Surco solo escribe cuando está seguro de su rejilla.

## Lo que se midió antes de diseñar

Spike del 07 y 08/12 en la colección real de Vicent (rekordbox 7), con pistas sintéticas a 128 BPM y el primer golpe a 100 ms.

- rekordbox analiza solo, unos 15 s después de abrirse. En `djmdContent` deja `BPM` (centésimas), `KeyID`, `AnalysisDataPath`, `Analysed = 105`, `AnalysisUpdated = '2'` y `TrackInfoUpdated = '2'`. Añade cuatro filas en `contentFile` (una por fichero, con MD5 y tamaño) y una en `djmdMixerParam`.
- La carpeta de análisis sale del `UUID` de la fila. Es `/PIONEER/USBANLZ/{UUID[0:3]}/{UUID[3:]}/` dentro de `share`.
- Escribe cuatro ficheros. `ANLZ0000.DAT` lleva PPTH, PVBR, PQTZ, PWAV, PWV2 y dos PCOB. `ANLZ0000.EXT` lleva PPTH, PWV3, dos PCOB, dos PCO2, PQT2, PWV5, PWV4 y PSSI. `ANLZ0000.2EX` lleva PPTH, PWV7, PWV6 y PWVC. `ANLZ0000.3EX` no es ANLZ, es MessagePack con vectores por pista.
- PPTH guarda `?/nombre.ext` en UTF-16BE con terminador nulo.
- **rekordbox acepta un análisis que no hizo él.** Dos copias con DAT, EXT y 2EX clonados de los suyos (solo PPTH cambiado), sin 3EX. La variante mínima llevaba solo los tres ficheros y `BPM`, `KeyID`, `AnalysisDataPath` y `Analysed = 105` en la fila, sin `contentFile` ni `djmdMixerParam`. rekordbox no reanalizó, no tocó los ficheros, no creó el 3EX, y Vicent vio «las ondas perfectas» en el deck.
- Quitar una pista de la colección desde rekordbox borra su carpeta de análisis, aunque la escribiera Surco.
- Desfase por formato confirmado. WAV 99 ms, MP3 LAME 150 ms, M4A de ffmpeg 122 ms. Es la regla de `rekordboxShiftOfFile`.

Medición de la rejilla de Surco contra la de rekordbox, primera pasada, 489 pistas de 2412 (el NAS se desmontó a mitad).

- BPM igual (±0,03) en el 96,9 %. Golpes a 10 ms o menos en siete puntos de la pista, 76,3 %.
- Con `auditGrid` y la dispersión de `fit.fine`, la mejor regla de «seguro» cubre el 31 % y acierta el 92 %. Ninguna llega al 97 %.
- El fallo que no se detecta es el de medio tiempo. La rejilla cae entre bombo y bombo y `auditGrid` la da por perfecta, porque pliega el desfase a medio periodo.
- El primer tiempo del compás de rekordbox cae en el primer bombo sostenido (cuatro golpes seguidos con graves) en el 87,6 %.

Los scripts y los datos están en `~/rekordbox-respaldo-spike-analisis` (`measure.ts`, `analyze.cjs`, `all-pasada1.jsonl`, y los ficheros de ejemplo en `anlz-rekordbox`).

## Qué se quiere

1. Un ajuste, apagado por defecto. Encendido, una pista que Surco da de alta en rekordbox entra analizada cuando Surco está seguro de su rejilla.
2. La pista analizada por Surco se comporta en rekordbox como una analizada por él. BPM, tonalidad, rejilla y ondas en la lista, en el deck y en el USB.
3. La pista de la que Surco no está seguro entra como hoy, sin analizar, y la cuenta la pastilla de «esperan a rekordbox».

## Qué no se hace

- No se analizan pistas que Surco no dio de alta, ni las que ya esperaban cuando se enciende el ajuste. Solo las altas que Surco hace con el ajuste encendido. Decisión mía, pendiente de su sí.
- No se escribe análisis de frases (PSSI) ni el 3EX. Surco no los calcula.
- No se escribe nunca sobre un análisis que exista. Si la fila ya tiene `AnalysisDataPath` o la carpeta existe, Surco no toca nada.
- No hay marca en la lista para las pistas que analizó Surco. Vicent eligió «solo si está seguro» frente a «siempre, y marcadas». Surco sí las recuerda por dentro (ver bloque 3).
- No se toca la heurística de rejilla que usa el editor de cues sobre rejilla provisional. La regla de «seguro» es una comprobación aparte.
- Engine DJ, Serato, Traktor y VirtualDJ quedan fuera.

## Lo que sería un fracaso aunque funcione

- Que una rejilla mal puesta por Surco llegue al USB con más frecuencia que el listón. rekordbox no la corregirá, porque da la pista por analizada.
- Que rekordbox reanalice, muestre la onda vacía o marque la pista como dañada en alguna versión o formato.
- Que el análisis frene el alta o la interfaz. Surco tiene que seguir siendo instantáneo.
- Que el ajuste se pueda encender sin que la regla de «seguro» haya pasado el listón.

## Decisiones de Vicent

- La función sale detrás de un booleano en Ajustes. Cada usuario decide.
- Con rejilla dudosa, Surco no escribe y la pista espera a rekordbox.
- El compás. Con el 87,6 % medido, eligió que el 1 sea el primer bombo sostenido (cuatro golpes seguidos con graves). El compás no entra en «seguro». Acepta que una de cada ocho pistas lleve el compás corrido en rekordbox y haya que moverlo allí a mano.
- Orden. Los bloques 2 y 3 se construyen ya, con el ajuste oculto, sin esperar a la medición. Acepta que ese trabajo se quede sin salir si la regla no llega al listón.
- Listón. De las pistas que Surco declare seguras, el 99 % o más debe tener los golpes a 10 ms o menos de los de rekordbox, medido en su colección.

Cómo se cuenta el listón (decisión mía). Una pista acierta si su BPM coincide a ±0,03 y los siete puntos de muestra (10, 25, 40, 50, 60, 75 y 90 % de la pista) quedan a 10 ms o menos. Una pista con rejilla variable en rekordbox que Surco declare segura cuenta como fallo. Una pista donde la rejilla de rekordbox no cae sobre el bombo y la de Surco sí (auditando las dos con `auditGrid`) se aparta de la cuenta y se le enseña a Vicent en lista aparte. No hay cobertura mínima fijada. Vicent ve acierto y cobertura juntos antes de que el ajuste se exponga.

## Formas de construirlo

**A. Ficheros completos, medición primero.** Surco genera las mismas secciones que rekordbox menos PSSI, y solo escribe con rejilla segura. Es lo que el spike probó que rekordbox acepta, con una sola diferencia que hay que volver a probar (falta PSSI). Elegida.

**B. Solo parte de las ondas.** Menos trabajo, pero no se sabe si rekordbox acepta ficheros a medias ni cómo pinta un deck sin onda en color. Obliga a otra ronda en la colección de Vicent solo para ahorrar generadores que son mecánicos.

**C. Solo rejilla, que rekordbox complete el resto.** Obliga a abrir rekordbox igualmente, que es lo que se quiere evitar.

## Diseño

Tres bloques en la misma rama. El primero decide si los otros dos se pueden encender.

### 1. La regla de «seguro»

Una función pura, `gridConfidence(pcm, sampleRate, fit)`, que devuelve seguro o no seguro. Parte de lo que ya hay y añade la señal que falta.

- Lo que ya hay. BPM detectado, `auditGrid` de la rejilla propia (ventanas oídas sobre el total, dispersión de sus desfases) y dispersión de `fit.fine`.
- Lo nuevo. Una señal de medio tiempo. Compara la subida de graves (por debajo de 120 Hz, el mismo filtro de `auditGrid`) en el golpe con la subida a medio periodo, por ventanas. Solo es segura una pista donde el golpe gana con margen en casi todas las ventanas con bombo.
- Tempo variable. rekordbox escribe rejilla variable en el 5 % de las pistas y Surco escribe una constante. La regla debe dejar fuera las pistas cuyo desfase deriva a lo largo de la pista.

Los umbrales salen de la medición sobre la colección entera, no de una estimación. La medición la corro yo con Vicent, en solo lectura, cuando el NAS esté montado. No es una tarea del plan de construcción, es su puerta. La segunda pasada ya está preparada. Espera si el NAS se cae, y audita también la rejilla de rekordbox contra el bombo, para separar los fallos de Surco de los casos en que el corrido es rekordbox.

Criterio de aceptación del bloque. Existe una regla con acierto del 99 % o más. La cobertura se informa a Vicent junto al acierto. Si ninguna regla llega, el ajuste no se expone y se le lleva la tabla de cobertura frente a acierto.

La memoria del 22/10 anota que desempatar la fase con un paso bajo a 100 Hz empeoró el ajuste. Aquí los graves no eligen la fase, solo vetan. Es una hipótesis hasta medirla.

### 2. Generar los ficheros

Un módulo puro que recibe el audio decodificado, la rejilla, el BPM y el nombre del fichero, y devuelve los tres buffers. Amplía `anlzWrite.ts`, que hoy codifica PQTZ entero y de PQT2 solo retoca dos entradas de una sección que ya existe. PQT2 desde cero está por hacer.

- PPTH, PQTZ y PQT2. Mecánicos. PQTZ lleva el número de tiempo (1 a 4), que hoy `provisionalGrid` deja a 0. El 1 se pone en el primer bombo sostenido y se cuenta hacia atrás y hacia delante desde ahí. Si la pista no tiene ninguno, el 1 es el primer golpe de la rejilla.
- PCOB y PCO2. Listas de cues vacías, como las deja rekordbox en una pista recién analizada. Los cues de Surco van por `djmdCue`, como hoy.
- PVBR. Índice de saltos para MP3 de tasa variable. Para ficheros de tasa constante y sin compresión se escribe como lo hace rekordbox en los ejemplos.
- PWAV, PWV2, PWV3, PWV4, PWV5, PWV6, PWV7 y PWVC. Las ondas. El formato de cada una está documentado por Deep Symmetry (análisis de ficheros de rekordbox), y `anlz.ts` ya lee PWAV y PWV5.

Fixtures. Los doce ficheros de `~/rekordbox-respaldo-spike-analisis/anlz-rekordbox` vienen de audio sintético generado por `gen.mjs` (misma carpeta) y no llevan nada de la colección de Vicent. Se pueden copiar al repositorio como fixtures, sin los 3EX.

Contraste. Para cada onda, Surco la genera desde el audio de pistas que rekordbox ya analizó y la compara con la suya. No se exige igualdad byte a byte, porque no conocemos sus filtros. Se exige el mismo número de entradas y una correlación alta de la envolvente, y una revisión a ojo en el deck. Los umbrales de correlación los fija quien lo construya con los ejemplos delante.

La decodificación para las ondas respeta el desfase por formato, igual que la rejilla. La onda y la rejilla tienen que ir en la misma línea de tiempo que usa rekordbox.

### 3. Escribir el análisis

El alta pasa hoy por la cola de rekordbox (`rekordboxQueue`, `writeTrack` en `rekordboxPlaylistWrite.ts`) y se aplica en cuanto rekordbox está cerrado, que es lo normal. El análisis tarda más que eso, así que no puede ir dentro del alta.

- El alta se aplica como hoy, sin analizar y sin esperar a nada.
- Con el ajuste encendido, cada alta aplicada lanza el análisis de esa pista en segundo plano, con prioridad baja y fuera del proceso principal. Hoy nada de esto se lanza en el alta. El coste es real. La rejilla decodifica la pista entera a 11025 Hz y las ondas necesitan otra decodificación a frecuencia completa (`cueWaveWords.ts` ya hace una a 150 valores por segundo y es el punto de partida).
- Si el análisis sale seguro, entra en la cola una operación nueva, «escribir análisis», que se aplica con rekordbox cerrado como las demás. Si no sale seguro, no se hace nada y la pista sigue esperando a rekordbox.
- La operación comprueba al aplicarse que la fila sigue viva, que apunta al mismo fichero y que sigue sin `AnalysisDataPath`, y que la carpeta de análisis no existe. Si algo no se cumple, se descarta sin escribir. Así rekordbox siempre gana si analizó antes.
- Escribe los tres ficheros en una carpeta nueva y la fila (`BPM`, `KeyID`, `AnalysisDataPath`, `Analysed = 105`) dentro del savepoint de esa operación. Si los ficheros fallan, se deshace solo esa operación, se borra lo que hubiera escrito en su carpeta y el resto del lote sigue.
- Tonalidad. `KeyID` apunta a una fila de `djmdKey`. Surco busca la que tenga el mismo `ScaleName` en la notación que ya usa la colección y, si no existe, la crea como hace con artistas y sellos. Si Surco no mide tonalidad, `KeyID` queda vacío.
- No se escriben `contentFile`, `djmdMixerParam`, `AnalysisUpdated` ni `TrackInfoUpdated`. La variante mínima del spike fue aceptada sin ellos.
- La pastilla. Hoy `noteSettled` mete toda alta aplicada en la lista de espera y `settle` solo corre al cerrarse rekordbox o al arrancar Surco. Al aplicarse una operación de análisis, esa pista tiene que salir de la lista en el momento.
- Surco recuerda qué pistas analizó él, en una lista persistente propia que no se enseña. La usa el marcado automático. Hoy `readingOf` en `autoMarkNew.ts` trata toda pista analizada como rejilla de rekordbox y cuantiza a compases. En las pistas analizadas por Surco tiene que seguir cuantizando a golpes, como hace hoy con rejilla propia, porque no hay frases y el 1 del compás no es fiable. Una pista sale de esa lista cuando rekordbox la reanaliza (cambia su `AnalysisDataPath` o el contenido del DAT) o deja de estar en la colección.

### El ajuste

Un booleano nuevo en `Settings`, apagado por defecto, en la pestaña de Ajustes donde están las opciones de rekordbox. Texto corto, con una línea que diga que rekordbox no volverá a analizar esas pistas. Sigue la norma de Ajustes. Si rekordbox no está configurado, la fila se ve atenuada, no desaparece.

El ajuste no existe en la interfaz hasta que el bloque 1 pase su criterio.

## Pruebas

- Unitarias con fixtures sintéticos para cada codificador de sección, la regla de seguro y la escritura en una colección de prueba.
- Un test de ida y vuelta. Lo que Surco escribe, `anlz.ts` lo lee igual.
- Mutación sobre la regla de seguro y sobre la guarda de «no escribir sobre un análisis que existe».
- Prueba final en la colección real de Vicent, con respaldo, como en el spike. Tres altas (WAV, MP3, M4A) con el análisis generado por Surco y sin PSSI. Se comprueba que rekordbox no reanaliza, que la onda y la rejilla se ven en el deck y que un export a USB las lleva. Esta prueba es la única que valida la ausencia de PSSI y las ondas generadas.

## Riesgos abiertos

- **Sin PSSI.** El spike clonó ficheros que lo llevaban. Puede que rekordbox lo eche en falta o que lo calcule solo. Se sabe en la prueba final.
- **rekordbox 6.** Todo está medido en rekordbox 7. (`Analysed = 233` no es otra versión, es 105 con el bit de rejilla bloqueada, `GRID_LOCK` en `rekordboxGridWrite.ts`.) Decisión mía, pendiente de su sí. El ajuste solo actúa con colecciones que rekordbox 7 abrió por última vez, hasta que alguien lo pruebe en 6. El código no distingue hoy 6 de 7. La pista es `agentRegistry`, donde la fila `LangPath` guarda la ruta de la aplicación (`/Applications/rekordbox 7/...`). Quien lo construya comprueba si es fiable. Si no lo es, vuelve a Vicent antes de inventar otra guarda.
- **CDJ antiguos.** El export a USB de rekordbox reutiliza estos ficheros. No se ha probado un USB hecho con análisis de Surco en un reproductor.
- **Cloud Library Sync.** Las filas de `contentFile` son las que rekordbox usa para sincronizar ficheros de análisis. Sin ellas, una colección sincronizada puede no subir el análisis de Surco. No se ha medido.

## Lo que queda a quien lo construya

- La forma exacta de la señal de medio tiempo y sus umbrales, con la medición.
- Los filtros y escalas de cada onda, con los ejemplos de rekordbox delante.
- El nombre del ajuste y su texto en los idiomas, con tuteo.
