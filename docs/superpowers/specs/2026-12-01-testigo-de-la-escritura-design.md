# El que escribe es el testigo

Aprobado por Vicent el 01/12/2026.

## Por qué

La comprobación final de una conversión compara la fila de rekordbox tal como estaba al empezar el trabajo con la que lee después. Entre las dos lecturas pueden pasar horas (la cola espera a que rekordbox se cierre) o un Reintentar. Lo que el DJ haga en medio (mover un cue, sacar la pista de una playlist, guardar cues desde el editor de Surco, cues que rekordbox asienta en la rejilla) se lee como un fallo de Surco.

El arreglo 0497670b5 quitó el aviso falso dejando de juzgar posiciones de cues y playlists tras una cola que esperó o en un Reintentar. Eso deja ciego el caso más habitual, convertir con rekordbox abierto. El recuento de cues sigue expuesto al mismo aviso falso desde antes.

## Objetivo

Juzgar lo que la escritura de Surco hizo con los cues y las playlists, y nada más. Nunca un aviso falso por trabajo del DJ. Ningún caso ciego por haber esperado en la cola.

## Diseño

`repointTracks` (main/rekordboxLibrary.ts) escribe todas las filas en una transacción, con rekordbox cerrado. Dentro de esa transacción, por cada fila escrita:

1. Antes de su `update`, lee los cues vivos (número y `InMsec`) y las playlists normales vivas que tienen la fila.
2. Después de todas las escrituras de la tanda, vuelve a leerlos.
3. Compara. Cada cue tiene que estar en `max(0, antes + cueShiftMs)` con 1 ms de tolerancia (0 si no hay `audio`). El número de cues no cambia. Cada playlist de antes sigue teniendo la fila.

El resultado viaja en `RepointResult` (campo opcional, solo cuando `written: true`), por fila, como veredicto ya hecho: sin problema, o cuál (cues perdidos con antes y después, cues de más, cues descolocados, playlist perdida con su nombre). Una fila escrita dos veces en la misma tanda se juzga contra su primer «antes» y la suma de sus desplazamientos.

El registro (main/verifyRegistry.ts) guarda ese veredicto por pista, como ya hace con `traktorCues` y `traktorLists`, y `judgeRow` (main/verifyRekordbox.ts) lo usa en lugar de comparar con la foto del inicio. Lo estable se sigue leyendo cada vez (fila en el fichero nuevo, misma fila, tipo, tamaño, análisis). Las playlists que pide el propio trabajo se siguen comprobando contra la base, como ahora. Un Reintentar que solo relee conserva el veredicto de la escritura. Un Reintentar que vuelve a escribir trae el suyo.

Con esto `cueMs`, `playlists` y la comparación de `cues` contra la foto salen de la instantánea, y `forgetDjWork` desaparece. Sin veredicto de la escritura (pista añadida, fila que Surco no escribió) esas tres cosas no se juzgan.

Traktor ya lee sus playlists justo antes de escribir. Sus cues se tratan igual: el veredicto de cues sale de la escritura y un Reintentar que solo relee no vuelve a comparar contra un valor viejo.

## Fuera

- Deshacer la escritura cuando la comparación falla. Cambia el comportamiento de la conversión. Paso posterior, si se quiere.
- Engine DJ, Serato y VirtualDJ no cambian.
- Sin subir ningún namespace de caché. Campos nuevos opcionales.

## Lo que no debe pasar

- Un aviso de cues o de playlist en una conversión sana, sea cual sea lo que el DJ hizo antes o después de la escritura.
- Lecturas nuevas fuera de la transacción de escritura. Las de dentro se miden: una tanda de 200 filas no debe alargar la escritura de forma apreciable.

## Tests

- El DJ mueve un cue, añade o quita uno, o saca la pista de una playlist mientras el repoint espera en la cola, y antes de un Reintentar. Siempre ok.
- La propia escritura descoloca un cue, pierde uno o suelta un enlace (con el gancho `onWrite` de `repointTracks`, que corre dentro de la transacción). Siempre se avisa, también cuando la cola esperó.
- Las celdas de la matriz `S-rekordboxCuesMisplaced`, `S-rekordboxPlaylistMissing` y las de recuento de cues rompen la base durante la escritura, no después. La matriz entera sigue en 143 de 143.
- Los tests que exigen hoy un aviso de cues en un Reintentar tras un cambio hecho fuera de la escritura (por ejemplo «again on a retry» de Traktor) cambian de sentido. Se listan para Vicent antes del commit.
