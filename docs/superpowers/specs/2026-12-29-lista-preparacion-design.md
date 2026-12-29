# Lista de preparación

Boceto aprobado por Vicent el 28/12 (variante A): https://claude.ai/artifact/LWkDhjiNgUcfNScYLkjEcz

## Por qué

Andrea (hilo de Gmail 1a2a904da5cdd2ba, 28/12) monta sus playlists recorriendo la biblioteca. Hoy, cada pista que le gusta la arrastra al árbol, con el riesgo de soltarla en otra playlist, o pasa por clic derecho, «Añadir a playlist ›» y el camino entero. Pide una lista temporal a la que mandar la pista con una tecla y guardar después como playlist. Es una petición vieja y muy votada en la comunidad de Engine DJ.

## Objetivos

- Mandar la pista señalada, o la selección, a «Preparación» con una tecla o con el clic derecho, sin elegir destino.
- Guardar «Preparación» como playlist del programa.
- Igual en rekordbox, Traktor, Engine DJ, Serato y VirtualDJ.

## Fuera

- Apple Music y la vista Pistas, que no tienen árbol de playlists de un programa DJ.
- Reordenar dentro de «Preparación». Sale en el orden en que entraron; el orden se arregla en la playlist ya guardada.
- Una marca en las filas que ya están dentro (variante B del boceto, descartada).
- Escribir «Preparación» en el programa mientras no se guarde.

## Lo que haría de esto un fallo

- Que mandar una pista pida más de un gesto.
- Que una pista acabe en una playlist del programa sin que el DJ lo haya pedido.
- Que P deje de recortar con el foco dentro de Recorte.

## Alternativas

- **A. Lista propia de Surco, por programa.** Elegida. No toca el programa hasta guardar, vale para los cinco y no deja playlists a medias en la biblioteca del DJ.
- **B. Una playlist real llamada «Preparación» en cada programa.** Se vería también en el equipo, pero escribe en la biblioteca con cada tecla, encola cambios con el programa abierto y deja una playlist que el DJ no creó.
- **C. Recordar la última playlist de destino y repetirla con una tecla.** Sin lista nueva, pero es justo el fallo que Andrea describe: la pista va a parar a la playlist equivocada.

## Decidido por Vicent

- Tecla **P**. Actúa con el foco en una fila de Lista o del Reproductor. Con el foco dentro de Recorte, P sigue siendo de Recorte.
- Cada programa tiene su «Preparación». La guarda Surco y sobrevive a cerrar la app.
- Al guardarla como playlist, «Preparación» se vacía, con Deshacer.
- Sin marca en las filas. Lo dicen la cifra del árbol y el aviso.

## Diseño

### Pantalla

- **Árbol:** fila «Preparación» bajo «Por revisar», con su icono en `fg-faint` y, a la derecha, la cifra de pistas que lleva, en `text-xs`, `fg-faint` y `tabular-nums`. Es una cifra de pistas de una playlist, la única que la norma de contadores deja. Mismas piezas que «Añadidos hace poco» y «Por revisar»; ninguna pieza nueva para la guía.
- **Solo sale cuando lleva pistas.** Vacía no se dibuja, como todo lo que Surco no tiene que enseñar. P y el clic derecho funcionan siempre. *Decisión mía, sin preguntar.*
- **Menú de la pista:** «Añadir a Preparación» encima de «Añadir a playlist ›», con la tecla a la derecha. Dentro de «Preparación», la entrada es «Quitar de Preparación».
- **Aviso:** al entrar, el aviso de siempre con Deshacer (`offerUndo`), «{título} está en Preparación» o «{n} pistas están en Preparación». Si todas las mandadas ya estaban, «Ya estaba en Preparación», sin Deshacer y sin duplicar. Si algunas ya estaban, entran las demás y el aviso cuenta solo esas.
- **Dentro de la lista:** se abre como cualquier playlist, en Lista y en el Reproductor. Suprimir quita la pista, con Deshacer. No se puede renombrar, mover ni borrar como playlist.
- **Menú de «Preparación» en el árbol:** «Guardar como playlist» y «Vaciar». Guardar crea la playlist en la raíz del programa con el nombre editable al momento, como al crear una playlist nueva, y vacía «Preparación». Vaciar tiene Deshacer y no pregunta.
- **Arrastre:** soltar pistas sobre la fila «Preparación» las mete, igual que P.
- Textos en los 8 idiomas, con tuteo. En italiano «Preparazione», «Aggiungi a Preparazione».

### Datos

- Un fichero en userData, como `replaced-tracks.json`, con una lista ordenada de pistas por programa. La pista se identifica como ya lo hace ese programa en sus playlists.
- Una pista que ya no está en la biblioteca del programa deja de salir y de contar, sin aviso.
- Guardar usa la operación que ya existe para crear una playlist con pistas (`{kind:'create', …, tracks}`), con su cola si el programa está abierto.
- Una pista solo puede ir a la «Preparación» de su programa. En una vista sin programa, la entrada y la tecla no existen.

### Atajo

- Acción nueva en `shortcutDefaults.ts`, con ámbitos `track-list` y `player`, tecla P, cambiable en Ajustes como las demás, y en la paleta de comandos.
- `trim-end-forward` conserva P. Gana el ámbito del foco: fila de la lista, Preparación; dentro de Recorte, recortar.

## Queda para quien lo construya

- Nombre y forma exacta del fichero y de su IPC.
- Dónde se guarda el Deshacer de vaciar y de guardar (el patrón es el de «Por revisar»).

## Pruebas

- P con una pista, con varias, con una que ya estaba y con mezcla.
- P con el foco en Recorte sigue recortando; con el foco en la fila, manda a Preparación.
- La fila del árbol no sale vacía y sale con la primera pista.
- Guardar crea la playlist con las pistas en orden y vacía la lista; Deshacer la rellena.
- Cada programa ve solo la suya. Persiste tras reiniciar.
- Una pista borrada del programa deja de contar.
- Gesto real en la app compilada: tecla, clic derecho y arrastre, en oscuro y claro, y en italiano y alemán al ancho mínimo del árbol.
- Una app de prueba nunca contra una biblioteca real: copia fuera, `rekordboxDbPath` inexistente y `hiddenSources ['appleMusic']`.
