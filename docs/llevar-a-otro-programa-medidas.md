# Relojes de Engine DJ, Traktor y VirtualDJ por formato

Medido el 17/12 para «Llevar a otro programa» (Tarea 2 del plan
`docs/superpowers/plans/2026-12-16-llevar-a-otro-programa.md`).

## Ficheros

Doce ficheros en `~/Music/Surco medida relojes`. La misma pista de clics de 90 s a 128 BPM (un golpe
cada 0,46875 s, el primero en 1,000 s exactos) codificada en WAV, AIFF, FLAC, MP3 de LAME con etiqueta
Info/LAME (`lame -b 320`), MP3 sin etiqueta (`lame -t`, sin Xing ni Info) y M4A (ffmpeg `aac_at` a 256k,
lista de edición con 2112 muestras de priming), a 44,1 y 48 kHz.

Vicent los añadió y analizó en Traktor Pro 4.5.1, Engine DJ y VirtualDJ 8.5. Se leyeron con los lectores
de Surco sobre copias en el scratchpad (`collection.nml`, `Database2/m.db`, `database.xml`):
`traktorTrackCuesOf`, `runEngineRead(dir, 'trackCues', …)` y `virtualdjTrackCuesOf`. Ninguna biblioteca
se escribió.

## Cómo se calcula el adelanto

El adelanto es el de `programLeadOfFile`, posición en el reloj del programa menos posición en el audio
que decodifica ffmpeg (el reloj de Surco). Para cada celda se toma el pulso de la rejilla más cercano a
1 s y se resta dónde suena el primer clic en la decodificación de ffmpeg de ese mismo fichero.

- En WAV, AIFF, FLAC, M4A y el MP3 de LAME ffmpeg pone el primer clic en 1000,000 ms (quita el priming
  de la lista de edición del M4A y el retardo que dice la etiqueta LAME).
- En el MP3 sin etiqueta ffmpeg no sabe el retardo y el clic suena 1105 muestras más tarde (576 del
  codificador más 529 del decodificador), en 1025,057 ms a 44,1 kHz y 1023,021 ms a 48 kHz.

Cada analizador coloca el ancla con un sesgo propio, igual en todos los formatos de un mismo audio
decodificado (Traktor −1,2/−1,3 ms, Engine +1,1/−0,7 ms, VirtualDJ −9,8 ms). Por eso el adelanto se
toma frente al WAV del mismo programa y la misma frecuencia, que es la columna «Adelanto».

Tolerancia. Traktor y Engine, 1 ms (la mayor desviación es 0,72 ms, Traktor MP3 LAME a 44,1 kHz).
VirtualDJ, un bloque de análisis de 64 muestras (1,45 ms a 44,1 kHz). Sus puntos `automix` caen siempre
en múltiplos de 64 muestras y su `Phase` sale de un ajuste sobre ellos, así que difiere hasta 1,54 ms.

## Tabla

Primer pulso en ms en el reloj del programa. «Clic en ffmpeg» es dónde suena el clic decodificado.
«Código antes» es lo que devolvía `programLeadOfFile` antes de esta tarea.

| Programa | Fichero | BPM | Primer pulso | Clic en ffmpeg | Adelanto | Código antes | Veredicto |
|---|---|---|---|---|---|---|---|
| Traktor | 44k WAV / AIFF / FLAC | 127,999 | 998,796 | 1000,000 | 0 | 0 | confirma |
| Traktor | 44k MP3 LAME | 128,001 | 1050,695 | 1000,000 | 51,90 | 51,18 | confirma (0,72 ms) |
| Traktor | 44k MP3 sin etiqueta | 128,000 | 1024,422 | 1025,057 | 0,57 | 0 | confirma |
| Traktor | 44k M4A | 127,999 | 998,796 | 1000,000 | 0,00 | null | nuevo, 0 |
| Traktor | 48k WAV / AIFF / FLAC | 127,999 | 998,704 | 1000,000 | 0 | 0 | confirma |
| Traktor | 48k MP3 LAME | 127,999 | 1045,783 | 1000,000 | 47,08 | 47,02 | confirma |
| Traktor | 48k MP3 sin etiqueta | 128,000 | 1022,041 | 1023,021 | 0,32 | 0 | confirma |
| Traktor | 48k M4A | 127,999 | 998,704 | 1000,000 | 0,00 | null | nuevo, 0 |
| Engine | 44k WAV / AIFF / FLAC | 128,000 | 1001,122 | 1000,000 | 0 | 0 | confirma |
| Engine | 44k MP3 LAME | 128,000 | 1001,122 | 1000,000 | 0,00 | null | nuevo, 0 |
| Engine | 44k MP3 sin etiqueta | 128,000 | 1026,232 | 1025,057 | 0,05 | null | nuevo, 0 |
| Engine | 44k M4A | 128,000 | 953,230 | 1000,000 | −47,89 | null | nuevo, −2112 muestras |
| Engine | 48k WAV / AIFF / FLAC | 128,000 | 999,275 | 1000,000 | 0 | 0 | confirma |
| Engine | 48k MP3 LAME | 128,000 | 999,275 | 1000,000 | 0,00 | null | nuevo, 0 |
| Engine | 48k MP3 sin etiqueta | 128,000 | 1022,278 | 1023,021 | −0,02 | null | nuevo, 0 |
| Engine | 48k M4A | 128,000 | 955,275 | 1000,000 | −44,00 | null | nuevo, −2112 muestras |
| VirtualDJ | 44k WAV / AIFF / FLAC | 127,999 | 990,181 | 1000,000 | 0 | 0 | confirma |
| VirtualDJ | 44k MP3 LAME | 127,999 | 990,181 | 1000,000 | 0,00 | 25,06 | contradice, es 0 |
| VirtualDJ | 44k MP3 sin etiqueta | 128,002 | 1016,327 | 1025,057 | 1,09 | null | nuevo, 0 |
| VirtualDJ | 44k M4A | 127,999 | 988,639 | 1000,000 | −1,54 | null | nuevo, 0 (un bloque) |
| VirtualDJ | 48k WAV / AIFF / FLAC | 127,999 | 990,181 | 1000,000 | 0 | 0 | confirma |
| VirtualDJ | 48k MP3 LAME | 127,999 | 990,181 | 1000,000 | 0,00 | 23,02 | contradice, es 0 |
| VirtualDJ | 48k MP3 sin etiqueta | 127,999 | 1013,061 | 1023,021 | −0,14 | null | nuevo, 0 |
| VirtualDJ | 48k M4A | 127,999 | 988,775 | 1000,000 | −1,41 | null | nuevo, 0 (un bloque) |

WAV, AIFF y FLAC dan el mismo pulso al micro segundo en cada programa y frecuencia. Ningún BPM se
aparta de 128 más de 0,002, así que todos los análisis valen.

### VirtualDJ con más resolución

Los `Poi automix` `realStart` de VirtualDJ caen en múltiplos exactos de 64 muestras y dicen lo mismo con
más precisión que `Phase`.

| Fichero | `realStart` (muestras) | Frente al WAV | Esperado por ffmpeg |
|---|---|---|---|
| 44k WAV / AIFF / FLAC / MP3 LAME | 43904 | 0 | 0 |
| 44k MP3 sin etiqueta | 44992 | +1088 | +1105 (−17, menos de un bloque) |
| 44k M4A | 43840 | −64 | 0 (un bloque) |
| 48k WAV / AIFF / FLAC / MP3 LAME | 47808 | 0 | 0 |
| 48k MP3 sin etiqueta | 48896 | +1088 | +1105 (−17, menos de un bloque) |
| 48k M4A | 47744 | −64 | 0 (un bloque) |

El M4A queda un bloque antes en las dos frecuencias. Se toma como 0 porque es la resolución del
analizador y porque `docs/virtualdj-medidas.md` midió Pray.m4a en el mismo reloj que WAV a 0,11 ms. Si
algún día hiciera falta afinar más, este es el único hueco abierto.

## Reglas

- **Traktor.** Las que ya había se confirman. WAV, AIFF y FLAC en 0. MP3 con etiqueta LAME, lo que ffmpeg
  se salta (retardo de LAME + 529 + la trama Info, 2257 muestras en estos ficheros). MP3 sin etiqueta en 0
  (`traktorLeadOfFile` ya devolvía 0). Nuevo, M4A en 0, Traktor quita el priming igual que ffmpeg.
- **Engine DJ.** Todo en 0 salvo el M4A AAC, que va 2112 muestras por detrás de ffmpeg (−47,89 ms a
  44,1 kHz, −44,00 ms a 48 kHz, exactos al microsegundo). Es el priming estándar de AAC, y Engine lo
  quita una vez más de lo que lo quita ffmpeg con la lista de edición.
- **VirtualDJ.** Todo en 0, como ya decía `docs/virtualdj-medidas.md` («VirtualDJ usa el mismo reloj que
  Surco en todos los formatos»). La regla anterior para MP3 (una trama antes que Serato, 25,06 ms a
  44,1 kHz) venía de cómo VirtualDJ importa los cues de las etiquetas de Serato, no de su reloj, y la
  rejilla del MP3 de LAME cae en el mismo microsegundo que la del WAV.

- **rekordbox.** No se midió en esta tarea. Su adelanto frente a ffmpeg ya estaba medido y es el de
  `rekordboxShiftOfFile`. Su análisis de la misma pista sintética puso el primer golpe en 99 ms en WAV,
  150 ms en MP3 de LAME (una trama de 1152 que decodifica como silencio más 576 + 529 de retardo, 51,18
  ms) y 122 ms en el M4A de ffmpeg (1024 muestras de priming), `docs/anlz-secciones.md`. El AAC de 2112
  muestras dio +48 ms en rekordbox 7 el 31/10. Hasta el 17/12
  `programLeadOfFile` daba `rekordboxLeadOfFile`, que es el desfase frente a Chromium (26,12 ms en MP3
  de LAME, 0 en M4A), y de Traktor a rekordbox cada cue de un MP3 de LAME caía 25 ms antes.

## Sin medir

Lo que no se midió devuelve `null` en `programLeadOfFile` y la transferencia lo salta como «sin medir».

- MP3 con etiqueta Xing/Info de un codificador que no es LAME (el Lavc de ffmpeg), `null` en rekordbox.
  Su desfase se da como 1105 y como 1152 muestras sin fixture que lo fije.

- M4A AAC con un priming distinto de 2112 muestras en la lista de edición (ffmpeg nativo usa 1024,
  iTunes lo guarda en `iTunSMPB`), `null` en los tres programas.
- M4A ALAC, `null` en los tres programas.
- MP3 VBR con cabecera Xing o VBRI, `null` en Engine y VirtualDJ. Solo se midieron un MP3 CBR con trama
  Info y uno sin etiqueta. Traktor sigue con su regla de `traktorLeadOfFile`.
- `traktorCueSource` y `engineCueSource` todavía calculan su propio adelanto (`traktorLeadOfFile` y solo
  mismo reloj) y no se tocan en esta tarea.
- Comprobación cruzada con un cue escrito por Surco y confirmado por Vicent en el programa, pendiente.

# Escala

Medido el 17/12 (Tarea 3 del plan) con `apps/desktop/src/scenarios/transferScale.test.ts`, bajo
`lockf /tmp/surco-heavy.lock caffeinate -dims`, sobre copias en el scratchpad. Se lanza con
`SURCO_TRANSFER_SCALE=1 SURCO_SCALE_DIR=<carpeta vacía> npx vitest run src/scenarios/transferScale.test.ts`
desde `apps/desktop`. Es un `.test.ts` para que el setup de vitest deje HOME y las copias de seguridad
en una carpeta temporal. Sin la variable se salta.

8.000 WAV distintos de 2 s a 8 kHz (mismo reloj en todos los programas), 30 listas de 300 pistas y 3
hot cues por pista. Cada destino es una copia de la biblioteca real de Vicent. No se llaman los
escritores a mano. Corre el runner de verdad (`createTransferRunner`) sobre una cola real
(`createRekordboxQueue`) que llama al escritor del programa y le cuenta cada apply como hace
`queueSettled`. El orden es el del runner, paso 1 las pistas, paso 2 los cues, después las listas.
Los lectores, `tracksIn` y las `CueSource` son los de la app sobre las copias.

«Bloqueo» es el hueco más largo entre dos ticks de un reloj de 1 ms. «Main» es lo que queda de ese
hueco quitando lo que pasó dentro de una lectura que en la app va a un worker (`./worker`), que en
vitest corre en el mismo hilo. Memoria, el RSS máximo del proceso de vitest en la etapa.

## Por programa

| Programa | Etapa | Tiempo | Bloqueo (main) | RSS |
|---|---|---|---|---|
| rekordbox | paso 1, etiquetas y facts de 8.000 ficheros | **94,2 s** | 11 ms | 205 MB |
| rekordbox | enqueue 8.000 TrackOps | 27 ms | 27 ms | 178 MB |
| rekordbox | lote de 8.000 TrackOps | 48,4 s | **2.295 ms** | 266 MB |
| rekordbox | paso 2, `tracksIn` + 8.000 `trackCues` | 11,0 s | 392 ms (19) | 266 MB |
| rekordbox | lote de 8.000 CuesOps | 1,8 s | **1.465 ms** | 293 MB |
| rekordbox | lote de 30 listas | 1,1 s | **703 ms** | 303 MB |
| Traktor | lote de 8.000 TrackOps | **265,6 s** | **133.160 ms** | 516 MB |
| Traktor | paso 2 | 21,7 s | 21.578 ms (39) | 448 MB |
| Traktor | lote de 8.000 CuesOps | 0,2 s | 93 ms | 295 MB |
| Traktor | lote de 30 listas | 0,2 s | 85 ms | 377 MB |
| Engine | lote de 8.000 TrackOps | 2,7 s | **1.345 ms** | 483 MB |
| Engine | paso 2 (sin cues, pistas sin analizar) | 0,2 s | **157 ms (156)** | 497 MB |
| Engine | lote de 30 listas | 2,1 s | **895 ms** | 502 MB |
| Engine | 8.000 CuesOps sobre una copia con las pistas analizadas | 1,4 s | **594 ms** | **1.616 MB** |
| Engine | `tracksIn` de 8.000 (fuera del runner) | 0,16 s | **158 ms (158)** | 330 MB |
| Engine | 8.000 `trackCues` | 10,2 s | 10.233 ms (37) | 524 MB |
| Serato | lote de 8.000 TrackOps | 50,1 s | **50.096 ms** | 496 MB |
| Serato | paso 2 | 0,5 s | 512 ms (**183**) | 393 MB |
| Serato | lote de 8.000 CuesOps (escribe en cada fichero) | **67,2 s** | 28 ms | 396 MB |
| Serato | lote de 30 listas | 49 ms | 0 | 395 MB |
| VirtualDJ | lote de 8.000 TrackOps | **90,2 s** | 0 | 395 MB |
| VirtualDJ | paso 2 | 0,2 s | 0 | 395 MB |
| VirtualDJ | lote de 8.000 CuesOps | 56 ms | 0 | 395 MB |
| VirtualDJ | lote de 30 listas | 29 ms | 0 | 395 MB |

En los otros cuatro el paso 1 tarda 15 a 19 ms porque las etiquetas ya estaban leídas por rekordbox
(memo en la medida). Leídas de cero, las 8.000 etiquetas suman 46,6 s y los facts de rekordbox otros
47,4 s, de ahí los 94 s de rekordbox. Todas las etapas acabaron con las 8.000 pistas, los cues y las
30 listas escritos, sin rechazos.

## Cola, runner y planificación

| Paso | Tiempo | Bloqueo (main) |
|---|---|---|
| enqueue de 8.000 TrackOps (rekordbox ordenada / las otras) | 24 a 27 ms / 14 a 23 ms | igual, síncrono |
| enqueue de 8.000 CuesOps | 13 a 20 ms | igual, síncrono |
| `dropMany` de 8.000 al cancelar con el paso 1 en la cola (rekordbox, Traktor) | 1,1 ms / 1,0 ms | 2 ms el `undo` entero |
| `readTransfer` + plan de las 30 listas (8.000 pistas) de la copia de rekordbox a un Traktor que no las tiene | 11,8 s | 519 ms (21) |
| lo mismo a un Traktor que ya las tiene (lee 8.000 cues del destino) | **46,6 s** | 33.814 ms (39) |
| `trackCues` de rekordbox sobre las 2.395 pistas de la colección de Vicent | 3,2 s | 0 |
| `tracksIn` de rekordbox sobre esas 2.399 rutas | 31,4 s | 31.410 ms (36) |

La colección de Vicent tiene 2.399 pistas, no 8.000. Se midieron todas.

RSS máximo de toda la medida, 1.655 MB (tras el lote de cues de Engine, sql.js con la base entera en
memoria).

## Puerta

Etapas de más de 60 s.

- Traktor, lote de 8.000 TrackOps, 265,6 s.
- rekordbox, paso 1 (leer etiquetas y facts de 8.000 ficheros uno a uno), 94,2 s.
- VirtualDJ, lote de 8.000 TrackOps, 90,2 s.
- Serato, lote de 8.000 CuesOps, 67,2 s.

Bloqueos del hilo principal de más de 100 ms en el camino del runner, la cola o el plan.

- Engine, `tracksIn` en el paso 2, 156 ms (158 ms medido aparte).
- Serato, paso 2, 183 ms.
- La cola (enqueue, `dropMany`) y el plan (`readTransfer`, `planInTurns`) no pasan de 39 ms.

Bloqueos de los escritores, que corren en main en la app (`index.ts`): Traktor 133 s seguidos con
8.000 pistas nuevas, Serato 50 s, rekordbox 2,3 s, Engine 1,3 s y 0,9 s.

Lecturas que en la app van al worker y tardan, sin bloquear main pero sí la transferencia: `tracksIn`
de Traktor por ruta (21,6 s en el paso 2, 33,8 s en el plan) y `tracksIn` de rekordbox sobre la
colección real (31,4 s para 2.399).

## Escribir sin congelar (Tarea 11)

Medido otra vez el 17/12 con el mismo escenario, las mismas 8.000 pistas y las mismas copias. El
reloj del escenario ahora espera 30 ms antes de cada informe, porque un lote que acababa dentro de
una sola tarea (el de VirtualDJ) salía con bloqueo 0. Por eso el 0 de VirtualDJ de arriba no valía.

| Programa | Etapa | Antes, tiempo / main | Ahora, tiempo / main |
|---|---|---|---|
| rekordbox | lote de 8.000 TrackOps | 48,4 s / 2.295 ms | 4,9 s / 96 ms (por tandas) |
| rekordbox | lote de 8.000 CuesOps | 1,8 s / 1.465 ms | 26,1 s / **648 ms** (por tandas, ver abajo) |
| rekordbox | lote de 30 listas | 1,1 s / 703 ms | 7,6 s / **462 ms** (por tandas, ver abajo) |
| Traktor | lote de 8.000 TrackOps | 265,6 s / 133.160 ms | 0,4 s / 2 ms |
| Traktor | lote de 8.000 CuesOps | 0,2 s / 93 ms | 0,1 s / 2 ms |
| Traktor | lote de 30 listas | 0,2 s / 85 ms | 0,2 s / 1 ms |
| Engine | lote de 8.000 TrackOps | 2,7 s / 1.345 ms | 2,7 s / 43 ms |
| Engine | paso 2 | 0,2 s / 156 ms | 0,2 s / 29 ms |
| Engine | lote de 30 listas | 2,1 s / 895 ms | 2,1 s / 75 ms |
| Engine | 8.000 CuesOps sobre la copia analizada | 1,4 s / 594 ms | 1,4 s / 0 ms (RSS 1.724 MB) |
| Engine | `tracksIn` de 8.000 | 0,16 s / 158 ms | 0,16 s / 33 ms |
| Serato | lote de 8.000 TrackOps | 50,1 s / 50.096 ms | 28 ms / 3 ms |
| Serato | paso 2 | 0,5 s / 183 ms | 0,5 s / 31 ms |
| Serato | lote de 8.000 CuesOps | 67,2 s / 28 ms | 58,6 s / 1 ms |
| VirtualDJ | lote de 8.000 TrackOps | 90,2 s / sin medir | 45 ms / 3 ms |
| VirtualDJ | paso 2 | 0,2 s / sin medir | 0,2 s / 58 ms |

Todas las etapas acabaron con las 8.000 pistas, los cues y las 30 listas escritos.

### rekordbox por tandas

Vicent eligió «Escribir por tandas». Un lote de rekordbox más grande que una escritura va en
varias transacciones, cada una entera y con sus guardas (cerrar rekordbox, copia, lo que sigue en
la cola, huellas), y la app corre entre ellas. Una tanda pesa 300. Una pista nueva o una lista pesa
1 más 1 por pista que enlaza, y un guardado de cues pesa 6, porque su commit reescribe páginas por
toda la colección cifrada y crece con ella (de 100 a 130 ms por 133 guardados a 8.000 pistas).

| Etapa | Una transacción | Por tandas, medida 1 | Medida 2 | Medida 3 |
|---|---|---|---|---|
| lote de 8.000 TrackOps | 1,6 s / 849 ms | 5,3 s / 94 ms | 4,7 s / 94 ms | 4,9 s / 96 ms |
| lote de 8.000 CuesOps | 1,7 s / 1.383 ms | 33,7 s / 631 ms | 20,7 s / 95 ms | 26,1 s / 648 ms |
| lote de 30 listas | 0,7 s / 393 ms | 7,0 s / 101 ms | 9,2 s / 369 ms | 7,6 s / 462 ms |

Cada tanda queda en 30 a 95 ms de main. Lo que pasa de 100 ms es una sola tanda por lote, y no por su
tamaño. Con tiempos por fase dentro de la escritura, esa tanda se fue en el `open`, el `commit` y el
`close` síncronos de SQLite (104, 56 y 312 ms) mientras la copia de seguridad de esa misma tanda
tardaba 2 s en vez de 60 ms. Es el disco ocupado, que hace esperar al fsync de SQLite en el hilo
principal. Tandas más pequeñas no lo quitan. Quitarlo pide sacar la conexión de main.

## Lo que no mide

- Sin rejilla en los cues. Traktor la aceptaría en pistas nuevas y no se probó.
- En Engine las pistas añadidas no llevan cues (`ON_UNANALYSED`). Sus 8.000 CuesOps se midieron en
  una copia aparte con un análisis falso puesto a mano.
- Que cada programa abra su copia es el paso 2, pendiente de Vicent. Las copias y cómo abrirlas están
  en el README de la carpeta de la medida.

## Serato

Medido el 17/12 en Serato DJ Pro 5.0.0 con las mismas pistas de clics (primer clic en 1,000 s en la
decodificación de ffmpeg). Primer pulso del `Serato Tempo Map` menos el primer clic de ffmpeg, tras
quitar el sesgo de 1,73 ms del detector que tienen todos los ficheros PCM.

| fichero | medido (ms) | antes del cambio (ms) |
|---|---|---|
| WAV/AIFF/FLAC 44k | 0 | 0 |
| MP3 LAME 44k | +51,28 | +51,18 |
| MP3 LAME 48k | +46,19 | +47,02 |
| MP3 sin etiqueta 44k | +0,15 | 0 |
| MP3 sin etiqueta 48k | −0,48 | 0 |
| M4A 44k (aac_at, priming 2112) | −47,89 | −23,22 |
| M4A 48k (aac_at, priming 2112) | −44,00 | −21,33 |

Regla: en un M4A de AAC, Serato = ffmpeg − priming. La medida del 03/11 (AAC de ffmpeg, priming 1024)
dio −1024 muestras y esta, −2112, así que los dos puntos caben en la misma regla. El adelanto de un M4A
es `-m4aPrimingMs`, y ALAC, sin priming, da 0. El resto de la tabla confirma las reglas que ya había
(el adelanto de 51 ms del MP3 de LAME es correcto; los 26 ms de VirtualDJ no son el reloj de Serato).
