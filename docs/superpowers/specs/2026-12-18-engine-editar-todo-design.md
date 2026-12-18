# Engine DJ: editar desde Surco todo lo posible

## Por qué

Un usuario italiano que usa Engine DJ escribió tras la v1.53.0, que trajo las smart lists. Un grupo con solo smart lists salía suelto en el árbol. Eso ya está arreglado en `1f86c345b`, en esta misma rama. A raíz de ese correo, Vicent quiere que desde Surco se pueda hacer con las listas de Engine todo lo que ya se hace con las de rekordbox. Hoy Engine es la fuente con menos operaciones de escritura. Solo admite crear, añadir pistas y borrar (`sourcePrograms.ts`, `kinds: new Set(['create', 'add', 'delete'])`, `folders: false`).

## Objetivos

Cada operación se puede hacer desde Surco y Engine la muestra igual que si la hubiera hecho él:

1. **Borrar una smart list.** Además, borrar una carpeta (o una playlist con hijas) borra también las smart lists que tiene debajo. Hoy esas filas de `Smartlist` se quedan huérfanas.
2. **Quitar pistas de una playlist** (`remove`).
3. **Ordenar pistas dentro de una playlist** (`move` y `reorder`).
4. **Renombrar** playlists, carpetas y smart lists (`rename`).
5. **Mover en el árbol** playlists, carpetas y smart lists (`moveNode`).
6. ~~**Crear carpetas** (quitar `folders: false`).~~ Cae. Engine no tiene «crear carpeta», así que `folders: false` se queda (ver «Lo que midió Engine»).

## Fuera de alcance

- Editar las reglas de una smart list. Son trozos de SQL dentro de un JSON, solo los hemos medido en Engine 5.3, y ningún programa las edita en Surco.
- Separadores. Engine no los tiene (`separator: null`).
- Interfaz nueva. Las operaciones ya existen para rekordbox y Traktor, así que en Engine solo se activan.

## Anti-objetivos

- Una escritura que Engine no lea igual que la suya, como cadenas rotas, recuentos de carpeta mal hechos o smart lists huérfanas. Una base de datos de Engine corrupta es lo peor que le puede pasar a un usuario.
- Activar en la interfaz una operación cuya escritura no esté medida y probada.
- Pedir que se reanalice algo o tocar la caché (ver la memoria «no forzar reanálisis»).

## Cómo es Engine (lo ya conocido)

- `Playlist(id, title, parentListId, nextListId, isPersisted, lastEditTime, isExplicitlyExported)`. Los hermanos forman una cadena por `nextListId`, donde 0 marca el último.
- `PlaylistEntity(listId, trackId, databaseUuid, nextEntityId, membershipReference)`. Las filas de una lista forman una cadena por `nextEntityId`, donde 0 marca la última. Una carpeta guarda también las pistas de sus hijas, y `membershipReference` cuenta cuántas hijas tienen cada pista (`recountFolder` y `foldersAbove` en `engineTrackPlaylists.ts`).
- Engine no tiene un tipo carpeta. Una lista que contiene otras listas es una carpeta (`create` en `engineEdits.ts`).
- `Smartlist(listUuid, title, parentPlaylistPath, nextPlaylistPath, nextListUuid, rules, lastEditTime)`. El padre se guarda como ruta de títulos («Bases;Sub;»), no por id, y el orden va por `nextListUuid`. En cada padre, Engine pone las smart lists detrás de las playlists. Ver la memoria `engine-smartlist-formato`.
- Las ediciones pasan por la cola (`enginePlaylistEditIpc.ts` → `applyEditOps`). Se aplican con Engine cerrado, sobre una copia que luego sustituye a `m.db`. Las reglas de reproducción de la cola están en `queueReplay.ts`.

## Enfoques

- **A. Medir y luego imitar** (elegido). Cada operación se hace primero en el Engine DJ de este Mac sobre una biblioteca de prueba. Se compara `m.db` antes y después y se escribe exactamente lo que escribe Engine. Es más lento, pero es el único que cumple el anti-objetivo.
- **B. Deducir del esquema** (descartado). Escribir cada operación a partir de lo que ya sabemos de las tablas. Es más rápido, pero no sabríamos qué toca Engine aparte de lo evidente (`lastEditTime`, `nextPlaylistPath`, recuentos), y es la base de datos de los usuarios.
- **C. Solo smart lists** (descartado por Vicent). Quería todo lo posible.

## Decisiones de Vicent

- Alcance de las seis operaciones de arriba, incluidas quitar pistas y crear carpetas (18/12).
- Las reglas de las smart lists quedan fuera.
- El arreglo del grupo de solo smart lists se queda así. Una playlist sin pistas propias que contiene solo smart lists es una carpeta. Una con pistas propias sigue mostrando sus smart lists detrás, como hermanas.

## Cómo se hace

- **Medición.** Engine y Traktor están libres para pruebas, pero se trabaja siempre con una copia previa de `m.db` y se compara al terminar. Para Engine se usa un `Engine Library` de prueba con pistas propias, nunca la biblioteca de un usuario. Las mediciones se manejan con CGEvent y capturas, como en las mediciones del 15/12. La app de Surco de prueba nunca se activa porque salta al Escritorio 2. Las tareas pesadas van con `lockf /tmp/surco-heavy.lock`.
- **Orden de entrega**, un commit (o unos pocos) por operación, cada uno con tests en rojo primero:
  1. borrar smart list y borrar en cascada las de una carpeta borrada
  2. quitar pistas
  3. ordenar pistas
  4. renombrar
  5. mover en el árbol
  6. crear carpetas (cae, ver «Lo que midió Engine»)
- **Activación.** Cada operación entra en `kinds` (y `folders`) de `sourcePrograms.ts` en el mismo commit que su escritura. Se cambian los tests existentes que la rechazan («a rename, not written to Engine yet», «refuses … on an Engine smart list as read-only» y similares), avisando a Vicent antes de cada cambio de aserción.
- **Smart lists en la interfaz.** Hoy `SourceTree.tsx` excluye las smart lists de Engine del menú (`smartEditable`), del arrastre y de soltar encima (`smart`). Rename, delete y moveNode se abren para ellas. Add, remove y reorder siguen cerrados, porque Engine las llena con sus reglas. `touchesSmartList` se queda solo para esas operaciones.
- **Comprobación final.** Se repiten todas las operaciones desde la app compilada y se abre Engine para mirar que lo enseña igual, con capturas. Después, `/code-review` antes del merge a main.

## Decisiones tras la revisión

- **Borrar una playlist con pistas de la que cuelgan smart lists** (Vicent, 18/12): Surco hace exactamente lo que haga Engine en ese caso, medido. Puede que Engine se las lleve o puede que no.
- **Carpetas** (decisión mía): Engine no tiene un tipo carpeta. Primero se mide si Engine ofrece «crear carpeta» y qué escribe. Si no lo ofrece, una carpeta nueva no se puede mostrar como tal. En ese caso «crear carpeta» sigue desactivado, y la carpeta se hace creando una playlist vacía y arrastrando listas dentro. Surco nunca recuerda por su cuenta que algo es carpeta.
- **Mover smart lists** (decisión mía): se hace como Engine. Una smart list soltada entre playlists va detrás de las playlists de ese padre. Si se suelta justo detrás de una playlist con pistas, va a la carpeta de las dos, no dentro de esa playlist. Una playlist que se mueve se lleva consigo las smart lists que cuelgan de ella, reescribiendo sus rutas. Lo que mida Engine manda.
- **Versiones** (decisión mía): las operaciones nuevas solo escriben si el esquema de la biblioteca es el medido. Con otro esquema se rechazan como `read-only`. Al construir, la interfaz sí las ofrece y las rechaza main (ver «Decisiones durante la construcción»). Crear, añadir y borrar playlists siguen como hoy. La comprobación de esquema concreta la decide quien construye.
- **Dónde medir** (ya resuelto): el Engine DJ y la `~/Music/Engine Library` de este Mac. Vicent no usa Engine. Antes de cada medición se copia `m.db` y después se compara.
- **Identificador de las filas** (decisión de quien construye, apuntada por el revisor): las filas de las playlists de Engine aún no llevan `linkId`. Engine no repite pistas, así que sirve el id de la fila o el de la pista.

## Lo que midió Engine

Medido en Engine 5.3 el 18/12, con la biblioteca de prueba restaurada idéntica. Lo medido manda sobre lo anterior.

- **Crear carpetas.** Engine no tiene «crear carpeta». El objetivo 6 se cae y `folders: false` se queda. Es la decisión que ya dejaba prevista la spec.
- **Orden de las smart lists.** `Smartlist.nextPlaylistPath` es la ruta de la playlist que va justo detrás de la smart list. `nextListUuid` es la smart list que va detrás. Si los dos están vacíos, va al final del padre. Las rutas son títulos desde la raíz terminados en `;` y cuentan también las playlists ocultas (`isPersisted = 0`).
- **Renombrar una playlist.** Cambia su `title` y su `lastEditTime`. En cada smart list de debajo reescribe el prefijo de `parentPlaylistPath` y de `nextPlaylistPath`. Renombrar una smart list solo cambia su `title`.
- **Mover una playlist.** Cambia `parentListId` y su sitio en la cadena `nextListId`, y pone `lastEditTime` a la movida. Si cambia de padre, también al padre nuevo, salvo que sea la raíz. La carpeta vieja se recuenta, porque `membershipReference` baja y la fila sale si llega a 0. La nueva gana al final de su cadena las filas que le faltan.
- **Mover o borrar una smart list.** Mover cambia `parentPlaylistPath` y sus punteros. Borrar es un `DELETE`, y la anterior hereda su puntero.
- **Smart lists que apuntan a una playlist que se mueve o se borra.** Pasan a apuntar a lo que la seguía en el orden mezclado. Es la siguiente playlist de la cadena cruda, aunque esté oculta. Si no hay ninguna, es la primera smart list del final.
- **Pistas.** Reordenar solo cambia `nextEntityId` y el `lastEditTime` de la playlist. Quitar una pista es un `DELETE` de la fila (el trigger recose la cadena) más el recuento de las carpetas de encima. El `lastEditTime` de la carpeta no cambia.
- **Borrar una playlist.** Engine no pide confirmación. Se lleva sus hijas (lo hace un trigger) y las smart lists de debajo, y las carpetas de encima se recuentan.

## Decisiones durante la construcción

- **Crear carpetas se descarta.** Por lo medido arriba. `folders: false` se queda.
- **La interfaz ofrece, main rechaza.** La interfaz no conoce el esquema de la biblioteca. Ofrece las operaciones y main las rechaza como `read-only` si `schemaVersionMajor` es menor que 3. Esto cambia lo escrito en «Versiones».
- **Smart lists entre playlists.** Pueden ir entre playlists (`nextPlaylistPath`), así que el lector ya las coloca ahí.
- **Hora.** `lastEditTime` se escribe en UTC.
- **Punto y coma.** Se rechaza en los nombres de playlist de Engine (crear y renombrar), porque las rutas de las smart lists unen los títulos con `;`. Falta comprobar si el propio Engine lo acepta. Se mira en la prueba real.
- **Mover una lista dentro de sí misma o por debajo.** Se rechaza. Un ciclo de padres hace que el trigger de Engine se llame a sí mismo sin fin.
- **Pista repetida en una carpeta.** Se rechaza una edición que contaría una pista en una carpeta que ya la tiene como fila propia. No hemos medido qué hace Engine ahí.
- **Lista con hijas ocultas.** Si sus únicas hijas están ocultas, se edita como una playlist, salvo que tenga filas contadas para ellas.
- **Deshacer.** Aparece tras añadir pistas a una playlist de Engine, porque Surco ya puede quitarlas.

## Sin medir, para la prueba real

- El orden de las filas que gana una carpeta en un solo movimiento. Surco usa el orden por id de pista.
- Dónde pone Engine las smart lists que apuntaban a una playlist que ya no existe. Surco las deja al final de la carpeta.

## Lo que se deja al que construye

- Qué escribe Engine exactamente en cada operación. Sale de la medición, y si contradice este documento, manda lo medido.
- Cómo se reparten las funciones dentro de `engineEdits.ts`.
- Las reglas de la cola para las nuevas operaciones en `queueReplay.ts`, siguiendo las de rekordbox y Traktor.
