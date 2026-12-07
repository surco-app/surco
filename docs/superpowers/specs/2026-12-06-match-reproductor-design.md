# Match en el Reproductor

Conversación con Vicent del 06/12. Rama `mezcla-matching`, worktree `similar-show-more`.
Continúa `2026-12-05-reproductor-design.md`. Lo que aquí cambia manda sobre aquel.

## Por qué

Vicent: «no quiero que Surco compita con las otras apps, sino que usemos sus listas de
reproducción para que cualquier usuario pueda usar las carpetas que quiera de sus playlists.
Pero la idea principal es que ayudemos a los DJs a encontrar las mejores pistas. Eso debería ser
el foco principal».

Mientras suena una pista en A, Surco ayuda a encontrar la mejor B. Si suena una base, propone
cantaditas. Si suena una cantadita, propone las bases que mejor suenan con ella. Si una gusta,
«Guardar pareja» la deja hecha en el programa DJ.

**Éxito.** Con una base sonando en A, un clic en Match enseña las parejas guardadas, las que
sueles pinchar con ella y cantaditas que suenan bien con ella. Se prueba una en B en el compás y
se guarda la que gusta.

## Decidido por Vicent

1. **Dos vías para llegar a B.**
   - **A mano:** el árbol de playlists del programa, igual que en rekordbox.
   - **Con el icono Match:** Surco sugiere qué poner con lo que suena en A.
2. **Match junta lo que hoy está repartido.**
   - Primero las parejas guardadas.
   - Después las que el DJ suele pinchar con esa pista, sacadas de su historial.
   - Por último las que propone el modelo de Google (YAMNet, «Suenan parecido»), con el tipo
     contrario delante: cantados si suena una base y bases si suena un cantado. Ese orden ya
     existe en `shared/similar.ts`.
3. **Los decks se quedan como están.** Vicent: «cuando un DJ busca canciones, pone una, para,
   busca, pone otra, empiezan a sonar las dos, igual necesita pulsar el EQ de una, el EQ de la
   otra. Todas esas cosas las necesitamos».
4. **Match es una vista de la lista** (opción 1 de tres). Al pulsar el icono del raíl, la lista
   de abajo enseña las sugerencias para A. Al salir, con Esc o con el icono, vuelve la playlist
   donde estaba. Se descartaron:
   - una tira fija entre decks y lista, porque se come unas 3 filas;
   - un panel a la derecha, porque quita ancho y corta títulos.
5. **El raíl del Reproductor solo tiene los programas DJ activos en Ajustes.** Archivos y Music
   no salen en él. El interruptor Lista | Reproductor está siempre disponible. Desde Archivos o
   Music abre el último programa DJ usado. Es la tarea 14 ya escrita.

## Propuesto por mí (corregible)

- **Un solo botón.** «Suenan como» y «Parejas» dejan de ser dos botones del raíl y pasan a ser
  uno, **Match**. Su tooltip es «Qué poner con A», o con B si la semilla es B. Va bajo el
  separador, donde estaban los dos.
- **Dónde busca.** En toda la colección del programa de la semilla (A por defecto), no en la carpeta abierta. Responde a
  «¿qué pongo ahora?» sin saber dónde mirar. Para acotar está la vía manual.
- **Grupos y orden.** Tres grupos en este orden: ★ pareja guardada, ↻ la pinchas con ella y
  ∿ suena bien.
  - Cada pista sale una vez, en el grupo más alto.
  - Dentro de ★ y ↻ se usa el orden que ya tienen hoy en Matching.
  - Dentro de ∿ se usa el orden de `shared/similar.ts`, con el tipo contrario primero entre el
    2 % más parecido, hasta `SIMILAR_VIEW_LIMIT`.
  - No se reordena por tono ni BPM. Las columnas respecto a A ya lo marcan, y los filtros
    «Tono que encaja» y «BPM ±6 %» acotan si se quiere.
- **Por qué sale cada fila.** Lo dice un icono en la ranura que hoy ocupa `row-pair`, con su
  `aria-label` y su tooltip: ★, ↻ o ∿. Fuera de Match, la ranura sigue marcando solo las parejas
  de A, como ahora.
- **Semilla A | B.** El segmentado de la fila Todas / Orden se queda y cambia la semilla a B.
- **Sin el motor de parecidas** (apagado o descargando), Match enseña ★ y ↻. En la fila
  Todas / Orden va una pastilla «Activar Suenan parecido», que hace la misma invitación de hoy
  (`enableSimilar`). El botón Match nunca se atenúa por el motor. Solo se atenúa con A vacío.
- **Sin nada que sugerir**, se ve el estado vacío de la lista con un texto corto: «Aún no hay
  sugerencias para esta pista».
- **Leer las parejas.** Mientras se leen, se ve el esqueleto de carga. Si la lectura falla, la
  lista sale vacía. Nunca se ve otra playlist bajo el chip de Match.
- **Teclas.** Match se abre y se cierra con una tecla configurable. La elige quien lo monte,
  libre en el registro, y queda en el informe.

## Decidido por mí tras la revisión del documento (corregible)

- **«Buscar parecidas» del menú de fila sigue en Lista** tal como está, con su vista «Parecidas
  a…». Norma de Surco: simplificar sin quitar. Match solo sustituye a los dos botones del raíl
  del Reproductor.
- **Match no sigue a A sola.** Se abre para la pista que suena en ese momento, y el chip de la
  cabecera la nombra: «Match de Everybody». Si A cambia con Match abierto, por ejemplo al cargar
  una sugerencia con ⇧←, la lista no se mueve y el chip ofrece «Match de <nueva pista>», que la
  rehace al pulsarlo. Pulsar el icono otra vez hace lo mismo. Así la lista nunca salta bajo el
  ratón y el chip nunca miente.
- **Guardar una pareja no mueve la fila.** Se queda en su sitio y su icono pasa a ★. El orden se
  rehace solo al volver a abrir Match.
- **La pista semilla no sale en la lista.** Ya está en el deck. El foco va a la primera
  sugerencia, y Esc cierra Match a la primera.
- **Ordenar por columna dentro de Match** funciona como en cualquier lista y mezcla los grupos.
  El icono de cada fila sigue diciendo por qué sale. Al cerrar Match vuelve el orden de antes.
  El orden por grupos es el de entrada.
- **Dónde busca.** En la colección del programa de la pista semilla, sea A o B. Si la semilla es
  de otro programa que la pestaña abierta, Match se abre en el de la semilla, igual que hoy
  `showDeckView`, porque ahí viven sus parejas y su historial.

## El raíl por composición (Vicent, 06/12)

Hoy hay un solo `SourceRail` con una prop `player?` añadida. En el Reproductor eso deja ver
Pistas y Music atenuados, y también el escudo de copias de seguridad, que ahí no pintan nada.
Vicent prefiere el patrón de componentes compuestos: una barra que no sabe qué lleva, en la que
cada sitio importa sus iconos uno a uno.

- `Rail`: el contenedor, con su ancho, el separador y el hueco de abajo para el menú (nombres y
  barra lateral). No conoce fuentes, copias ni decks.
- Iconos sueltos, cada uno con sus propias props: `RailTracks`, `RailMusic`, `RailProgram`
  (uno por programa DJ), `RailMatch` y `RailBackups`.
- **Lista** compone Pistas, Music, los programas activos, el separador y Copias.
- **Reproductor** compone solo los programas DJ activos en Ajustes, el separador y Match.
  Sin Pistas, sin Music y sin Copias.
- Desaparece la prop `player?` de `SourceRail`, y con ella `needsLibrary`, que explicaba por qué
  Pistas y Music salían atenuados.
- Es una refactorización que no cambia la Lista: sus tests deben seguir pasando sin cambiar
  ninguna aserción. El Reproductor sí cambia, en la misma tarea que Match.

## Reproductor plano (Vicent, 06/12: «mucho mejor el diseño este último»)

Boceto aprobado: https://claude.ai/artifact/VrUpzHcyjiaK8K9SgJHya6 (con pistas y sin pistas).
Vicent pidió que fuera más minimalista y plano, como el resto de Surco, sin perder ninguna
función y con los botones coordinados. Señaló que rekordbox pone los controles más usados por
dentro y que nosotros los teníamos por fuera.

- **Orden de cada deck, de fuera a dentro:** pads (2 × 4), columna de bucle (Call, salto 16,
  bucle 8 y Bucle), Cue y Play, el plato, y por último Sync, Master, ±10, el candado y el fader de
  tempo. Después va el mezclador. B es el reflejo exacto de A.
- **Una sola fila de controles** de 146 px sobre una rejilla de 32 px con 6 px de hueco. Cada
  botón mide 32. Cue y Play ocupan dos filas cada uno (70). El fader de tempo y el plato ocupan
  las cuatro filas.
- **Plano.** Todos los botones tienen el mismo relleno neutro y ningún borde. El estado activo
  se marca con el tinte suave del deck y el texto en su color, azul en A y ámbar en B. Los pads
  vacíos y las ondas vacías no llevan guiones ni punteado.
- **Sin mayúsculas de controlador:** Sync, Master, Cue y Call en minúscula, con las etiquetas
  de los mandos de EQ en sentence case.
- **Cabecera de deck:** carátula con la letra, título y artista, tiempo restante y BPM · tono, y
  el lápiz. Vacía, dice «Arrastra una pista o pulsa ⇧←» o ⇧→.
- **«Guardar pareja» en el centro,** encima del mezclador, porque es de A y B juntos.
- **Barra superior:** el título, el indicador de compás y Cuantizar como icono conmutable. Se
  quita «Lista esc», que repetía el interruptor Lista | Reproductor.
- **Ventanas bajas** (por debajo de 800 px): se mantiene la decisión de ocultar las ondas
  grandes. La fila única ya ahorra la mitad del alto.
- Tokens de Surco (`--color-*`, `--duration-*`). Sin colores nuevos.
- Medir en los 8 idiomas al ancho real y en 1280 px antes de dar la UI por hecha. Se prueba con
  el ratón de verdad.

## Objetivos

- Un icono Match en el raíl del Reproductor que junte parejas, historial y parecidas para la
  pista de A o de B.
- Cada fila dice en un icono por qué sale.
- Cargar desde Match es igual que desde cualquier fila: arrastrar, ↵, ⇧↵, ⇧← ⇧→ o el menú.

## No objetivos

- Cambiar los decks.
- Buscar fuera de las pistas del DJ, en catálogos o tiendas.
- Un modelo nuevo o reentrenar la sonda de voz.

## Anti-objetivos (sería un fracaso aunque funcione)

- Que Match pida reescuchar pistas o suba un namespace de caché.
- Que Match escriba en la biblioteca DJ sin que el DJ pulse «Guardar pareja».
- Que haya dos listas con reglas distintas. Match es la lista de siempre con otras entradas.
- Que Match quite filas en un portátil o mueva la interfaz al abrirse.

## Restricciones

- Reutilizar el mecanismo de vista que ya usan «Suenan como» y «Parejas» en `App.tsx`
  (`similarTo`, `similarEntries`, `pairViewPaths`, `savedPairsOf`, `suggestedFor…`). Se borra lo
  que quede sin uso, incluidos los botones `rail-similar` y `rail-pairs` y sus claves de
  i18n.
- Los ids de deck siguen siendo los del programa. Ninguna ruta pelada llega a main.
- Textos en 8 idiomas con tuteo, sin «—» ni «:» explicativo.
- UI mínima: iconos con `aria-label`. Sin saltos.
- Atenuar, no ocultar.

## Lo que queda a quien lo monte

- El nombre exacto del icono y de las claves.
- La tecla de Match.
- Cómo se combinan las tres fuentes en `similarEntries` sin un render vacío.
- Qué tests de «Suenan como» y «Parejas» se convierten en tests de Match. Cada aserción que
  cambie se avisa antes del commit.

## Colocación de djay (Vicent, 06/12 tarde)

Vicent, al ver el Reproductor plano montado: «no me gusta mucho este layout», «¿por qué no copias
el layout de djay?». Boceto aprobado («si, probemos»): tablero «Propuesta 06/12: layout de djay» en
https://claude.ai/artifact/VrUpzHcyjiaK8K9SgJHya6. Manda sobre «Reproductor plano» en la colocación.
Se mantienen el estilo plano, los tokens y los colores de Surco: de djay se toma dónde va cada cosa,
no su aspecto.

### Decks

Cada deck, de arriba abajo:

1. **Cabecera.** Carátula con la letra, título y artista, lápiz junto al título, tiempo restante con
   la duración total debajo, y el tono grande con ‹ › y la pastilla del candado debajo (donde djay
   pone KEY). El candado deja de ser un botón suelto.
2. **Onda completa** de la pista, con la marca de cada cue y la posición.
3. **Fila de cues A a H**, ocho celdas iguales con la letra y la hora. Sustituye a la rejilla de
   pads 2 × 4. Una celda vacía se ve atenuada y sigue en su sitio.
4. **Onda grande** del deck con el cabezal en el centro y los cues encima.
5. **Transporte** en una fila: Play, Cue (Call ‹ › va en su desplegable), bucle ‹ 8 › con su
   toggle, y salto «» de 16 con el tamaño en su desplegable. Etiquetas pequeñas debajo
   (Call, Bucle, Salto) como djay.

**Columna de tempo** entre cada deck y el mezclador: Sync, BPM grande, pitch con el rango ±10 en
desplegable, Master, el fader de tempo y − + para empujar. B es el espejo de A (su columna también
va junto al mezclador).

**Centro:** «Guardar pareja», el compás con Cuantizar, y por canal Trim, Hi, Mid y Low, vúmetro y
fader. El crossfader va en una fila propia debajo de todo, de lado a lado.

**Sin plato.** BPM, pitch y tono ya están en la columna de tempo y en la cabecera.

**Las dos ondas de arriba se quedan,** a todo el ancho y alineadas en el compás, como djay
(Vicent: «djay pro la tiene, no te desvíes»). Debajo, cada deck lleva su cabecera, su onda completa,
la fila de cues y su onda grande. **Ventanas bajas** (menos de 800 px): se ocultan primero las dos
ondas de arriba, como hoy; la onda grande de cada deck baja a 64 px.

### Lista en el Reproductor

- **Una fila de cabecera:** nombre de la playlist y número de pistas a la izquierda, Todas, Orden y
  filtros a la derecha, y la búsqueda pequeña al final (⌘F la enfoca). La búsqueda de ancho
  completo deja de verse en el Reproductor.
- **Filas de una línea en columnas:** carátula, Título, Artista, Género, Tiempo, BPM, Tono, vs A,
  Formato y la marca del deck. Cabecera de columnas encima.
- **La Lista fuera del Reproductor no cambia.** Las reglas (orden, filtros, selección, atajos,
  menús, arrastrar) son las mismas; solo cambia cómo se dibuja la fila.
- **Buscar playlists** pasa a ser una lupa junto al nombre del programa, que abre el campo.

### Decidido por mí (corregible)

- Celdas de cue con el color de cada cue del programa cuando lo tiene, y el del deck si no.
- La fila de cues es de 24 px; la onda grande de cada deck mide 84 px en ventanas de 980 px o más
  y 64 px por debajo.
