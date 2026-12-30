# Reproducciones por año (Engine DJ)

Boceto aprobado por Vicent el 29/12 (variante «Por año A»): https://claude.ai/artifact/LWkDhjiNgUcfNScYLkjEcz

## Por qué

Andrea (hilo de Gmail 1a2a904da5cdd2ba, 28/12) ve hoy el total de reproducciones de cada pista. No puede saber si una pista que antes sonaba cada noche lleva un año sin sonar. Engine DJ agrupa su historial por años y cada escucha lleva fecha.

## Objetivos

- Ordenar y ver las reproducciones de un año concreto.
- Usar ese mismo periodo en la regla «Reproducciones» de las listas inteligentes de Surco.

## Fuera

- rekordbox, Traktor, Serato, VirtualDJ y Apple Music. Surco solo lee su contador total. En ellos nada cambia y no sale ningún año.
- Periodos que no sean un año natural (meses, rangos, «últimos 90 días»).
- Fecha de la última escucha.
- Un segundo selector en la barra (variante B, descartada).

## Lo que haría de esto un fallo

- Una cifra de año que no cuadre con lo que Engine enseña al abrir ese año en su historial.
- Que el total de siempre cambie por culpa de este trabajo.
- Que el menú de orden cambie en los programas sin historial con fecha.
- Forzar un reanálisis o invalidar una caché: los campos nuevos son opcionales.

## Alternativas

- **A. El año dentro del menú de orden, y el mismo periodo en la regla.** Elegida por Vicent el 29/12. Ningún control nuevo en la barra.
- **B. Segundo selector junto al orden.** Más directo, pero aparece y desaparece y empuja lo de su derecha.
- **C. Solo la regla de lista inteligente.** Barato, pero dentro de la lista la cifra visible seguiría siendo la de siempre.

## Diseño

### Regla del año

- Una escucha pertenece al año de **su sesión** (`Historylist.startTime`), leído en la hora local del ordenador. Una sesión de Nochevieja cuenta entera en el año en que empezó, que es como la agrupa Engine. *Decisión mía.*
- Las sesiones con `isDeleted` no cuentan, como hoy.
- El reparto de las versiones borradas (`2026-12-28-reproducciones-versiones-borradas-design.md`) se aplica igual año a año: la pista que queda hereda las escuchas huérfanas de cada año.
- La suma de todos los años de una pista es su total de siempre. Una sesión sin fecha cuenta en el total y en ningún año.

### Pantalla

- **Menú de orden** (`track-sort`): con «Reproducciones» elegido y al menos un año con escuchas en la biblioteca, el menú gana debajo, tras una línea, «Siempre» y los años con escuchas, del más reciente al más antiguo. Lleva marca el elegido. Con otro orden elegido, el grupo no sale. En una playlist donde nada ha sonado nunca, «Reproducciones» sigue atenuada y no se llega a los años.
- **Botón del menú:** «Reproducciones» con Siempre, «Reproducciones 2026» con un año. El botón ya es `steady`; su ancho reservado tiene que contar el año en los 8 idiomas.
- **Cifra de la fila:** en Lista, con un año elegido enseña las de ese año. La columna «Reprod.» y el orden del Reproductor enseñan siempre el total.
- **Cero en el año:** una pista sin escuchas ese año enseña `0×` y ordena como cero, también la que no ha sonado nunca. Con Siempre todo sigue como hoy: sin escuchas, guion y al final en los dos sentidos. *Decisión mía: lo que Andrea busca son justo las que no sonaron ese año, y al final de la lista no las vería.*
- **El año vale mientras el orden es «Reproducciones».** Al elegir otro orden, la cifra vuelve al total. El año elegido se recuerda con el orden, donde ya se guarda este, y vuelve al volver a «Reproducciones». Un año recordado que ya no tiene escuchas se lee como Siempre.
- En un programa sin años, el menú es el de hoy.

### Lista inteligente

- La regla «Reproducciones» gana un periodo: «Siempre» (lo de hoy), «Este año», «El año pasado» y cada año con escuchas. *Los dos relativos son decisión mía: una lista con 2026 fijo se queda vieja en enero.*
- El periodo va en la misma fila, detrás del campo, y se ofrece si las listas se sincronizan con Engine DJ o si la regla ya lo lleva.
- Una regla guardada sin periodo es «Siempre». El formato guardado solo gana un campo opcional.
- En un programa sin historial con fecha, una regla con periodo se trata como hoy se trata una regla de reproducciones que no se puede leer: la playlist se queda como está.
- Con periodo, una pista sin escuchas en él cuenta como 0.

### Datos

- `enginePlays.ts` cuenta además por año. La pista gana un campo opcional con sus escuchas por año, junto a `playCount`, en la fila de la playlist y en la colección.
- Los años disponibles son los de la biblioteca del programa, no los de la playlist abierta.

## Queda para quien lo construya

- Nombre y forma del campo por año y de la preferencia guardada.
- Cómo se reserva el ancho del botón.

## Pruebas

- Dos sesiones en años distintos: cada año su cifra, y el total la suma.
- Sesión que cruza la medianoche de Nochevieja: entera en el año en que empezó.
- Sesión borrada: en ningún año.
- Huérfana de 2023 heredada por la que queda: sale en 2023 de la que queda.
- Orden por 2026 en los dos sentidos, con las de cero como cero.
- Otro orden elegido: la cifra vuelve al total.
- Programa sin años: el menú no cambia (comparar las opciones con las de hoy).
- Regla con «Este año» evaluada con el reloj en 2026 y en 2027.
- Regla sin periodo guardada antes: se lee igual que hoy.
- Regla con periodo en rekordbox: la playlist se queda como está.
- App compilada: menú y botón en oscuro y claro, en alemán e italiano, y medir que la barra no se mueve al cambiar de año.

## Sin comprobar

Nunca se ha visto un historial real de varios años. Se supone, por las capturas de Andrea, que `Historylist.startTime` lleva la fecha de cada sesión en segundos. Al publicar, pedirle que compare un año.

## Decisiones tomadas al construir

- Los años que se ofrecen son los de la biblioteca de Engine DJ, no los de la playlist abierta.
- El Reproductor se queda en el total de siempre, porque no tiene menú donde leer o cambiar el año.
- Una playlist sin ninguna reproducción conserva la regla de hoy y no ofrece el orden, aunque haya un año elegido.
- El periodo va en la misma fila de la regla, detrás del campo, elegido por Vicent el 29/12 sobre el boceto A.
- `Select` se amplía con `checked`, `shown` y `room`, sin pieza nueva.
- En francés, «Toujours» y «L’an dernier» para que la fila quepa.
- Una pista con más reproducciones en total que la suma de sus años no tiene cifra para ningún periodo: una playlist que ya existe la deja como está, una nueva se crea sin ella y la ventana no la cuenta.
- La fecha de sesión se acepta en segundos, en milisegundos o como texto (con hora, o el día solo), entre 1990 y el año que viene; lo demás cuenta como sin fecha.
- Aparcado: con 15 años y uno antiguo marcado en una ventana baja, la opción con el foco se abre fuera de la vista.
- Aparcado: un periodo guardado por una versión posterior que no se sabe leer deja el control vacío.
- Aparcado: una lista cuya creación se quedó sin respuesta, con alguna pista sin fecha, se adopta como hasta ahora.
- Límite: una versión anterior de Surco ignora el periodo y evalúa la regla con el total de siempre.

## Varios años a la vez (30/12/2026)

Pedido por Andrea el 30/12: una lista con lo que sonó en 2023, 2024 y 2025 y nadie ha puesto en 2026. Boceto aprobado por Vicent: https://claude.ai/artifact/GvTtNEJe5fY58zrU58KN3U

- Los dos menús dejan marcar varios años, y lo que se cuenta es su suma. El menú sigue abierto al marcar y «Siempre» los quita todos.
- Años seguidos se nombran por los extremos. Con un hueco se dice cuántos son, porque los extremos contarían años que no están.
- Un periodo solo se guarda suelto, como hasta ahora, y varios en una lista. Una versión que solo sabe de uno no entiende la lista y deja la playlist como está.
