# Listas inteligentes de Surco

## Por qué

rekordbox no deja crear listas inteligentes por el Grouping de texto. Su regla «grouping» filtra por el color (`ColorID`), no por la etiqueta. Hasta ahora Vicent lo resolvía con listas inteligentes por Grouping en Apple Music, y de ahí pasaba las pistas a rekordbox, que es un camino lento.

La idea es que Surco tenga sus propias listas inteligentes. Las reglas viven en Surco y cada programa DJ recibe una playlist normal con las pistas que las cumplen. Son inteligentes en Surco y normales en los programas. Así cualquier USB o CDJ las lee sin saber nada de reglas.

## Objetivos

1. Crear, editar, renombrar, duplicar y eliminar listas inteligentes desde el árbol de playlists de Surco.
2. Cada lista se escribe como playlist normal (crate en Serato) en todos los programas que tengan la sincronización activada en Ajustes: rekordbox, Traktor, Engine DJ, Serato y VirtualDJ.
3. **Siempre al día**, en sync como el resto de cambios que propaga Surco. Si cambias una etiqueta en Surco, aparece una pista nueva en una colección o cambias una regla, la playlist se actualiza en cada programa sin pulsar nada.
4. Las listas se pueden reordenar y mover entre carpetas y playlists normales, igual que una playlist más.

## Fuera de alcance

- Apple Music. Ya tiene listas inteligentes propias por Grouping, que es lo que Vicent usa allí. (Llamada mía, ver «Llamadas mías».)
- Convertir las listas inteligentes nativas de rekordbox o Engine en listas de Surco, o al revés.
- Reglas anidadas (grupos dentro de grupos). Solo «cumple todas» o «cumple alguna».
- Campos que no están en el formulario.

## Anti-objetivos

- Dar de alta pistas en un programa por culpa de una lista. Una regla amplia («Año > 1990») no puede meter cientos de pistas sin preparar en la colección.
- Leer la colección entera cada vez que algo cambia. Surco tiene que seguir siendo instantáneo (memoria «Surco instantáneo»): nada de bloqueos del hilo principal de más de 100 ms.
- Una escritura de playlist que el programa no lea igual que la suya. Cada programa ya tiene su cola de ediciones medida. Las listas pasan por ella, no por un camino nuevo.
- Mover o desordenar el árbol de un programa porque se movió la lista en otro.
- Forzar un reanálisis o subir un namespace de caché.

## Decisiones de Vicent (20/12)

- **Siempre al día.** No hay botón «Actualizar».
- **Cada programa con su colección.** La lista de rekordbox sale de las pistas que ya están en rekordbox, la de Traktor de las de Traktor, y así con el resto. Una pista que no está en un programa no aparece en su playlist. Por eso los recuentos pueden ser distintos en cada programa.
- **Campos**, los visibles del formulario (Ajustes → Campos), en el mismo orden. No salen Comentario, Letra, Copyright, Codificado por, ISRC, enlaces e ID de Discogs, número de pista y de disco, ni la carátula. Si un campo usado por una lista se oculta después, la lista sigue funcionando y el campo aparece atenuado en el menú (memoria «Ajustes: deshabilitar, no ocultar»).
- **Reglas por tipo de campo:**
  - Agrupación y Género: *tiene*, *no tiene*. Trabajan sobre cada valor separado con `groupingSeparator` y `genreSeparator`. «Agrupación tiene Bases» encuentra `Bases / Melodía` pero no `Bases Raras`. (Género como multivalor es llamada mía, porque ya tiene separador.)
  - Texto (Artista, Título, Álbum, Estilo, Sello, Remixer…): *es*, *no es*, *contiene*, *no contiene*, *empieza por*. Sin distinguir mayúsculas, como rekordbox.
  - Números (Año, BPM, Rating, Energía): *es*, *mayor que*, *menor que*, *entre*.
  - Tonalidad: *es*, *es una de*.
  - Combinación: «cumple todas» o «cumple alguna».
- **Índice de etiquetas** (enfoque A, abajo).
- **Los valores salen del fichero**, lo que muestra el formulario de Surco, también Rating, BPM y Tonalidad. No se leen de la base de datos de cada programa. Una regla significa lo mismo en todos los programas, y solo cambia qué pistas tiene cada colección.
- **Interfaz: variante A del boceto** (https://claude.ai/artifact/MR74VLXt8jygd3TSXEEQo2). Las listas están en el árbol de playlists de cada programa. Se crean con un botón nuevo junto a «Nueva playlist» y «Nueva carpeta», y las reglas se rellenan en una ventana con nombre, «Cumple todas/alguna», filas campo · regla · valor, «Añadir regla» y los recuentos por programa (icono + número) junto a Cancelar y Crear/Guardar. Para editar, doble clic o clic derecho → «Editar reglas…». El menú también tiene Renombrar, Duplicar y Eliminar.
- **Se diferencian por el icono.** El icono de filtro (`ListFilter`) va en acento para las listas de Surco y sigue en gris para las inteligentes nativas de rekordbox y Engine. No hay texto ni etiqueta nuevos.
- **Se mueven como una playlist.** Se pueden arrastrar, meter en carpetas y reordenar entre playlists normales.
- **Cada árbol a su aire.** Al crearla, en los demás programas se pone en una carpeta con el mismo nombre si existe, y si no, en la raíz. Después la posición es de cada programa. Surco sincroniza pistas, reglas y nombre, nunca la posición.
- **Surco manda** (memoria del 14/12). Si alguien añade o quita pistas a mano en la playlist dentro de rekordbox, Surco la vuelve a dejar según sus reglas.

## Enfoques

- **A. Índice de etiquetas por colección** (elegido). Surco guarda las etiquetas de cada pista de cada colección con su ruta, fecha de modificación y tamaño. Se rellena la primera vez en segundo plano y fuera del hilo principal, y después solo se releen los ficheros que cambian. Cada cambio recalcula las listas afectadas y escribe solo la diferencia por la cola del programa. Cuesta construir y guardar el índice, pero luego es instantáneo y también capta pistas que entran en un programa sin pasar por Surco.
- **B. Solo lo que pasa por Surco** (descartado). Leer todas las etiquetas al crear la lista y recalcular solo con las ediciones de Surco. Habría que releerlo todo en cada arranque, y las pistas que entran por fuera no aparecerían.
- **C. Filtrar con la base de datos de cada programa** (descartado). rekordbox no guarda el Grouping de texto, que es justo el motivo de la función.

## Cómo encaja con lo que hay

- La escritura de playlists ya existe en los cinco programas: `rekordboxPlaylistEdit.ts`/`rekordboxPlaylistWrite.ts`, `traktorPlaylistEdit.ts`, `enginePlaylistEditIpc.ts`, `seratoCrateEdits.ts`, `virtualdjPlaylistEditIpc.ts`, con su cola cuando el programa está abierto. Las listas generan las mismas operaciones (`create`, `add`, `remove`, `rename`, `delete`) que usa el árbol hoy.
- El árbol ya pinta listas inteligentes nativas con `ListFilter` (`SourceTree.tsx`, `source-node-smart-icon`) y las trata como de solo lectura. Las de Surco son playlists normales para el programa. Se reconocen porque Surco guarda el enlace entre su lista y el ID de playlist de cada programa.
- La lectura de reglas nativas (`rekordboxSmartList.ts`, `engineSmartList.ts`) sirve de referencia para la semántica, por ejemplo «año >» estricto y sin mayúsculas, pero no se reutiliza para evaluar, porque esas reglas van contra SQL del programa y las de Surco contra el índice.
- La propagación de etiquetas a los programas (`libraryTagSync.ts`, `serialLibraryFlush`) es el momento natural para recalcular, porque ahí Surco ya sabe qué ficheros han cambiado.

## Lo que decide quien lo construya

- Dónde y cómo se guardan las listas (reglas + enlace a la playlist de cada programa por ID) y el índice (formato, ubicación en userData, invalidación).
- Cómo se detectan pistas nuevas en cada colección para el índice.
- El orden de los recuentos por programa en la ventana y qué pasa con un programa que tiene la sincronización apagada (no sale).
- Validación de valores en la ventana (por ejemplo, *entre* con el mínimo mayor que el máximo).

## Llamadas mías (a revisar por Vicent)

- Apple Music queda fuera porque ya tiene sus propias listas inteligentes.
- **Orden de las pistas dentro de la playlist.** Las pistas nuevas van al final, las que dejan de cumplir se quitan y el resto se queda donde está. Si reordenas dentro de rekordbox, se respeta.
- **Si borras la playlist dentro de un programa**, Surco no la vuelve a crear en ese programa. Deja de sincronizarla ahí, y el resto sigue igual. Borrarla en Surco la borra en todos.
- Los separadores (pista en blanco) nunca entran en una lista de Surco.
- **Si cambias el nombre en un programa**, Surco vuelve a ponerle el suyo, porque Surco manda.
- **Una lista vacía** se crea igual en el programa, para que esté en su sitio cuando empiece a recibir pistas.
- Estilo va como texto porque no tiene ajuste de separador.
- **Pista que no se puede leer** (fichero que falta, NAS sin montar, índice aún a medias). Queda en estado «desconocido», distinto de «no cumple», y Surco no la quita ni la añade. La primera escritura de una colección espera a que su índice esté completo. Se aplica «Auto nunca empeora», porque es mejor no tocar que vaciar una playlist antes de una sesión.
- **Sincronización apagada.** Las listas viven en Surco y no dependen de ningún árbol. Ese programa no las muestra ni las recibe. Al activar la sincronización, se crean allí todas las listas existentes, siguiendo la regla de colocación (memoria «Ajustes siempre se cumplen»). Si no hay ningún programa con la sincronización activada, el botón de crear sale atenuado.
