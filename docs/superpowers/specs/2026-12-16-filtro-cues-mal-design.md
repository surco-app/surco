# Filtro «Cues mal»

## Por qué

Vicent pinchó la playlist MDT-2 con cues que cargaban en el silencio y pidió (16/12) un filtro que saque las pistas con los cues mal puestos, igual que «Rejilla mal» saca las de rejilla. Quiere poder repasar su biblioteca entera sin abrir pista a pista.

## Qué hay hoy

- Filtro de atención `offGrid`, «Cues fuera de la rejilla»: `SourcePreview.gridDriftMs` lo calcula el proceso principal al leer cada fila de una playlist (rekordbox, Engine, Traktor) y `isOffGrid` lo compara con `cueGridTolerance`.
- Filtro `badGrid`, «Rejilla mal»: el barrido de `useGridChecks` lee `trackCues` de cada pista en segundo plano y la fila enseña el motivo con `gridNoteReader`.

## Qué se construye

El filtro `offGrid` pasa a llamarse «Cues mal» (decisión de Vicent, 16/12: convertirlo, no duplicarlo) y saca una pista por cualquiera de tres motivos. Flujo queda para después (decisión de Vicent, 16/12).

| Motivo | Regla | De dónde sale | Tono |
|---|---|---|---|
| Fuera del golpe | algún cue a más de `cueGridTolerance` del golpe más cercano | `SourcePreview.gridDriftMs`, ya existe | ámbar |
| En el silencio | algún cue antes de `firstBeatOf({ beats, soundFromMs })` menos la tolerancia | lectura aparte, ver abajo | ámbar |
| Fuera del 1 | algún cue a 20 ms o menos de un golpe cuyo número de compás no es 1 | `SourcePreview.cueOffBar`, mismo DAT que ya se lee | apagado |

Los tres son hechos de la pista, independientes entre sí. Los loops no cuentan. Silencio y fuera del 1 solo existen en rekordbox; en Engine y Traktor el filtro sigue sacando lo de hoy.

Cada fila dice por qué sale con una nota por motivo, en el sitio y con el estilo de la nota de «Rejilla mal» (texto suelto, sin caja): «Silencio», la distancia en ms, «Compás». La frase entera va en el tooltip. Ámbar lo que se nota al pinchar, apagado lo que depende de un juicio.

### De dónde sale el silencio

`soundFromMs` vive en el EXT de cada pista. Leerlo al abrir la lista cuesta, medido en su Mac con el disco caliente, 421 ms para las 1.891 pistas con cues (334 MB), frente a 121 ms de los DAT que ya se leen: rompe «Surco instantáneo». Se lee aparte: un IPC `cues.soundStarts(contentIds)` que el proceso principal resuelve por tandas cediendo el hilo, pedido en reposo cuando la lista ya está pintada y guardado para la sesión. Hasta que llega, una pista no sale por silencio.

## Medido (copia de la biblioteca de Vicent, 16/12, 1.891 pistas con cues)

142 en el silencio, 56 fuera del 1, 1 fuera del golpe, 197 en total.

De las 56 fuera del 1, en 13 todos los cues caen fuera del 1: ahí lo corrido es el 1 de la rejilla, no los cues. El tooltip lo dice así en ese caso.

## Fuera de alcance

- «No coincide con tu flujo»: exige detectar los drops de cada pista.
- Arreglar «fuera del 1»: depende de que el programa haya contado bien el compás.
- Serato y VirtualDJ, que no dan `gridDriftMs` hoy.

## Decisiones mías

- Notas de texto en vez de pastillas con fondo: es como ya se enseña el motivo de «Rejilla mal» y la guía de estilos no quiere cajas rellenas.
- El silencio se lee aparte y en reposo.
