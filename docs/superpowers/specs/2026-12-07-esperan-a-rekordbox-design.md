# Pistas que esperan a rekordbox

Fecha 07/12/2026. Boceto en https://claude.ai/artifact/L4pEVuBVjdfSqnyknXT9MB (artboard A).

## Por qué

Una pista que Surco da de alta en rekordbox queda sin analizar hasta que el DJ abre rekordbox. Hoy eso le carga dos pasos que dependen de su memoria. Tiene que acordarse de abrir rekordbox para que analice, y luego volver a comprobar que los cues puestos antes siguen bien. Mientras tanto, además, el reproductor no pinta la onda de esa pista ni deja usar loop, salto, sync ni cuantizar.

Vicent lo describe como un punto de dolor de Surco, no como una función que falte.

## Qué se quiere

1. El DJ sabe, sin que nada le interrumpa, que tiene pistas esperando a rekordbox, y puede abrirlo desde ahí.
2. Dentro de Surco la espera deja de bloquear. El reproductor trabaja con la rejilla de Surco igual que ya hace el editor de cues.

## Qué no se hace

- Surco no abre rekordbox por su cuenta. Decidido por Vicent, molestaría a los usuarios.
- No hay toast ni aviso que salte, ni por pista ni por tanda ni al cerrar. Decidido por Vicent, solo la marca.
- Surco no escribe análisis propio en rekordbox (ficheros ANLZ). Descartado, la rejilla de Surco falla en una de cada seis pistas y esa rejilla llegaría al USB.
- No se toca el ajuste automático de cues cuando rekordbox analiza. Sigue como está, callado si encaja y con aviso solo si un cue no encaja.
- No se amplían las funciones del editor de cues sobre rejilla provisional (cuantizar a compás, ajuste de rejilla a mano).
- Engine DJ, Serato, Traktor y VirtualDJ quedan fuera de la pastilla. Solo rekordbox.

## Lo que sería un fracaso aunque funcione

- Que la pastilla cambie de ancho o haga saltar la barra al aparecer, o que se quede visible sin pendientes.
- Que contar las pendientes cueste tiempo al arrancar o al cambiar de pestaña. Surco tiene que seguir siendo instantáneo.
- Que «Abrir rekordbox» abra algo sin que el DJ lo haya pulsado.
- Que un deck con rejilla de Surco parezca igual de fiable que uno con rejilla de rekordbox. Tiene que verse que es provisional.

## Caminos considerados

- **A. Surco abre rekordbox oculto, espera el análisis y lo cierra.** Quita el paso entero, pero rekordbox arrancando solo puede saltar a la cara (pantalla de arranque, diálogos de actualización o de sesión) y no está medido que analice oculto. Rechazado por Vicent.
- **B. Surco escribe su propio análisis en rekordbox.** No hay que abrir nada, pero mete en la colección y en el USB una rejilla que falla en el 17 % de las pistas, y obliga a escribir ficheros binarios dentro de la herramienta de trabajo del DJ. Descartado.
- **C. Seguir esperando a rekordbox, pero que Surco lo diga.** Elegido. Barato, sin riesgo para la colección, y el paso deja de depender de la memoria del DJ. Dentro de C, Vicent eligió una marca fija sin avisos, en forma de pastilla en la barra con número.

## Pieza 1. Pastilla en la barra

Decidido por Vicent sobre el boceto.

- Vive en la barra superior, junto a las pastillas que ya hay (`RekordboxQueuePill`, `SweepsPill`, `UsbExportPill`), y se ve desde cualquier pestaña.
- Solo existe mientras haya pistas de rekordbox sin analizar. Con cero desaparece.
- Muestra el anillo discontinuo que ya marca la fila de una pista sin analizar con cues (`track-unanalyzed-mark` en `RowWave.tsx`) y el número de pendientes.
- Al pulsarla abre un desplegable con el total, cuántas tienen cues puestos con la rejilla de Surco, la frase de que se ajustarán solos cuando rekordbox analice, y dos botones, «Ver pistas» y «Abrir rekordbox».

Decisiones mías, a corregir.

- Decidido por Vicent. La pastilla cuenta solo las pistas que Surco dio de alta en rekordbox y que siguen sin analizar. No cuenta pistas sin analizar que Surco nunca tocó, porque rekordbox quizá no las analice jamás y la pastilla se quedaría fija. Surco lleva su propio registro de altas pendientes, y una pista sale de él cuando rekordbox la analiza o cuando deja de estar en la colección.
- El registro empieza vacío. No se rellena hacia atrás con las pistas que ya estaban sin analizar antes de esta versión.
- «Con cues puestos» es el cruce de las pendientes con la lista de provisionales que ya guarda Surco (`rekordbox-provisional.json`). Esa lista también guarda pistas reapuntadas y puede tener entradas que ya no están en la colección, así que nunca se cuenta tal cual y nunca supera al total. Si es cero, esa línea no se pinta.
- «Ver pistas» lleva a la pestaña rekordbox enseñando solo las pistas del registro, no el filtro general «Sin analizar en rekordbox», que puede tener más.
- «Abrir rekordbox» lanza rekordbox en primer plano, porque lo ha pedido el DJ. Si rekordbox ya está abierto, el botón se queda visible y atenuado.
- El número sube en cuanto Surco da de alta una pista en rekordbox, que es el caso que motiva la pieza, y baja cuando rekordbox se cierra, que es cuando Surco ya relee la colección y ajusta los cues.
- Textos en los ocho idiomas, con tuteo, sin guion largo ni dos puntos.
- El desplegable se cierra con Escape y con clic fuera, como el de la cola.

Para quien lo construya.

- Dónde y cómo se guarda el registro de altas pendientes, y en qué puntos del código se apunta un alta (conversión con alta, cola de rekordbox, playlists). `rekordbox-provisional.json` es el precedente más cercano.
- Cómo enseña «Ver pistas» solo las del registro (filtro nuevo o vista).
- Cómo lanzar rekordbox en macOS y en Windows. Hoy `shellIpc.ts` solo abre rutas.
- El ancho de la pastilla con números de una a cuatro cifras, sin que la barra salte.

## Pieza 2. El reproductor usa la rejilla de Surco

El reproductor vive en la rama `mezcla-matching`, que Vicent ya ha dado por buena para main. Esta pieza se construye donde esté el reproductor en ese momento, en esa rama o sobre main si ya está mergeada.

Hoy `useMixDecks` pide `cues.trackCues` y se queda con `read.grid`. Si rekordbox no ha analizado, la rejilla llega vacía, `MixDecks` pinta la frase «no está analizada» y apaga loop, salto, sync y cuantizar.

- Cuando el programa de la pista no la ha analizado y admite rejilla de Surco (`surcoGrid` en `lib/cuePrograms.ts`, hoy rekordbox y VirtualDJ entre otros), el deck pide la rejilla de Surco por el mismo canal que el editor (`cues.surcoGrid`, `useSurcoGrid`) y trabaja con ella. Onda, loop, salto, sync y cuantizar funcionan.
- El deck lleva una marca de provisional, para que se vea que la rejilla es de Surco.
- Mientras Surco mide la rejilla, el deck muestra su estado de carga, no la frase de «no está analizada».
- Si Surco no consigue rejilla (pista sin tempo medible), queda la frase de hoy.
- En los programas sin rejilla de Surco no cambia nada.

Decisiones mías, a corregir.

- El deck no espera a la rejilla para sonar. El audio carga como hoy y la rejilla de Surco entra cuando termina de medirse. Hasta entonces loop, salto, sync y cuantizar siguen atenuados, y se encienden al llegar. Surco tiene que ser instantáneo y medir sobre un NAS puede tardar.
- «Probar la mezcla» sí espera a las dos rejillas, porque alinea la pareja por sus drops antes de arrancar.
- Un deck conserva la rejilla con la que cargó hasta la siguiente carga. Si rekordbox analiza la pista mientras suena, la rejilla no cambia al vuelo, porque movería fase y loop en directo.
- La marca de provisional en el deck es el anillo discontinuo de la fila, junto al BPM de la cabecera, con su `aria-label` y tooltip. No lleva texto ni caja, y no encoge ningún control. `ProvisionalMark` del editor es una pastilla de texto y no cabe en la cabecera estrecha del deck.
- El compás (tiempo 1) en el deck usa la misma inferencia que Auto marcar en el editor (`withBars` en `shared/barPhase.ts`), que acierta el 92 %. Sin ella los saltos por compás no tendrían dónde apoyarse.

## Orden

Las dos piezas son independientes. Primero la pastilla, sobre main, en la rama `esperan-a-rekordbox`. Después la rejilla del reproductor, donde viva el reproductor.

## Cómo se comprueba

- Tests de la pastilla con `data-testid`, que cubran aparecer, desaparecer, el desplegable y los dos botones.
- Test de que el deck con pista sin analizar recibe la rejilla de Surco y enciende loop, salto y sync.
- Prueba en la app compilada con una copia de `master.db`, nunca con la colección real. Recorte 3× de la barra con la pastilla en los idiomas más largos.
