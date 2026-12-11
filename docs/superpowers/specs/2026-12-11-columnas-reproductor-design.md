# Columnas configurables en la lista del reproductor

## Por qué

En el reproductor la lista solo tiene diez columnas fijas: #, carátula, título, artista, género, tiempo, BPM, tonalidad, tipo y Fit. Vicent echa en falta el año, la mini onda y la fecha de alta, entre otras. rekordbox lo resuelve con un clic derecho en la cabecera, que abre un menú con casillas. Boceto aprobado: https://claude.ai/artifact/FYY6Uj8W16CGsstpLP1UsC

## Objetivos

- Clic derecho en la fila de nombres de columna (`list-columns`, TrackListHeader) abre un menú plano con casillas, en el estilo MENU del hilo plano.
- Columnas, en este orden y en cinco grupos separados por una línea:
  1. Preview (mini onda), Artwork
  2. Title, Artist, Album, Genre, Label, Remixer, Mix Name, Year
  3. Time, BPM, Key, Rating, Comments
  4. File Type, Bitrate, Sample Rate
  5. Date Added, Fit
- Al final del menú está «Restore Default Columns», que vuelve a las diez de hoy.
- Title y Artwork no se pueden quitar: salen atenuadas (opacity-40) y marcadas.
- La elección se guarda en los ajustes, igual que `showListWaves`, y sobrevive al reinicio. Es la misma en todas las playlists.
- La primera vez, la lista sale como ahora: por defecto se ven las columnas de hoy.
- Doble clic en el nombre de una columna la ajusta a su contenido, como «Auto-size this column» de rekordbox. La columna toma el ancho de su texto más largo entre las filas de la playlist, con un tope para que no se coma la lista. El resto de columnas de texto se reparten lo que quede, según el orden de cesión de abajo. Ese ancho se guarda con la elección de columnas, y «Restore Default Columns» lo deshace.
- El doble clic choca con el clic simple, que hoy ordena: dos clics seguidos invertirían el orden dos veces y se vería un parpadeo. El doble clic no debe tocar el orden.

## Cuando no caben (decidido: B)

Todas las columnas comparten el ancho, como ahora. Las de cifras mantienen su ancho fijo y las de texto ceden. El orden en que ceden, de primera a última, es: Comments, Mix Name, Remixer, Label, Album, Genre, Artist y, la última, Title. No hay scroll horizontal (la variante A se rechazó).

## Datos

- **Ya están en la fila** (`TrackItem.meta`): year, album, publisher (Label), remixArtist, mixName, rating y comment.
- **Date Added**: `meta.addedAt` / `meta.dateAdded` solo existen en las playlists de un programa DJ. Fuera de ellas la celda queda vacía y la casilla sigue disponible.
- **Preview**: la mini onda que ya pinta la lista con «Show Waveforms», metida en una celda de ancho fijo.
- **File Type, Bitrate, Sample Rate**: hoy solo los lee `useTrackProperties` (ffprobe) al abrir el panel de Propiedades. Como columna se leen solo con la columna encendida y solo para las filas visibles, en segundo plano. Nada bloquea la lista ([[surco-instantaneo]]) y no se fuerza ningún reanálisis.

## No objetivos

- Reordenar columnas o arrastrar su borde para cambiar el ancho. «Auto-size all columns» queda fuera.
- Columnas en la lista de dos líneas fuera del reproductor.
- Ordenar por las columnas nuevas. Lo decidirá el plan si sale gratis con el sort que ya hay. Si no, queda fuera.

## Lo que decide quien lo construya

- Anchos fijos de las columnas nuevas, medidos en los ocho idiomas al ancho real.
- Los nombres traducidos de cada columna, con tuteo y sin repetir etiquetas que ya existan.
