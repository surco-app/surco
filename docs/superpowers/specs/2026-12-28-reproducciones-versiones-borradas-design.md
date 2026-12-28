# Reproducciones de una versión borrada (Engine DJ)

## Por qué

Andrea (hilo de Gmail 1a2a904da5cdd2ba, 28/12) sustituyó hace años la versión Radio de una pista por la Extended y borró la vieja. El historial de Engine conserva las escuchas de la vieja, pero Surco solo cuenta las que casan con una pista de la biblioteca, así que «Dj Herbie, Move Your Love (Extended)» sale con unas pocas reproducciones cuando la canción sonó más de treinta veces.

## Objetivo

En Engine DJ, las escuchas de una pista que ya no está en la biblioteca pasan a la pista que queda de la misma canción.

## Fuera

- Los otros cuatro programas y Music. Su contador vive en la pista y se pierde con ella; Surco no lee su historial.
- Mezclar las cifras de dos versiones que siguen en la biblioteca.
- Una marca que distinga las escuchas heredadas. La cifra es una sola.
- Reproducciones por año. Va en otro diseño.

## Lo que haría de esto un fallo

Una cifra dudosa. Una pista nunca recibe escuchas que podrían ser de otra.

## Alternativas

- **A. Solo si queda una candidata.** Elegida por Vicent el 28/12. Nunca cuenta una escucha dos veces.
- **B. A todas las que queden.** Cubre más casos, pero la misma escucha cuenta en dos pistas y sube en el orden pistas que quizá nunca sonaron.
- **C. Contar por canción.** Todas las versiones comparten cifra. Ya no se sabe qué versión suena más y deja de cuadrar con lo que Andrea comprobó contra Engine.

## Diseño

### Regla

- **Huérfana:** una pista del historial (`Track` de `hm.db`) cuyo par `originDatabaseUuid` y `originTrackId` no está en ninguna pista de la biblioteca (`m.db`). Las sesiones con `isDeleted` siguen sin contar.
- **Misma canción:** mismo artista y mismo título, comparados sin mayúsculas, con los espacios recogidos y sin lo que va entre paréntesis o corchetes en el título. Sin artista, o con el título vacío tras quitar los paréntesis, no hay canción y no se suma nada.
- **Reparto:** las escuchas huérfanas de una canción se suman a la pista de la biblioteca que es esa canción solo cuando hay exactamente una en toda la biblioteca. Con dos o más, no se suman a ninguna.
- La candidata se busca en la biblioteca entera, no en la playlist abierta. Una Extended sola en una playlist no hereda si la Dub sigue en la colección.

### Dónde entra

`enginePlays.ts` cuenta hoy por origen. La cifra resultante sigue siendo `meta.playCount`, así que Lista, columna «Reprod.», orden, regla «Reproducciones» de las listas inteligentes y sesión automática la reciben sin tocar nada más. Los dos sitios que la piden son `metaOf` y la lectura de la colección en `enginePlaylists.ts`, y los dos tienen que dar la misma cifra para la misma pista.

La copia en memoria se renueva hoy con la fecha de `hm.db`. Como el reparto depende también de qué pistas hay en la biblioteca, tiene que renovarse también cuando cambia `m.db`.

### Queda para quien lo construya

- Cómo llega la lista de canciones de la biblioteca a `enginePlays.ts` (otra consulta o un parámetro).
- La forma exacta de la normalización, mientras cumpla la regla de arriba.

## Pruebas

- Una huérfana y una candidata: suma. El caso de Andrea, con «(Extended)» en la que queda y sin paréntesis en la borrada, y al revés.
- Dos candidatas: ninguna recibe nada.
- Dos versiones vivas, sin huérfanas: cada una conserva su cifra.
- Huérfana sin artista, o con título que es solo un paréntesis: no suma.
- Mismo título y otro artista: no suma.
- Huérfana de una sesión borrada: no cuenta.
- Borrar una pista de `m.db` con `hm.db` intacta cambia la cifra de la que queda al volver a leer.
- La cifra de una pista es la misma en la playlist y en la colección.
- Mutación: romper el «exactamente una» y ver caer el test de las dos candidatas.

## Sin comprobar

Nunca se ha visto un historial real con pistas borradas. Se supone, por las capturas de Andrea, que Engine deja la fila de `Track` en `hm.db` con su título y artista. Al publicar, pedirle que confirme la cifra de «Move Your Love».
