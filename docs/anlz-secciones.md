# Secciones de los ficheros de análisis de rekordbox 7

Referencia para que Surco escriba `ANLZ0000.DAT`, `.EXT` y `.2EX` por su cuenta. Cada campo está contrastado byte a byte con los nueve ficheros de `apps/desktop/src/main/fixtures/anlz/{wav,mp3,m4a}`, que rekordbox 7 escribió al analizar la pista sintética de `spikeAudio` (`apps/desktop/src/main/spikeAudioFixture.ts`) en WAV, MP3 y M4A. Donde un campo coincide con lo publicado por Deep Symmetry (análisis de ficheros de rekordbox, crate-digger) se dice; donde no lo recuerdo con seguridad, también.

La pista mide 4 679 010 muestras a 44,1 kHz (106,1 s), va a 128 BPM y tiene 227 golpes de rejilla. rekordbox puso el primero a 99 ms en WAV, 150 ms en MP3 y 122 ms en M4A. La diferencia es el desfase de cada códec que ya calcula `rekordboxShiftMs` en `rekordboxTimeline.ts`. En M4A son las 1024 muestras de cebado del codificador AAC de ffmpeg. En MP3 son el retardo de LAME más el decodificador (576 + 529) y una trama entera de 1152, porque rekordbox decodifica la trama Info como si fuera audio.

## Convenciones

Todo es big endian. Los desplazamientos de cada tabla se cuentan desde el principio de la sección, así que la etiqueta está en 0. Toda sección empieza igual.

| Desplazamiento | Tamaño | Campo |
|---|---|---|
| 0 | 4 | etiqueta en ASCII |
| 4 | u32 | longitud de la cabecera (donde empieza el cuerpo) |
| 8 | u32 | longitud total de la sección |

Las tablas de abajo empiezan en el desplazamiento 12.

## Cabecera del fichero, PMAI

28 bytes, iguales en los nueve ficheros salvo la longitud.

| Desplazamiento | Tamaño | Valor | Significado |
|---|---|---|---|
| 0 | 4 | `PMAI` | |
| 4 | u32 | 28 | longitud de la cabecera |
| 8 | u32 | | longitud del fichero entero |
| 12 | 16 | `00000001 00010000 00010000 00000000` | fijo |

## Qué secciones lleva cada fichero, en este orden

- DAT: PPTH, PVBR, PQTZ, PWAV, PWV2, PCOB, PCOB (4136 bytes en los tres).
- EXT: PPTH, PWV3, PCOB, PCOB, PCO2, PCO2, PQT2, PWV5, PWV4, PSSI.
- 2EX: PPTH, PWV7, PWV6, PWVC.
- 3EX no es ANLZ (MessagePack) y no se usa.

## PPTH, ruta de la pista

Cabecera de 16 bytes.

| Desplazamiento | Tamaño | Valor | Significado |
|---|---|---|---|
| 12 | u32 | 44 | bytes de la ruta, terminador incluido |
| 16 | n | | ruta en UTF-16BE terminada en `0000` |

En los tres ficheros de cada pista es idéntica. En estos fixtures la ruta es `?/Surco spike WAV.wav` (y `MP3.mp3`, `M4A.m4a`), con `?/` delante del nombre. No sé si rekordbox 7 escribe siempre `?/` más el nombre o si depende de dónde estaba el fichero en el spike, así que no hay que darlo por regla sin otra muestra.

## PVBR, índice de MP3

Cabecera de 16 bytes, cuerpo de 1604 bytes (401 u32), siempre presente en el DAT.

| Desplazamiento | Tamaño | Valor | Significado |
|---|---|---|---|
| 12 | u32 | 0 | desconocido, cero en los tres |
| 16 | 400 × u32 | 0 | índice, todo ceros en los tres |
| 1616 | u32 | WAV 0, M4A 0, MP3 `0x00477000` | ver abajo |

Deep Symmetry lo describe como un índice de búsqueda para MP3 de tasa variable, sin detallar las entradas. No lo recuerdo con más precisión que eso.

El último u32 del MP3 vale 4 681 728 = 4064 × 1152. Es la longitud de la línea de tiempo que rekordbox decodifica del MP3 contando la trama Info, la misma que da el número de entradas de sus ondas a 150 por segundo, techo(4 681 728 / 294) = 15 925, que es lo que dicen PWV3, PWV5 y PWV7 del MP3. La pista tiene 4 679 010 muestras; con el retardo de 576 de LAME son techo(4 679 586 / 1152) = 4063 tramas de audio, más la Info, 4064.

La regla sale de un solo MP3, así que solo cubre ficheros como ese.

**derivable para WAV, AIFF, M4A y MP3 de tasa fija con cabecera Info: en WAV, AIFF y M4A los 401 u32 van a cero; en un MP3 de tasa fija con cabecera Info los 400 primeros van a cero y el último es el número de tramas MPEG del fichero, contada la trama Info, por 1152.** El número de tramas se lee del fichero (campo de tramas de la cabecera Info más uno, o contando tramas), no del audio decodificado. AIFF no está en los fixtures; lo da por cero quien dirige el plan, igual que WAV.

**no se sabe: qué escribe rekordbox en las 400 entradas de un MP3 de tasa variable (cabecera Xing) o sin cabecera.** El fixture no lo muestra. Por eso esos MP3 quedan fuera del análisis propio de Surco, que no escribe PVBR para ellos.

## PQTZ, rejilla

Cabecera de 24 bytes, entradas de 8 bytes. Coincide con Deep Symmetry y con `encodePqtz` de `anlzWrite.ts`.

| Desplazamiento | Tamaño | Valor | Significado |
|---|---|---|---|
| 12 | u32 | 0 | |
| 16 | u32 | `0x00080000` | fijo |
| 20 | u32 | 227 | número de golpes |

Entrada:

| Desplazamiento | Tamaño | Significado |
|---|---|---|
| 0 | u16 | número de tiempo en el compás, 1 a 4 |
| 2 | u16 | BPM × 100 (12800) |
| 4 | u32 | tiempo del golpe en ms, truncado por rekordbox (ver PQT2; Surco redondea al guardar una rejilla editada) |

**El BPM guardado no marca la separación de los golpes.** Cada entrada lleva el BPM redondeado a centésimas, pero los tiempos de los golpes siguen un tempo más fino. Medición de quien dirige el plan, en solo lectura sobre 450 análisis de tempo fijo escritos por el propio rekordbox. En el último golpe, la desviación frente a las centésimas guardadas tiene una mediana de 2 ms, percentil 90 de 11 ms, y solo 193 de los 450 a 1,5 ms o menos. Surco hace lo mismo. Escribe el BPM en centésimas y separa los golpes con el tempo que ajusta, sin redondear.

## PWAV, vista previa pequeña

Cabecera de 20 bytes, 400 bytes de cuerpo.

| Desplazamiento | Tamaño | Valor | Significado |
|---|---|---|---|
| 12 | u32 | 400 | columnas |
| 16 | u32 | `0x00010000` | fijo |

Cada byte es una columna, 400 sobre toda la pista, con la altura en los 5 bits bajos (0 a 31) y blancura en los 3 altos. Coincide con Deep Symmetry y con `wavePreview`.

Las columnas son `[floor(c × n / 400), floor((c + 1) × n / 400))` sobre las n muestras; un barrido de ancho y desfase lo confirma. La columna en silencio vale altura 2 y blancura 5.

**no se sabe: la regla de altura de rekordbox.** No es un nivel de la columna. En la intro, solo bombo, las columnas alternan 2 y 12 a 18 aunque todas tienen parte de un bombo. Una columna que empieza 231 muestras después del golpe vale 14, a 847 vale 4 y a 1036 vale 2. En la pausa, con nivel constante (PWV3 máximo 4), PWAV va de 3 a 12 con blancura 0, como si el acorde se submuestreara. Probé pico, RMS, media del valor absoluto y logaritmo de la columna, máximo y media de las entradas de PWV3 con cualquier ancho y desfase, submuestreo del audio y de PWV3, subventanas cortas, retardos de −1500 a +3000 muestras y pasaaltos de orden 2 a 8 entre 60 y 2000 Hz. Lo mejor es un pasaaltos de 4.º orden a 140 Hz (dos biquads Butterworth iguales) y `min(31, 2 + floor(64 × pico²))` sobre el pico de la columna filtrada, que llega a una correlación de 0,87 con el fixture (el pico sin filtrar se queda en 0,82). Por eso el test de `anlzWaves` exige 0,85 en PWAV y 0,99 en PWV3.

**El nivel de la pista sí cuenta aquí.** PWAV y PWV2 no se estiran como PWV3. En una pista real con el pico mono a −5,4 dB rekordbox no pasa de altura 5 en ninguna de las 400 columnas, con el PWV3 llegando a 31. Por eso Surco no los escala. La curva de arriba sale de la pista sintética y en música real se queda alta. En 29 pistas reales la altura media de Surco es 1,89 veces la de rekordbox en PWAV y 1,29 en PWV2 (mediana). Lo que mejor sigue a rekordbox en música es el RMS de los graves de la columna, `2 + floor(78 × RMS de 40 a 300 Hz)`, que en las pistas de ajuste baja la diferencia media de unos 11 a unos 2, pero empeora la pista sintética (correlación de 0,87 a 0,76), así que la regla sigue sin conocerse y Surco no cambia estas dos secciones.

**Aproximación de la blancura que escribe Surco, en PWAV y PWV3, que no es la regla de rekordbox:** `min(7, floor(7 × raíz(E₂₆₀ / E)))`, donde E es la energía de la ventana y E₂₆₀ la que pasa un pasaaltos Butterworth de 2.º orden a 260 Hz. Una ventana sin energía vale 7 en PWV3 y 5 en PWAV, como el silencio de los fixtures. Acierta el 61 % de las entradas de PWV3 y el 66 % de las columnas de PWAV, y en torno al 90 % de las dos queda a un paso o menos.

## PWV2, vista previa diminuta

Cabecera de 20 bytes, 100 bytes de cuerpo.

| Desplazamiento | Tamaño | Valor | Significado |
|---|---|---|---|
| 12 | u32 | 100 | columnas |
| 16 | u32 | `0x00010000` | fijo |

Un byte por columna, altura de 4 bits (en los fixtures va de 2 a 15). Deep Symmetry la describe como la vista previa para pantallas pequeñas.

Surco la dibuja como PWAV con tope 15 y sin blancura. Como el fixture vale 15 casi entero, la correlación dice poco. La diferencia media de altura con el fixture es 0,72 y no es un desfase constante (la media con signo es 0,06). Se nota sobre todo en la pausa, donde Surco pone 8 y rekordbox 9 a 12, y en las tres primeras columnas de la pausa, que rekordbox deja en 2.

## PCOB, cues (dos en el DAT y dos en el EXT)

Cabecera de 24 bytes y sin cuerpo cuando no hay cues, que es el caso de los fixtures.

| Desplazamiento | Tamaño | Valor | Significado |
|---|---|---|---|
| 12 | u32 | 1 la primera, 0 la segunda | tipo: 1 hot cues, 0 memory cues |
| 16 | u16 | 0 | desconocido |
| 18 | u16 | 0 | número de cues |
| 20 | u32 | `0xffffffff` | desconocido (Deep Symmetry lo llama memory count) |

## PCO2, cues extendidas (EXT)

Cabecera de 20 bytes y sin cuerpo en los fixtures.

| Desplazamiento | Tamaño | Valor | Significado |
|---|---|---|---|
| 12 | u32 | 1 la primera, 0 la segunda | tipo, como en PCOB |
| 16 | u16 | 0 | número de cues |
| 18 | u16 | 0 | relleno |

## PWV3, onda de detalle monocroma (EXT)

Cabecera de 24 bytes.

| Desplazamiento | Tamaño | Valor | Significado |
|---|---|---|---|
| 12 | u32 | 1 | bytes por entrada |
| 16 | u32 | WAV 15 915, MP3 15 925, M4A 15 921 | entradas |
| 20 | u32 | `0x00960000` | fijo (0x96 = 150 entradas por segundo) |

Un byte por entrada, altura en los 5 bits bajos y blancura en los 3 altos, como PWAV. Hay 150 entradas por segundo de la línea de tiempo de rekordbox, es decir una cada 294 muestras a 44,1 kHz, y el número es techo(muestras de la línea de tiempo / 294). WAV da 4 679 010 / 294 = 15 915 justas. MP3 sale de las 4064 tramas de PVBR. En M4A, 15 921 cuadra con techo((4 679 010 + 1024) / 1024) = 4571 bloques AAC de 1024 muestras, 4 680 704 muestras. El análisis del M4A sí está en el repo (`fixtures/anlz/m4a`, y su PWV3 se usa más abajo), y de ahí sale el 15 921; lo que no está es el fichero de audio M4A, así que los 4571 bloques salen de la cuenta y no los he contado en el fichero.

**derivable: el número de entradas es `ceil(muestras × 150 / sampleRate)`** sobre la línea de tiempo decodificada, con la última entrada parcial. Lo fijan el WAV (4 679 010 × 150 / 44 100 = 15 915 justas) y el MP3 (4 681 728 / 294 = 15 924,2, y rekordbox escribe 15 925, así que redondea hacia arriba y no trunca).

**derivable para la altura:** `min(31, floor(31,4875 × (pico / pico de la pista)²))`, con el pico absoluto de las 294 muestras de la entrada y el pico absoluto de la mezcla mono de toda la pista. Cada pista llega así a 31. Da 15 914 de las 15 915 entradas del WAV, y en 51 pistas reales a 44,1 y 48 kHz con el pico mono entre 0 y −5,4 dB acierta más del 99,8 % de las entradas de cada una (83 % en una de 96 kHz, que Surco dibuja a 48 kHz). Ese acierto no es una prueba independiente. Esas pistas se admitieron porque esta misma fórmula ya cuadraba en más del 97 % de sus entradas (80 % para la de 96 kHz), y 17 de las 69 candidatas quedaron fuera. Todas son PCM sin pérdida. La prueba que no depende de la fórmula son los 50 MP3 y M4A del párrafo siguiente. La blancura es la aproximación descrita en PWAV.

**derivable: cada canal se corta a escala completa antes de mezclar.** Un MP3 o un M4A muy limitado pasa de 1 al decodificar, y con esta regla ese pico manda sobre toda la pista. Se midió en 50 ficheros (30 MP3 y 20 M4A) cuyo decodificado pasa de 1, hasta 2,02 en un canal y 1,95 en la mezcla. Para admitirlos no se usó la regla de altura, sino el número exacto de entradas, el orden de alturas en las entradas por debajo de 0,8 (correlación de rangos de 0,97 a 1,00, que no depende de la escala) y el nivel de PWV4 en sus columnas por debajo de 0,8 (0,99 de mediana, de 0,86 a 1,00). PWV3 acierta el 48 % de las entradas sin cortar (mediana, y un 9 % en el peor), del 92 % al 99,9 % cortando la mezcla ya hecha y más del 99,8 % en las 50 cortando cada canal. Tampoco hay ningún análisis real con el byte 0 de PWV4 entre 128 y 249, donde caería un pico sin cortar. PWV5 mejora igual (diferencia media de 1,26 a 0,45) y PWV7, PWV6 y PWVC casi no se mueven. El corte aleja un poco el primer byte de PWV4 del de rekordbox en 27 de los 50 ficheros (en el peor, 1,21 más de diferencia media), aunque la mediana baja de 4,40 a 4,38. Surco corta en el decodificador (`FULL_SCALE` de `ownAnalysis.ts`), salvo en PCM entero, FLAC y ALAC, que no pueden pasar de 1, con lo que una muestra suelta muy por encima de 1 en un fichero de coma flotante cuenta como 1. Una muestra que no es un número o es infinita cuenta como 0. Qué hace rekordbox con ella no está medido.

La misma regla vale para los otros dos análisis del mismo audio. Sin decodificador en el test, se compara la onda de `spikeAudio(44100)` con el PWV3 del MP3 y del M4A desplazada un número entero de entradas. El mejor desfase es 8 entradas en MP3 y 3 en M4A, los 2257 y 1024 muestras de retardo de cada códec redondeados (7,7 y 3,5 entradas). Ahí la correlación es 0,937 y 0,900, por debajo del WAV porque el desfase real no es entero. La altura media de rekordbox entre la de Surco da 0,9998 en MP3 y 0,9997 en M4A, así que la escala es la misma y no hay que ajustarla por códec.

**derivable: dónde va el audio en la línea de tiempo de las ondas.** rekordbox dibuja sobre todo lo que da su decodificador, no sobre el audio sin huecos que ffmpeg le da a Surco. Delante va el desfase del códec, `lead = round(shiftMs × sampleRate / 1000)` con el `shiftMs` de `rekordboxShiftMs` (0 en WAV, AIFF, FLAC y ALAC; 1024 muestras en el M4A; 1152 + 576 + 529 = 2257 en el MP3). Detrás, el final depende del códec.

- PCM y ALAC acaban donde acaba el audio, `lead + n`.
- AAC sigue hasta el final de su última trama de 1024, `ceil((lead + n) / 1024) × 1024`.
- MP3 sigue hasta el final de su última trama, `tramas × 1152` con la trama Info contada, el mismo número que PVBR. Si el audio decodificado pasara de ahí, se corta.

Lo que falta hasta ese final es silencio. Con n = 4 679 010 da 4 679 010 muestras en WAV (15 915 entradas), 4064 × 1152 = 4 681 728 en MP3 (15 925) y 4571 × 1024 = 4 680 704 en M4A (15 921), las tres de los fixtures. Supone que el decodificador da las n muestras del audio original, sin el cebado ni el relleno del códec. Los ficheros de audio MP3 y M4A del spike no están en el repo, pero ffmpeg lo cumple con los que codifica él: el test de `ownAnalysis` codifica la pista en M4A con ffmpeg y le salen las 15 921 entradas del fixture. En MP3 el final se lee del fichero, así que no depende de esa suposición. En ALAC no hay fixture. Se da por PCM porque ALAC no lleva cebado y su última trama es corta. El AAC con más de 48 kHz, que Surco decodifica a 48 kHz, redondearía a 1024 muestras de 48 kHz y no a 1024 del fichero, y llevaría unas entradas de silencio de más o de menos al final, así que queda fuera (ver abajo). La regla está en `rekordboxTimeline` de `rekordboxTimeline.ts`.

**Qué MP3 entran en el análisis propio.** Solo los de tasa fija con cabecera Info y etiqueta de LAME (`measuredMp3Frames` de `rekordboxTimeline.ts`). Sin Info no se sabe PVBR (ver arriba). Con otro codificador no se sabe dónde empieza el audio en rekordbox: `rekordboxShiftMs` solo suma el retardo del codificador cuando la etiqueta es de LAME, y un MP3 de ffmpeg (`Lavc`) empieza unas 1105 muestras (unos 25 ms) desplazado sin fixture que lo fije. La comprobación de la rejilla mide sobre la decodificación de Surco con el mismo desfase quitado, así que un error constante de línea de tiempo le parecería una rejilla perfecta.

**Qué M4A entran en el análisis propio.** Solo los que `measuredM4a` de `rekordboxTimeline.ts` reconoce, y por eso el análisis lee el moov antes de decodificar nada. Entra el AAC-LC de hasta 48 kHz cuya lista de ediciones (`elst`) empieza en 1024 muestras, contadas en la escala de tiempo de la pista (la de `mdhd`), que es lo que escribe ffmpeg y lo que fija el análisis del spike. Una lista que empieza en 0, en las 2112 muestras de Apple o en cualquier otro valor declara otro cebado, y dónde lo coloca rekordbox no se ha medido, así que queda fuera. Su configuración (`AudioSpecificConfig`) tiene que ser la del fixture, con una disposición de canales propia (distinta de 0), tramas de 1024 muestras, sin depender de un códec núcleo y sin la marca de extensión. Detrás solo puede venir la extensión de sincronía 0x2b7 que nombra SBR con la marca a cero, como la escribe ffmpeg. Cualquier otra cosa, o una configuración cortada antes de esa marca, queda fuera porque el parser no la entiende entera. El ALAC no tiene fixture. Se toma como PCM, que es como se decodifica, sin cebado y con la última trama corta, y queda abierto hasta medirlo en rekordbox. Queda fuera un M4A cuyo moov no se puede leer, porque sin él no se sabe el códec ni el cebado y suponer las 2112 muestras de Apple movería ondas y golpes sin que nada lo dijera. Queda fuera el HE-AAC, tanto si lo dice el tipo de objeto (5) como si lo dice la extensión de sincronía con la marca de SBR puesta, porque decodifica el núcleo a la mitad de frecuencia y ni su cebado ni su última trama son los del fixture. Queda fuera el AAC sin lista de ediciones, porque ffmpeg entonces no recorta nada y no está medido si rekordbox sí. Y queda fuera el AAC de más de 48 kHz, por el final de la línea de tiempo explicado arriba. El cebado de un AAC de Apple que solo lo dice en `iTunSMPB` está medido para el desfase de los cues, no para las ondas, y tampoco entra.

**Tope de 20 minutos.** El análisis propio deja fuera el audio de más de 20 minutos según la sonda, y además corta las dos decodificaciones (la de la rejilla y la de las ondas) en cuanto pasan de 20 minutos de muestras a su frecuencia, diga lo que diga la sonda. Una cabecera que declara menos duración de la real no puede llenar la memoria del proceso de la app; ese análisis no guarda nada.

En los 2447 análisis reales mirados el máximo de PWV3 es 31, y en 404 de ellos la altura media va de 4,5 (percentil 5) a 9,4 (mediana) y 16,0 (percentil 95). Aquí se concluyó antes que eso lo da una ganancia fija, y era un error. Con ganancia fija una pista floja no llegaría a 31. La ganancia fija de 36,48 que salía del fixture es 31,49 / 0,9291², porque el pico de esa pista es 0,9291, y dejaba una pista a −5,4 dB a la cuarta parte de la altura de rekordbox.

**Casi silencio.** rekordbox también estira el ruido. Dos análisis reales de un segundo, sin nada dibujado en PWV4, tienen en PWV3 solo las alturas 0, 7 y 31, que son 0, 1 y 2 pasos de 16 bits sobre un pico de 2. Surco no lo hace a propósito, para no dibujar ruido como música. Si el pico de la pista no llega a 1/123,1, por debajo de lo cual el primer byte del PWV4 de Surco vale 0 en todas las columnas, PWV3 y PWV5 se quedan con la ganancia de una pista a tope y salen a 0. Entre −5,4 dB y ese límite no hay audio medido, solo dos análisis reales con el pico hacia −7,7 dB que también llegan a 31.

## PQT2, rejilla extendida (EXT)

Cabecera de 56 bytes y un u16 por golpe. `encodePqt2` de `anlzWrite.ts` la escribe entera, coherente con PQTZ: primer y último golpe, número de golpes, suma de 44 y cuerpo.

**Qué escribe el análisis propio de Surco.** Cada golpe en su tiempo ajustado, sin redondear (`numberedGrid` de `beatGrid.ts`), con los milisegundos truncados en PQTZ y el resto en microsegundos en PQT2, como hace rekordbox. La comprobación de la rejilla (`gridSignals`) mide esos mismos tiempos.

**Qué escribe Surco al guardar una rejilla editada.** `writeGridFiles` de `rekordboxGridWrite.ts` reescribe PQTZ en el DAT y, si el EXT ya tiene PQT2, la sección entera. Antes redondea cada golpe a milisegundos enteros (en `rekordboxPlaylistWrite.ts`, al planificar la rejilla), así que el cuerpo de PQT2 va a cero. Redondea porque el editor de cues solo lee los milisegundos enteros de PQTZ y ajusta una recta sobre ellos; truncados, la rejilla vuelve medio milisegundo antes de media y se adelanta en cada edición, y un golpe que ya cae en un milisegundo entero salta uno entero con el error de coma flotante del ajuste. Los cuatro u32 de la cabecera cuyo significado no se conoce (12, 20, 48 y 52) se copian de la sección que se sustituye; solo el análisis propio de Surco, que la construye desde cero, los deja a cero como en los fixtures.

| Desplazamiento | Tamaño | Valor | Significado |
|---|---|---|---|
| 12 | u32 | 0 | |
| 16 | u32 | `0x01000002` | fijo |
| 20 | u32 | 0 | |
| 24 | 8 | | primer golpe, con el formato de entrada de PQTZ |
| 32 | 8 | | último golpe, igual |
| 40 | u32 | 227 | número de golpes |
| 44 | u32 | WAV `0x00e4283e`, MP3 `0x00e455a2`, M4A `0x00e43cd4` | suma de comprobación de la rejilla |
| 48 | u32 | 0 | |
| 52 | u32 | 0 | |
| 56 | 227 × u16 | | parte submilisegundo de cada golpe |

Deep Symmetry da la cabecera con el primer y el último golpe, pero el u32 de 44 y el cuerpo los deja como desconocidos (eso recuerdo; no lo he podido consultar). Los dos se resuelven con los fixtures.

**El u32 de 44** es la suma, sobre todos los golpes de PQTZ, de número de tiempo + BPM × 100 + ms. En los tres ficheros la suma de tiempos es 566, suma de BPM 227 × 12 800 = 2 905 600, suma de ms 12 046 344 (WAV), 12 057 964 (MP3) y 12 051 614 (M4A); las tres sumas dan exactamente el valor de la cabecera.

**El cuerpo** es la fracción de milisegundo de cada golpe en microsegundos, de 0 a 999. rekordbox guarda cada golpe en una muestra entera `s`; con `sr` = 44 100, PQTZ lleva `floor(s × 1000 / sr)` ms y PQT2 lleva `floor(s × 1 000 000 / sr) mod 1000`, en aritmética entera. Comprobado en los 227 golpes de los tres ficheros. Reconstruyendo `s` a partir de ms y fracción, truncar reproduce los dos campos en 227 de 227, y redondear solo en la mitad. Las muestras de rekordbox caen todas en múltiplos de 4 y avanzan 20 672 muestras por golpe, con 10 pasos de 20 668 repartidos para no derivar de los 20 671,875 de 128 BPM. Eso es lo que hacía parecer el cuerpo una serie rara, que sube 752 o 753 por golpe módulo 1000 y cae 91 de más cada unos 22 golpes, que son esas 4 muestras (0,091 ms).

El primer golpe está en la muestra 4388 en WAV, 6644 en MP3 y 5412 en M4A. El bombo empieza en la muestra 4410 del audio; rekordbox lo marca 22 muestras antes en WAV y M4A (4410 + 1024 − 22) y 23 antes en MP3 (4410 + 2257 − 23), redondeado a su rejilla de 4 muestras.

**Qué lee Surco para oír la rejilla guardada.** `heardBeats` de `anlz.ts` suma a cada golpe de PQTZ sus microsegundos de PQT2, y `heardStoredGrid` de `rekordboxCues.ts` se los da a la auditoría solo cuando los golpes que se piden son esa misma rejilla (también con el golpe cortado en 0 que dibuja el editor). Usa PQTZ solo si PQT2 no tiene el mismo número de golpes, si su primer o último golpe de la cabecera no es el de PQTZ, o si algún valor pasa de 999. La huella, las revisiones aceptadas, las comparaciones y lo que se escribe siguen con los milisegundos enteros de PQTZ. En una colección real de 2.432 pistas (17/12/2026) 1.591 tienen PQT2 con cuerpo, 1.581 cuadran con PQTZ y 10 no.

**rekordbox vacía PQT2 al fijar una rejilla.** En esa misma colección 812 pistas tienen PQT2 sin cuerpo (cabecera de 56 bytes y 0 golpes) y 797 de ellas llevan el candado. En lo que el DJ fija a mano rekordbox solo conserva milisegundos truncados y no hay fracciones que leer, así que esas rejillas se oyen con PQTZ solo.

**El análisis propio de Surco parece «de rekordbox» para la señal del candado.** El lote distingue una rejilla con candado que guardó Surco porque su PQT2 va todo a cero (`wholeMilliseconds` de `rekordboxCues.ts`). El análisis propio escribe fracciones como rekordbox (`numberedGrid` de `beatGrid.ts`), y una pista suya con candado se toma por una rejilla fijada por el DJ. La señal no cambia con la lectura de fracciones, y por eso Surco sigue guardando las rejillas editadas con PQT2 a cero.

**derivable: con cada golpe en una muestra entera `s` de la línea de tiempo de rekordbox a la frecuencia `sr`, PQTZ lleva `ms = floor(s × 1000 / sr)` y PQT2 lleva `floor(s × 1 000 000 / sr) mod 1000` por golpe, en aritmética entera; el u32 de 44 es la suma de número de tiempo + BPM × 100 + ms de todas las entradas de PQTZ.** Lo que no se deriva de la rejilla de 128,00 BPM son las muestras exactas que eligió el detector de rekordbox (la rejilla de 4 muestras y dónde reparte las correcciones). Surco escribe sus propios tiempos y no necesita reproducirlas.

## PWV5, onda de detalle en color (EXT)

Cabecera de 24 bytes.

| Desplazamiento | Tamaño | Valor | Significado |
|---|---|---|---|
| 12 | u32 | 2 | bytes por entrada |
| 16 | u32 | igual que PWV3 | entradas, 150 por segundo |
| 20 | u32 | `0x00960305` | fijo |

Un u16 por entrada, con el rojo en los bits 15 a 13, verde en 12 a 10, azul en 9 a 7, altura en 6 a 2 (0 a 31), y los bits 1 y 0 a cero. Coincide con Deep Symmetry y con `colorWave`. Los fixtures empiezan con `ff80` (blanco, altura 0) en el silencio inicial.

**Altura derivable:** es la de PWV3, escalada al pico de la pista. Coincide con la de PWV3 del fixture en el 95 % de las entradas y la correlación con el PWV5 del WAV es 0,994.

**El color no es la regla de rekordbox, es una aproximación medida.** Lo que muestran los fixtures:

- El color no se calcula sobre las 294 muestras de la entrada. Las dos entradas anteriores a un bombo ya salen rojas sin audio en ellas, y tras el último bombo de la intro el rojo sigue 4 entradas después de acabar el audio y solo entonces pasa a blanco. La ventana que mejor encaja va de 4 entradas antes a 2 después (7 entradas, 2058 muestras a 44,1 kHz). Con ella, de las 1821 entradas que rekordbox deja blancas en el WAV, Surco deja blancas 1813 y colorea las otras 8, y además deja blancas 8 entradas que rekordbox colorea.
- El color depende de la proporción entre bandas, no del nivel: el acorde de la pausa (1, 6, 0) y el bombo (7, 0, 0 a 7, 3, 1). Pero el canal más fuerte no siempre vale 7 (4, 4, 0 en las partes completas), así que no se normaliza por el máximo como hace el editor de cues.

La aproximación que escribe Surco: cada canal es `floor(7 × E_banda / ‖E‖)`, donde E son las energías de la ventana en tres bandas (pasabajos de 2.º orden a 200 Hz, paso banda 200 a 2000 Hz y pasaaltos a 2000 Hz) y ‖E‖ su longitud como vector. Si la ventana no tiene energía, blanco (7, 7, 7). Rojo, verde y azul quedan a un paso o menos del fixture en el 97,7, 93,1 y 96,9 % de las entradas (exactos 39, 63 y 95 %). La regla del editor de cues (`createCueWaveWords`: bandas a 150 y 400 Hz, energía^0,375 normalizada por el máximo, ventana de la entrada) solo llega a 88,7, 40,0 y 49,9 %, así que PWV5 comparte con ella la disposición de la palabra (`cueWaveWord`) y no la regla de color. El editor de cues no cambia.

Umbrales del test: altura 0,99 (llega a 0,994); color a un paso o menos, 0,97, 0,92 y 0,96, justo por debajo de lo medido.

## PWV4, vista previa en color (EXT)

Cabecera de 24 bytes, cuerpo de 7200 bytes.

| Desplazamiento | Tamaño | Valor | Significado |
|---|---|---|---|
| 12 | u32 | 6 | bytes por columna |
| 16 | u32 | 1200 | columnas sobre toda la pista |
| 20 | u32 | 0 | |

Seis bytes por columna, 1200 columnas repartidas sobre las muestras, `[floor(c × n / 1200), floor((c + 1) × n / 1200))`. Deep Symmetry describe estos seis bytes como componentes de color y brillo que el reproductor combina. Recuerdo que su lector (beat-link) toma los bytes 3, 4 y 5 como rojo, verde y azul y el 5 como altura delantera, y no usa los tres primeros; no lo he podido consultar. En WAV los rangos son byte 0 de 0 a 118, byte 1 de 0 a 255, byte 2 de 0 a 113, byte 3 de 0 a 75, byte 4 de 0 a 34, byte 5 de 0 a 20. Una columna en silencio vale seis ceros.

Lo que dicen los fixtures de cada byte, con la aproximación que escribe Surco y su correlación con el WAV:

| Byte | Qué sigue | Aproximación de Surco | Correlación |
|---|---|---|---|
| 0 | pico de la columna | `floor(123,1 × pico)` | 0,994 |
| 1 | 255 menos el byte 2 (los dos suman de 226 a 326, y de 245 a 265 en el 93 % de las columnas) | `255 − floor(128,2 × pico de graves)`, y 0 si el byte 0 es 0 | 0,967 |
| 2 | pico de los graves (pasabajos a 300 Hz) | `floor(133,1 × pico de graves)` | 0,996 |
| 3 | graves profundos | `floor(152 × pico bajo 120 Hz)` | 0,941 |
| 4 | medios | `floor(255,5 × RMS de 250 a 2500 Hz)` | 0,938 |
| 5 | agudos | `floor(623,7 × RMS sobre 5000 Hz)` | 0,961 |

Los bytes 3, 4 y 5 son graves, medios y agudos, como las tres bandas de PWV7 y la lectura de rojo, verde y azul de beat-link. Los bytes 0 y 2 son alturas de toda la señal y de los graves. La escala es fija y no depende del pico de la pista. En 29 pistas reales de 0 a −5,4 dB la altura media del byte 0 de Surco es 1,00 veces la de rekordbox (de 0,97 a 1,07). En música real el byte 4 de Surco se queda en 0,66 y el 3 se pasa a 1,13 (medianas), sin regla mejor demostrada.

**no se sabe:** por qué el byte 1 vale 0 en seis columnas con audio. Son columnas con solo un trozo corto de bombo (106 a unas 260 muestras de 3899), al principio o al final; una columna con 1016 muestras de cola ya lleva su valor. Tampoco por qué la columna 16, sin audio, lleva 66 en el byte 3; el bombo empieza 141 muestras después de que acabe la columna, así que rekordbox mide ese byte con una ventana que se sale de la columna. Surco no reproduce ninguno de los dos.

Umbrales del test, justo por debajo de lo medido: 0,99, 0,96, 0,99, 0,93, 0,93 y 0,95.

## PSSI, frases (EXT)

Cabecera de 32 bytes, entradas de 24 bytes. En los fixtures va sin enmascarar (rekordbox solo enmascara al exportar; `phrases` de `anlz.ts` lee las dos formas).

| Desplazamiento | Tamaño | Valor | Significado |
|---|---|---|---|
| 12 | u32 | 24 | bytes por entrada |
| 16 | u16 | 5 | número de frases |
| 18 | u16 | 1 | mood (1 alto, 2 medio, 3 bajo) |
| 20 | 6 | 0 | desconocido |
| 26 | u16 | 225 | golpe donde acaba la última frase |
| 28 | u16 | 1 | desconocido |
| 30 | u16 | 0 | desconocido (Deep Symmetry pone aquí el banco) |

Entrada: u16 índice (desde 1), u16 golpe de inicio, u16 tipo, y 18 bytes con variantes y relleno que en estos fixtures van a cero salvo en la tercera frase, que desde el byte 6 lleva `0000 0001 0001 0061 0071 0079` (relleno con sus golpes). Las cinco frases son golpe 1 tipo 1, 33 tipo 5, 97 tipo 2, 129 tipo 5 y 193 tipo 6 (intro, coro, subida, coro, outro en mood alto), que caen en los compases 0, 8, 24, 32 y 48 de la pista.

## PWV7, onda de detalle en tres bandas (2EX)

Cabecera de 24 bytes.

| Desplazamiento | Tamaño | Valor | Significado |
|---|---|---|---|
| 12 | u32 | 3 | bytes por entrada |
| 16 | u32 | igual que PWV3 | entradas, 150 por segundo |
| 20 | u32 | `0x00960000` | fijo |

Tres bytes por entrada, uno por banda. Medido con la pista, en la intro (solo bombo, 45 a 185 Hz) la media es 30 / 13 / 0; en la pausa (solo el acorde, 220 a 330 Hz) 32 / 66 / 0; en las partes completas, con el charles, la tercera sube a 0,8. Así que el orden es graves, medios, agudos. El máximo en los fixtures es 127 (los medios del M4A); en WAV 106, 122 y 27.

**Lo que escribe Surco.** Cada banda es un pico con ataque instantáneo y caída exponencial. Tras el bombo, los graves de rekordbox caen alrededor de un 8 % por entrada aunque el audio ya sea silencio, y las bandas se solapan: el acorde de 220 Hz de la pausa sale en graves (unos 31) y en medios (unos 65).

| Banda | Filtro (2.º orden) | Caída | Altura antes de la ganancia | Correlación con WAV |
|---|---|---|---|---|
| graves | pasabajos a 300 Hz | 170 ms | `127 × envolvente` | 0,994 |
| medios | 250 a 1200 Hz | 78 ms | `127 × envolvente` | 0,994 |
| agudos | 2800 a 9600 Hz | 43 ms | `127 × tanh(2 × envolvente²)` | 0,988 |

El valor es `min(127, floor(ganancia × altura))`, con la envolvente máxima dentro de la entrada y la ganancia de la banda, que es la que guarda PWVC en centésimas (ver PWVC). La altura sin la ganancia no depende del pico de la pista. Está comprobado en 52 pistas reales, donde el PWV7 de rekordbox entre su PWVC da la altura media de esa fórmula a menos del 5 % en graves y medios, también a −5,4 dB. Ese 5 % en los graves fue además condición para admitir la pista, así que no cuenta como prueba independiente, y las 52 son PCM sin pérdida. Los agudos van con la energía y se doblan al acercarse al tope, y son la banda menos exacta (altura media de Surco 0,92 veces la de rekordbox, mediana).

Los filtros y las caídas se ajustaron con 23 pistas reales y la sintética, y se comprobaron en otras 29. Esas 29 no quedaron del todo aparte. Después de mirarlas una vez se movieron dos constantes para que también encajara la pista sintética, la caída de los agudos (de 49 a 43 ms) y el techo de los medios de PWVC (de 0,00476 a 0,0052). Sin tocar nada más, en los 50 MP3 y M4A que pasan de escala completa la altura media de Surco es 1,00, 1,01 y 0,96 veces la de rekordbox en graves, medios y agudos (medianas). Antes salían solo de la pista sintética, con los medios hasta 2500 Hz, los agudos desde 5000 Hz sin borde superior y ganancias fijas, y en esas 29 pistas los medios salían 1,93 veces más altos que en rekordbox. Contrastado con MP3 y M4A, tras el desfase entero del códec (8 y 3 o 4 entradas), la correlación es 0,983, 0,987 y 0,969 en MP3 y 0,962, 0,974 y 0,895 en M4A (el AAC apaga los agudos), y la altura media queda a menos del 5 %. La de PWV5 es 0,966 y 0,902. La azul de PWV5 (pasaaltos a 2000 Hz) no tiene borde superior, así que en ficheros de 88,2 y 96 kHz sigue hasta Nyquist. Por debajo de unos 21 kHz de muestreo cada borde se limita a 0,45 × la frecuencia, porque estos filtros dejan de ser estables al acercarse a Nyquist (a 8 kHz el pasaaltos de 5000 Hz de PWV4 se disparaba).

Umbrales del test: 0,99, 0,99 y 0,98 con el WAV; con pérdida 0,98, 0,98 y 0,93 (MP3) y 0,95, 0,96 y 0,86 (M4A), y la altura de PWV5 0,95 y 0,89; altura media a menos del 5 %. A 48 y 96 kHz la misma señal da el mismo dibujo (correlación de más de 0,997 y altura media a menos del 3,5 %, salvo los agudos, que por ir con la energía llegan al 6,6 %), porque filtros, caídas y ventanas van en hercios y segundos. La prueba de frecuencias usa un tono de 7 kHz en lugar del charles, que es ruido generado muestra a muestra y por eso es otro sonido a cada frecuencia (con el ruido, los agudos a 96 kHz salen un 9 % más altos, por la energía entre 22 y 48 kHz).

## PWV6, vista previa en tres bandas (2EX)

Cabecera de 20 bytes.

| Desplazamiento | Tamaño | Valor | Significado |
|---|---|---|---|
| 12 | u32 | 3 | bytes por columna |
| 16 | u32 | 1200 | columnas sobre toda la pista |

Tres bytes por columna, en el mismo orden de bandas que PWV7 y a otra escala (máximos 31, 42 y 7 en WAV). Las columnas son las de PWV4.

No es una reducción de PWV7: la columna del bombo vale 19 en graves y la de su cola 26, aunque la cola tiene menos nivel. Un suavizado con subida lenta lo reproduce.

**derivable: la escala.** Las tres bandas tienen la misma media en cada pista, y la columna más alta, sumadas las tres, vale 126 o 127. Las dos cosas se cumplen a la vez en 1928 de los 1971 análisis reales en los que ninguna ganancia toca un límite de PWVC. Cuando la ganancia de una banda choca con un límite de PWVC, su media se aparta en esa proporción: con los graves a 80 queda por encima, y los agudos del WAV, a 500, se quedan en 1,0 frente a 17,2.

**Lo que escribe Surco:** las tres bandas de PWV7, con `|x|` suavizado por un polo de 60, 60 y 20 ms, media de la columna, y esa escala. Correlación con el WAV 0,929, 0,990 y 0,928; umbrales 0,92, 0,99 y 0,92.

## PWVC (2EX)

Cabecera de 14 bytes, cuerpo de 6.

| Desplazamiento | Tamaño | Valor | Significado |
|---|---|---|---|
| 12 | u16 | 0 | |
| 14 | u16 | WAV 101, MP3 104, M4A 103 | ganancia de los graves de PWV7 |
| 16 | u16 | WAV 227, MP3 232, M4A 232 | ganancia de los medios |
| 18 | u16 | 500 en los tres | ganancia de los agudos |

No recuerdo que Deep Symmetry documente esta sección.

**Son las ganancias por banda ya aplicadas a PWV7, en centésimas** (graves, medios, agudos). Dividir el PWV7 de rekordbox entre su PWVC deja los graves en la misma escala en todas las pistas (dispersión del 1,2 %, frente al 27 % sin dividir). Los tres van acotados a [80, 300], [80, 300] y [80, 500].

**La regla que escribe Surco.** La ganancia de una banda es la menor de dos:

- La que lleva su altura máxima a 127, `127 / máximo`.
- La que deja la media de su vista previa en un techo, `C × nivel / media`. `media` es la de la banda suavizada de PWV6 sin ganancia, `nivel` es la media común que le toca a PWV6, y `C` vale 0,00604, 0,0052 y 0,00289. Es la que se acota a los límites de arriba.

La primera se ve en los datos: con el audio delante, la ganancia de rekordbox por el máximo de los medios da 126 o 127 en casi todas las pistas. La forma de la segunda es un ajuste. Una banda en silencio lleva el límite superior.

En las 29 pistas de comprobación la diferencia media con rekordbox es 2,3 centésimas (mediana; antes 70). Con la pista sintética, Surco escribe 103, 227 y 500, y los fixtures dicen 101, 227 y 500 (WAV), 104, 232 y 500 (MP3) y 103, 232 y 500 (M4A). El test pide menos del 5 % con el WAV.
