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

## Sin medir

Lo que no se midió devuelve `null` en `programLeadOfFile` y la transferencia lo salta como «sin medir».

- M4A AAC con un priming distinto de 2112 muestras en la lista de edición (ffmpeg nativo usa 1024,
  iTunes lo guarda en `iTunSMPB`), `null` en los tres programas.
- M4A ALAC, `null` en los tres programas.
- MP3 VBR con cabecera Xing o VBRI, `null` en Engine y VirtualDJ. Solo se midieron un MP3 CBR con trama
  Info y uno sin etiqueta. Traktor sigue con su regla de `traktorLeadOfFile`.
- `traktorCueSource` y `engineCueSource` todavía calculan su propio adelanto (`traktorLeadOfFile` y solo
  mismo reloj) y no se tocan en esta tarea.
- Comprobación cruzada con un cue escrito por Surco y confirmado por Vicent en el programa, pendiente.
