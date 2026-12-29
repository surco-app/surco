# Duplicados confirmados por el audio

Aprobado por Vicent el 29/12/2026.

## Por qué

Un usuario tiene la misma pista dos veces, una con «(Remix)» en el título sin serlo. Mismo artista, misma duración y mismo audio, pero el título distinto la deja fuera de los duplicados.

## Medido

Copia del rekordbox de Vicent, 2.448 pistas. 18 parejas con el mismo artista y el mismo título sin paréntesis a 8 s o menos. 7 son el mismo audio (correlación 0,980 a 1, duración igual) y 11 no (0,92 o menos, dos de ellas con la misma duración). Entre 0,1 y 1,1 s por pareja desde el NAS.

La versión final compara la cola hasta el último segundo, para no confundir dos mezclas que solo cambian el cierre. Con ella salen 6 de las 7: «DJ Innovator», justo en 0,980, se queda fuera. Ninguna de las 11 distintas entra.

## Qué hace

- **Candidatas:** mismo artista, mismo título sin lo que va entre paréntesis o corchetes, título completo distinto y 2 s o menos de diferencia (`VERSION_GAP_SEC`). Sin duración no hay candidata.
- **Confirmación:** correlación de 0,98 o más al principio y al final. Lo que no se puede medir no se marca.
- **Cuándo:** en segundo plano, de una en una, y otra vez al volver a la ventana por si el disco no estaba o un fichero cambió, y con prioridad baja, sobre las pistas cargadas. El veredicto se guarda en la caché de análisis con la ruta y la fecha de los dos ficheros.
- **Dónde:** filtro «Duplicados», marcas de la lista y «Revisar metadatos» (lista y Apple Music).
- **Al revisar:** un grupo unido por el audio no trae ninguna copia elegida. Quitar copias queda apagado hasta que el usuario elige cuál se queda. Si el audio suma otra copia a un grupo ya preparado, hay que prepararlo de nuevo. Lo ignorado sigue ignorado.

## Límites

- Una versión que solo cambia una palabra a mitad de pista puede pasar por la misma.
- El aviso al soltar ficheros cuenta los duplicados por título, porque sale antes de medir el audio.

## Enfoques

1. **Título sin paréntesis y audio** (elegido). Pocas parejas y ninguna falsa en la medición.
2. Solo título y duración. Marcaría «Away» y «Away (Klub Mix)», que son mezclas distintas.
3. Audio de toda la biblioteca. Encontraría títulos sin relación, pero hay que decodificarlo todo.

`isSameAudio` no sirve aquí porque exige los mismos bits y descartaría un MP3 y un AIFF del mismo máster.
