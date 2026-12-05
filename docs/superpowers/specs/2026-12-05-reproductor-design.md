# Reproductor: la mezcla fuera de Matching

Conversación con Vicent del 05/12, tarde. Rama `mezcla-matching`, worktree
`similar-show-more`. Continúa el diseño de
`2026-12-05-mezcla-combinaciones-design.md` (tareas 1 a 8 hechas) y sustituye a su tarea 9,
el buscador.

## Por qué

Vicent quiere usar el reproductor de mezcla para buscar parejas desde cualquier pista. Hoy
solo se abre desde la sección Matching de la pista elegida en el editor. A queda fijo a esa
pista y B sale de una tira de candidatas. Quiere:

- cambiar libremente A y B;
- llegar a cualquier pista desde el árbol de su programa, como en djay;
- tener a mano las que suenan parecido y sus parejas.

**Éxito** es escoger una playlist de rekordbox, poner una pista en A y otra en B, y oírlas
juntas sin pasar por el editor. Si no encajan, cambiar cualquiera de las dos, guardar las que sí
y seguir.

**El foco, en palabras de Vicent:** «La idea del reproductor es que nos ayude a encontrar música,
a hacer parejas. Ese es el foco.» Todo lo que se decida aquí se mide por eso: menos pasos entre
«tengo A» y «he probado otra B». Lo que no ayude a encontrar música o a hacer parejas no entra en
esta fase. Y por qué importa: «es una de las cosas donde un DJ pierde más tiempo, organizar la
música y encontrar esas mezclas perfectas».

## Decidido por Vicent

1. **Disposición como djay 6.** Arriba van las ondas y los decks ya montados. Abajo, de
   izquierda a derecha:
   - un raíl vertical de iconos;
   - el árbol de playlists del programa;
   - la lista de pistas.
2. **El raíl lleva un icono por programa activo** (Archivos, Music, rekordbox, Traktor, Engine,
   Serato, VirtualDJ). Debajo de un separador, un botón **«Suenan como»**, que fue idea suya, y
   otro de **«Parejas»**.
3. **«Suenan como» busca parecidas a la pista de A.** Un segmentado A | B en la cabecera de la
   lista cambia a parecidas a B.
4. **Entrada.**
   - Un interruptor **Lista | Reproductor** arriba, junto a las pestañas, que convierte la
     pestaña actual en el Reproductor. Al volver a Lista, la pestaña sigue donde estaba.
   - En la sección Matching del editor, «Probar» abre el Reproductor con esa pista en A y la
     pareja en B.
5. **El editor no está en el Reproductor.** «Editar», en una fila o en un deck, vuelve a Lista
   con esa pista elegida y el editor abierto, y los decks siguen sonando.
6. **Ventana baja.** Por debajo de cierto alto los decks se compactan solos:
   - el plato baja a 128 px;
   - la columna de tempo se parte en dos columnas estrechas;
   - las ondas bajan a 64 px.

   Todos los controles siguen a la vista y la lista conserva al menos 5 filas.
7. **Matching se queda solo con las que se suelen pinchar juntas**: parejas guardadas y
   sugeridas por el historial. Las parecidas pasan al Reproductor.
8. **Se construye como vista propia de la app**, no como ventana aparte ni dentro del editor.
9. **A y B pueden ser de programas distintos.**
   - Cada deck recuerda de qué programa es su pista.
   - «Suenan como» y «Parejas» buscan en el programa de A.
   - «Guardar pareja» solo se activa si A y B son del mismo programa. Si no, sale atenuado y su
     texto explica por qué.

## Lo que propongo yo (para que Vicent lo corrija)

- **La lista mira a A.** En el Reproductor, cada fila dice cuánto hay que mover el tempo frente
  a A (BPM con su %) y si su tono encaja con A (punto verde o ámbar), como en el boceto. Arriba
  de la lista van los dos filtros de un toque, «Tono que encaja» y «BPM ±6 %», respecto a A.
- **Probar la siguiente es una tecla.** ↓ elige la fila siguiente y ↵ la pone en B en el compás,
  sin parar A. Así se recorre una playlist candidata a candidata.
- **«Guardar pareja» está siempre a la vista** en el deck B, y la fila de una pareja ya guardada
  lo dice en la lista.

- **La lista de abajo es la lista de pistas de siempre**, con sus columnas, su orden, su
  búsqueda y su vista de parecidas, no una nueva. Así el Reproductor hereda lo que Surco ya
  hace bien, como la búsqueda, los filtros o el orden por columnas, y no se mantienen dos
  listas.
  - Cada fila gana dos acciones, «→A» y «→B», visibles al pasar el ratón o en la fila elegida.
  - ↵ carga en B y ⇧↵ en A. El doble clic carga en B.
  - El Espacio sigue arrancando o parando las dos.
- **El árbol es el `SidebarPanel` / `SourceTree` de cada programa**, el mismo que en Lista.
- **El raíl es el selector de pestañas en vertical.** Pulsar un programa es lo mismo que pulsar
  su pestaña arriba.
- **«Suenan como» reutiliza la vista de parecidas** que ya abre el menú de una fila
  (`findSimilar`/`showSimilar`), con la pista de A, o la de B, como semilla. Si el motor de
  parecidas no está activado, el botón sale atenuado y al pulsarlo hace la misma invitación
  que hoy (`enableSimilar`).
- **«Parejas» lista las parejas guardadas y sugeridas de A**, en la misma lista y con las
  mismas columnas.
- **Al entrar desde una pestaña**, la pista elegida en la lista va a A si no hay nada cargado.
  B empieza vacío.
- **Los decks siguen sonando en Lista.** Mientras suenen, arriba se ve una pastilla
  «▶ A · B» que vuelve al Reproductor y que, con un clic en su ■, los para.
  - En Lista, el Espacio sigue siendo del reproductor pequeño de siempre.
  - Al arrancar el reproductor pequeño se paran los decks, y al revés, para que nunca suenen
    los dos.
- **La tecla del interruptor** es ⌘⇧P (o la que diga el registro de atajos si está cogida),
  configurable como las demás.
- **«Salir (esc)» de la barra de la mezcla pasa a ser «Lista»**, y vuelve al modo Lista.

## Decidido por mí tras la revisión del documento (corregible)

- **El modo Reproductor es uno para toda la app**, no uno por pestaña. Cambiar de programa en el
  raíl no saca de él. Un programa que no pueda usarlo sale atenuado en el raíl y en el
  interruptor.
- **Lista y Reproductor comparten el estado de la lista:** playlist, búsqueda, orden, vista
  «suenan como» y selección. Al volver a Lista se ve tal cual se dejó, con el editor en la fila
  elegida.
- **Los decks dejan de depender de la selección.** Hoy `useMixDecks` cierra los dos decks cuando
  cambia la semilla de Matching. Desde ahora solo cambian al cargar algo en A o en B. Cada deck
  carga cues y rejilla con el `contentId` de su programa.
- **Los filtros y columnas respecto a A** son columnas y filtros más de la misma lista, y solo
  aparecen mientras haya pista en A, en Reproductor y en Lista: % de tempo frente a A, tono que
  encaja con A, «En B», «Tono que encaja» y «BPM ±6 %». La búsqueda y el orden no cambian. El
  anti-objetivo de la lista propia se refiere a eso: no hay una segunda lista con otras reglas.
- **La columna «Por qué» de la tarea 9 no entra.** «Suenan como» y «Parejas» ya dicen por qué
  sale cada fila.

## Platos con proporciones de djay (Vicent, al aprobar el diseño)

Vicent aprobó el diseño el 05/12 pidiendo los platos más pequeños, con las proporciones de djay 6.
Medido sobre su captura, el plato ocupa una décima parte del ancho de la ventana.

- **Tamaño:** diámetro `clamp(112px, 10vw, 144px)`, unos 144 px a 1440 de ancho.
- **Anillo:** fino, de 3 px, en el color del deck hasta la parte sonada y oscuro el resto. Arriba
  lleva una marca de posición gruesa (6 × 16 px) del color del deck que gira con la pista.
- **Disco interior:** oscuro, de un 72 % del diámetro, separado del anillo por un hueco negro.
  Dentro van el % de tempo, el BPM grande, una línea fina y el tono.
- **Sin carátula de fondo:** la carátula ya está en la cabecera del deck, como en djay.
- **Resplandor:** suave, solo mientras suena.
- **Pads y mezclador:** su alto se ajusta al del plato.

## Objetivos

- Reproductor disponible en todas las pestañas de programa, con A y B libres.
- Raíl, árbol y lista bajo los decks, con «Suenan como» y «Parejas».
- Matching aligerado, con «Probar» que lleva al Reproductor.
- Decks a nivel de app, que siguen sonando al cambiar de modo y no chocan con el reproductor
  pequeño.

## No objetivos

- Una ventana aparte.
- Stems, cambio de tono, escucha por auriculares y puntos de transición (segunda fase de la
  mezcla).
- Secciones de la pista o contador de frase: Surco no los detecta.

## Anti-objetivos (sería un fracaso aunque funcione)

- Que el Reproductor tenga una lista propia que busque u ordene distinto que la de Lista.
- Que cambiar de modo pare la música o pierda la pista elegida.
- Que suenen a la vez los decks y el reproductor pequeño.
- Que una ventana de portátil deje la lista sin filas.
- Que el Reproductor dispare reanálisis o suba un namespace de caché. Lo que no esté analizado
  se pide como hoy.

## Restricciones

- **Motor.** `useMixDecks(seed, onStart)` ya vive en `App.tsx`, pero A es siempre la semilla de
  Matching. Hay que poder cargar cualquier pista en A, igual que en B, sin cambiar el
  comportamiento de B (SYNC, alineado al drop, cambio en el compás).
- **Colecciones.** Existen para rekordbox (`rekordboxCollection`) y para los demás programas
  (`programCollection`, que se lee de la playlist de todas las pistas). En Archivos no hay
  colección. Quien lo monte comprueba si los decks cargan una ruta suelta con su onda y su
  rejilla. Si no pueden, el interruptor sale atenuado en Archivos, con su `aria-label`
  explicando por qué, y no se oculta.
- **Normas de Surco.**
  - UI sin saltos.
  - Textos en 8 idiomas con tuteo.
  - Nada se quita: los decks conservan todos sus controles.
  - Nada de activar apps de prueba.
  - Una tarea pesada a la vez.
  - El reproductor de rekordbox se toca solo en copia.
- **Las teclas actuales siguen funcionando:**
  - en Reproductor, Espacio o ↵ fuera de la lista arrancan las dos;
  - Esc fuera de un campo ya no sale de pantalla completa (deja de existir) sino que vuelve a
    Lista.

## Enfoques considerados

1. **Vista propia de la app (elegido).** Los decks suben a nivel de app y el Reproductor es una
   vista de la pestaña que reutiliza el árbol y la lista. Sale barato porque reutiliza casi
   todo, y la música sobrevive al cambio de modo.
2. **Ventana aparte.** Permitiría tenerlo en otra pantalla, pero obliga a sincronizar decks y
   colección entre ventanas. Es mucho trabajo y tiene más riesgo de fallos.
3. **Dentro del editor.** Es lo más rápido, pero sigue atado a tener una pista abierta en el
   editor, que es justo lo que se quiere dejar atrás.

## Lo que queda a quien lo monte

- Cómo se generaliza `useMixDecks` para cargar A, por ejemplo un `load(which, track)` junto al
  `mix()` de hoy.
- Cómo se monta la vista: el `MixDecks` de hoy encima del `SidebarPanel` y la lista, en el
  mismo hueco que Lista. Hay que medir el alto a 1080 × 620, 1280 × 800 y 1440 × 900.
- El umbral de alto de los decks compactos.
- Qué pasa con la barra de la mezcla (`MixBar`) fuera de pantalla completa. Se mantiene arriba
  de los decks y su «Salir» pasa a «Lista».
- Qué tests de Matching cambian al quitar sus parecidas y su pantalla completa. Cada aserción que
  cambie se avisa antes.
