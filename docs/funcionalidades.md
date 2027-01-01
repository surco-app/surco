# Funcionalidades de Surco

Inventario levantado leyendo el código y los tests. Cada afirmación tiene su
evidencia en `fichero:línea`. Lo que aquí no está, no se puede prometer en la web.

Documento de referencia: sirve para redactar la home, llenar `/funciones` y
saber qué NO decir.

**Última revisión: 30 de diciembre de 2026** (v1.62.0: «Mover a…», ⌘Z para el orden de una playlist y «Añadir a playlist detrás de…»; reglas «Añadida», «Duración» y «Formato» en las listas inteligentes; reproducciones de varios años a la vez en Engine DJ; filtro «Sin archivo» y búsqueda en las carpetas de antes; segundos de silencio por extremo en la fila; antes v1.61.0: pistas sin archivo con reparación en los cinco programas DJ, MP4 que se actualiza en su sitio, duplicados que solo delata el audio, Volumen, Vinilo, Recorte y Calidad a toda la ventana, y los tres botones de arriba sobre las mismas pistas; antes v1.60.0: lista de preparación en los cinco programas DJ, con la tecla P; una grabación con varias caras seguidas reconoce el disco entero; en Engine DJ, ordenar y ver las reproducciones de un año y pedir un periodo en la regla «Reproducciones» de las listas inteligentes de Surco; la app deja de hablar de caras, «Grabación», «Toda la grabación», «Como la grabación»; v1.59.0: una cara separada en pistas se queda en la lista con sus canciones dentro, con ajustes para todas, «Toda la cara» y «Cambiar los cortes»; selección múltiple rediseñada, con «Marcas» que guarda al aceptar y «Deshacer», y solo lo que sirve para todas las pistas; antes v1.58.0: separar una cara de vinilo en pistas, ordenar un grupo de playlists por nombre, «Puntuación» como regla de las listas inteligentes, cues con el nombre de su pad en Engine DJ y el botón «Emparejar» llamado «Buscar etiquetas»; antes v1.57.0: «Reproducciones» como regla de las listas inteligentes de Surco, y género, álbum y número de pista en la fila cuando se ordena por ellos; antes v1.56.0: editor rediseñado por secciones con cinta de título, orden por reproducciones en los cinco programas y Apple Music, géneros que el DJ no quiere, y ninguna pista ya recortada, igualada o reparada se procesa dos veces; antes v1.55.1: convertir a otro formato una pista que usa un programa de DJ ya no sustituye su fichero por defecto; el botón de biblioteca ofrece «Junto al original» y «Carpeta de salida», que escriben una copia suelta y dejan la biblioteca como estaba, y «Sustituir en la biblioteca», que hace lo de antes y avisa de que elimina el fichero viejo (§1, «Dos botones»); antes v1.55.0: listas inteligentes de Surco, con reglas sobre las etiquetas del fichero, «contiene» en Agrupación y Género incluido, escritas como playlist normal en cada programa de DJ sincronizado y siempre al día, sin dar de alta pistas; en Mac, la Agrupación que guarda la biblioteca de Music se copia sola, con Music abierto, a los ficheros que no tienen ninguna, también a los WAV con solo INFO; flujos de cues que se comparten con «Copiar enlace», «Exportar archivo…» e «Importar archivo…», un enlace `getsurco.app/marcar` y la página «Maneras de marcar»; «Revisar» las pistas que apartó el lote de rejilla, con A, D y paso solo a la siguiente; «Cuadrar» enseña la rejilla de antes unos 2 s y al señalarlo, desliza la nueva desde la anterior y, con el motor de la build oficial, lleva al bombo en el editor rejillas a casi medio golpe; ⌘Z deshace primero los pasos del borrador y después el guardado de «Cuadrar»; aviso de «Para revisar» como pastilla en el editor plegado; una propuesta quitada con su ✕ no vuelve en esa pista; la Lista enseña el valor del orden en cada fila y lleva «Guardar este orden», antes «Renumerar», sobre una playlist; el filtro de Lista se aplica en el Reproductor; «Buscar en» cada fuente y «Abrir en Discogs»; «En tu biblioteca» que encuentra la copia por cualquier co-artista y separa dos mezclas del mismo título que no duran lo mismo; caché de análisis escrita entera; el director de un ID3 ya no se duplica como intérprete al pasar a FLAC; antes v1.54.0: «Auto» y «Ajustar rejilla» pasan a «Cuadrar», un botón compacto que dice su estado con el icono y la frase en el tooltip, dibuja la rejilla de antes bajo la onda y ya no lleva a los contratiempos el bombo que vuelve tarde tras una pausa; «Comprobar otra vez» en el bloque Rejilla; cinco flujos nuevos, Entrada y drop de serie en una instalación nueva y el menú de flujos con su ejemplo dibujado; «Auto marcar» coloca al pulsar; aviso y «Recolocar» cuando rekordbox analizó otro audio; más de 8 hot cues del DJ y guardados comprobados, también «Guardar N pistas»; quitar un duplicado mide el desfase como un Sustituir; «Llevar a» otro programa DJ; Engine DJ renombra, mueve, quita y reordena, y sus listas inteligentes se renombran, mueven y borran; reproductor con filas de 28 px, «Ondas apiladas», filas cargadas teñidas con su letra, tono en verde, tempo con un decimal, pads al pulsar y subidas en Encaje; aviso al salir con música y al añadir repetidas; línea de datos cortos en Calidad; antes v1.53.0: Auto juzga el ajuste de la rejilla antes de tocarla y dice por qué la deja; el lote «Ajustar N pistas» guarda lo que mejora, aparta lo dudoso, lo bloqueado en rekordbox y los tramos de una rejilla de un solo tempo, y todo queda en «Para revisar» con «Volver a la anterior»; lectura continua de la rejilla, la de rekordbox con sus fracciones de PQT2, y tempo que no se tuerce con un break largo; «Cues fuera de la rejilla» pasa a «Cues mal», con cues en el silencio y fuera del 1 del compás en rekordbox; en rekordbox el cue de inicio va al primer golpe que suena; preescucha por auriculares en el Reproductor; listas inteligentes de Engine DJ; «Retirar el archivo de origen» en Ajustes › Destino; «Todas las pistas» primera del árbol y lista de inicio de cada programa DJ; antes v1.52.0: Serato sigue las conversiones y los duplicados quitados como los otros programas y tiene sus copias en Copias; «Salida de audio» en Ajustes › General; «Copiar tracklist» en el clic derecho de una playlist; el Mac no se duerme mientras Surco convierte; profundidad, frecuencia, formato del nombre y nombres sin acentos aplicados también a las pistas que usa un programa, con el renombrado solo si todos los programas que la usan pueden seguirla; antes v1.51.0: columnas a elegir en la lista del reproductor con clic derecho en sus nombres y ajuste de ancho con doble clic; «#» en las demás listas del reproductor; «Alinear los drops» con el drop más cercano al cabezal en los dos decks; «Convertir» en el menú también sobre una copia de la misma grabación; antes v1.50.0: el deck suena en cuanto se descodifican sus primeros segundos, sin esperar a la pista entera; la pista del minirreproductor pasa al deck A al entrar en el Reproductor; el título de un deck se arrastra a una playlist del árbol; el deck lleva la carátula de su fila, la de Apple Music incluida; salir con cues sin guardar abre un diálogo propio con las pistas y «Guardar y salir»; vaciar la búsqueda vuelve a la fila elegida; en rekordbox no se pasa de diez CALL; antes v1.49.0: modo «Reproductor», con dos decks y un mixer sobre la lista de la pestaña de un programa de DJ, cargados arrastrando una fila, con doble clic o desde el menú de la fila, con Sync, Master, Quantize, loops, saltos, hot cues y bloqueo de tono, ondas, cues y rejilla del programa, y la rejilla de Surco en rekordbox, Traktor y VirtualDJ cuando el programa no analizó la pista; salir del reproductor expulsa los decks; «Encaje con» No · Auto · A · B, que ordena la lista por tipo, tono, tempo y sonido frente al deck de referencia; columna «#» con el puesto en la playlist y «Renumerar», que escribe el orden en pantalla en rekordbox, Traktor, Serato o VirtualDJ; réplica de la cola de rekordbox, que enseña al momento en el árbol, las playlists y el campo Playlists lo que se escribirá al cerrarlo; la misma pista dos veces en una playlist, con una fila por copia, salvo en Engine DJ y Serato; lupa en cada línea de «Pegar tracklist…» y la misma pista añadida en cada línea que la nombra; pastilla y filtro «Esperan a rekordbox»; separador propio de Surco, puesto entre los bloques de una playlist creada desde Matching en rekordbox, Traktor y VirtualDJ, y un + entre dos filas en rekordbox y Traktor; un filtro por pestaña y búsqueda o filtro de Tracks quitado si esconde lo recién añadido; «Auto» de la rejilla resaltado hasta usarlo y «Ajuste fino» plegado en una ventana estrecha; botón que dice «Convertir» junto a otra versión y «Sustituir» cuando el archivo abierto es mejor que la copia. Antes, el 5 de diciembre, v1.48.0: «Suenan parecido», que se enciende en Ajustes › Opciones o desde la tarjeta de Matching tras preguntar, descarga YAMNet y onnxruntime-web, unos 31 MB con hash fijado, solo al activarlo, escucha en segundo plano la colección de la pestaña abierta en un hilo propio y se pausa con un programa de DJ abierto y Surco detrás, pone bajo las sugerencias de Matching las 5 pistas de la colección que más se parecen con su tono y su BPM marcados si mezclan, y abre con «Buscar parecidas» en el clic derecho la lista ordenada por sonido, todo en el equipo y borrado al apagarlo; Matching con varias pistas seleccionadas, con sus parejas comunes y «Emparejar entre sí», buscador que nombra el programa de la pestaña y parejas que esperan a que rekordbox se cierre ya listadas entre las parejas; con un programa de DJ abierto los cambios esperan en su cola sin preguntar, con el aviso «Se aplica al cerrar» y «Cerrar ahora» en rekordbox, Traktor y Engine DJ, y la pregunta de cerrar que queda sale en un diálogo de Surco, con el cuadro nativo de reserva; «En tu biblioteca» siempre a la vista con una fila por biblioteca activa y «No la tienes», copias empatadas de Apple Music desplegadas en subfilas, «No se puede medir» cuando Music cerrado no pudo localizar la copia, Music cerrado que ya no se abre para carátulas ni ubicaciones y una copia sin pérdida frente a una con pérdida de banda completa que miden igual en «Misma calidad»; fila de Tracks atenuada cuando falta su archivo en vez del aviso que los contaba, «Rejilla mal» sin error en ese caso y pistas de rekordbox renombradas, con `FileNameL` desfasado, que vuelven a encontrarse; «Marcar las pistas nuevas con mi flujo» en Ajustes › Cues, apagado de serie, que marca lo que una conversión da de alta y lo deja en «Para revisar»; género o agrupación tecleado con varias pistas que se añade a todas sin pulsar Intro; búsqueda que conserva las letras de cualquier alfabeto; playlist vacía con nombre de rayas dibujada como separador; anillos del estado vacío que se paran, lista repintada como mucho cada 500 ms en el barrido, poda de la caché por tramos y disco de arranque leído una vez por lectura de Traktor; revisado el 5 de diciembre con lo que entró después: «Para revisar» que se oculta con «Mostrar Para revisar» en Ajustes › Cues o con el clic derecho, con «Deshacer», sin perder sus pistas y sin leer «Todas las pistas» para ella mientras está oculta; conversión junto a la copia que tenían los programas medida contra ella, que dice «El fichero nuevo cuadra con el viejo» o cuántos ms antes o después empieza el audio nuevo, o que no pudo comparar, sin mover ningún cue; «Suenan parecido» que pone primero, entre las más cercanas, las del tipo contrario, bases para una cantada y cantadas para una base, con una sonda de voz sobre la huella, y deja en orden de sonido una colección pequeña; «Actualizar» en su sitio sobre una fila suelta que lista un programa de DJ que conserva su profundidad y su frecuencia para no perder su análisis. Antes, el 2 de diciembre, v1.47.0: rejilla movida a mano en el editor de cues maximizado, arrastrándola con ⌥ o con «Arrastrar la rejilla», con «Imán al golpe», lupa sobre el bombo, Escape que cancela, botones de mover que repiten mientras se pulsan con un solo deshacer y doble clic que lleva al bombo la línea más cercana; primer tiempo de cada compás en rojo sobre la onda y el resto como marcas cortas, con menos líneas en el zoom lejano; dos dedos en el trackpad que mueven el cabezal por la onda; propuestas de Auto marcar que llegan solas al abrir a pantalla completa una pista sin cues, con «Sugerir marcas al abrir una pista sin cues» en Ajustes › Cues, que no vuelven tras aceptarlas, quitarlas o guardar en esa sesión, y «Ajustar también la rejilla» en su barra; ⌘S que guarda los cues; bloque «Frases» en Ajustes › Cues con «Mostrar bajo los cues» y «Poner en el comentario al guardar los cues», que pone el recuento en el comentario del formulario; flujo de serie «Mix in 64 ×3»; AIFF servido como WAV por rangos, sin convertirlo entero, clic en la onda del reproductor que mueve una pista parada, teclas multimedia que pasan por el Play/Pausa del reproductor y pista que falla que se recarga una vez y luego se para; «Eliminar» en la pestaña de Apple Music, que pregunta, saca la pista de Music, de Traktor y VirtualDJ y de las playlists de rekordbox y Engine DJ y manda el archivo a la papelera; menús «Catálogos», con recuento por catálogo y ⌥ clic, y de formatos en la columna de resultados, que escriben los ajustes de búsqueda, y catálogos propios del auto-emparejado; carpetas como submenús en «Añadir a playlist»; «¿Agrupas tu música?» en el asistente; playlists de rekordbox de Cloud Library Sync (`Attribute = -128`) listadas como normales; biblioteca de Apple Music movida que ya no da sus pistas por perdidas. v1.46.0: dos botones según si un programa usa la pista; una pista que usa un programa de DJ o Apple Music no tiene destino, «Actualizar» la reescribe en su sitio con su nombre y sin que los ajustes de profundidad y frecuencia recodifiquen su audio, y «Convertir» a otro formato la escribe en su propia carpeta, los programas la siguen con sus playlists y sus cues y el fichero anterior se retira cuando nada lo usa; Surco lo sabe leyendo las bibliotecas en disco aunque la fila llegue suelta; un archivo que no usa ningún programa va al destino elegido también en su formato, con la carpeta de salida copiado allí con el patrón de nombre y el original intacto, salvo si ya está dentro de esa carpeta; pasar a MP3 un original sin pérdida de la biblioteca pregunta antes con «Qué se guarda» en «Nunca»; botón de una sola palabra, «Convertir», «Actualizar», «Añadir» o «Sustituir», con un punto de aviso en «Sustituir» cuando la copia de la biblioteca es mejor; «Mover a la papelera» y «Limpiar el archivo anterior» que dejan un fichero que usa un programa de DJ o Apple Music y dicen por qué; playlists de una pista de rekordbox o Traktor convertida que se releen cuando se escribe la biblioteca; flecha por campo que devuelve lo que sustituyó un lanzamiento; «Pegar tracklist…» que lista las líneas que faltan, atenuadas, y deja buscarlas en la colección; exportar a USB que antes escribe lo que Surco tenía en cola para el programa, o se niega, y sin el aviso del CDJ-2000 para FLAC y hi-res; normalización cuyo limitador ya no retrasa el audio 5 ms bajo los cues; origen de 20 bits escrito en WAV y AIFF a 24 bits; álbum retirado de Deezer dado por perdido. v1.45.0: el campo Playlists del editor actúa sobre la copia que ya tiene un programa de DJ, mete la copia en playlists o la saca al momento, con Deshacer que la devuelve a su sitio, Traktor bloqueado hasta confirmar su colección y las playlists que el programa no puede quitar marcadas con dónde quitarlas; campos vacíos rellenados con la copia de la misma grabación en Apple Music o en un programa de DJ, y con otra versión solo la agrupación, la carátula y sus playlists, con la carátula elegida a mano por encima; «Actualizar» y «Sustituir» en el menú del botón de convertir sobre esa copia, Actualizar que reescribe sus etiquetas en su sitio sin tocar su audio y elegir en el menú que solo cambia lo que hace el botón; pistas de un programa de DJ que se abren en su propio formato, como las de Apple Music; cues de Traktor que ya no se mueven al guardar una pista sobre sí misma o renombrada; conversión junto a una copia que ya tenía un programa de DJ que entra en «Para revisar», tenga cues o no; editor de cues que recoge el análisis de rekordbox en cuanto termina, sin reiniciar; Discogs que prueba el álbum de la etiqueta cuando fallan las búsquedas por artista y título; avisos de la cola de un programa de DJ con una fila por motivo, que se van solos; menús que se recorren con las flechas, Inicio y Fin, y Tab que los cierra y sigue; muro de códec poco profundo sobre un suelo plano por debajo de 18,5 kHz calificado como con pérdidas; dos copias del mismo master con un hueco de silencio contadas como la misma grabación, «Son el mismo» para dos copias del mismo master que nada separa y «Misma calidad» cuando no consta que lo sean. v1.44.0: «Guardar y siguiente» en el botón partido de guardar cues, recordado, y guardar sin cerrar el editor; Aceptar las propuestas sin guardar; la pista que suena en la reproducción en curso de macOS con las teclas multimedia; playlists cuyos archivos no están en el disco, que lo dicen y cuentan cuántos faltan. v1.43.0: sección «En tu biblioteca» del editor, que encuentra la pista de Tracks en cada programa de DJ activo y en Apple Music y dice de cada copia si es la misma, mejor, peor, otra versión o no se encuentra, y se abre para comparar espectros; «Guardar N comentarios» que escribe el recuento de frases también en el archivo, con «Archivo y rekordbox» o «Solo en rekordbox» y «Delante del comentario» o «Sustituir el comentario», progreso en el botón y cancelar con un clic; editor de varias pistas con los campos del lanzamiento editables, los de cada pista en su sitio de solo lectura, pegar metadatos, puntuar todas, numerar en orden de lista, los valores distintos escritos en el campo y el mismo botón partido de formato y destino que con una; conversión que conserva las etiquetas que Surco no gestiona con todos sus valores, los nombres de orden y los átomos de M4A, y deja fuera las cifras de sonoridad de otro audio; ⌘Z y ⇧⌘Z para lo tecleado en un campo; Comentario en varias líneas; «Restaurar las etiquetas de antes» y «Copiar ruta del archivo» en «Más»; auto-emparejado que deja en paz las pistas editadas a mano; páginas de sello de Bandcamp que ya no ponen el sello de artista y coincidencias retenidas si el artista contradice al del archivo; Apple Music que busca también en las tiendas del Reino Unido y Estados Unidos, también en Windows; cada fuente con su búsqueda; números también en Tracks; ⌘+ que agranda la ventana y se para en el mayor zoom que cabe; pistas sustituidas por un fichero mejor («Actualizar»): Traktor, también con solo «Actualizar y añadir», y Serato, con sus cues y su rejilla y el aviso de que pierde las estrellas, siguen al fichero nuevo como ya hacían rekordbox, Engine DJ y VirtualDJ; Surco mide cuánto se movió el audio y, si la medida es fiable, mueve los cues en los cinco programas, y si no, los deja como estaban y hace que rekordbox, Engine DJ y VirtualDJ analicen la pista otra vez; nodo «Para revisar» en la pestaña de cada programa, con «Revisada» y la pastilla del editor; nombres de cues de Traktor que se conservan al moverlos; antes, el 21 de noviembre, v1.42.0: «Guardar N comentarios en rekordbox» tras «Poner frases en los comentarios», que escribe solo el recuento en la columna Comentarios de rekordbox, delante de lo que ya tiene, sin tocar archivos ni otros campos; progreso de la conversión como la onda de la fila que se llena y progreso del lote dentro del botón de cancelar; archivo sin etiquetas buscado por la carpeta «Artista - Álbum» y sin la cara del vinilo del nombre; lo añadido entra seleccionado y quita la búsqueda que lo escondía, y abrir otra playlist limpia la búsqueda; «Explicaciones en línea» que también esconde las de Ajustes; antes, el 20 de noviembre, v1.41.0: vista previa del flujo de cues sobre cualquier pista de la colección de cualquier programa activo, con o sin marcas, colgada de los puntos de Auto marcar cuando no tiene, que dice qué hot cues añade y cuáles quita y enseña con «Ahora» los que tiene la pista; flujo hecho desde los cues de una sola pista con «Desde «título»»; condiciones propias y combinables en cada cuadro de color de una regla, con secciones y sin otro cue N compases antes o después; reglas que se reordenan arrastrando su número o con Alt y las flechas; frases de rekordbox de vuelta bajo la onda del editor de cues; sesión automática que cuenta la fecha de alta de los cinco programas y las escuchas de rekordbox y Traktor, y «Reabrir la última sesión»; «Pegar tracklist…» que encuentra las pistas de Engine DJ, «Copiar las que faltan» y playlist nueva desde tracklist creada con sus pistas en una escritura; orden por «Sonoridad», filtros «Bits rellenados», «Posible reescalado» y los de Auto marcar a los que lleva su recuento, y «Rellenar BPM y tonalidad»; canal sin señal nombrado en el balance; borrar en un disco sin papelera sin preguntar, con «Deshacer» desde Copias; carátulas de baja resolución sustituidas también en el barrido; pista ya en el formato editada en su sitio otra vez, patrón de nombre que renombra el original con «Editar el original» y «Igual que el origen» que se queda; Ctrl+Shift+B para la barra lateral fuera de macOS; texto de hi-res que solo dice lo medido; antes, el 19 de noviembre, v1.40.0: orden de la lista por álbum y por fecha de alta, fichas `{currentYear}` y `{currentMonth}` en el nombre de archivo, barra de la lista en una fila con «Crear playlist» y el plegado de las sugerencias de Matching como iconos, el botón de convertir que dice «Añadir» cuando la pista entra en Apple Music y «Actualizar» cuando solo cambian etiquetas, y el número de cada pista sobre su carátula en una playlist vista en su orden, con «Mostrar números» en el menú de vista; antes, el 18 de noviembre, v1.39.0: avisos apilados abajo a la izquierda, junto a la barra de fuentes, que se despliegan bajo el puntero; «Guardado» junto al botón de guardar cues; «Hacer matching» con tres o más pistas seleccionadas, que las guarda como un bloque encabezado por la primera en pantalla; buscador de Matching siempre a la vista en el editor, sin «Añadir»; «Frases» en una línea con un icono que las pone en el comentario; la lista se desplaza al arrastrar una fila hasta su borde; antes, el 17 de noviembre, v1.38.0: selector de formato de un clic y menú de destino en el pie del lote, sin la frase de resumen; botón «Actualizar N seleccionadas» cuando el lote solo reescribe etiquetas sobre el original; ajuste «Vaciar la lista al terminar un lote»; lo que se añade a la lista entra seleccionado; géneros aplicados siempre a la vista; una selección ya convertida y editada recupera el botón; Traktor sin bloqueos con bibliotecas grandes; antes, el 16 de noviembre, v1.37.0: quitar filas de la lista y rellenar desde el nombre del archivo sin preguntar, con «Deshacer» en el aviso que junta varias quitadas seguidas; «Mover a la Papelera» sin preguntar cuando todos los ficheros tienen papelera; avisos de sobrescribir y de recodificar que se silencian con «No volver a preguntar» y vuelven desde Ajustes › Avanzado; motivo del fallo de una fila en su idioma; zoom con pellizco o ⌘ y rueda en «Recorte de silencio»; avisos arriba a la derecha que se cierran deslizando dos dedos; carpetas importadas en orden natural y aviso de carpeta sin audio; renombrar y borrar listas inteligentes de rekordbox; antes, el 15 de noviembre, v1.36.0: Matching en bloques, cada uno una pista y las que se guardaron tras ella en ese orden, con «Invertir orden», «Quitar del bloque» y «Fusionar bloques» en el menú de la fila, búsqueda por bloques enteros; editor de cues que mantiene su forma mientras carga; antes, el 14 de noviembre, v1.35.0: Matching de rekordbox leído, escrito y en cadenas, también en Traktor, Engine DJ, Serato y VirtualDJ con parejas que guarda Surco, parejas sugeridas de lo pinchado seguido, sesión que encadena las parejas y avisa si no puede alternar bases y vocales; listas inteligentes de rekordbox leídas, de solo lectura y exportables a USB; frases de 32 golpes entre CALLs en el comentario; botón de formato dentro del campo Título y sin puntuación suelta de un campo vacío; «Rejilla mal» medido sobre la rejilla del propio programa; catalán e italiano; antes, el 12 de noviembre, con un programa de DJ abierto Surco pregunta «Cerrar <programa> y aplicar» o «Aplicar al cerrarlo» antes de dejar el cambio esperando en la cola; v1.34.0: VirtualDJ como quinto programa de DJ, en beta, con su pestaña, listas editables, cues, conversión que lo sigue, USB y Copias, en macOS y, sin probar en un Windows real, también en Windows, y la tabla por programa de `/funciones`; título, artista, álbum y género que llegan a Serato al actualizar una pista en su sitio; menú de clic derecho en la onda ampliada y en cada cue del editor; botón de convertir que solo nombra la acción con el destino en una línea aparte; densidad «Compacta»; ocultar la barra lateral, los nombres de las fuentes y las ondas de la lista; playlists de cualquier fuente en la paleta; biblioteca de DJ que se abre en «Añadidas recientemente»; antes, el 11 de noviembre, v1.33.0, bloque «Rejilla» en el panel de Cues con varias pistas que ajusta solo las que tienen la rejilla fuera de los golpes, mueve con ella los cues y CALL sin guardar hasta «Guardar» y aparta con su motivo las que el ajuste descolocaría, con «Deshacer el ajuste»; «Rejilla mal» con el mismo criterio de corrida y deriva, medido en la ventana, que ve corridas grandes que antes se escapaban; «Ajustar rejilla» en la cabecera del editor de cues pequeño, antes de «Auto marcar»; convertir pistas de rekordbox y Traktor con el programa abierto, con los cambios en cola sin preguntar; montar una sesión con rekordbox, Traktor, Serato o Engine DJ abierto, esperando en la cola; crear playlists, añadir pistas y borrar playlists en Engine DJ; tonalidad en cada fila en la notación elegida, ahora Alfanumérica o Clásica, y lectura de grafías como Abm, Gbmin o Ab Major; sesiones que se ven como cualquier playlist, sin línea de motivos, candados ni «Cambiar», con «Rehacer» que solo conserva la pista de arranque y bases y vocales que se alternan antes que el tono; diálogo «Enviar comentarios»; «Comentario» editable con varias pistas; antes v1.32.0, sesión automática que sortea sus pistas en vez de tomar siempre la mejor, aprende de las Mezcladas el margen de tempo y el peso del tono, sube poco a poco de tempo, da su parte del set a las playlists de apertura, cierre y fijas, abre siempre con un vocal, no aprende de las sesiones que escribió Surco y no repite un tema en dos ficheros, «Sesión desde esta pista…» y candados que «Rehacer» respeta, grupos Bases y Vocales, quitar una pista de una playlist abierta la quita siempre de la playlist; antes v1.31.0, «Sesión automática…» que monta una playlist en rekordbox, Traktor o Serato con papeles por playlist, combos de las Mezcladas, gusto, Camelot y pistas nuevas, con el porqué de cada pista y «Cambiar»; «Clavar» la rejilla y seis comprobaciones bajo la onda de toda la pista, Auto que ya no salta medio golpe al contratiempo, onda ampliada de los cues medida del audio a 1000 niveles por segundo, Play al instante; antes v1.30.0, Auto marcar que aprende solo del DJ sin botón de aprender y con las ediciones de cues compartidas entre Macs por la carpeta de ajustes, rejilla que Surco deja bloqueada en rekordbox, Traktor y Engine DJ y que se puede corregir y guardar encima aunque esté bloqueada, cues que acompañan a la rejilla al cambiarla, asistente de primer arranque que pregunta si es el primer Mac y trae los ajustes sincronizados, restaurar una copia que conserva las rutas de este Mac que no existen en la copia; antes v1.29.0, playlists y carpetas que se mueven arrastrándolas en el árbol de rekordbox, Traktor y Serato, árbol que pinta crear, renombrar, borrar y mover antes de que el programa escriba, aviso con «Deshacer» tras Buscar y reemplazar, rellenar toda la lista y los botones de Tag, revisión del tracklist con una casilla por fila y filtros por nivel, lectura de tracklists de YouTube escritos a mano, Ajustes en diez filas, botón de ayuda en la barra de herramientas, acciones de archivo de la cabecera de metadatos en «Más acciones»; antes v1.28.0, «Pegar tracklist…» sobre una playlist de rekordbox, Traktor o Serato y «Nueva playlist desde tracklist…» sobre una carpeta, con revisión por niveles antes de escribir; en las pestañas de los programas de DJ «Convertir» solo convierte lo seleccionado, ⌘⏎ convierte la selección, el botón y el plan del editor dicen qué se queda fuera; antes v1.27.0, menú de filtros por secciones con búsqueda y filtros puestos bajo la barra, filtros «Escucha», «Selección» y «Estrellas» y orden por estrellas, filtro «Mejor que Music», «Rejilla mal» y «Mejor que Music» medidos con el análisis y con anillo de progreso, sesión reabierta con filtros, orden, búsqueda, selección, escuchadas y posición, barrido en dos fases a un hilo que solo se frena con un programa de DJ abierto; antes v1.26.0, pestaña «Programas de DJ» en Ajustes y pregunta por el programa al empezar, condiciones «hasta la marca anterior» y «si no viene otro cue en los siguientes» en los flujos, vista previa del flujo sobre la pista seleccionada con cues que se quedan fuera, flujo aprendido desde el +, Auto marcar a más de 32 compases entre propuestas, copiar y pegar metadatos y Mostrar en Finder desde la cabecera, pistas fuera de «Convertir todas» por campo obligatorio, análisis que solo se pausa con un programa de DJ abierto; antes v1.25.0, campo «Calidad» con el veredicto del análisis, autocomprobación de las playlists de rekordbox, Traktor y Engine DJ, búsqueda solo de lo seleccionado fuera de la pestaña de ficheros y columna de resultados plegable, recuentos de los filtros combinados, la playlist abierta se analiza primero; antes v1.24.0, USB de Pioneer desde Serato y Traktor, crates de Serato editables, ajuste «Biblioteca de Serato» con Actualizar y Actualizar y añadir, crates de Serato elegidos en el editor, «Auto» de la rejilla que lleva los cues al golpe, Auto marcar en pistas que rekordbox no ha analizado; antes v1.23.0, cues de Serato escritos en el fichero con Serato cerrado, editor y flujos de cues en Serato, cues de Serato conservados al convertir, rejilla de Serato leída, Music relee una pista reescrita en su sitio, original renombrado que se queda si otro programa lo usa, título, artista, álbum y género cambiados al convertir que llegan a Traktor y Engine DJ, cambios de biblioteca que sobreviven a una recarga; antes v1.22.0, ajuste de la rejilla en el editor de cues maximizado con guardado en rekordbox, Traktor y Engine DJ, filtro «Rejilla mal», cues fuera del golpe señalados y «Al golpe», pestaña de Serato de solo lectura, MP3 de iTunes a tiempo en Traktor; antes v1.21.0, filtro «Cues fuera de la rejilla» en rekordbox, Traktor y Engine DJ con su tolerancia en Ajustes › Cues; antes v1.20.0, espectros de las dos copias en la comparación con la biblioteca, editor de cues sin vista previa en reposo, barra de propuestas de Auto marcar, un solo Guardar en el editor plegado, reproductor que se cierra al cambiar de pestaña; antes v1.19.0, filtro Incompletas en la revisión, valores de un campo mezclado, deshacer «Borrar metadatos», 32 bits a 24 bajo «Corregido», fechas y auto-match recordados; antes filtro Daños en «Revisar metadatos de la lista…»; antes v1.18.0, autocomprobación tras convertir, sustituir al cambiar de formato, pantalla Copias, carpeta Artista/Álbum en Music, grouping y totales; antes v1.17.0, elección por programa de DJ, cola de Engine DJ abierto, búsqueda en Ajustes, deshacer y rehacer, «Antes:» por campo, archivos dañados, orden por BPM/tonalidad/año/calidad). Levantado por primera vez el
2026-07-30 y revisado contra el código el 2026-09-02, cuando cinco releases lo
habían dejado atrás: daba por perdidos cues que hoy se conservan y publicaba
umbrales del espectro que el código había recalibrado.

**Este documento se revisa en cada release minor**, como paso del flujo de
`/release`. Un doc congelado no solo envejece: hace que la web calle
funcionalidades que sí existen, que es la forma más cara de equivocarse aquí.

---

## 1. Formatos

**Entrada (11):** `.wav .flac .aif .aiff .mp3 .m4a .mp4 .aac .ogg .oga .opus`
(`main/expand.ts:7-19`)

**Salida (5):** AIFF, WAV, FLAC, ALAC (.m4a), MP3 — de cualquiera a cualquiera,
más el modo «igual que el origen», que resuelve el formato por fichero y no por
lote (`shared/outputFormats.ts:6-12`, `shared/format.ts:61-89`).

Ogg Vorbis, Opus y los `.aac` **siempre se transcodifican**: no tienen formato
de salida equivalente (`ffmpeg.test.ts:867`). Un `.m4a` o un `.mp4` sí lo tienen, su propio
contenedor: con destino ALAC o «igual que el origen» se quedan en él y con su extensión,
lleven ALAC o AAC (`INPUT_EXT`, `formatExtension`, `shared/format.ts`). A cualquier otro
destino se transcodifican.

Un `.mp4` con vídeo conserva la imagen al actualizarlo (`convertArgs`, `ffmpeg.ts`) y no toma un
fotograma como carátula (`coverArgs`). Recortarlo en su formato da error y lo deja como estaba,
porque solo se cortaría el audio (`videoTrim`). A otro formato solo pasa el audio,
y por eso no se puede reemplazar con él: hay que convertirlo como copia (`videoReplaced`), y su
original nunca se retira al convertir.

### Copia sin recodificar

Si el fichero ya está en el formato de destino, no hay filtros activos y los
ajustes de calidad no cambiarían su audio, el audio no se toca: se copian los
bytes y solo se reescriben las etiquetas (`planConversion`, `ffmpeg.ts:1031-1173`).
En APFS es un clon copy-on-write, instantáneo a cualquier tamaño.

**En WAV, FLAC y AIFF los ajustes de calidad sí se aplican si cambian el audio.**
Una profundidad o frecuencia fijada que el fichero no cumple, o «Corregido» sobre
un relleno 16-en-24 probado, recodifican; si el resultado sería idéntico al
origen, se copia (`keepsSource`, `ffmpeg.ts:1116-1124`). **Un MP3 a MP3 se copia
siempre**, diga lo que diga el bitrate: recodificar con pérdidas solo degrada
(`ffmpeg.ts:1063`). **Un `.m4a` con AAC a ALAC también se copia**, diga lo que
digan los ajustes de calidad. Pasar un AAC a ALAC no recupera nada y el fichero crecía hasta cuatro veces
(11 MB a 44 MB). Si un filtro cambia el audio, se recodifica a AAC al bitrate que traía (256 kbps
si no lo declara), igual que un MP3 se recodifica a MP3, y Surco lo pregunta antes, como con el MP3
(`reencodesLossyInPlace`, que mira el códec real porque la extensión no distingue AAC de ALAC). Con ALAC dentro sigue la regla de WAV, FLAC y AIFF
(`ffmpeg.ts:1151-1158`; tests `ffmpeg.test.ts:541`, `:566`).

La misma regla decide la etiqueta del botón: «Actualizar» solo cuando la
exportación va a copiar el audio; si algo lo cambia, dice «Convertir»
(`shared/audioProcessing.ts:11-21`, compartida por main y renderer). La excepción es un fichero
que se reescribe en su sitio y en su formato, como una pista de una biblioteca: dice «Actualizar»
aunque un filtro toque el audio, porque sigue siendo el mismo fichero (`exportLabel.ts:48`).

Fuerzan recodificación: normalizar, declick, recorte, los ajustes de calidad que
cambian el audio, y una salida ALAC desde cualquier fichero que no sea `.m4a`. Desde v1.46.0 los
ajustes de profundidad y frecuencia no cuentan para una pista que usa un programa y se actualiza
en su formato: conserva las del fichero (ver «Dos botones»). Desde v1.49.0 tampoco cuentan
para una fila suelta que se actualiza en su sitio cuando un programa de DJ lista el fichero.

### «Convertir todo» respeta el formato de cada pista

Convertir varias pistas, o todas, solo impone un formato y un destino si el
usuario los eligió a mano en el menú del botón. Si no, cada pista resuelve el suyo
con los ajustes (`resolveJobFormat`, `shared/format.ts:67-95`): antes el formato
de la pista abierta en el editor se aplicaba al lote entero, y con un MP3 abierto
los FLAC y WAV de la cola salían en MP3.

Desde v1.26.0, si un campo obligatorio vacío deja pistas fuera del lote, el pie del
editor dice cuántas y qué campos les faltan (`header.leftOutMissing`, `lib/batch.ts:117`).

**Un solo botón de convertir, el del pie del editor.** La barra superior ya no lleva botón de
convertir (`Toolbar.tsx`). Con varias pistas seleccionadas, el pie usa el mismo botón con
flecha que una pista (`ExportButton.tsx`, `process-btn` y `process-format-toggle`): la flecha
abre el mismo menú de Formato y Destino (`FormatDestinationMenu.tsx`), y elegir ahí cuenta como
elegido a mano. «Igual que el original» solo aparece si los ficheros seleccionados tienen más
de un formato, o si ya es el formato en uso (`offersSourceFormat`, `lib/batch.ts`). Con una
pista y con una selección, la parte de la flecha muestra el formato elegido («AIFF ⌄»,
«Original ⌄» para «Igual que el original», `process-format-current`) con un ancho fijo, el del
nombre más largo en el idioma activo. La parte principal dice el verbo, «Convertir», «Sustituir»
o «Actualizar», y con una selección también la cuenta, «Actualizar 6 pistas» (v1.59.0); si el
editor es estrecho y no cabe, se queda en el verbo. Si una selección deja pistas fuera, el lector de pantalla oye «Convertir N de M
seleccionadas» en el nombre del botón (`header.convertSomeSelected`, `header.updateSomeSelected`). Si
las pistas listas acaban en más de un formato (MP3 conservados, «Igual que el original» sobre
una mezcla), el botón dice al pasar el ratón cuáles escribe tras su etiqueta, «Convertir · AIFF ·
MP3» (`batchFormats`). Con una selección el botón dice «Actualizar» solo
cuando el lote reescribe etiquetas sin tocar el audio, y lo calcula pista a pista con las
mismas reglas que la conversión (`batchWritesTagsOnly`, `lib/batch.ts`): el formato en que
acaba de verdad cada fichero, adónde va de verdad y si se escribe donde está. Eso incluye que
el formato de Ajustes no es un formato elegido a mano: con «Conservar los MP3 y M4A» los MP3 se
quedan como están, y las pistas abiertas desde una playlist de Apple Music o de un programa de DJ
conservan su formato (desde v1.45.0 también las de los programas, ver «Una pista de una biblioteca
se abre en su formato»), hasta que se elige un formato en el menú. Sin pistas listas el botón lleva la misma
cara bloqueada que una pista con campos obligatorios vacíos y pulsarlo lleva al primer campo
que falta. Solo en la pestaña de ficheros, la última opción del menú, separada, enciende y
apaga «Vaciar la lista al terminar un lote» (`process-clear-after`): es el mismo ajuste de
Ajustes › Destino, se guarda al pulsarlo y se ve marcada mientras está encendida. Con destino
«Editar el original» o Apple Music el fichero se etiqueta en su sitio; con «Junto al original»
siempre hay copia; con la carpeta de salida depende de si alguna biblioteca tiene el fichero, y
el pie se lo pregunta al proceso principal (hasta 200 ficheros sueltos; por encima cuentan como
copia). El destino que muestra el pie, si no se ha elegido uno a mano, es el de Ajustes y no el
de la pista abierta. La cuenta deja fuera las pistas que el lote va a saltar. El resumen al
terminar dice «N actualizadas» cuando todo lo escrito fueron etiquetas (`header.batchUpdated`).
Con una sola pista el botón dice solo el verbo y el desplegable el formato elegido, con el menú
de formato y destino; la fila «Sin cambios» lleva el mismo desplegable con el formato. Si se
edita una selección ya convertida, el pie deja la línea de hechas y vuelve a ofrecer el botón
(`selectionStatus.ts`).
Para convertir toda la lista quedan ⌘A y el botón, ⌘⇧⏎ y «Convertir todas» en la paleta o en el
menú (`process-all`, `commands.ts:948`), que siguen arrancando y cancelando el lote como antes.
Mientras corre un lote, el botón del pie dice «Convirtiendo… x/y» y se va llenando a medida que
acaban las pistas (desde v1.42.0; antes era una línea de texto encima). Al pasar el puntero dice
«Cancelar», que para el lote entero sea cual sea la pista seleccionada (`BatchRun.tsx:6`,
`ConvertFooter.tsx:463`). La fila que se está convirtiendo enseña su progreso como su onda
llenándose, sin texto (v1.42.0, `TrackList.tsx`, `WaveBars.tsx`).
Sin pista abierta, o con la revisión de metadatos delante, ese mismo pie aparece al fondo del
panel derecho mientras dure el lote (`App.tsx:4363`).

**Vaciar la lista al terminar un lote** (v1.38.0). Con el ajuste «Vaciar la lista al terminar un
lote» (Ajustes › Destino, apagado de fábrica, `clearListAfterConvert`), al acabar un lote las
pistas convertidas salen de la lista con el aviso «N pistas quitadas de la lista» y su
«Deshacer». Solo salen las que no tienen nada pendiente (`leavesListAfterBatch`, `lib/batch.ts`):
se quedan las que fallan o se saltan, las que la comprobación tras convertir da por no
cuadradas o deja esperando a un programa de DJ, las que Apple Music rechazó y las editadas
mientras corría el lote. Si alguna comprobación sigue en marcha, la lista espera a que acabe.
Solo actúa en lotes y solo en la pestaña de ficheros, nunca en una pestaña de biblioteca;
convertir una pista suelta con su botón no la quita (`onBatchConverted`, `useTrackProcessing.ts`). Probado en la app el 17
de noviembre de 2026 con destino «Junto al original» y con Apple Music.

**Lo que se añade queda seleccionado** (v1.38.0). Los archivos que se sueltan, se eligen con el
selector o llegan con «Abrir con» pasan a ser la selección, de modo que un álbum recién soltado
se edita en lote sin seleccionarlo a mano. La selección no cambia si el cursor está en un
campo, si hay un filtro o una búsqueda activos, o si se seleccionó otra cosa mientras la
carpeta se estaba leyendo (`addToWorkingList`, `App.tsx`).

Desde v1.28.0, en las pestañas de rekordbox, Traktor, Engine DJ y Serato solo se convierten
las filas seleccionadas, y sin selección no hay nada que convertir (`convertTracks`,
`App.tsx:2298`). Con varias seleccionadas, ⌘⏎ convierte la selección en vez de la pista abierta
(`process-current`, `commands.ts:896`). Una sola regla (`convertGate`, `lib/batch.ts:92`) decide
qué entra y qué se queda fuera, y el botón y el aviso del pie lo cuentan igual
(`leftOutNote`, `:117`): las pistas a las que les faltan campos obligatorios y una selección
que mezcla sustituir una copia de la biblioteca con añadir, que se retiene entera
(`editor.mixedReplaceSelection`). Las pistas de Serato se convierten como las de cualquier otro
programa. «Convertir» desde el menú de hechas (hasta v1.45.x «Convertir de
nuevo») vuelve a tomar las ya convertidas (`again`).

### Dos salidas con el mismo nombre no se pisan

Si dos pistas del mismo lote van a acabar en la misma ruta, la segunda se aparta
con un nombre libre aunque el usuario haya elegido sobrescribir: la ruta ya la
reservó otra tarea de la tanda y su renombrado caería encima del primero
(`processTrack.ts:247-262`). El diálogo de conflicto distingue ese caso del de un
fichero que ya existe en disco.

### Actualizar en su sitio conserva el nombre

Un fichero que se reescribe en su propia carpeta con el mismo nombre lo conserva tal cual,
aunque lleve `? : * " < > |` o espacios dobles (`sanitizeOutputName`, `shared/outputName.ts`,
v1.14.0). Desde v1.52.0 «Nombres de archivo sin acentos» y «Formato del nombre» se aplican también
en su sitio, a una pista que usa un programa incluida, pero el fichero solo se renombra si todos
los programas que lo usan pueden seguir el nombre nuevo. Si Serato cuando no puede seguirlo, un programa con la sincronización apagada o uno abierto lo retienen, o una
biblioteca no se puede leer, se escriben las etiquetas sobre el mismo fichero con el nombre que
tiene, para no dejar dos ficheros en la carpeta (`libraryTrackName`, `processTrack.ts:724`); el
aviso dice qué programa conservó el nombre. Antes «Where's Your Head At?.mp3» salía
como «Where's Your Head At-.mp3», el original iba a las copias y rekordbox o Traktor sin
sincronizar perdían la pista. En la carpeta de salida, que puede estar en otro disco, se
siguen aplicando las reglas de nombre.

### Dos botones: pista suelta o pista de una biblioteca

Desde v1.46.0 lo que hace el botón depende de si un programa usa el fichero
(`planDestination`, `processTrack.ts:590-733`).

**Una pista que usa un programa no tiene destino en su formato.** Si la lista rekordbox, Traktor,
Engine DJ, Serato, VirtualDJ o Apple Music, el menú del botón ofrece formatos y, mientras el
formato elegido sea el suyo, ningún destino (`planDestination`, `processTrack.ts:592`; `offeredDestinations`,
`Editor.tsx`). En su formato, «Actualizar» la reescribe donde está y conserva su nombre; solo un nombre escrito a mano
la renombra, en su carpeta (`requestedName`, `processTrack.ts:708`). Desde v1.52.0 los ajustes de profundidad y
frecuencia se aplican también a ella, como a cualquier fichero: lo que se elige en Ajustes se
cumple en todos los caminos, aunque el programa tenga que volver a analizar la pista. El audio
solo se recodifica si la profundidad o la frecuencia cambian de verdad; si no, se conservan las
muestras (`94eaf1daa`, `ffmpeg.ts`; tests `convertKeepAudio.test.ts`). Hasta v1.51.x los dos
ajustes no la tocaban. Normalizar, quitar clics o recortar no se aplican en un «Actualizar» sobre
la copia de la biblioteca, porque cambian el sonido (`abcc4ea4c`). En otro formato, «Convertir» escribe el fichero nuevo en la carpeta del que
sustituye y con su nombre, también a ALAC, y los programas lo siguen con sus playlists y sus cues;
el fichero anterior se retira a la Papelera de su disco o a Copias solo cuando ninguna biblioteca
lo usa (`retireSuperseded`, `retireSuperseded.ts:26`). Si un programa no puede seguirlo (su
sincronización apagada, o rekordbox abierto con el repunte en cola), el anterior se queda y
«Limpiar el archivo anterior» lo ofrece después (`d2d342cc7`; tests
`processTrack.test.ts:1517`, `:1530`; escenario `scenarios/twoButtons.test.tsx`). Una conversión
que el trabajo manda a Apple Music cae donde Music la archiva, como antes, y sustituye su entrada.
Hasta v1.45.x una conversión de una pista de biblioteca iba a la carpeta de salida y Traktor se
quedaba en el fichero viejo.

**Convertir una pista de biblioteca a otro formato la copia, salvo que se elija sustituirla** (v1.55.1).
Desde v1.46.0 el «Convertir» de arriba retiraba el fichero que la biblioteca usaba, y el DJ que
pulsaba «Convertir» para sacar un MP3 que enviar perdía el AIFF de su colección. Ahora, con otro
formato, el menú del botón de una pista de biblioteca ofrece tres destinos, por este orden «Junto
al original», «Carpeta de salida» y «Sustituir en la biblioteca» (`LIBRARY_DESTINATIONS`,
`destination.ts:34`; textos `settings.destinations.beside`, `settings.destinations.folder`,
`editor.menuReplaceInLibrary`). Antes de que se elija ninguno, el menú trae marcado «Junto al
original», aunque Ajustes mande los ficheros sueltos a otro sitio o a Apple Music (`seedDestination`,
`Editor.tsx`).
- **«Junto al original» y «Carpeta de salida»** escriben un fichero nuevo como lo haría una pista
  suelta con ese destino, y dejan intactos el fichero de origen, sus filas en los programas y su
  entrada de Music (`copyOutOfLibrary`, `shared/types.ts:955-959`; `copyOutOfLibrary`, `destination.ts:105`).
  El botón sigue diciendo «Convertir». La copia nunca va a Apple Music, nunca sobrescribe el origen,
  nunca se da de alta en Engine DJ, no arrastra las playlists preparadas en la fila ni lo que
  sustituía, y ningún programa la sigue: no se anota repunte ni parche para rekordbox, Traktor ni
  los demás (`planDestination`, `runProcessTrack`, `processTrack.ts:577-680`, `:1290-1305`;
  `convertAudio`, `ffmpeg.ts:3719-3757`). Tampoco pide cerrar ningún programa ni muestra el aviso
  de las estrellas de Serato, porque no escribe nada que un programa lea (`askToCloseReached`,
  `useTrackProcessing.ts`), y no lleva el aviso de pasar a MP3 un master sin pérdida con «Qué se
  guarda» en «Nunca», porque el master se queda. Su origen no se retira nunca, ni con «Retirar el
  archivo de origen».
- **«Sustituir en la biblioteca»** es lo que hacía «Convertir» hasta v1.55.0: el fichero nuevo
  ocupa el sitio del viejo, los programas lo siguen y el viejo se retira como se ha descrito. El
  botón dice «Sustituir» (`editor.replaceAction`; con una selección, «Sustituir N de M
  seleccionadas», `header.replaceSomeSelected`) y la fila del menú avisa en color de aviso de qué
  se pierde con «Elimina el AIFF», con el formato del fichero que quita, o «Elimina los archivos AIFF
  y WAV» si una selección tiene varios (`editor.menuReplaceNote`, `editor.menuReplaceNoteSeveral`;
  `replaceNote`, `exportLabel.ts`). Solo existe en el menú de una pista de biblioteca: una pista
  suelta o una selección con alguna suelta no la ofrecen, y un «Sustituir en la biblioteca»
  recordado de otra pista no se arrastra a ella (`offersDestination`, `destination.ts:38`).
  Conserva la pregunta antes de pasar a MP3 un original sin pérdida con «Qué se guarda» en
  «Nunca».
- **Una selección** de pistas de biblioteca tiene el mismo menú, con destinos si alguna se
  convierte a otro formato, y las pistas que se quedan en su formato se actualizan donde están como
  siempre. Sin ninguna elegida a mano la tanda va «Junto al original»; una «Carpeta de salida» o
  «Sustituir en la biblioteca» elegidas a mano valen para toda ella (`runDestination`, `batch.ts:230`).
  Con una sola pista suelta en la selección, el menú es el de las sueltas y «Sustituir en la
  biblioteca» deja de existir: sin otra elección, la tanda lee Ajustes.
- **«Convertir todas»** de la paleta o del menú, sobre toda la lista, trata las filas de
  biblioteca como si «Sustituir en la biblioteca» no se hubiera elegido, y las copia junto a sus
  originales (`commands.ts:1038-1062`). Si lo que va a convertir es solo la pista abierta, vale lo
  que muestra su botón. Mientras el cuerpo del editor actúa sobre la copia de otro programa
  (§11, «Actualizar o sustituir la copia») el menú esconde estos destinos, y esa conversión sigue
  siendo la sustitución de siempre.
- **Reintentar** una conversión que falló repite el trabajo con el destino con que corrió, de
  modo que un «Sustituir en la biblioteca» fallido no se reintenta como copia ni al revés; sin
  pista previa, una pista de biblioteca se reintenta «Junto al original» y nunca retira su master
  (`ranDestinations`, `useTrackProcessing.ts`). La fila olvida su último destino al salir de la
  lista.
- **Una playlist de Apple Music** convertida a otro formato sin haber elegido destino se copia junto
  a los originales y no toca Music, como cualquier otra pista de biblioteca (test
  `scenarios/musicPlaylistSet.test.tsx`, `c773a6672`).

**Surco lo sabe aunque la fila llegue suelta.** Una pista abierta desde la pestaña de un programa
ya viene marcada. Para una fila de Tracks (un fichero soltado desde el Finder) el proceso principal
lee las bibliotecas en disco, sin abrir un Music cerrado (`librariesHolding`,
`libraryFlushes.ts:465`; `libraryHoldsFile`, `main/index.ts:560`), y la fila pasa a llevar el
botón de biblioteca; la pregunta se repite al volver a la ventana solo si alguna biblioteca cambió
(`librariesStamp`, `libraryFlushes.ts:328`). Antes de que un fichero suelto salga de su carpeta, main vuelve a mirarlo él
mismo (`libraryHoldOf`, `processTrack.ts:795`): para una copia en su formato, una biblioteca que no
se puede leer cuenta como que lo usa; para un cambio de formato solo cuenta un programa de DJ que
lo lista, también cuando la conversión va a Apple Music, porque el programa pasaría a apuntar al
fichero de Music, una sustitución que nadie eligió. En ese caso la pista se convierte como la copia
que enseñaba el menú de una suelta, en la carpeta de salida o junto al original según su
destino, y ni se mueve ningún programa ni se da de alta en Music ni en Engine DJ; la fila pasa a ser
de biblioteca desde ese momento (`copies`, `libraryHeld`, `processTrack.ts:795-842`, `:2123`). Para la
copia en su formato, la fila lleva una marca cuyo texto dice «Actualizada en su sitio porque una
biblioteca usa el archivo» (`trackList.keptInPlace`, `TrackList.tsx:1204`). Hasta v1.55.0 un cambio
de formato dejaba la marca «Convertida en su carpeta porque una biblioteca usa el archivo» y
reemplazaba el fichero.

**«Actualizar» en su sitio sobre una fila suelta que lista un programa de DJ** (v1.49.0 a v1.51.x)
conservaba la profundidad y la frecuencia del origen. Desde v1.52.0 toma los ajustes como
cualquier otra pista (`b0535c259`).

**Un archivo que no usa ningún programa va al destino elegido**, también si no cambia de formato.
Con «Carpeta de salida» se copia allí con el patrón de nombre entero, carpetas incluidas, y el
fichero soltado se queda como estaba; exportarlo otra vez escribe sobre su propia copia sin
preguntar (`copiesToFolder`, `processTrack.ts:672`; `editsInPlace`, `shared/format.ts:52`; tests
`processTrack.test.ts:1310`). Un fichero que ya está dentro de la carpeta de salida se edita donde
está, también si se llega a ella por otro nombre (un enlace simbólico, otro punto de montaje)
(`inOutputFolderOnDisk`, `processTrack.ts:833`; test `processTrack.test.ts:1346`). Con «Junto al
original» o «Editar el original» todo sigue como antes. Historia: del 5/11 al 20/11 una pista suelta
ya iba a la carpeta de salida (`b58bbeb76`); v1.41.0 lo retiró (`badee93e5`) porque quien
retaggeaba sus FLAC de rekordbox en su carpeta se encontraba una segunda copia. Desde v1.46.0 esa
pista es de biblioteca y se actualiza en su sitio, así que la copia vuelve solo para los sueltos.

**«Retirar el archivo de origen»** (v1.53.0). En Ajustes › Destino, debajo de la carpeta de
salida, una casilla apagada de serie hace que Surco quite el fichero suelto cuando su copia en la
carpeta de salida ya está escrita y comprobada (`removeSourceAfterOutput`, `main/settings.ts:77`;
`settings-remove-source`, `DestinationTab.tsx:217-232`). Solo actúa con «Carpeta de salida» como
destino en Ajustes, donde la casilla está activa; no vale para un destino elegido en el editor
para un solo trabajo, ni para un FLAC que Music rechaza, ni para un fichero que ya está en la
carpeta de salida, y nunca para una pista de una biblioteca, tampoco la de una fila marcada como
tal que convierte como suelta (`.ogg`, `.opus`), ni para la copia que se saca de una pista de
biblioteca con «Carpeta de salida» (`retiresSource`, `processTrack.ts:691-699`).
Tras escribir, el origen se queda si la copia no pasó la comprobación, si puede ser el mismo
fichero o estar ya en la carpeta de salida por otro montaje, si una biblioteca no se pudo leer o
lo lista, o si Apple Music lo reproduce o no contesta; un Music cerrado se pregunta como en el
retiro en su sitio (`processTrack.ts:1878-1993`). El original va a Copias con el motivo «llevado a
la carpeta de salida» sin echar otras copias, o a la Papelera si en Copias no cabe; con «Qué se
guarda» en «Nunca» se borra del todo tras la comprobación, y Ajustes lo dice siempre debajo de la
casilla (`removeRenamedOriginal`, `inplace.ts:147-173`; `removeSourceAfterOutputNeverHint`). La
fila pasa a apuntar al fichero de salida y solo dice que el origen se retiró cuando ya no está en
su carpeta (`503d4f644`, `ba654332f`). Lo respaldan tests y celdas de la matriz de escenarios
(`dc889baa5`).

**Pasar a MP3 un original sin pérdida de la biblioteca pregunta antes** cuando «Qué se guarda» está
en «Nunca», porque nada guardaría el master. Desde v1.55.1 solo cuando se elige «Sustituir en la
biblioteca»: una copia junto al original o en la carpeta de salida deja el master donde estaba. Main rechaza el trabajo sin ese sí
(`lossyReplaceUnconfirmed`, `processTrack.ts:626`; `replaceWithMp3Confirm`,
`useConfirmFlows.ts:576`), se haya elegido el MP3 a mano o venga de Ajustes, y el diálogo nombra
la calidad de MP3 que fija Ajustes.

### Una pista de una biblioteca se abre en su formato

Desde v1.45.0, una pista que lista Apple Music o un programa de DJ (rekordbox, Traktor, Engine DJ,
Serato o VirtualDJ) toma por defecto su propio formato, no el de Ajustes: se abre para arreglar sus
etiquetas, no para convertirla, y con el AIFF de fábrica un WAV que el programa ya tenía indexado se
habría reescrito sin pedirlo (`keepsOwnFormat`, `shared/trackOrigin.ts:15-17`; `fromLibrary`,
`resolveJobFormat`, `shared/format.ts:84-89`). Hasta v1.44.x solo lo hacían las de Apple Music.
Vale para el botón de una pista, para el lote (`lib/batch.ts`) y para la conversión. Un formato elegido
a mano en el menú manda sobre esta regla, y un archivo suelto de la lista Tracks sigue tomando el de
Ajustes (tests `Editor.test.tsx`, «opens a WAV from rekordbox in WAV, not in the Settings format», y
`batch.test.ts`, «keeps a DJ library track in its own format under the Settings default»).

### ALAC solo sobrescribe un `.m4a`

Un `.m4a` con destino ALAC se edita en su sitio, como un MP3 a MP3: es su propio
contenedor, y si lleva AAC se queda en AAC (ver «Copia sin recodificar»). Lo que
ALAC nunca hace es sustituir un fichero suelto de otro formato, ni siquiera en modo
sobrescribir: renderiza un `.m4a` nuevo en la carpeta de salida y el original se
conserva (`editsInPlace`, `shared/format.ts:52-61`; tests `inplace.test.ts:58`, `:95`). Desde
v1.46.0 una pista de una biblioteca es la excepción: a ALAC se convierte en su propia carpeta y
el fichero anterior se retira, como con cualquier otro formato (`829b669a9`). Desde v1.55.1 eso
es «Sustituir en la biblioteca»; con «Junto al original» o «Carpeta de salida» el `.m4a` nuevo se
escribe como copia y el original se queda.

**«Mantener MP3 y M4A como están»** (Ajustes → Formato) cubre los dos formatos con
pérdida: con el ajuste activo, un MP3 sigue en MP3 y un `.m4a` en `.m4a` aunque el
destino por defecto sea sin pérdida, y solo se actualizan sus etiquetas
(`shared/format.ts:82-83`; test `format.test.ts:113`). Viene activado en las instalaciones nuevas
(`settings.ts:52`); quien ya tenía ajustes guardados conserva su valor.

---

## 2. Calidad de conversión

| Ajuste | Opciones | Por defecto |
|---|---|---|
| Bitrate MP3 | 320/256/192/160/128 CBR, V0, V2 | 320 |
| Profundidad | origen / 16 / 24 / corregido | **corregido** |
| Frecuencia | origen / 44100 / 48000 / corregido | origen |
| Compresión FLAC | 0 / 5 / 8 | 5 |

Todo por defecto a máxima fidelidad (`settings.ts:94-100`): la frecuencia y la
profundidad del origen, salvo un relleno 16-en-24 probado, que «Corregido» guarda
como 16 bits. Quien tenía guardado «origen» se migra una vez a «corregido»
(`migrateBitDepth`, `settings.ts:496-498`), porque «origen» hacía antes lo que hoy
hace «corregido». Hasta v1.40.0 esa migración se repetía en cada lectura y devolvía a
«corregido» a quien elegía «Igual que el origen»; desde v1.41.0 la migración y cualquier
elección posterior dejan la marca `bitDepthMigrated` y «Igual que el origen» se queda
(`settings.ts:476-481`, `:594`).

**El ensanchamiento silencioso 16→24.** Sin fijar `-sample_fmt`, los encoders
FLAC/ALAC eligen su formato más ancho en cuanto el decode o un filtro les entrega
float: un rip 44.1/16 salía a 24 bits. Surco fija la profundidad resuelta
(`ffmpeg.ts:759-762`, test de bytes `convertDepth.test.ts:81-102`).

**32 bits bajo «Corregido» → 24** (v1.19.0). Con «Corregido», el valor por defecto, un
origen de 32 bits, float o entero, sale a 24 bits enteros sin dither, lo más ancho que
cargan los CDJ-3000, CDJ-3000X y XDJ-AZ en WAV y AIFF (`capped`, `ffmpeg.ts:1197`). Solo
«Igual que el origen» conserva los 32 bits.

**Float genuino vs float de decodificación.** Con «Igual que el origen», un WAV f32 de
grabadora conserva su precisión; un MP3 decodificado también entrega float, pero eso es un artefacto
del decode, no precisión del origen, así que mapea a 24 bits enteros — el más
ancho que reproduce el equipo de DJ real (los CDJ rechazan WAV de 32 bits float)
(`ffmpeg.ts:582-595`).

**Un origen de 20 bits sale a 24** (v1.46.0). Un FLAC o ALAC de 20 bits escrito en WAV o AIFF
va a 24 bits enteros, que guardan sus 20 bits exactos (`pcmCodec`, `ffmpeg.ts:1035`; test
`ffmpeg.test.ts:544`). Antes se truncaba a 16 sin dither y la autocomprobación fallaba en cada
conversión.

**Dither TPDF** solo cuando el resultado baja a 16 bits desde una cadena más
ancha (`ffmpeg.ts:816-819`). Un 16→16 sin filtros pasa tal cual: el dither solo
añadiría ruido.

**«Corregido» escribe la anchura real; «origen» conserva el contenedor.** Si la
sonda de bits (§4.7) da un 24 bits por relleno de 16, la profundidad «corregido»
escribe 16 bits de verdad, y sin dither propio (`ffmpeg.ts:1064-1077`). «Igual que
el origen» mantiene los 24 bits declarados, relleno incluido: promete la
profundidad exacta del fichero. Un pipeline float, una normalización o un
resample siguen ganándose su dither.

**Frecuencia «corregido»: una política por fichero, no un valor fijo.** Solo las
pistas que Surco mide como upsampleadas desde 44.1 kHz (mismo detector que el
veredicto, §4.3) se reescriben a 44.1; hi-res confirmado, no verificable y 44.1
nativo salen intactos. Se resuelve una sola vez por conversión
(`ffmpeg.ts:1818-1830`) con una sonda ligera (`measureResolution`,
`ffmpeg.ts:2568`), y una línea del análisis de calidad («Al convertir, 96 kHz → 44,1 kHz,
la frecuencia real del audio») avisa en la propia pista antes de tocar nada. Solo aplica a recodificaciones, como la
profundidad.

**El remuestreo no apaga los agudos.** Normalizar pasa por 192 kHz y vuelve, y una
frecuencia fijada convierte una vez. El `aresample` por defecto de ffmpeg (32
coeficientes, corte al 97 % de Nyquist) quitaba 1,8 dB a 20 kHz y 3,5 a 20,5 en
cada fichero normalizado; todo remuestreo va ahora por `resampleTo`, con 128
coeficientes y corte al 99,5 %, plano hasta 21 kHz (`normalize.ts:112-123`,
`ffmpeg.ts:1876`).

**Sin sellos del muxer:** `-fflags +bitexact` evita que cada muxer estampe su
anuncio (ENCODER en FLAC, TSSE en MP3, ISFT en RIFF) que el usuario lee como
basura que nunca escribió. La cabecera LAME de gapless sobrevive
(`ffmpeg.ts:719-723`).

---

### El fichero convertido se verifica antes de publicarse

Ni la cabecera del contenedor ni un error de decodificación delatan un fichero
cortado a medias: un MP3 truncado declara la misma duración que el entero, porque
la cifra sale de la cabecera Xing, y pasa `-xerror`. Lo que sí lo delata es
comparar lo que la cabecera promete contra lo que el decodificado entrega
(`ffmpeg.ts:1141`, llamado en `:1702`).

Corre en las dos ramas y **después** de las pasadas de TagLib que reescriben el
fichero entero: antes solo miraba la rama de recodificación, y encima antes de
esas pasadas, así que una copia por stream nunca se verificaba y una pasada de
tags muerta a medias se renombraba sobre el destino como conversión terminada.

Medido: la deriva normal va del 0,25 % al 0,75 % en seis códecs y una truncación
da 76 %. Cuesta de 0,06 s (flac) a 0,15 s (mp3) en una pista de seis minutos.

---

## 3. Normalización de volumen

Tres modos: ninguno (por defecto), loudness (EBU R128) y pico.

**Loudness:** dos pasadas, ganancia lineal constante — la dinámica queda intacta,
no «bombea» (`normalize.ts:111-140`).

**La medición es la misma que la de la sección de loudness del editor.** La
primera pasada mide con `ebur128`, no con la pasada de medida de `loudnorm`: las
mismas cuatro cifras (integrado, true peak, rango, umbral) a una cuarta parte del
coste, 1,3 s frente a 5,9 en un FLAC de 6:23, con la salida normalizada a 0,1 LU
del objetivo por cualquiera de las dos vías (`normalize.ts:41-57`). Sin prefiltro
la lectura comparte entrada de caché con el editor (`ffmpeg.ts:1178-1194`,
`analysisCache.ts:154`): quien mide primero se la deja a la otra parte, así que
normalizar un lote deja medida la sección de cada pista, y abrir una pista ya
medida no vuelve a medirla. Un prefiltro (declick, centrado de DC) cambia el
audio medido y guarda su propia clave.

Tres problemas resueltos que no son evidentes:

1. `loudnorm` sobremuestrea a 192 kHz para limitar true-peak y emite su salida a
   ese rate. Sin corregirlo, cada fichero normalizado saldría a 192 kHz
   (`normalize.ts:113-115`).
2. `linear=true` se cae en silencio a modo dinámico si el LRA medido supera el
   objetivo, y además falla el objetivo integrado (verificado: una petición de
   −14 sobre material de 14 LU salía a −11) (`normalize.ts:121-128`).
3. Objetivos fuera de rango rompían toda la conversión — un usuario escribió el
   techo como +2.6 pensando en headroom. Ahora se acotan (`normalize.ts:15`).

**Limitador con oversampling 4×** cuando el objetivo es inalcanzable linealmente:
en vez de quedarse corto, aplica la ganancia completa y limita solo los picos.
`alimiter` limita picos de muestra, así que va rodeado de un oversampling a 4× —
el factor true-peak de la ITU-R BS.1770 — para cazar los picos inter-muestra
(`normalize.ts:161-174`). Desde v1.46.0 el limitador compensa su anticipación de 5 ms
(`latency=1`, `normalize.ts:191-193`; test `normalize.test.ts:268`): antes retrasaba toda la pista y los cues y la rejilla copiados del origen
quedaban unos 5 ms por delante del golpe.

**El fichero escrito se mide contra el techo, en todos los formatos.** El filtro
deja los picos bajo el techo, pero el fichero final puede pasarlo: el encoder MP3
los devuelve por encima (0,3 dB a 320 kbps y hasta 1,7 a 128 en la pista de
referencia), y el limitador, que trabaja a 4× y vuelve a la frecuencia del
fichero, reconstruye picos entre muestras de hasta 1 dB en ráfagas afiladas. En
modo loudness Surco mide el true peak del fichero ya codificado y, si pasa del
techo, lo vuelve a generar con el techo más bajo (si hay limitador) o con menos
ganancia (si solo había ganancia constante), hasta tres veces, verificando cada
pasada (`holdUnderCeiling`, `ffmpeg.ts:1622-1671`, llamado en `:1942-1962`).
Precio honesto: **la pista puede quedar unas décimas por debajo del objetivo**, y
la ayuda de la sección lo dice (clave `normalize.editorHint`). Si tras tres pasadas sigue por
encima, se registra en el log; no se promete un techo absoluto sin excepción.

**Lo que se puede prometer del limitador tiene un límite.** Por debajo de 3 dB de
overshoot solo rebaja las puntas de los transitorios más afilados y no se oye; por
encima, la pérdida de pegada es real. La frase de la sección dice cuántos dB contiene
en vez de prometer una transparencia que no puede sostener. No escribir «solo
limita los picos, transparente» a secas.

**Modo pico avanzado** (estilo Audacity): ganancia independiente por canal, que
**cambia la imagen estéreo** y por eso no es el comportamiento por defecto
(`normalize.ts:287-302`).

**Quitar el offset de DC es ortogonal al modo.** Vivía solo dentro del modo pico,
así que quien elegía loudness lo perdía en silencio — mismo fichero, misma casilla,
DC intacto en loudness y limpio en pico. Hoy es un filtro que se antepone a
cualquiera de las dos rutas (`normalize.ts:268-284`), y el umbral es el mínimo que
la `aeval` de seis decimales puede expresar, 0,0000005 (`normalize.ts:265`), no el
0,2 % de la nota de calidad, que era una decisión que este código nunca toma.

Si la medición falla, la conversión sigue sin normalizar y avisa, en vez de
fallar (`ffmpeg.ts:1195`).

### El volumen por pista, antes de convertir

La sección del editor (`NormalizeSection.tsx`) enseña qué le va a pasar a **esta** pista
antes de tocarla. Va siempre en el mismo orden y con el mismo alto, sea cual sea la
opción: onda con sus cifras, una sola frase y las opciones. La onda no se mueve al
cambiar de opción, que es lo que el DJ mira para decidir.

**Con Off, la frase ofrece el margen que tiene la pista** (`NormalizeFinding.tsx`, claves
`normalize.finding.*`). Con 1 dB o más dice «Hay margen para subir X dB sin limitador» y
la acción «Subir X dB» pone Pico a −1 con una sola ganancia para los dos canales. Con
menos, dice que no queda margen y no ofrece nada. Nunca usa el limitador ni baja una
pista. Con reparación de clics o reducción de ruido activas, o al quitar un offset de DC
real, no ofrece nada y dice que la pista se queda como está: los picos cambian antes de calcular la ganancia y aquí no se
han medido.

**El margen sale del pico de muestra**, el que usa la conversión, y no del true peak
(`conversionLevels`, `lib/quality.ts`; `hooks/useConversionLevels.ts`). En estéreo es el
máximo de los dos canales del escaneo y en mono el de la onda. Con un recorte cuenta solo
lo que se conserva. Si no hay lectura exacta (surround, escaneo fallido o un canal en
0 dBFS) usa el true peak, que anuncia de menos y nunca de más. El dBTP previsto puede
quedar por encima de −1, porque es el true peak más esa ganancia.

**Con una opción elegida, la frase dice lo que hará** (`Outcome`, claves `normalize.outcome.*`): se
queda como está, ganancia constante, cada canal por separado o limitador. Cuando el
limitador actúa dice **cuántos dB de picos** contiene, y si redondea a cero, que apenas
los roza. La onda marca en rojo esas puntas y la cifra de Pico lleva un punto rojo, que las
quita o las pone.

**Los controles de la onda van en la cinta del título**, junto a ampliar: separar canales y
zoom antes de convertir, y las dos vistas después. En la superpuesta, el fundido ocupa el
sitio de la frase.

**A toda la ventana** (`MaximizedSection.tsx`), Volumen, Vinilo, Recorte y Calidad se ordenan como el
editor de cues: la pista, lo encontrado, la onda o el espectro con todo el alto que sobra y los
controles al pie. Las tres con onda llevan encima una tira con la canción entera. Arrastrarla mueve
la onda con zoom, y en Recorte mueve el carril más cercano (`WaveOverview.tsx`). Con varias pistas
seleccionadas no hay onda y la sección no cambia.

La predicción es un espejo deliberado del cálculo real del proceso principal, con los
mismos clamps y la misma prueba de alcanzabilidad (`predictNormalized`, `lib/quality.ts`).
No prevé la corrección del techo del párrafo anterior, que depende del fichero codificado;
por eso la ayuda de la sección avisa de que puede quedar por debajo. Con el limitador
activo, la previsión deja de estimar rango, dinámica y balance: el limitador retiene los
pasajes fuertes y ninguna cifra única describe el cambio.

**Una sola fila de opciones.** La opción elegida dice también si se iguala por sonoridad o
por pico, y debajo van solo sus cifras y las casillas. Para un pico propio se pulsa Pico −1 y
se cambia la cifra, o Personalizado encima de Pico −1. Personalizado recupera las cifras puestas a mano, en esta
pista o guardadas de otra (`NormalizePicker.tsx`). En Ajustes se
sigue eligiendo aparte (`NormalizeControls.tsx`).

**Una opción de un clic es solo para esa pista.** Pico −1, Streaming, Club y la sugerencia
no tocan los valores guardados en Ajustes. Lo que se ajusta a mano (una cifra o una
casilla) sí se guarda, y solo ese valor (`onNormalizeChange`, `hooks/useEditorPicks.ts`).

**El lote convierte cada pista con su propio dial.** La normalización y el
declick que el editor deja puestos fila a fila llegan a la conversión de esa
pista, no aplanados al valor del lote (`lib/reapply.ts`). El aviso de recodificar
un MP3 con pérdidas resuelve por el mismo par, para que la conversión y la
predicción que la anuncia no puedan divergir. Ese dial por pista (volumen y
reparación de clics) se guarda con la sesión y sobrevive a cerrar y reabrir la
app (`main/session.ts`, `lib/sessionEdits.ts`).

**Explicaciones en línea** (`showEditorHints`, activado por defecto):
`shared/types.ts:389`, `main/settings.ts:187`. Se apagan desde Ajustes → Editor
(`EditorTab.tsx:305`). En la sección de volumen esconde solo la frase; las cifras y la
sugerencia se quedan. Desde v1.42.0 apagarlo esconde también las explicaciones de
Ajustes; se quedan las líneas que dicen qué le falta a un control.

---

## 4. Análisis de calidad

Tres detectores independientes que se combinan (`buildSpectrum`, `ffmpeg.ts:3033-3094`).

El barrido de la biblioteca sigue con Surco detrás de otras ventanas. Mientras Surco no está
delante y hay un programa de DJ abierto, que se consulta cada 10 s (`anyDjProgramRunning`,
`main/djProcesses.ts`), ya no se para: de sus tres trabajadores solo sigue uno, y la barra
lo dice con un caracol (`worker(lead)`, `hooks/useQualityAnalysis.ts:325`; v1.27.0). En
v1.26.0 se pausaba entero, y antes se pausaba siempre que Surco perdía el foco.

**Dos fases** (v1.27.0). Primero cada pista recibe su veredicto (espectro, onda y escaneo de
canales), y después se miden sonoridad, clics, BPM, tonalidad y propiedades, con su propio
contador (`stage: 'quality' | 'details'`, `hooks/useQualityAnalysis.ts:31`). El trabajo de
fondo decodifica a un hilo (`-threads 1` en el carril bajo, `main/ffmpeg.ts:152`;
`main/analysisLane.ts`) y la onda y el escaneo comparten una sola decodificación. Medido en
terminal, el FLAC gasta un 15 % menos de CPU y la sonoridad de un MP3 pasa de 5,7 a 1,6 s.

### 4.1 Transcodificación (fake lossless)

Mide bandas de 1 kHz de 9 a 22 kHz y busca una caída de la que el espectro
**nunca se recupera** (`cutoff.ts:29-58`). Todas las bandas se miden **por FFT**,
no con un banco de filtros (`fftBands.ts:1-15`).

**El FFT no recorre la pista entera:** doce ventanas de 3 s repartidas por el
cuerpo (`PROBE_SECONDS`, `fftBands.ts:12-39`). Eran de 0,75 s, que bastan para un
muro de códec porque está en todas las tramas, pero dos lecturas que van sobre las
mismas bandas no lo están: el contenido por encima de 22,05 kHz que decide el
hi-res llega a ráfagas (en un máster de 48 kHz real la banda de 23,5 kHz oscilaba
60 dB a lo largo de la pista) y las subidas de pocos dB que cuenta la sierra son del
tamaño del propio ruido de muestreo. Dónde cayera la rejilla decidía el veredicto:
deslizarla menos de un segundo movía la lectura del muro de 3,7 a 17,5 dB a través
de su umbral de 12, y un rip de CD alternaba limpio y «reprocesado» cada 0,2 s de
cola recortada. Con 36 s de audio la lectura se asienta en ~1 dB; ventanas de 6 s
o 96 cortas no compran nada más.

**Las ventanas se colocan por duración, y un fichero sin duración en la cabecera
se mide decodificando.** Un FLAC codificado a una tubería (rippers de streaming,
algunos servicios de descarga) no lleva el recuento de muestras, y sin duración
las doce ventanas caían todas sobre los tres primeros segundos de la intro: la
misma pista daba 20 kHz limpia con cabecera y 16 kHz «reprocesado» sin ella, y
los originales de un usuario leían 10-13 kHz mientras las copias recodificadas
por Surco, ya con cabecera, leían 22. Decodificar el fichero entero es el precio
de una longitud honesta, y solo lo pagan los que la cabecera no puede decir
(`ffmpeg.ts:310-326`).

| Umbral | Valor | Calibración |
|---|---|---|
| Caída de rodilla | 7 dB en un paso (`cutoff.ts:49`) | El viejo 6 dB venía de lecturas bandpass, que achatan la rodilla: el mismo encode lee 6.7 dB por bandpass y 33.6 por FFT |
| Rodilla por encima de 20 kHz | 12 dB (`cutoff.ts:57-58`) | Un taper natural se empina contra Nyquist, y ahí es donde las dos poblaciones se solapan |
| Acantilado de banda fina | **28 dB** dentro de un kilohercio (`cutoff.ts:80`, `shared/spectrum.ts:1`) | 35,7 dB en el más flojo de 40 encodes reales, contra 19,5 en el máster limpio más empinado |
| Recuperación | 2 dB (`cutoff.ts:62`) | Un lowpass de códec nunca rebota; un notch resonante sí |

**Margen contra el temblor de la medida.** Recortar menos de dos segundos de una
pista desliza todas las ventanas y el mismo audio lee algo distinto. Medido sobre
los 283 ficheros que marcó una biblioteca lossless de 6000, cada uno leído en ocho
rejillas de 0 a 2 s: 12 salían «reprocesado» o «con pérdidas» en unas y limpios en
otras. Hoy una alarma solo se levanta si la lectura que la decide supera su umbral
por más de lo que esa lectura tiembla; dentro del margen gana el veredicto que no
acusa (`cutoff.ts:103-120`): joroba 2,4 dB, rodilla gruesa 2,7, escalón fino 4,5,
diente de sierra 0,5, y 0,75 dB para la rodilla FFT de `hfShelf`
(`hfShelf.ts:124-127`). En el barrido de ~600 pistas, las alarmas que cambiaban
al recortar un segundo pasaron de 9 a 1, sin ninguna nueva en ficheros limpios.
Los umbrales de la tabla son la base; el umbral efectivo es base más margen.

**Una rodilla gruesa no basta.** Solo se cree si las bandas de 500 Hz confirman el
muro (`fineBandsShowWall`, `cutoff.ts:287-293`, usado en `:406-408` y por la rodilla de
`hfShelf`, `ffmpeg.ts:3872`). Las de 1 kHz son demasiado gruesas para
distinguir un muro de códec del siseo: promediar un agudo dithery en cubos de
1 kHz fabrica escalones de 8 a 14 dB, y tres rips de CD del mismo disco se
marcaron por eso.

**Muro poco profundo sobre un suelo plano** (v1.45.0). Las bandas de 500 Hz también confirman
el muro cuando no llega a los 28 dB pero cae sobre un suelo muerto: un escalón de 15 dB o más
en un kilohercio, con el muro a 18,5 kHz o menos, y las tres bandas de encima (1,5 kHz) planas
a 8 dB o menos (`landsOnFlatFloor`, `cutoff.ts:306-317`; constantes en `:81-84`). Lo destapó un
usuario con FLAC cortados a 16-18 kHz que bajaban 18 a 27 dB sobre un suelo plano a 1-6 dB y
salían «Buena calidad»; con la rodilla creída, el badge sale de la tabla de §4.4 como el de
cualquier otro corte de códec. Una caída de masterización puede bajar lo mismo pero sigue cayendo por
encima, y el brickwall de un máster honesto está a 19,5-20 kHz, así que los muros más altos
siguen con la regla estricta (tests en `cutoff.test.ts:943`; el muro de 19,5 kHz en `:1002`).
Solo se exige plano el kilohercio y medio de encima porque, leído un
segundo más corto, uno de esos ficheros tenía una segunda caída más arriba. Según el comentario
del código, sobre 6600 FLAC de una biblioteca la regla marcaba los mismos ficheros con 8 o 9 dB
de margen de planitud, y ninguna compra de Bandcamp o Juno escalona más de 12,9 dB sobre un
suelo así. La banda de Nyquist queda fuera, como en el escalón. El corpus lleva los cuatro FLAC
del usuario como población propia (`transcode`, `spectrumCorpus.test.ts:16`, `:19-29`).
**Las pistas ya analizadas conservan su veredicto** hasta que se vuelven a analizar: la regla no
subió el namespace de la caché del espectro (`spectrogramNamespace`, `audioIpc.ts:105`), así que
nadie reanaliza su biblioteca por esto.

Dos lecturas anteriores **sumaban todo el descenso** (45 dB, luego 38). Un barrido
de 6000 ficheros lossless reales enseñó por qué un total no puede funcionar: las
producciones digitales caen de 2 a 7 dB por banda desde 15 kHz y suman de 40 a
55 dB sin un solo paso empinado, así que 38 marcaba 161 de ellas como lossy y 45
todavía 64 (`cutoff.ts:63-79`). La banda de Nyquist se deja fuera a propósito.

**Lo importante: sin rodilla, no hay veredicto de corte.** Si no hay caída
sostenida, Surco reporta hasta dónde llega la energía y marca `hasKnee: false` —
el veredicto es bueno aunque la extensión sea de 18 kHz. El comentario del código
lo explica: *«ni la pendiente del taper ni dónde cruza un nivel dicen "corte" —
fijarse en cualquiera de los dos es lo que marcaba 320 sanos como falsos»*
(`cutoff.ts:1-8`). Verificado con dos FLAC reales que un usuario reportó mal
calificados (`cutoff.test.ts:153-184`).

Una pasada aparte de `hfShelf` caza el muro que el resto difumina: un muro de
16 kHz (un MP3 de 128–160 re-empaquetado como FLAC) se leía como un taper suave
de 5 dB y pasaba como bueno (`hfShelf.ts:101-107`). **Solo corre en ficheros
nativos a 44.1 kHz** (`analyzeShelf`, `ffmpeg.ts:2951-2956`), y su rodilla también
queda condicionada a la confirmación de banda fina y a que no haya estante plano
(`ffmpeg.ts:3056-3059`). Reporta el borde donde ACABA el contenido
(`hfShelf.ts:160`): devolver el borde inferior de la última
banda sonora leía una banda de menos, y como este pase solo corre a 44.1, la
misma canción salía «Fuente con pérdidas» en su copia 44.1 y «Good quality» en
la de 48 (dos copias gemelas reales, corregido el 2026-09-04).

Por qué se mide por FFT y no con un banco de filtros: el probe viejo leía 11,2 dB
de caída a 21 kHz sobre ruido blanco plano — su propio rolloff IIR —, erraba
2,9 kHz de media y **siempre hacia «más limpia»**, y una pista amurallada en
14 kHz la leía cortada en 20 (`fftBands.ts:1-15`). El FFT lee ruido plano plano,
±0,06 dB.

### 4.2 Altos regenerados (enhancer)

Dos firmas dan veredicto: joroba y sierra de banda fina (SBR/HE-AAC).
Las dos salen como **«Posible reprocesado»**, en ámbar: es una sospecha medida,
no una prueba (`QualitySection.tsx:45-52`).

**El estante plano ya no da veredicto.** La octava alta plana (1,3 dB de rango,
`hfShelf.ts:30`) saltaba en masters de club muy limitados y en los barridos no
confirmó ni un solo fichero reprocesado. Hoy es una observación neutra y «no
concluyente»: «Agudos planos entre 17 y 22 kHz, típico de un limitador o de una
restauración» (`qualityEvidenceShelf`, `ffmpeg.ts:3049-3050`). Solo el pase de
códec marca `processed`.

**La sierra exige tres dientes seguidos** por encima de 16,5 kHz, sumando 3 dB o
más, con cada banda a no más de 55 dB bajo el plateau de 9–11 kHz
(`ROUGHNESS_FLOOR_BELOW_PLATEAU_DB`, `cutoff.ts:179`). Un diente cuenta desde 2,25 dB
(`ROUGHNESS_RISE_MIN_DB`, `cutoff.ts:130-139`): con 1 dB, el rizado de un rip
lossless con los agudos planos de 16 a 20,5 kHz formaba dientes de 1,6 y 2,9 dB y
el veredicto cambiaba al recortar la cola; en una biblioteca lossless de 6046
ficheros, ese umbral quita ocho de las doce sierras y no acusa ninguno nuevo. El veredicto no
puede depender del nivel al que se reproduce el espectro: un remaster de 2010
llevaba los mismos dos armónicos que su reedición de 2008, y solo el remaster
salía acusado porque estar 8 dB más alto subía ambos bultos por encima del suelo
(`cutoff.ts:118-128`). Ese suelo era un −80 dBFS absoluto, y fallaba en el otro
sentido: una sierra real de cuatro dientes salía «reprocesado» en el original y
«buena calidad» en la copia normalizada por Surco, 6,3 dB más baja, porque los
valles caían bajo la línea y sin valles no hay subidas. Medido contra todos los
fixtures a la vez: los dientes del enhancer bajan hasta 26 dB bajo su plateau y el
dither de un 128k, lo único que el suelo debe excluir, empieza 83 dB abajo; 55
queda en medio con 27 dB de margen a cada lado, en la misma línea que la guarda
de hi-res (§4.3).

### 4.3 Frecuencia de muestreo (hi-res, upsample)

Compara dos bandas a 21.5 y 23.5 kHz: un máster genuino cae ~8 dB, un upsample
colapsa 15–20 (`cutoff.ts:150-158`).

**El veredicto tiene cuatro salidas, no una** (`detectResolution`,
`cutoff.ts:380-398`), porque un booleano solo sabía decir «upsampled o nada» y un
hi-res auténtico quedaba en silencio, indistinguible desde fuera de un fichero
que nadie había analizado:

| Salida | Qué significa |
|---|---|
| `native` | 44.1 kHz: no hay hueco sobre el muro de 22.05 kHz, así que no hay nada que comprobar. No es un defecto. |
| `hires` | El contenido cruza el muro: la frecuencia alta hace trabajo real. |
| `upsampled` | La energía se derrumba sobre el muro: contenido de 44.1 kHz en un envase hi-res. |
| `unknown` | Una sonda no se pudo leer, o no hay nada que leer arriba. Se dice en voz alta en vez de disfrazarlo de aprobado. |

La UI enseña las tres respuestas relevantes como un dato bajo el espectrograma, sin
badge: un upsample no es un defecto, suena igual, y solo lleva la marca ámbar
(`RESOLUTION_FACT`, `QualitySection.tsx:92-99`, `:342-350`, claves `qualityUpsampled`, `qualityHiRes`,
`qualityResolutionUnknown`). El texto dice lo medido y nada más: «Sin contenido
por encima de 22 kHz. Probablemente reescalado desde 44,1 kHz». Desde v1.41.0 la línea de
`hires` tampoco califica el fichero y dice «Hay contenido real por encima de 22 kHz. Este
archivo a 96 kHz no viene de calidad CD (44,1 kHz)», sin el «Hi-res auténtico» de antes, y
un test prohíbe en los ocho idiomas «auténtico», «genuino», «verdadero» y sus equivalentes
(`hiResWording.test.ts`). El filtro de la lista dice «Posible reescalado», no
«Reescalado», porque la lista no puede afirmar más que el editor. Un fichero
`native` sigue en silencio, porque no afirma nada que verificar. Si el pase de
corte falla, un fichero de 44.1 sigue siendo `native` y uno de más frecuencia
queda `unknown`, nunca aprobado (`ffmpeg.ts:3076-3079`).

**Guarda de suelo.** El test de muro compara las dos sondas ENTRE SÍ, lo que asume
que hay algo arriba que comparar: en un 192 kHz cuyo contenido muere a 20 kHz las
dos caen en el dither y su parecido se leía como caída suave, o sea, como hi-res
genuino. Se exige además que la sonda de arriba no esté más de 55 dB por debajo
del plateau de 9–11 kHz (`HIRES_FLOOR_BELOW_PLATEAU_DB`, `cutoff.ts:362`).
Relativa al plateau, nunca absoluta, porque el mismo máster mezclado más bajo es
el mismo disco. Medido: diez másters 96/24 reales llevan sus ultrasonidos a −16,5
a −34,8 dB bajo plateau; un hi-res falso real está a −75,5 y un upsample 44.1→48 a
−79,9. El orden importa: el muro se comprueba ANTES de la guarda, para que un
upsample de verdad se llame `upsampled` y no se ablande a `unknown`.

**Encuadre del espectro.** La imagen se dibuja hasta 24 kHz, no hasta el Nyquist
del fichero (`SPECTRUM_TOP_HZ`, `ffmpeg.ts:1690`; `spectrogramTopHz`,
`ffmpeg.ts:1696-1699`). A 192 kHz el panel dedicaba el 79% a octavas vacías y
aplastaba la música en la quinta parte de abajo. El tope es 24 kHz y no 22.05 para
que un fichero de 48 kHz no necesite remuestreo y la zona de ~22 kHz que mira el
análisis quede visible con algo de aire. Por debajo del tope manda el Nyquist, así
que 44.1 y 48 kHz se dibujan exactamente como antes. Todos los lectores del eje
(marcas de kHz, línea de corte, cruceta del ratón) leen el mismo tope
(`spectrumTopHz`, `lib/spectrumAxis.ts`). Desde v1.56.0 el panel enseña hasta 22,05 kHz de esa imagen, y hasta 24
solo si el fichero tiene alta resolución de verdad (`spectrumViewTopHz`); un análisis cacheado de antes del tope no
trae `imageTopHz` y se sigue leyendo contra Nyquist, que es como se dibujó.

**Limitación:** solo detecta el muro de 22.05 kHz. Un 48→96 kHz upsampleado **no
se detecta**.

### 4.4 Veredicto

Bandas absolutas, no relativas a Nyquist: ~20.5 kHz es lossless, ~18.5–19 la
clase 192 kbps, ~16 el clásico 128 re-empaquetado. Calificar contra Nyquist
penalizaba a los ficheros de 48 kHz por el mismo audio (`lib/quality.ts:4-11`).

**Colores del badge del editor** (`QualitySection.tsx:45-52`, `:383-392`):

| Badge | Color | Cuándo |
|---|---|---|
| Buena calidad | verde | sin corte de códec bajo ~19,5 kHz, o contenedor con pérdidas |
| Buena calidad, y al lado «Pico alto» | gris, y el pico en ámbar | lo mismo, con un true peak por encima de 0 y la sonoridad a la vista |
| Dudosa | ámbar | rodilla entre 18 y 19,5 kHz en un contenedor no lossy |
| Posible reprocesado | ámbar | joroba o sierra medidas (§4.2) |
| Mala calidad | **rojo** | rodilla por debajo de 18 kHz |
| Fuente con pérdidas | **rojo** | contenedor lossless con corte de códec (abajo) |
| Bits rellenados | neutro | relleno 16-en-24 probado (§4.7); no es un defecto |

El rojo queda para lo medido y serio. **Discrepancia pendiente:** la fila de la
lista pinta todavía «Posible reprocesado» con el octógono y la franja rojos
(`TrackList.tsx:129-153`); solo el editor y el informe PNG lo tratan como ámbar.
No escribir en la web que el reprocesado sale en ámbar «en toda la app» hasta que
la fila se alinee.

El badge «Fuente con pérdidas» (`qualityTranscode`) exige cuatro cosas a la vez:
contenedor lossless, rodilla confirmada, no procesado, y corte por debajo de
19,5 kHz (`lib/quality.ts:81`). Un `.m4a` se gradúa por el códec que el análisis
encontró dentro: con AAC cuenta como contenedor con pérdidas y con ALAC como
lossless (`gradedExt`, `lib/quality.ts:65-72`). Solo un `.m4a` cuyo análisis en
caché es anterior a guardar el códec sigue ambiguo, fuera de las dos listas y con
la escala estricta, y se vuelve a medir para salir de ahí (`main/audioIpc.ts:86-91`).

**Un contenedor con pérdidas no se gradúa nunca como defecto.** Un MP3 sale
siempre `good` (`lib/quality.ts:39`): su corte es el formato, no una tara.
Medirlo contra la línea lossless ponía «Revisar» sobre 320 sanos y enseñaba al
usuario a desconfiar de ficheros que eran exactamente lo que decían ser
(`lib/quality.ts:23-29`). Lo que recibe es una línea neutra junto al badge verde,
no un veredicto: «Corte de códec en ~X, normal en un archivo con pérdida»
(`qualityEvidenceLossy`, `QualitySection.tsx:83-84`, `:279-284`).

Cuidado al redactar la web: **«Fuente con pérdidas» es el badge del fake lossless,
no el del MP3 sano.** El MP3 sano sale verde.

**El veredicto enseña la medida que lo sostiene, y nada más.** Bajo la etiqueta
va una sola línea con lo medido: dónde está el corte, cuántas subidas hay entre
qué frecuencias, dónde está el valle y hasta dónde sube la joroba, o la caída
máxima por kHz del caso sano (`QualitySection.tsx:242-300`, claves
`qualityEvidence*`). Desde v1.0 los textos se reescribieron para afirmar solo lo
que el detector mide: desaparecieron las líneas de «por qué» y frases como «donde
un espectro natural solo baja», «relleno sintético» o «agudos sintéticos». Las
sospechas dicen «posibles agudos regenerados». Con «Explicaciones en línea»
apagado queda una línea por hallazgo: se ocultan la línea tranquilizadora del caso
sano y las líneas didácticas de los bits (`QualitySection.tsx:302`, `:364-378`).
El informe PNG usa las mismas líneas que la sección.

**Una línea de datos cortos** (v1.54.0). Bajo el espectrograma, lo medido se lee en una sola línea
de datos cortos, cada uno con su marca (punto tranquilo, o el triángulo ámbar y el cuadrado rojo de
las cifras de loudness): el códec («Sin corte de códec», «Corte de códec en ~16 kHz», «Posibles agudos regenerados»,
«Agudos planos, no concluyente», «Por debajo de ~20 kHz»), la frecuencia («96 kHz reales»,
«Probablemente reescalado», «Alta resolución sin verificar») y los bits («24 bits reales», «16 bits
rellenados», «24 bits sin verificar»). Cada dato lleva en su tooltip y para el lector de pantalla la
frase entera que lo prueba, y sale en las mismas condiciones que la frase: los hallazgos siempre, lo
tranquilizador solo con «Explicaciones en línea» (`facts`, `CODEC_FACT`, `RESOLUTION_FACT`,
`QualitySection.tsx`; `editor.qualityFact*`; `4505dd1ff`). No cambia ningún veredicto.

**Archivo dañado** (nuevo en v1.17.0). Si el fichero deja de decodificarse antes de su
duración declarada, el análisis lo marca dañado en vez de graduarlo como sano
(`sourceDamaged`, `main/ffmpeg.ts:1458`), con el badge «Archivo dañado» en el editor
(`editor.qualityDamaged`, `QualitySection.tsx:384`) y su propio filtro «Dañadas» en la
lista (`QualityFilterBar.tsx:41`). No cuenta como sospechoso ni entra en el barrido de
tirar los falsos, así que un rip roto nunca acaba en la papelera como fake
(`triage.ts:16`, `:540`). Al convertirlo, el pie avisa de que la copia también saldrá
dañada (`editor.damagedSource`, `ConvertFooter.tsx:388`).

**El veredicto se lee sin color**: la píldora del formato lo dice con su forma (triángulo
ámbar, cuadrado rojo), su tooltip y su etiqueta para lector de pantalla (`QualityPill`,
`TrackList.tsx`). La palabra que lo repetía junto al formato desde la v1.17.0 se quitó por
redundante. Y antes de convertir una fuente
con pérdida a un formato sin pérdida, el pie avisa de que no recupera calidad
(`editor.lossyToLossless`, `ConvertFooter.tsx:176`).

### 4.5 Métricas de loudness

Loudness integrada, true peak, LRA, dinámica, balance L/R, offset de DC y suelo
de ruido, medidas en una sola pasada sobre el fichero completo
(`ffmpeg.ts:1659-1690`). Van en las mismas filas de etiqueta y valor que
Propiedades, en dos columnas o en una con el editor estrecho (`LoudnessReadout.tsx`, `FactList.tsx`). Solo lleva marca la cifra que hay que mirar, triángulo ámbar o
cuadrado rojo. Los umbrales están afinados para biblioteca de DJ, no para masterización
(`GOOD_LIMITS`, `lib/quality.ts:289-297`): la dinámica se marca por debajo de 8 dB y el rango
por debajo de 3 LU, los dos en rojo y sin paso ámbar.

**Canal sin señal** (v1.41.0). Cuando un canal de un estéreo es silencio digital y el otro
suena, el balance no se puede medir; antes el balance desaparecía sin más, y ahora
dice, con la marca roja, «Izquierdo sin señal» o «Derecho sin señal» (`silentChannelOf`,
`ffmpeg.ts:3294`; `loudness-silent-channel`, `LoudnessReadout.tsx:202-215`). El dato es opcional en la
caché (`silentChannel?`, `shared/types.ts:1630`), así que una pista medida antes de v1.41.0 no lo trae
hasta que se vuelve a medir, y la versión de la caché de loudness no se subió, así que nadie
reanaliza su biblioteca por esto (`d56577970`).

### 4.6 Clipping

Usa la constante de Audacity (32767/32768) para que las marcas rojas coincidan
con las suyas (`waveform.ts:50-53`). Se mide a **rate y canales nativos**: el
decode de 4 kHz mono no puede verlo, y por eso los másters cerca del techo
pintaban de rojo entero mientras Audacity mostraba marcas dispersas
(`waveform.ts:55-62`).

### 4.7 Profundidad de bits declarada

Un contenedor sin pérdidas que declara 24 bits se comprueba contra sus propias
muestras (`analyzeBitsUsage`, `ffmpeg.ts:2624`): se decodifica **el primer
minuto** a `s24le` crudo (sin downmix ni resample, que fabricarían bytes bajos
falsos) y se cuenta cuántas muestras con contenido usan el byte bajo. Relleno
es un uso de hasta el 0,05 %, no «cero en todas las muestras»; real es un 50 % o
más; en medio, o con menos de 100 000 muestras con contenido, responde «unknown»
(`ffmpeg.ts:2596-2616`, `:2663-2669`). En una biblioteca de 54 ficheros elegibles
la separación fue total (0,0 % contra 99,5 %+), pero la franja intermedia existe:
un WAV de 24 bits con audio de 16 desplazado en ganancia midió 7 %. Solo se mira
el primer minuto: un fundido final calculado a más anchura no entra en la cuenta. Solo aplica
a declaraciones enteras de 24 bits: MP3 y float no tienen anchura fija que
verificar.

En la UI: pastilla **neutra** «Bits rellenados» junto al badge de calidad (no es
un defecto: suena igual) y una línea «Declara 24 bits, pero el audio es de 16 bits
rellenado». Con explicaciones activas se añaden el porqué («casi ninguna muestra
usa el byte bajo en el primer minuto») y lo que hará «Corregido»; la línea «El
byte bajo se usa en el N % del primer minuto: no hay relleno» y la de «no se pudo
verificar» solo salen con explicaciones (`QualitySection.tsx:351-378`, `:392`,
claves `qualityBits*`). El resultado viaja en el análisis cacheado (namespace
`spectrogram-mono-v30`, `audioIpc.ts:70`) y alimenta la profundidad «corregido»
del convert (§2).

### 4.8 Lo que NO detecta

- **Estéreo falso.** No existe detector de correlación. Lo que hay es balance
  L/R, que mide desequilibrio de nivel: dos canales idénticos medirían 0 dB =
  bueno.
- Un fake cuya única deficiencia esté por debajo de 8 kHz.
- El muro poco profundo sobre un suelo ruidoso: un máster dance de los 90 con los
  agudos a −79 dB cortados contra un suelo de −104 mide 24 dB y se queda en corte
  reportado, sin acusación (`cutoff.ts:77-79`). Desde v1.45.0 sí se acusa el que cae sobre un
  suelo plano con el muro a 18,5 kHz o menos (§4.1, «Muro poco profundo sobre un suelo plano»);
  el que cae sobre un suelo que sigue bajando, o con el muro más arriba, sigue sin acusarse.
- **16 bits con dither subido a 24.** La sonda de bits solo prueba el relleno
  exacto (bytes bajos a cero); el caso con dither posterior llenaría el byte
  bajo y necesitaría el suelo estadístico por banda. Fase 2.

**Calibración.** Un corpus de regresión de 59 ficheros reales medidos (40 encodes,
9 lossless, 6 limpios y, desde v1.45.0, 4 FLAC transcodificados de un usuario) corre como test
en cada cambio (`spectrumCorpus.test.ts:12-17`). Y `npm run sweep` pasa una biblioteca entera por
el veredicto real (`spectrumSweep.test.ts:11-28`); el barrido que fijó los
umbrales actuales fueron 6000 ficheros lossless.

---

## 5. Reparación de vinilo

Dos escalas independientes, por pista en el editor y como valor por defecto en
Ajustes → Procesado (`settings/ProcessingTab.tsx`).

**Clics.** Cuatro niveles: off, suave, estándar, fuerte (`shared/declick.ts:47-64`).
Los parámetros no son un deslizador abierto: dos zonas están vetadas porque
**colgaban la conversión**, con dos reportes reales de «conversión colgada»
(`declick.ts:56-58`).

**Ruido de fondo.** Cuatro niveles: no, suave, medio, fuerte
(`declick.ts:75-86`). Es el denoiser FFT de ffmpeg siguiendo el suelo de ruido de
la propia pista; medido en el parón de un rip real, cada paso baja 2-3 dB más el
suelo de 8-16 kHz (−3/−5/−7 dB) mientras la música pierde 0,3 dB, y sobre un
máster digital limpio los tres dejan el audio como estaba. **Cualquier paso de
ruido quita también el rumble** del giradiscos: un pasoaltos de cuarto orden a
20 Hz que mide −25 dB a 10 Hz frente a −0,2 dB a 50 Hz, el bombo
(`declick.ts:66-73`). No hay un interruptor de rumble aparte. Orden de la cadena:
rumble, clics, ruido (`declick.ts:88-93`).

**Contador propio, no el de ffmpeg.** El detector de `adeclick` marca el 6–10% de
cualquier mezcla densa; Surco usa su propia detección por segunda diferencia, con
un candidato válido solo si su vecindario está en calma — un clic mide 1–9
muestras, un transitorio musical eleva todo el entorno (`clickDetect.ts:2-13`).

Calibración honesta, citada del código: los clics sintéticos de 2 y 9 muestras se
cuentan exactos, dos tracks comerciales limpios cuentan cero, y **los clics
enterrados bajo pasajes densos se pierden parcialmente** (≈enmascarados también
al oído) — por eso la UI dice *unos N clics* y no una cuenta exacta (`declick.finding.*`).

Escaneo limitado a 8 minutos; más allá el renderer sabe dónde paró el análisis,
porque *«las marcas dibujadas sobre la onda no deben insinuar una cola limpia que
nunca miraron»* (`ffmpeg.ts:1794-1798`).

**La comparación A/B** reemplazó deliberadamente al viejo «escucha lo que se
quita». Ese modo respondía a la pregunta de un ingeniero, no del usuario:
demuestra que el filtro hizo algo, mientras que su fallo real —una reparación que
se come el ataque de una caja— suena como un clic más entre lo eliminado y pasa
desapercibido (`declick.ts:9-14`).

---

## 6. Recorte de silencios

La detección **solo sugiere**; el usuario confirma los segundos exactos y la
conversión corta de forma determinista, nunca re-detectando en tiempo de
conversión (`shared/trim.ts:33-36`).

**El umbral se adapta al suelo de ruido de cada pista**, no es fijo
(`trimThresholdDb`, `renderer/lib/trim.ts:22-27`): percentil 1 de la envolvente no
nula, más 12 dB de margen, acotado entre −60 y −40 dB. El suelo de −60 dB sigue
siendo el mínimo, generoso frente a un gate de silencio digital (−90) porque la
entrada de un vinilo es ruido de superficie, no ceros. Lo que cambia es el caso
ruidoso: un hiss o zumbido de entrada a ~−50 dB superaba el −60 fijo, contaba como
música y dejaba el corte ancho. El techo de −40 existe porque las intros suaves
reales miden −35 a −26 dB y el gate no debe meterse nunca en ellas. Medido sobre
ficheros reales: los suelos limpios están a −73…−87 dB, así que en ellos el gate se
queda en −60 y la sugerencia sale idéntica a la de siempre; el estimador falla hacia
abajo en material raro, lo que falla en seguro. `refineOnset` exige que le pasen el
gate de la pista y no lo mide sobre su ventana, porque una ventana de refinado es
casi toda el ruido que el paso grueso ya cortó (`renderer/lib/trim.ts:63-72`).

**Sin arreglo honesto:** un fundido de salida largo que muere en −61 dB en el último
cubo. El gate sube, pero el recorte resultante queda por debajo de `MIN_TRIM_SEC` y
se descarta. Cortar por encima del suelo ahí sería cortar música audible.

**Zoom en la onda** (v1.37.0). Las ondas de inicio y final se acercan con un pellizco en
el trackpad o con ⌘ (Ctrl fuera de macOS) y la rueda (`TrimSection.tsx`).

Micro-fade de 20 ms en cada borde cortado: un corte a través de ruido de
superficie no es silencio digital, y un escalón ahí hace clic
(`shared/trim.ts:36-39`).

**La cifra en la lista.** Con el filtro «Silencio por recortar» puesto, cada fila dice cuánto
se cortaría y de qué extremo, con una flecha en el lado del inicio o del final
(`lib/silenceNote.ts`). Con el corte ya puesto la pista sale del filtro. Mientras el filtro está
puesto, el editor enseña la sección Recorte aunque esté oculta en Ajustes, y al quitarlo la vuelve
a ocultar (`showTrim`, `Editor.tsx`).

**La línea sobre las ondas.** Dice cuánto silencio hay en cada lado («Hay 3,6 s de
silencio al final.») y a su lado ofrece quitarlo («Recortar 3,6 s», «Recortar ambos»).
Con un corte puesto dice cuánto se va y con qué duración queda la pista («Quita 3,6 s
del final. 7:08 → 7:04»), y la acción pasa a «Quitar el corte» (`TrimLine`,
`TrimSection.tsx:150-242`, claves `trim.line.*`). Que el corte recodifica el audio y
recoloca los cues y el beatgrid de Traktor lo cuenta la ayuda de la sección
(`trim.hint` y `trim.cueWarning`, `:1287`; test «trim help», `TrimSection.test.tsx`), que
enumera los cuatro formatos que los conservan: MP3, AIFF, FLAC y WAV. Solo ALAC los
pierde, y solo con esa salida y un corte puesto sale además un aviso bajo las ondas
(`trim-cue-warning`, `trim.cueWarningShort`, `:1338-1347`). `cueWarning.test.ts:37-50`
impide que cualquiera de los dos textos diga que alguno de esos cuatro los pierde.

### Separar una grabación en pistas

Parte una grabación larga en un archivo por canción. Nació para una cara de vinilo, pero la app no habla de caras: vale igual un archivo con las dos, o una cinta (issue #60, nuevo en
v1.58.0). «Separar en pistas…» está en el menú de una pista WAV, FLAC o AIFF
(`isLosslessFile`, `shared/sideCuts.ts`), en ⌘K, donde también sale al escribir «vinilo», y en Recorte cuando dura 8 minutos o más
(`SIDE_SEC`, `TrimSection.tsx`). No está en el reproductor.

**Los cortes se proponen, no se imponen.** Un hueco puntúa por lo que cae el nivel frente a
la música de sus dos lados y por lo que dura la caída (`rankGaps`, `shared/sideCuts.ts`). El
número de pistas y cada corte se cambian a mano, y un corte movido se queda donde se deja.

**Cuando no acierta, se corta a mano** (`lib/sideSplit.ts`). Un doble clic en la onda pone un
corte ahí, haya silencio o no, y Supr quita el elegido. El + añade el mejor hueco que queda y,
sin huecos, parte por la mitad la pista más larga para arrastrar el corte a su sitio. El + solo
añade y el − solo quita: ninguno cambia un corte que se ve por otro, y el − deja para el final
los puestos a mano. Un corte quitado no vuelve mientras quede otro hueco que ofrecer.

**El disco afina los cortes.** Desde la misma ventana se busca con los catálogos de siempre.
De un disco con caras se toma la cara, o las caras seguidas, que mejor cuadran con lo que
suena, hasta el disco entero (desde el 29/12/2026, `sideTracks`, `lib/sideRelease.ts`). No se
prueban tramos sueltos de pistas. Las duraciones del disco guían los cortes también donde dos
canciones van enlazadas (`cutsForDurations`). Sin disco, las canciones se numeran 1, 2, 3
(antes A1, A2, A3) y toman el artista de la grabación. Cada fila se puede corregir o dejar sin asignar. Al separar,
las pistas asignadas reciben etiquetas y carátula como en la selección múltiple, y un solo
⌘Z las quita.

**Medido sobre caras montadas, no sobre vinilo real.** En 60 caras hechas con canciones que
no sirvieron para ajustar nada, con ruido de superficie y clics añadidos:

| | Huecos | Enlazadas | Caras enteras |
|---|---|---|---|
| Con el número de pistas | 103 de 115 | 1 de 17 | 37 de 60 |
| Con las duraciones del disco | 114 de 115 | 13 de 17 | 55 de 60 |

Sin disco, el número de pistas que propone acierta en 66 de 120 caras. La web no puede
prometer que los cortes salen solos.

**La grabación solo se lee** (`main/splitSide.ts`). Los archivos van a una carpeta nueva
junto a ella, con su mismo formato y codificación: las muestras son las mismas salvo el
micro-fade de 20 ms de cada borde. Antes de poner los nombres definitivos se cuenta el audio
de cada archivo. Si algo falla o se cancela no queda ninguno.

**La grabación se queda como fila madre** (nuevo en v1.59.0, `shared/sides.ts`,
`lib/sideRows.ts`). Sus canciones van debajo, sangradas y siempre en el orden del disco, y la
flecha o ←/→ la pliegan. Ordenar la coloca por sus propios datos y las canciones viajan con
ella. Si la búsqueda encuentra una canción se ve también su grabación. La grabación no cuenta como pista
ni lleva número en la lista, no entra en los totales ni en los filtros de calidad, y no se convierte nunca. Quitarla quita también sus
canciones, con un solo Deshacer. Solo existe en Pistas, no en las bibliotecas de los programas.

**Los ajustes se eligen una vez** (`SideEditor.tsx`). Con la grabación elegida, el editor enseña una sección «Grabación» con
Cortes, Etiquetas, Clics, Ruido de fondo y Volumen, y «Convertir N pistas». Una canción usa lo
de su grabación mientras no se le cambie nada. Lo que se cambia en ella es suyo, su fila lleva un
aro (un punto lleno es de los cambios sin guardar) y «Como la grabación» lo devuelve. El recorte es siempre de cada canción.

**Volumen tiene «No», «Cada pista» y «Toda la grabación»** (hasta la v1.59.1, «Toda la cara»). «Toda la grabación» lleva el pico más alto de
las canciones que la usan a −1 dBFS y sube a todas lo mismo (`wholeSideTargets`, `lib/sides.ts`),
medido sobre la grabación (`main/sidePeaks.ts`). Mientras se mide, bajo el control se lee «Midiendo la grabación…», y después cuántas pistas suben o bajan y cuántos dB (`gainOf`, `hooks/useSidePeaks.ts`). Comprobado en disco con una grabación real de
cuatro canciones, la diferencia de ganancia entre ellas fue de 0,005 dB. Es siempre por pico, no
por sonoridad.

**«Cambiar los cortes» reabre la ventana** con los cortes y el disco como quedaron
(`lib/recut.ts`, `resplitSide` en `main/splitSide.ts`). «Actualizar N pistas» solo escribe de
nuevo las que cambian de principio o de final, y N cuenta esas (todas, si otra pista del disco
les cambia las etiquetas). Cada una lleva «Se rehace» en su fila, y sin nada que cambiar el
botón dice «Sin cambios». Las de antes van a Copias y un Deshacer las
devuelve. La que ya estaba convertida no se toca, la corregida entra como nueva y la ventana
avisa de cuántas son. Tras cerrar la app ese aviso no sale, porque la sesión no guarda qué se
convirtió. Una canción cortada de nuevo pierde su recorte y sus análisis, que eran de otro audio.
La cara, sus cortes, sus ajustes y si estaba plegada vuelven al reabrir la sesión
(`lib/sideSession.ts`). Lo separado antes de la v1.59.0 no se agrupa.

---

## 7. BPM y tonalidad

Ambos son **sugerencias que el usuario confirma**, nunca se escriben solos. Desde v1.41.0
un comando los rellena en varias pistas a la vez, siempre a petición (ver abajo).

**BPM** (`tempo.ts`): rango 80–180, los tempos fuera se pliegan a su octava.
Confianza mínima 0.25; por debajo devuelve nada, porque *«devolver null es mejor
que sugerir un número aleatorio con pinta de seguro»*.

Dos problemas duros resueltos, ambos con el mismo síntoma: un track de trance a
138 BPM se leía como 92. Uno por el pico partido entre dos lags; otro por el
patrón fuerte-débil (bombo más bajo a contratiempo) que correlaciona a 1.5× el
periodo (`tempo.ts:86-89`, `:127-131`).

**Tonalidad** (`musicalKey.ts`): cromagrama contra perfiles Krumhansl-Kessler,
notación Mixed In Key y rueda Camelot. Honestidad del propio código: *«la
precisión es inherentemente menor que la de un analizador dedicado (sin
compensación de afinación, los sintetizadores y las voces pueden despistarlo),
que es exactamente por qué el resultado solo se ofrece como sugerencia»*
(`musicalKey.ts:6-9`).

**La tonalidad en la lista** (v1.33.0). Cada fila lleva la tonalidad de la pista en una pastilla
junto a la duración, antes del formato (`track-key`, `TrackList.tsx:894`), en la notación de
Ajustes › Editor, «Notación de la tonalidad», que ahora se llama Alfanumérica (8A) o Clásica (Am)
como en rekordbox (`settings.keyNotations`, `keyNotation: 'camelot'` por defecto,
`settings.ts:164`; `keyIn`, `shared/camelot.ts:30`). Se leen las dos grafías de cada nota, en
mayúsculas o minúsculas, y con mayor o menor en palabras: Abm, G#m, Gbmin o Ab Major dan el mismo
tono (`camelotOf`, `shared/camelot.ts:20`; `WORDED`, `:5`; `ENHARMONIC`, `shared/keyNames.ts`), así
que también se ordenan y mezclan bien en una sesión. Una tonalidad que no se reconoce se muestra
tal cual. Solo cambia cómo se ve: el valor del campo no se reescribe.

**«Rellenar BPM y tonalidad»** (v1.41.0). Un comando de la paleta y del menú Pistas
(`fill-measured`, `commands.ts:656`; `appMenu.ts:77`) pone en las pistas seleccionadas el BPM
y la tonalidad que Surco ya midió, solo en los campos vacíos, sin pisar nunca un valor que la pista
trae (`fillMeasuredPatches`, `lib/fillMeasured.ts:9`). El BPM va redondeado a entero y la
tonalidad en la notación de Ajustes. Solo usa lo que ya está medido, no lanza la medida. Queda
como edición sin escribir hasta convertir o actualizar, y el aviso «N pistas rellenadas» lleva
«Deshacer» (`App.tsx:3952`). Es la única forma de que lo detectado llegue al campo sin
elegirlo pista a pista, y la pide el usuario.

---

## 8. Metadatos

36 campos, con una única definición por campo que declara de dónde se lee y con
qué nombre se escribe en cada contenedor (`shared/tagFields.ts:52-231`). Un test
impide que un campo nuevo quede ilegible o inescribible. A esos se suman los
campos propios del usuario (abajo).

**Copiar, pegar y mostrar desde la cabecera** (v1.26.0). La cabecera «Metadatos» del
editor permite copiar todos los metadatos de la pista, pegar en ella los de la última
copiada («Pegar los metadatos de "…"») y «Mostrar en Finder». Desde v1.29.0 ya no son iconos
sueltos: viven en el menú «Más acciones» (`MetaMoreMenu.tsx`, `moreItems` en
`Editor.tsx:1564`) junto a copiar el nombre del archivo, «Copiar ruta del archivo» (v1.43.0, la
ruta entera, `copy-path`, `:1583`), buscar en la web, reescribir títulos (este solo si hay un
formato de título configurado) y «Restaurar las etiquetas de antes» (§9); con varias pistas
seleccionadas no salen «Mostrar en Finder», copiar el nombre, copiar la ruta ni buscar en la web.
En la cabecera quedan, con su nombre, «Rellenar del nombre» y «Borrar», este
al final y aparte tras un separador (`derive-btn`, `clear-meta-btn`, `Editor.tsx:1531-1546`).

**«Buscar en» cada fuente y «Abrir en Discogs»** (v1.55.0; antes solo «Buscar en Google»). El menú
de una fila de la lista y el menú «Más acciones» del editor buscan la pista en Google y en cada
fuente de búsqueda activa en Ajustes, en el mismo orden que el filtro de resultados, con Beatport
solo con la cuenta conectada (`webSearchTargets`, `lib/webSearch.ts:13-21`). Hasta 3 búsquedas van
sueltas, «Buscar en Google», «Buscar en Discogs»…; con 4 o más se pliegan en un submenú «Buscar en ›»
(`INLINE_WEB_SEARCHES`, `:9`; `TrackContextMenu.tsx:620-670`). Se busca el nombre que tendría el
archivo con el formato de nombre de Ajustes, solo su último tramo si lleva carpetas
(`searchTrackWeb`, `App.tsx:4610-4619`). «Abrir en Discogs» sale solo si la pista tiene la página
de su edición: la URL de Discogs de sus etiquetas, si es una página https de discogs.com, o la que
se arma con su ID de edición (`discogsReleasePage`, `lib/webSearch.ts:47-60`). Con varias filas
seleccionadas salen atenuadas en el menú de la fila y no salen en el del editor (`9237cd28e`).

**Formato del título en el campo** (v1.35.0). Con un formato de título configurado y una sola
pista, el campo Título lleva un botón `{ }` que aparece al pasar el ratón y aplica el formato
(`Field.tsx:677`). Se apaga si el título ya lo lleva o está vacío. Un campo vacío del patrón ya
no deja puntuación suelta en el título ni en el nombre del archivo, que con un punto delante
quedaba oculto en macOS (`BARE_SEPARATOR`, `lib/outputName.ts:29`).

**Géneros que el DJ no quiere** (v1.56.0). Ajustes, «Géneros que no quieres» (`settings.ignoredGenres`),
guarda una lista separada por comas. Al aplicar un resultado se recorren los géneros del disco y luego
sus estilos, y entra el primero que no esté en la lista; si todos lo están, se queda el género que la
pista ya tenía (`buildReleaseMeta`, `lib/release.ts`). Tampoco salen como sugerencia bajo el campo, salvo que
el DJ los tenga entre los suyos (`genreChips`, `lib/genre.ts`). No distingue mayúsculas y no toca pistas
que ya tuvieran ese género escrito.

**El grouping y el género se editan por etiqueta y por pista cuando hay varias
seleccionadas.** En el editor de varias pistas el resto de campos escriben un valor
sobre toda la selección, pero grouping y género son listas de etiquetas y
estamparlas borraba las de cada pista. Cada etiqueta (las guardadas en
Ajustes más las que ya lleva alguna pista) es una pastilla con tres estados, en
todas / en algunas / en ninguna; un clic la añade a las que no la tienen o la quita
de todas sin tocar las demás (`lib/bulkEdit.ts:42-46`, `TagListBulkField.tsx`). Los
géneros de Discogs que llevan coma dentro, como «Folk, World, & Country», no se
parten (`bulkEdit.ts:46`). Al aplicar Discogs, Género sigue recibiendo solo el
principal. Un plegado «Por
pista · N» lista cada pista con sus propias pastillas, y las activas se ordenan
delante para que el recorte «+N» no las esconda. Desde v1.38.0 pasa lo mismo en la fila
de sugerencias de cualquier campo, como Género: las pastillas aplicadas van delante y, si no
caben en una línea, la fila crece solo para ellas, así que «+N» nunca esconde una aplicada
(`SuggestionChips.tsx`). Desde v1.38.2 la fila se vuelve a plegar con la pastilla «−» que
ocupa el sitio de «+N», recuerda por campo si se dejó abierta (entre pistas y al reabrir
Surco) y las pastillas por añadir ya no llevan «+» delante: el borde punteado lo dice.
Desde v1.48.0 lo tecleado en la caja de Género o Agrupación con varias pistas se añade a todas
también sin Intro ni salir del campo, antes de un comando como ⌘⏎ o ⌘Z, al cambiar la selección o
cuando la caja desaparece (`addDraft`, `holdPendingEdit`, `TagListBulkField.tsx:113-128`).

**Cada campo, en su caja.** Bajo la carátula, los campos en los que se escribe y los de playlists
enseñan siempre su caja, también vacíos, con el nombre a su izquierda o, en un panel estrecho,
encima. No la llevan Recopilatorio, que es una casilla, ni un programa sin configurar, que solo
enseña el enlace «Configurar». El título y el
artista van en grande junto a la carátula y solo enseñan la suya al pasar el ratón o al escribir;
vacíos, muestran su nombre en gris (`FIELD_BOX_CLASS` y `HEADING_BOX_CLASS`, `Field.tsx`).

**«Comentario» con varias pistas** (v1.33.0). Comentario se ofrece también en el editor de
varias pistas, para escribir uno para todas o vaciarlo en todas a la vez, por ejemplo la nota de
una web de descargas (`BULK_FIELDS`, `lib/bulkEdit.ts:11`, `'comment'` en `:25`).

**El editor de varias pistas, igual que el de una** (v1.43.0). Con varias pistas el formulario
enseña los mismos campos en el orden que el usuario eligió (`multiSpecs`,
`lib/fieldSpecs.ts:384-395`).
- **Campos del lanzamiento editables en toda la selección.** Además de artista, artista del
  álbum, álbum, año, género, grouping, compositor, año original, recopilatorio, sello, catálogo,
  nº y total de disco, total de pistas y comentario, ahora también estilo, copyright, país, tipo
  de medio y el ID y la dirección de Discogs (`BULK_FIELDS`, `lib/bulkEdit.ts:11-33`).
- **Los campos de cada pista** (título, nº de pista, BPM, tonalidad, remixer, mix, ISRC, mood,
  energía y los demás) salen en su sitio pero de solo lectura, con la nota «Se edita pista a
  pista», porque un valor para todas borraría lo que las distingue (`perTrackSpec`,
  `lib/fieldSpecs.ts:348-376`).
- **Numerar en orden de lista.** El nº de pista lleva «Numerar 1–N», que pone 1, 2, 3… según el
  orden en que las filas se ven en la lista, no el de la biblioteca; el comando de la paleta
  «Numerar pistas en orden de lista» hace lo mismo (`numberTracks`, `App.tsx:4175-4187`).
- **Puntuar todas.** Las estrellas bajo la carátula valen para toda la selección y enseñan la
  puntuación común si la hay (`MetadataForm.tsx:211-228`).
- **Pegar metadatos sobre la selección.** Pegar los de una pista copiada en varias pega solo los
  campos del lanzamiento de la lista de arriba, sin el comentario, que en cada pista empieza con su
  propio recuento de frases, y la carátula; un ⌘Z lo devuelve todo (`onPasteMetaAll`,
  `hooks/useMetadataClipboard.ts:85-96`, `PASTE_ALL_FIELDS` en `:9`).
- **El mismo botón partido de formato y destino** que con una pista, en el pie del lote
  (`ExportButton`, `ConvertFooter.tsx:779`).

**Un campo mezclado enseña sus valores** (v1.19.0; desde v1.43.0 los escribe en el campo). Con
varias pistas, un campo de texto cuyo valor difiere entre ellas escribe en gris sus valores
distintos separados por «·», con «vacío» si alguna no lleva, y solo cuando son más de tres dice
cuántos son (`mixedPlaceholder`, `lib/fieldSpecs.ts:64-76`). En un campo estrecho, como BPM o
tonalidad, pone «≠» y los valores van en la ayuda flotante (`MIXED_MARK`, `:62`). El desplegable
los lista con cuántas pistas tiene cada uno y deja elegir uno para toda la selección
(`mixedValues`, `Field.tsx:49`, `:307`). La carátula dice antes de soltar una nueva cuántas
distintas hay en la selección, o cuántas de las N pistas llevan una (`CoverPicker.tsx:128-130`).

**Comentario en varias líneas** (v1.43.0). El campo Comentario es una caja que conserva los
saltos de línea y crece con ellos hasta siete líneas. Más allá se desplaza mientras se escribe y,
en reposo, acaba en puntos suspensivos
(`multiline`, `lib/fields.ts:38`; `<textarea>` en `Field.tsx:270-275`). Retorno parte la línea,
como en cualquier caja de varias líneas de macOS; en los demás campos Retorno sigue guardando y
pasando al siguiente (`onKeyDown`, `Field.tsx:163-173`).

**Cada lista elige su separador.** Género y Grouping se unen por separado con coma
(por defecto), punto y coma, barra o un separador propio de hasta tres caracteres,
elegido en Ajustes → Campos junto al nombre del campo (`FieldsEditor.tsx`,
`settings.ts:83-84`). Las etiquetas se leen partiendo solo por el separador elegido
(`lib/csv.ts:13-18`, `Editor.tsx:746-749`).

**Los campos de coleccionista llegan a todos los contenedores.** Ocho pares que
ninguna familia de etiquetas tiene en una caja propia —número de catálogo, ID de
la edición de Discogs, mood, energía, **estilo, país, tipo de medio y URL de la
edición**— viajan como descripciones TXXX en ID3 y como átomos freeform `----` en
MP4, bajo los nombres que escribe mp3tag para que una colección etiquetada con esa
herramienta y otra etiquetada aquí coincidan en vez de duplicarse
(`tags.ts:659-681`, rama MP4 en `:840-857`). Una sola lista para ambos contenedores:
los cuatro de coleccionista estaban en `TAG_FIELDS` pero en ninguna rama de
`writeTags`, así que desaparecían de todo fichero que termina la pasada de TagLib.

**Créditos, totales y procedencia, ocultos por defecto.** Artista original,
letrista y director (TOPE/TEXT/TPE3 en ID3, ORIGARTIST/LYRICIST/CONDUCTOR en
Vorbis, freeform en MP4, con los nombres de mp3tag), total de pistas y de discos,
copyright y codificado por (`shared/tagFields.ts:66-90`, `:150-182`, `tags.ts:684-693`).
Desde v1.55.0 el director de un ID3 ya no sale dos veces. ffmpeg llama «performer» al TPE3, así
que el inspector lo listaba además como etiqueta ajena, y un MP3, AIFF o WAV convertido a FLAC
llevaba un PERFORMER con el nombre del director junto al CONDUCTOR. Ahora ese alias no se lee
como etiqueta ajena de un ID3, se vacía al pasar de ID3 a FLAC y no se arrastra entre ID3 y los
otros formatos (`foreignTagsFromFfmetadata`, `ffmpeg.ts:420`; `convertArgs`, `:1320`;
`carryUnmanagedTags`, `tags.ts:738`; `a7fd37ae7`).
Los totales viajan como «3/12» en ID3 y MP4 y como TRACKTOTAL/DISCTOTAL en Vorbis;
antes Surco los borraba al leer el «n/N». Un «3/12» escrito en el número de pista se guarda
como pista 3 de 12, nunca 312, y un disco «1/2» como disco 1 de 2 (`tags.ts:785-800`). Copyright y codificado por nombran a
quien hizo el fichero antes que el usuario: mientras sigan ocultos, convertir los
vacía (`lib/hygiene.ts:97-101`), para que el estudio y el ripeador del dueño
anterior no viajen con la pista. Discogs no rellena ninguno de estos campos.

**Calidad** (v1.25.0). Campo oculto por defecto que se escribe como `QUALITY` (TXXX en ID3 y
comentario Vorbis; `shared/tagFields.ts:229`, `tags.ts:306`, `tags.ts:843`). Con su «Auto» encendido en
Ajustes → Campos, Surco lo rellena con el veredicto de la lista, siempre en inglés para que
una regla escrita en una máquina case con la etiqueta de otra: Good, Doubtful, Low quality,
Reprocessed, Lossy o Damaged (`lib/qualityTag.ts:11-27`). Una pista sin analizar no lo
cambia. En el editor se ve con un candado y el borde de la caja a trazos, y no se escribe a mano mientras «Auto»
esté encendido (`Field.tsx`). Sirve también en el nombre del fichero como `{quality}`.

**Campos propios.** En Ajustes → Campos el usuario añade campos con nombre y clave,
que se editan como los demás: editor, varias pistas, buscar y reemplazar, `{clave}`
en nombre de archivo y renombrar, y campo obligatorio. Se escriben con la clave en
mayúsculas (TXXX en ID3, comentario Vorbis, freeform en MP4; `tags.ts:675-679`) y
se leen sin distinguir mayúsculas, así que un valor que ya escribió otro programa
aparece aunque el campo se cree después de cargar las pistas
(`shared/customFields.ts:60`, `:99`). Al convertir se borran las variantes de la
misma clave con otra capitalización para no duplicarla (`strayTags`, `:83`).

También se borran los espejos TXXX que ffmpeg deja junto a COMM y POPM, que hacían
que mp3tag listara un segundo «COMMENT» y un segundo «RATING WMP»
(`tags.ts:759-765`).

**Actualizar no borra lo que ffprobe no ve.** El demuxer WAV de ffmpeg lee el
chunk INFO e ignora el ID3 de al lado, y además espera IPRD/IART donde el escritor
INFO de TagLib (mp3tag, el propio Surco) pone DIRC/ISTR: un WAV etiquetado así
volvía sin artista ni álbum. El ID3 de un AIFF vuelve sin TIT1 ni TPUB, y el átomo
`tmpo` de un M4A nunca aflora. Cada uno era un campo que el editor mostraba vacío
y que la siguiente conversión escribía vacío. Lo que la sonda deja en blanco se
rellena desde la vista de TagLib y lo que encontró se respeta
(`ffmpeg.ts:376-379`, lector en `tags.ts:142`).

**La carátula que ya cumple los ajustes se copia, no se recodifica.** Todo
embebido pasaba por decodificar y volver a comprimir, también la carátula propia
del fichero en una actualización al mismo formato: una portada de 85 KB volvía de
53 KB tras un «Actualizar» que solo quería refrescar la miniatura, y la siguiente
pasada la degradaba otra vez (`ffmpeg.ts:2176-2189`, `coverFitsAsIs` en `:2208`).

**El panel de actividad cuenta qué hizo la conversión con las etiquetas**: cuántos
campos cambió, cuántos quedaron intactos y cuáles cambiaron, con el nombre por el
que el usuario los conoce (`tagChanges.ts`, `index.ts:94`).

**Tildes compuestas.** Una letra con tilde que llega descompuesta (letra más acento
suelto, NFD) se compone a NFC al leer etiquetas, al escribirlas, al sacar campos del
nombre de archivo y al buscar (`shared/composeAccents.ts`, `ffmpeg.ts`,
`lib/deriveTags.ts`, `providers/index.ts`): el borrado quita la letra entera y
Traktor, rekordbox y los buscadores ven un solo carácter.

**Nombres de archivo sin acentos** (Ajustes → Nombres, `asciiFileNames`, apagado por
defecto): pliega las letras latinas acentuadas a su grafía simple solo en el nombre
del fichero de salida, «Röyksopp» → «Royksopp» (`processTrack.ts:685`,
`shared/foldAccents.ts:20`). Las etiquetas conservan los acentos. Desde v1.52.0 se aplica también
a una pista que se actualiza en su sitio y a las que usa un programa, con la regla de renombrado
de «Actualizar en su sitio conserva el nombre».

**Una lectura fallida nunca escribe.** Una pista cuya lectura de etiquetas falló al
importar se relee antes de convertir; si sigue sin poder leerse, se rechaza con
`sourceTagsUnread` en vez de escribir en blanco sobre lo que el fichero conserva
(`useTrackProcessing.ts:186-196`, `processTrack.ts:144`).

**Convertir conserva todas las etiquetas, también las que Surco no gestiona** (v1.43.0). ffmpeg
dejaba cada etiqueta ajena en un solo valor al escribir MP3 o AIFF, convertía un TSOP en un TXXX
«artist-sort» que nadie lee, y en un WAV o un ALAC no las llevaba (medido el 23/11/2026 con el
ffmpeg incluido). Ahora, después de ffmpeg, Surco vuelve a leer el origen y repone cada etiqueta
que no gestiona en la forma del destino (TXXX o frame de texto en ID3, átomo freeform o de orden en
MP4, comentario en FLAC) (`carryUnmanagedTags`, `tags.ts:723`; llamada en `ffmpeg.ts:2807-2826`).
- **Todos los valores.** Un campo con varios valores (un frame ID3v2.4 con valores separados por
  nulos, varios TXXX con la misma descripción en v2.3, un comentario FLAC repetido) llega entero.
  Para los campos que Surco gestiona, un campo que el DJ no tocó y que solo mostraba el primer valor
  se escribe con todos, unidos por «;» (`keepId3Values`, `tags.ts:387-392`; `keepCustomValues`,
  `:417`, para los campos propios; llamadas en `ffmpeg.ts:2394-2405`). En FLAC los comentarios
  repetidos vuelven en la misma pasada que escribe el comentario (`carryRepeatedComments`,
  `tags.ts:884-899`).
- **Nombres de orden y créditos.** TSOP, TSOA y TSOT (los nombres por los que Music ordena), el
  subtítulo del disco (TSST), el aviso del productor (TPRO), los músicos (TMCL) y las personas
  implicadas (IPLS/TIPL) sobreviven a toda pasada de TagLib en v2.3, también al añadir un cue o
  corregir la lista (`tags.ts:61-71`, `:73-77`). De un M4A, los nombres de orden van a sus frames y
  campos propios y la obra y el movimiento llegan a MP3, AIFF, WAV y FLAC (`MP4_SORT_ATOMS`,
  `tags.ts:713`).
- **Átomos de M4A.** Los átomos freeform `----` (gapless, Sound Check, identificadores de
  MusicBrainz, los de otros programas) y los estándar que Surco no escribe pasan a otro M4A, tanto
  al recodificar como en una actualización que copia el audio (`carryFreeformAtoms`,
  `tags.ts:1380`; `carryStandardAtoms`, `:1436`). Las marcas del contenedor M4A
  (`major_brand`, `minor_version`, `compatible_brands`) y su aviso de contenido explícito, que el
  destino leería como estrellas, no pasan a MP3, AIFF ni FLAC (`ffmpeg.ts:1314-1317`), y desde
  v1.55.0 el inspector tampoco lista esas tres marcas como etiquetas ajenas de un M4A, porque
  nombran el contenedor y no las escribió nadie (`MP4_FILE_TYPE_TAGS`, `ffmpeg.ts:307`, `:421`;
  `2ffb166c9`).
- **Lo que no viaja, a propósito.** Lo que el DJ borró en el inspector, los campos propios (los
  escribe Surco), el sello del codificador y la cadena de producción del dueño anterior
  (`SOURCE_PROVENANCE`, `ffmpeg.ts:1019`). Las cifras de sonoridad y gapless de otro programa
  (Sound Check, iTunSMPB, ReplayGain, R128, MP3Gain) solo viajan si las muestras de la salida son
  las del origen; tras recodificar, normalizar o recortar se quedan fuera, porque un reproductor
  subiría o bajaría el volumen por la medida del fichero viejo (`AUDIO_MEASUREMENTS`,
  `ffmpeg.ts:1026-1039`, `staleMeasurements`, `:2497`). Con «Borrar metadatos» no se repone nada.
- **El inspector enseña cada valor** de una etiqueta ID3 o M4A que lleva varios, y lista un IPLS
  de v2.3 (`855e83d9e`).

### 8.1 ID3v2.3, nunca v2.4

Todo contenedor ID3 que escribe una conversión o un «Actualizar» va en v2.3 para seguir
siendo legible en los equipos CDJ/rekordbox/Serato que manejan mal v2.4 (`ID3_V23`,
`tags.ts:50-54`; `writeTags`, `:1749-1752`). Las pasadas pequeñas sobre el fichero (añadir cues,
una corrección de la revisión de la lista, el comentario de frases) dejan en v2.4 un tag que ya lo
era y, desde v1.43.0, crean en v2.3 el que no existía (`copyCueFrames`, `tags.ts:602`;
`copyCuesFromFlac`, `:1016`; `tagFieldSet.ts:255`). Al leer, un frame v2.4 con varios valores se lee entero (ver «Convertir
conserva todas las etiquetas» arriba).

Consecuencias de esa decisión:
- El año original va en `TORY` (predecesor v2.3 de TDOR).
- El mood se escribe en TXXX `MOOD`, porque `TMOO` es exclusivo de v2.4 y
  TagLib lo tiraría en silencio al guardar. Al leer, un `TMOO` va antes que el TXXX, también
  el de un solo valor que guarda un WAV (`tags.ts:509`).

### 8.2 WAV con carátula y metadatos

**Este es el caso técnicamente más singular.**

Un WAV es un contenedor RIFF de un solo stream: ffmpeg se niega a muxear una
imagen adjunta («WAVE files have exactly one stream»). Y su demuxer lee los tags
del chunk RIFF INFO, que **no tiene campo para grouping**. La ruta ffmpeg pura
produce un WAV sin carátula y sin grouping.

Surco escribe un tag ID3v2 completo dentro de un chunk RIFF `id3 `, que sí puede
llevar carátula y todos los campos (`ffmpeg.ts:1188-1203`).

Dos detalles que hacen que funcione de verdad:

1. **Hay que borrar el chunk INFO.** Un WAV puede llevar los dos, pero ffmpeg lee
   INFO e ignora los frames de texto ID3 — dejando ambos, gana el peor de los
   dos (`tags.ts:544-550`).
2. **Tiene que ser v2.3.** mp3tag solo lee un chunk `id3 ` cuando contiene v2.3;
   el v2.4 que se dejaba antes hacía que los WAV etiquetados por Surco
   *parecieran vacíos*, y los usuarios creían que la conversión había fallado
   (`tags.ts:33-34`, test `tags.test.ts:300-302`).

Verificado extremo a extremo: se convierte un FLAC a WAV con carátula y se
comprueba que la carátula y el campo grouping se recuperan al releer
(`wavEmbed.test.ts:69-79`).

**Una Agrupación escrita en un WAV que solo tiene INFO** (v1.55.0). Lo anterior es la conversión.
Cuando Surco escribe solo la Agrupación en un WAV cuyas únicas etiquetas son una lista INFO, por
ejemplo al copiarla desde Music (§8.6), no borra el INFO: le añade un chunk `id3 ` en v2.3 que
repite lo que dice la lista, para que un programa que lea primero el chunk vea lo mismo que antes.
Repite título, artista, álbum, género y comentario como los lee cualquier lector de la lista (no
como TagLib, que tomaba IART por el artista del álbum y perdía el álbum), y además el año, la pista
con su total, compositor, copyright, codificado por, idioma y director (ICNM a TPE3), y pone la
Agrupación en TIT1 (`setOne`, `tagFieldSet.ts:273-300`; `INFO_MIRRORED`, `:112`; `INFO_FRAMES`,
`:118`; `5dbaf0b5f`, `914c98b24`, `8498a3992`). El sello del codificador (ISFT) no se copia. Un WAV
con otras etiquetas además del INFO no recibe chunk nuevo. Solo hay tests sobre ficheros de prueba;
no se ha comprobado con qué programas de DJ se lee ese chunk antes que la lista.

### 8.3 Rating

Se escribe en **dos** frames POPM distintos para que dé la vuelta en dos mundos:
Traktor (pasos lineales de 51) y Windows Media Player/foobar (rampa no lineal)
(`tags.ts:609-623`).

**Y ahora también se lee.** ffprobe nunca expone el frame POPM, así que una pista
valorada en Traktor volvía sin estrellas en MP3/AIFF. Cuando el probe no encuentra
rating, se lee el POPM con TagLib (`ffmpeg.ts:499-504`, lector en
`tags.ts:170-176`). El lector contempla que WMP escriba dos POPM cuyos bytes
discrepan por diseño (204 contra 196 para cuatro estrellas).

Asimetría deliberada al borrar: en MP3/AIFF/WAV un rating vacío **se conserva**;
en FLAC sí se borra (`tagFields.ts:104-106`).

**En M4A no hay rating, y es a propósito**: el rating vive en un frame POPM, una
estructura ID3 sin equivalente en MP4, y el lector del otro lado solo busca POPM.
Meterlo en un átomo freeform escribiría bytes que no lee nadie, ni el propio Surco
(`tags.ts:711-714`).

### 8.4 Otros casos peculiares

- **Grouping de iTunes:** Apple Music guarda el grouping en su propio frame
  `GRP1`. Ni ffprobe ni ffmpeg lo exponen y TagLib lo devuelve como frame
  desconocido, así que Surco lo lee byte a byte (`tags.ts:144-170`). Desde v1.18.0 lo
  escribe en TIT1 y GRP1 a la vez en MP3 y AIFF, y quita el TXXX espejo de ffmpeg
  (`tags.ts:1108-1120`); en WAV solo TIT1, porque Music no lee etiquetas de un WAV y un GRP1
  taparía la edición de otro programa.
- **Posición de vinilo:** un `"A2"` se escribe literal reescribiendo el frame
  TRCK. En M4A no sobrevive: el átomo `trkn` solo admite enteros
  (`tags.ts:507-516`).
- **Carátulas en el Finder para FLAC** (opcional, solo macOS): Finder y QuickLook
  nunca leen el bloque PICTURE de FLAC. Anteponer un tag ID3 con la carátula es
  la única forma de conseguir miniatura sin romper la reproducción. Es
  técnicamente off-spec, y por eso es opt-in (`flacFinderCover.ts:6-13`). **Desde
  el 27/10 también se aplica con la sincronización de Traktor activa**: un DJ que
  sincroniza con Traktor comprobó que Traktor conserva en su colección un FLAC con esa
  cabecera (`flacFinderCover.test.ts:150-151`). Antes se desactivaba. Las etiquetas que
  leen Traktor y rekordbox siguen en los comentarios Vorbis, y Surco los lee por delante
  de la cabecera.
- **APIC y GEOB son el mismo tipo para TagLib**, así que reemplazar la carátula
  con el setter genérico borraría los cues de Traktor. Se quita solo APIC
  (`tags.ts:519-524`).

### 8.5 Matriz de pérdidas

Actualizada 2026-09-02: dos celdas daban por perdido lo que hoy se escribe.
Revisada el 2026-09-23 para v1.0: `tags.ts` y `tagFields.ts` no cambiaron desde
v0.100.0, así que la tabla sigue en vigor. Revisada el 2026-10-21 para v1.9.0. `tags.ts`
solo cambió en la lectura (pasa al worker), las celdas siguen igual y se añade la fila de
rekordbox, cuyos cues y playlists no viven en el fichero. Revisada el 2026-11-04 para v1.23.0.
Se añade la fila de los cues de Serato, que sí viven en el fichero. Revisada el 2026-11-23: en una
sustitución, Serato también recibe la rejilla y los cues se mueven lo que se movió el audio
(`carrySeratoCues`, `ffmpeg.ts:3404-3414`); las celdas de la tabla no cambian. Revisada el
2026-11-23 para v1.43.0. Se añade la fila de las etiquetas que Surco no gestiona, que ahora
llegan a los cinco formatos con todos sus valores (§8, «Convertir conserva todas las
etiquetas»). No se ha comprobado con qué nombre quedan los nombres de orden de un MP3 o AIFF
que pasa a FLAC, porque esa ruta los deja a ffmpeg. Revisada el 2026-11-26 para v1.45.0: las
celdas no cambian. «Actualizar» sobre la copia de la biblioteca (§11, «Actualizar o sustituir la
copia») reescribe sus etiquetas en su formato con las mismas reglas de esta tabla, sin tocar su
audio, y conserva su ID3v2.3 y sus cues de Traktor (`21dbabb08`). Los cues de Traktor ya no se
mueven al guardar una pista sobre sí misma (§11, «Cue points de Traktor»). Revisada el
2026-11-30 para v1.46.0: las celdas no cambian. Lo que cambia es dónde cae el fichero (§1, «Dos
botones»): una pista que usa un programa se convierte en su propia carpeta y su programa la sigue,
y un archivo suelto en su formato se copia a la carpeta de salida con las mismas reglas de esta
tabla. Revisada el 2026-12-02 para v1.47.0: las celdas no cambian. Lo nuevo de los cues (rejilla a
mano, propuestas al abrir, ⌘S) se escribe en las bibliotecas como antes, y el recuento de frases al
guardar los cues solo toca el comentario del formulario, que sigue las reglas de esta tabla al
guardarse. Revisada el 2026-12-09 para v1.49.0, y las celdas no cambian. `tags.ts` no cambió desde
v1.48.0 y lo nuevo (el modo Reproductor, pistas repetidas en playlists, separadores, Renumerar)
solo lee el audio o escribe en las bibliotecas, nunca en las etiquetas del fichero. Revisada el
2026-12-23 para v1.55.0, y las celdas no cambian. El director de un MP3, AIFF o WAV ya no llega a
FLAC también como PERFORMER (§8, «Créditos»), y la Agrupación que Surco copia desde Music entra en
el fichero en su sitio, sin conversión (§8.6). Revisada el 2026-12-23 para v1.55.1, y las celdas no
cambian. Una pista de biblioteca convertida a otro formato se copia por defecto (§1, «Dos
botones»), con las mismas reglas de esta tabla, y deja intactos el fichero de origen y lo que los
programas guardan de él.

| Campo | MP3 | AIFF | WAV | FLAC | M4A/ALAC |
|---|---|---|---|---|---|
| 28 campos base | Sí | Sí | Sí (chunk `id3 `) | Sí | Sí |
| Carátula | Sí | Sí | Sí (vía `id3 `) | Sí | Sí |
| Rating | Sí | Sí | Sí | Sí | **No** (solo se escribe el `setRating` de ID3, `tags.ts:1584`) |
| Nº de catálogo | Sí | Sí | Sí | Sí | **Sí** (freeform) |
| Estilo, país, tipo de medio, URL Discogs | Sí | Sí | Sí | Sí | **Sí** (freeform) |
| Artista original, letrista, director, codificado por | Sí | Sí | Sí | Sí | **Sí** (freeform) |
| Total de pistas y de discos | Sí | Sí | Sí | Sí | Sí |
| Campos propios | Sí | Sí | Sí | Sí | **Sí** (freeform) |
| Etiquetas que Surco no gestiona, con todos sus valores | Sí | Sí | Sí | Sí | **Sí** (freeform) |
| Año original | Sí | Sí | Sí | Sí | **No** |
| Posición vinilo «A2» | Sí | Sí | Sí | Sí | **No** (solo dígitos) |
| Cues de Traktor | Sí | Sí | **Sí** | Sí | **No** |
| Cues y playlists de rekordbox | Sí | Sí | Sí | Sí | Sí |
| Cues de Serato | Sí | Sí | Sí | Sí | Sí |

Los cues y las playlists de rekordbox viven en su colección (`master.db`), no en el
fichero, así que ningún formato los pierde. Los conserva el repunte de §11, que da de alta
los cinco formatos (`FILE_TYPES`, `rekordboxDb.ts:62`). Sin la opción «Actualizar la
colección de rekordbox al convertir», apagada por defecto, la entrada sigue apuntando al
fichero antiguo.

Los cues de Serato (hot cues y bucles) pasan del origen a la salida en cualquier cruce de los
cinco formatos, ALAC incluido, movidos al reloj de Serato de la salida y adelantados lo que
corte un recorte del inicio; lo que caía dentro del corte se pierde (`carrySeratoCues`,
`seratoTags.ts:444`, enganchado en `ffmpeg.ts:3404`; matriz en `cueMatrix.test.ts:361`). Al
recodificar no se arrastra el resto de lo que Serato guarda en el fichero (onda, rejilla,
bloque antiguo) (`dropSeratoAnalysis`, `seratoTags.ts:335`); una copia en el mismo formato lo
deja tal cual. Una sustitución sí arrastra la rejilla de Serato, movida igual que los cues. No pasan con «limpiar metadatos», si se quitó su etiqueta, ni si el bloque antiguo de Serato
del origen no coincide con Markers2, porque Serato leería ese. La biblioteca de Serato no se
repunta al convertir, solo al sustituir (ver «Revisar las pistas sustituidas» y §13).

### 8.6 Agrupación copiada desde Music (solo macOS)

Nuevo en v1.55.0. **Escribe en ficheros del usuario sin que nadie lo pida**, así que va con
detalle. Music guarda la Agrupación de un WAV en su biblioteca y nunca en el fichero (medido: 589
WAV agrupados «Bases» en Music, ninguno con Agrupación en el disco), y las listas inteligentes de
Surco y los programas de DJ leen el fichero (`buildLibraryGroupingsScript`,
`appleMusicPlaylists.ts:613-641`). Surco copia la Agrupación de cada pista de Music a su fichero
cuando el fichero no tiene ninguna (`createGroupingFill`, `musicGroupingFill.ts:106`).

- **Cuándo.** Solo en macOS y solo si Music es parte del equipo del DJ, como fuente visible en la
  barra lateral o como destino de las conversiones (`groupingFillEnabled`,
  `musicGroupingFill.ts:46-54`). Una ronda a los 2 minutos de arrancar y otra 10 minutos después
  de acabar la anterior (`GROUPING_FILL_FIRST_MS`, `GROUPING_FILL_EVERY_MS`, `main/index.ts:1325-1326`;
  `scheduleGroupingFill`, `musicGroupingFillWiring.ts:103`). Cada ronda solo corre **con Music ya
  abierto**: lo pregunta sin abrirlo (`application "Music" is running`) y se para si Music se
  cierra mientras lee su biblioteca. La biblioteca se lee de una vez de su base de datos, sin
  Apple Events por pista, y los ficheros se localizan de 25 en 25 detrás de las lecturas de Music
  del propio DJ. Cada paso espera a que Surco no tenga el foco o el equipo lleve 60 s sin tocarse,
  y a que no suene nada en Surco (`djIdle`, `whenFillIdle`, `main/index.ts:1305-1322`).
- **Qué escribe.** Solo la Agrupación, y solo en un fichero cuya Agrupación esté vacía al leerlo
  justo antes, con la escritura condicionada a que siga vacía (`from: ''`,
  `musicGroupingFillWiring.ts:70-77`). Formatos MP3, AIFF, WAV, FLAC y M4A, y solo si el fichero
  ya tiene la etiqueta donde vive la Agrupación (ID3 en MP3, AIFF y WAV, comentario Vorbis en
  FLAC, átomos en M4A) o es un WAV con solo INFO, que recibe el chunk `id3 ` de §8.2
  (`groupingFillWritable`, `musicGroupingFill.ts:10`; `groupingHome`, `tagFieldSet.ts:369`). Se
  escribe en una copia temporal que se comprueba que decodifica y se renombra encima, y se relee
  para confirmar que llegó; los análisis en caché pasan a la fecha nueva (`rewriteTagFields`,
  `musicFieldWrite.ts`; `write`, `musicGroupingFillWiring.ts:65-88`). No guarda copia del fichero
  en Copias, a propósito: un WAV entero por un campo vacío llenaría el almacén
  (`keepsOriginal`, `musicFieldWrite.ts:38`, `:93`).
- **Lo que nunca hace.** No abre Music. No sobrescribe una Agrupación que el fichero ya tiene, ni
  siquiera distinta de la de Music. No toca un fichero que un deck, una escucha, una conversión u
  otra escritura de Surco tienen abierto, ni uno que Music ya no reproduce en esa ruta, comprobado
  justo antes de escribir (`busy`, `stillAt`, `musicGroupingFill.ts:159-187`). Dos entradas de
  Music sobre el mismo fichero con Agrupaciones distintas lo dejan sin tocar (`groupingWrites`,
  `:25-42`). Una pista sin fichero (streaming) no se vuelve a preguntar hasta que Music la cambie,
  un fichero que no se pudo leer o escribir dos veces se deja para la sesión, y un volumen de red
  que no responde en 2 s se salta en esa ronda (`MAX_FAILURES`, `:89`; `volumeAnswers`,
  `musicGroupingFillWiring.ts:132`). Al salir, Surco espera a la escritura que está aterrizando y
  no empieza otra (`stop`, `musicGroupingFill.ts:246`).
- **Después.** Cada 10 ficheros escritos se avisa a las listas inteligentes de Surco, que vuelven a
  leer esos ficheros (`tell`, `musicGroupingFill.ts:135-140`). No hay ningún aviso en pantalla; el
  registro de la app cuenta cada ronda. Lo ya resuelto se recuerda solo en memoria, así que tras
  reiniciar Surco vuelve a leer los ficheros, sin reescribir los que ya tienen Agrupación.

No hay ajuste propio para apagarlo: solo se apaga ocultando Music de la barra lateral y sin
usarlo como destino. Solo hay tests (`musicGroupingFill.test.ts`, `groupingFillWrite.test.ts`,
`musicGroupingFillWiring.test.ts`); los 589 WAV son la medida que motivó la función, no una
prueba de la copia sobre la biblioteca real.

---

## 9. Proveedores externos

| | Discogs | Bandcamp | Deezer | Beatport | MusicBrainz | Apple Music |
|---|---|---|---|---|---|---|
| Sello y nº de catálogo | Sí | No | No | Sí | Sí | Solo sello (del copyright) |
| Formato del lanzamiento | Sí | No | No | No | Sí | No |
| Duraciones de pista | Sí | Sí | Sí | Sí | Sí | Sí |
| Créditos de composición | Sí | No | No | No | No | No |
| BPM, tonalidad, mix e ISRC | No | No | No | **Sí** | No | No |
| Búsqueda por ISRC | No | No | **Sí** | No | No | No |
| Requiere token | Opcional (obligatorio para auto-emparejar) | No | No | **Cuenta de Beatport** (gratuita vale) | No | No |

**Discogs** funciona sin configurar nada con una clave compartida (60 req/min
entre todos los usuarios); un token propio da su propio cupo. Las credenciales
compartidas van en el binario y son extraíbles: el código las trata como públicas
(`discogs.ts:18-23`).

**Auto-emparejar pide token propio solo si Discogs es una de las fuentes**, para no
agotar el cupo compartido con un barrido de importación entera; sin Discogs entre
las fuentes (Bandcamp, Deezer, MusicBrainz o Apple Music) funciona sin token (`shared/autoMatch.ts:21-27`). El tooltip de la pista
auto-emparejada nombra la fuente real de la que vino, y el buscador dice «Busca en
tus fuentes o pega un ID de release de Discogs…» en vez de nombrar solo Discogs.

**Bandcamp no tiene API pública.** Se usa el mismo endpoint de autocompletado que
su buscador y se parsea el JSON incrustado en la página. Ambos son no oficiales y
pueden cambiar sin aviso; el parseo es defensivo (`bandcamp.ts:9-12`).

**Deezer** señala errores dentro de respuestas 200, y distingue cuota agotada de
un ISRC que simplemente no tiene (`deezer.ts:11-13`). Desde v1.46.0 un álbum que Deezer retiró
(sigue saliendo en la búsqueda, pero su página no trae nada) da el error «Deezer ya no tiene este
álbum.», se pregunta una sola vez por sesión y no se guarda en caché como un lanzamiento sin
título (`getRelease`, `deezer.ts:240-257`).

**Beatport** no tiene API abierta: Surco busca con la cuenta del usuario, que se
conecta en Ajustes → Fuentes. La contraseña se guarda cifrada con el llavero del
sistema y solo en ese equipo; si el sistema no puede cifrar, no se guarda
(`beatportCredentials.ts:26-33`). Sale **apagado** (`settings.ts:53`), y sin cuenta
conectada queda fuera del auto-emparejado aunque esté marcado como fuente
(`usableProviders`, `shared/autoMatch.ts:14-19`). Cada pista trae BPM, tonalidad (convertida a la
notación elegida, `providers/index.ts:126-131`), mix e ISRC (`beatport.ts:157-160`); un
campo fuera de la lista de importación no se toca. Entre versiones con el mismo
título se preselecciona la que nombra el fichero, y el mix se añade al título
salvo «Original Mix» (`lib/release.ts:237-242`). En la lista de resultados va
detrás de Discogs, Bandcamp y Deezer (`renderer/src/lib/release.ts:435-442`).

**Canciones agrupadas en Discogs.** Discogs guarda algunas suites y popurrís como una fila sin
posición con las canciones dentro. Al cargar el disco esas canciones ocupan el sitio de la fila, y
las partes de un mismo surco (A2.1 y A2.2, o A1a y A1b) quedan como una sola pista con el título y
la duración de la fila (`openIndexRows`, `renderer/src/lib/indexRows.ts`).

**MusicBrainz** es el catálogo abierto de la comunidad. Sale **encendido** para todos:
en instalaciones nuevas por defecto (`shared/defaults.ts:80`) y en las existentes con
una migración de una sola vez; si el usuario lo desmarca no vuelve a aparecer
(`settings.ts:684-685`). Su API pide una petición por segundo, así que cada búsqueda
cuesta al menos un segundo por peldaño. Con artista y título en las etiquetas busca la
grabación por esos campos, primero sin recopilatorios, porque un tema de baile sale en
cientos y llenan la lista antes que el single original (`musicbrainz.ts:315`). El texto
libre busca a la vez en título, artista y disco (`musicbrainz.ts:220-232`). Si el texto
libre no lleva el artista de la pista (lo escribió el usuario sin las etiquetas), pregunta
primero al índice de lanzamientos y después al de grabaciones, porque un texto así nombra
un disco tanto como una canción (`musicbrainz.ts:276-277`). **Distingue las ediciones**:
el título de cada fila lleva la desambiguación de MusicBrainz («special edition», «dutch
pressing»), y una edición entre corchetes en la etiqueta de álbum («Duran Duran (Deluxe
Edition)») se busca sin ella pero puntúa primero la edición que la nombra
(`musicbrainz.ts:155-163`, `:209-215`, `:296-306`). Las carátulas vienen de Cover Art
Archive: la miniatura es la del álbum, que existe en cuanto alguna edición tiene imagen
(`musicbrainz.ts:141-145`), y una edición sin carátula propia toma la del álbum solo si
responde (`musicbrainz.ts:436`). Va justo antes de Apple Music en la lista
(`renderer/src/lib/release.ts:440`).

**Apple Music** usa la API pública de búsqueda de iTunes, sin cuenta ni clave. Sale
**encendido** para todos, en instalaciones nuevas por defecto (`shared/defaults.ts:81`) y
en las existentes con la misma migración de una sola vez (`settings.ts:690-691`). Apple
ordena los resultados por popularidad y no por parecido, así que cada consulta pide 200
canciones (`itunes.ts:114`) y se queda solo con las que nombran todas sus palabras en el
artista, el título o el disco (`itunes.ts:86-101`); después las agrupa por disco
(`itunes.ts:66-84`). Busca primero en la tienda del país del sistema (`US` si el sistema no
lo dice) y, si esa tienda no trae nada, prueba la del Reino Unido y luego la de Estados
Unidos (v1.43.0; `FALLBACK_STORES`, `itunes.ts:19-28`, recorridas en `:132-135`); abrir un
disco sigue el mismo orden hasta la tienda que lo tiene (`getRelease`, `itunes.ts:216-225`).
Es una API web sin nada del sistema, así que funciona igual en Windows que en macOS, y no hay
ninguna condición de plataforma en `itunes.ts` ni en su entrada de `providers/index.ts:152`.
Apple no publica su límite, que ronda las 20 peticiones por minuto, y Surco va a 3 cada 9
segundos (`itunes.ts:32`, `itunesLimiter.ts:3-4`); un 403 o un 429 se reintenta con espera
creciente (`itunes.ts:39-43`). Trae la fecha entera, el género, el tracklist con duraciones y
la carátula a 3000 px (`mapRelease`, `itunes.ts:172-204`). El sello sale del copyright sin el
«℗ 2020» del principio (`itunes.ts:167-170`), y no hay número de catálogo, BPM, tonalidad ni
ISRC. Va la última en la lista (`renderer/src/lib/release.ts:441`).

### La escalera de búsqueda

Los nombres de ficheros descargados traen ruido que hunde la búsqueda. Surco
construye una lista ordenada de consultas y se queda con la primera que devuelve
algo: campos estructurados, luego búsqueda dentro de tracklists, luego recorte de
palabras finales, luego texto libre (`discogs.ts:290-408`).

**Archivo sin etiquetas** (v1.42.0). La búsqueda sale del nombre del archivo, sin la cara del
vinilo delante (`A1.`, `B2.`). Si el nombre no dice el artista y la carpeta se llama
«Artista - Álbum», se busca por esa carpeta, sin el año entre paréntesis
(`folderQuery`, `renderer/src/lib/filename.ts:14`).

**Solo cuenta un peldaño que nombra al artista.** En Bandcamp, Deezer, Beatport, Apple
Music y el texto libre de MusicBrainz, cuando las etiquetas traen artista, un peldaño solo vale si
alguna fila nombra a alguno de sus actos (una colaboración se parte por comas, «&»,
«feat.» y demás; «Pro-Active» y «Proactive» cuentan igual); si ninguno lo nombra, esa
fuente se queda vacía en vez de enseñar discos ajenos (`searchQuery.ts:107-181`). En un
barrido de 120 pistas reales de la biblioteca, las respuestas que solo traían discos
ajenos bajaron del 25-39 % al 0-11 % según la fuente, sin perder ninguna que nombrara
al artista (`npm run search-sweep`, `searchSweep.test.ts`). Discogs y los peldaños por
campos de MusicBrainz no pasan por esta regla: ya fijan el artista en la consulta.

**Buscar primero por álbum** (Ajustes → Fuentes, apagado por defecto). Con artista y
álbum en las etiquetas, Discogs y MusicBrainz buscan primero ese disco por sus campos
(`discogs.ts:319-346`, `musicbrainz.ts:296-312`), y el resto prueba «artista álbum» como
primer peldaño (`searchQuery.ts:44`); si no aparece un disco del artista, sigue la
búsqueda por pista de siempre. Un álbum igual al título o vacío se ignora. Una edición
entre corchetes en la etiqueta se reintenta sin ella en las dos fuentes.

**Filtro de formatos** (Ajustes → Fuentes, «Mostrar solo estos formatos»: vinilo,
CD, digital, casete). Limita a la vez los resultados de Discogs y de MusicBrainz
(`discogs.ts:79-82`, `musicbrainz.ts:190-207`); las demás fuentes no saben el formato
del lanzamiento y no se filtran. Con las dos fuentes apagadas el control de Ajustes queda
deshabilitado y lo dice.

**Catálogos y formatos en la columna de resultados** (v1.47.0). Bajo la caja de búsqueda, la
columna lleva el menú «Catálogos», con «Todos» y una fila por catálogo, que elige dónde busca, y
el menú de formatos (`discogs-catalogs`, `discogs-format-filter`, `DiscogsPanel.tsx:690-781`).
Tras una búsqueda, cada catálogo encendido dice cuántos resultados trajo y «Todos» el total
(`countOf`, `DiscogsPanel.tsx:249`). Un clic enciende o apaga un catálogo, sin dejar ninguno
apagado del todo, y ⌥ clic deja solo ese (`catalogsAfter`, `lib/catalogScope.ts:7-17`); el menú
de formatos funciona igual y solo sale con Discogs o MusicBrainz encendidos. Los dos escriben los
mismos ajustes que Ajustes › Fuentes, `searchProviders` y `discogsFormats` (`saveSearchProviders`,
`saveDiscogsFormats`, `App.tsx:1115-1124`), y Beatport solo se ofrece con la cuenta conectada
(`Editor.tsx:2128-2130`). Apagar un catálogo quita su sugerencia y su fila abierta, y uno que se
vuelve a encender mete sus resultados en la lista al momento. Si nada responde en los catálogos
elegidos, lo dice («Nada en … para esta búsqueda.»). Sustituye a la fila de fuentes que filtraba
los resultados.

**El auto-emparejado tiene sus propios catálogos** (v1.47.0). `autoMatchProviders`
(`shared/types.ts:200-204`) guarda en qué fuentes busca el auto-emparejado; sin él, usa
`searchProviders` (`shared/autoMatch.ts:10-12`). Ajustes › Fuentes y el asistente escriben los
dos, y el menú de la columna fija la lista del auto-emparejado antes de cambiar la suya, así que
elegir catálogos para mirar no cambia lo que busca el barrido ni lo vuelve a lanzar
(`App.tsx:1115-1120`).

**Lo que escribes manda.** Si el usuario escribe en la caja una búsqueda que no nombra
el artista y el título de la pista seleccionada, se busca sin sus etiquetas, para que
no arrastren los resultados a su propio disco. Si lo escrito nombra el artista y el
álbum de la pista pero no la canción, se busca ese disco, aunque «Buscar primero por
álbum» esté apagado (`lib/autoMatch.ts:80-116`, `providers/index.ts:39-45`). Y los
resultados de una búsqueda escrita se ordenan por cuánto del texto escrito cubre cada
fila, no por las etiquetas del fichero (`typedCoverage`, `release.ts:456-472`). La
búsqueda automática sigue usando siempre las etiquetas.

**Descargas de sello y promo.** Cuando la etiqueta pone el sello como artista y el
título trae «Acto - Pista» («HH Traxx» / «Francesco Donadoni - Funky Roll»), tras las
búsquedas precisas con la etiqueta tal cual se repiten las mismas con el acto y la
pista que nombra el título, saltando un «Preview - » de Bandcamp delante
(`discogs.ts:364-375`, `shared/searchClean.ts:174-177`). Va después, así que un
fichero bien etiquetado se resuelve igual que antes.

**El álbum de la etiqueta como último peldaño de Discogs** (v1.45.0). Con «Buscar primero por
álbum» apagado, el álbum de la etiqueta viaja igualmente a Discogs, solo a Discogs, como
`fallbackAlbum` (`providers/index.ts:76-82`). Se prueba después de todas las búsquedas por
artista y título y antes del texto libre, con la misma búsqueda por campos y por año que «Buscar
primero por álbum» (`searchAlbum`, `discogs.ts:332-344`, `:384-386`). Sirve para un título mal
escrito («Blazzer» por «Blazer»), que fallaba en todos los peldaños y acababa en homónimos de otros
artistas por el texto libre. Como el campo de artista de Discogs casa de forma laxa («Elastica»
traía a La Banda Elastica), la respuesta solo vale si alguna fila acredita al propio artista de la
etiqueta, sin el «*» de las variantes de nombre ni el «(2)» de los homónimos (`creditsArtist`,
`searchQuery.ts:156-160`); si no, sigue el texto libre. Con «Buscar primero por álbum» encendido
no cambia nada: el álbum ya va primero.

**Páginas de sello en Bandcamp** (v1.43.0). La página de un sello pone el sello como artista y
deja el acto delante de cada título («Artista - Pista»). Cuando ese prefijo es, sin contar
mayúsculas, espacios ni tildes, el artista del fichero, Surco lo saca del título y lo pone de
artista de la pista, y el nombre de la página pasa al campo Sello si el lanzamiento no traía
ninguno; así el sello ya no acaba como artista (`readLabelPage`, `renderer/src/lib/labelPage.ts:32-53`).
Si solo algunas pistas son del acto (un recopilatorio del sello), el lanzamiento se queda sin
artista de álbum y el fichero conserva el suyo. Vale para cualquier fuente salvo Discogs, y se
aplica al puntuar y al aplicar, en el editor (`useDiscogsBrowser.ts:590`), en el barrido
(`lib/autoMatch.ts:326`, `:386`) y en las filas del álbum, con el artista de cada fichero
(`AlbumMatchRows.tsx:60`). Además, una coincidencia de una fuente que no es Discogs cuyo
lanzamiento o pista nombra a otro artista que el del fichero nunca se aplica sola y se queda
«Por confirmar» aunque las duraciones cuadren (`contradictsFileArtist`,
`renderer/src/lib/release.ts:353`, `:361`). Un resultado sin artista no contradice a nadie.

**Orden de resultados.** Un disco acreditado al artista del fichero («Artista - …»)
sube por delante de otro que solo lo nombra más adelante, como un remix o un bootleg
que lleva el nombre entero del original (`release.ts:492-500`). Las respuestas de cada
fuente entran en su puesto según llegan, sin reordenar al final, y la que llega tarde
a una lista ya visible se marca un momento.

Diez limpiadores distintos, cada uno con su razón (`shared/searchClean.ts`). El
detalle del cuidado: el patrón de código de catálogo es deliberadamente estrecho
para no comerse nombres de artista numéricos — U2, M83, 808 State, Blink-182,
Apollo 440 y Sum 41 quedan todos fuera.

### Emparejado por duración

Dos escenarios con pesos distintos:

| Señal | Una pista | Álbum entero |
|---|---|---|
| Título | 0.45 | 0.25 |
| **Duración** | 0.40 | **0.65** |
| Posición | 0.10 | 0.05 |
| Artista | 0.05 | 0.05 |

Al emparejar un álbum entero el título suele ser el nombre del disco repetido en
cada fichero, así que no distingue los cortes; la duración medida sí
(`assign.ts:11-14`).

**Ventana proporcional:** ≤2 s es coincidencia perfecta, y la ventana de fallo
crece con la pista (4%, topado a 20 s) porque los rips de vinilo derivan
proporcionalmente. Caso real: un rip de 6:48 de un corte listado como 7:02 se
puntuaba a cero con ventana fija (`release.ts:128-135`).

**Un lanzamiento nuevo deshace el anterior** (v1.14.0). Al aplicar otro lanzamiento, cada
campo que el anterior escribió y que nadie ha tocado vuelve a su valor previo, también la
referencia de Discogs y la carátula, y lo que el DJ cambió se respeta
(`withoutPrevious`, `release.ts:708`). Antes, aplicar el bueno después de uno equivocado
dejaba el sello, el catálogo, el país y la carátula del equivocado. Vale en el editor, el
panel de álbum, el barrido y al aceptar una revisión, y se guarda en la sesión.

**Carátulas de baja resolución** (v1.41.0 en el barrido). Con «Sustituir carátulas de baja
resolución al aplicar un disco» (Ajustes › Carátula, apagado por defecto,
`replaceLowResCover`, `main/settings.ts:155`), una carátula propia del fichero con el lado
menor por debajo de 500 px se cambia por la del lanzamiento (`MIN_COVER_PX`,
`lib/quality.ts:122`; `keepCoverArg`, `lib/coverSource.ts:27`). El editor ya lo hacía
(`Editor.tsx:829`); desde v1.41.0 también el barrido de auto-emparejado, aceptar una revisión
y el panel de álbum (`lib/autoMatch.ts:145`, `:200`; `AlbumMatchRows.tsx:101`). Con el ajuste
apagado la carátula del fichero se queda siempre, también una pequeña.

**Guarda de corroboración:** una coincidencia solo se aplica sin supervisión si
hay evidencia independiente del título — duraciones en ambos lados, el artista
coincidiendo, o el número de catálogo. Sin eso queda «Por confirmar», porque un
release sin duraciones puntúa 1.0 solo por el título y los títulos de una palabra
existen en decenas de discos no relacionados (`release.ts:290-298`). Desde v1.17.0 el
resultado de búsqueda solo lleva «Mejor coincidencia» con esa misma corroboración, no por
compartir el título (`DiscogsPanel.tsx:329`).

**Duración que no cuadra** (v1.17.0). Si una pista del lanzamiento dura bastante más o
menos que el fichero, la fila lleva un aviso con la duración del fichero, en el panel de
búsqueda (`editor.lengthMismatch`, `DiscogsPanel.tsx:304-306`) y en las filas del álbum
(`match.lengthMismatch`, `AlbumMatchRows.tsx:125`), para no aplicar otra edición sin verlo.

**BPM y tonalidad propios se quedan** (v1.17.0). Aplicar un lanzamiento solo rellena BPM y
tonalidad si la pista no los tiene (`release.ts`, `base.bpm || track?.bpm`).

**«Restaurar las etiquetas de antes»** (v1.17.0 bajo cada campo; desde v1.43.0 una sola acción en
«Más»). Tras aplicar un lanzamiento con una pista, «Más» ofrece devolver de una vez los campos que
cambió y siguen con lo que escribió (los que el usuario retocó después no se tocan), en un solo
paso de Deshacer (`restorableRelease`, `Editor.tsx:1410-1424`; entrada `restore-release`,
`:1630-1641`). Un campo que el lanzamiento rellenó vuelve a quedar vacío. La acción solo sale
mientras quede alguna etiqueta que escribió el lanzamiento. El ID y la dirección de Discogs vuelven
con las demás, pero solos no la mantienen. Con varias pistas no sale.

**Restaurar un campo** (v1.17.0 como línea «Antes:» bajo cada campo; ahora una flecha dentro del
campo). Cada campo en el que el lanzamiento sustituyó un valor que había, y que sigue con lo que
escribió, lleva una flecha siempre visible que devuelve solo ese campo, en un paso de Deshacer
propio; su tooltip dice qué valor devuelve. Si el campo tiene menú «…», «Restaurar» es además su
primera fila y hace lo mismo. Los campos que el lanzamiento rellenó desde vacío y el ID y la
dirección de Discogs no la llevan. La flecha va a la izquierda de las llaves del formato y del
«…», que no se mueven de sitio, y el campo no cambia de ancho. Con varias pistas no sale
(`editor.restoreField`, `restoreNotes` en `Editor.tsx`, `Field.tsx`, `FieldInsertMenu.tsx`).

**Las demás fuentes, con listón propio.** Discogs va siempre primero por ser la fuente
curada; Bandcamp, Deezer, Beatport, MusicBrainz y Apple Music solo se prueban si Discogs no
encuentra nada y el fichero tiene duración. Para aplicarse sola, una coincidencia de
cualquiera de ellas necesita un 92 %
(`lib/autoMatch.ts:420-423`). Por debajo, o si no llega a ese listón, se propone como
«Por confirmar» solo si el artista coincide; sin artista es ruido (resubidas,
sesiones con el nombre de la pista) y se descarta. Una sugerencia de Discogs manda
sobre una de cualquier otra fuente (`lib/autoMatch.ts:480-486`).

**Lo editado a mano se queda** (v1.43.0). Cambiar a mano un campo que escribe un lanzamiento
(título, artista, álbum y los demás de `RELEASE_WRITTEN_KEYS`, `renderer/src/lib/release.ts:606`)
marca la pista como editada (`isHandEdit`, `lib/autoMatch.ts:62-66`; `markHandEdited`,
`App.tsx:2102`), desde el editor de una pista, el de varias, pegar metadatos, buscar y
reemplazar, rellenar desde el nombre y los botones de Tag (`deriveTracksUndoable`, `:2117`). Una pista marcada queda fuera de todo auto-emparejado, del barrido
(`tracksToAutoMatch`, `lib/autoMatch.ts:52`), de la escritura del barrido que llega tarde
(`useAutoMatch.ts:250`) y del de la pista abierta (`Editor.tsx:983`). La valoración, el
comentario y los campos propios no la marcan. El barrido, la limpieza al cargar, aplicar un
lanzamiento y ⌘Z tampoco, porque no son el DJ reetiquetando. Mientras se escribe en el editor de
varias pistas, ninguna de las seleccionadas entra en el barrido.

**Contradicción de título:** tres rips distintos colapsando sobre una misma
entrada de «Rocket Man» fue el bug que motivó esta guarda (`assign.ts:44-48`).

---

## 10. Orígenes

Además de arrastrar ficheros o elegir una carpeta, en macOS se puede cargar una
**lista de reproducción de Apple Music** (`appleMusicPlaylists.ts`). Fuera de macOS
el botón no existe — no se enseña deshabilitado, porque no hay nada que el usuario
pueda configurar para que funcione, igual que el destino de Apple Music.

**Una carpeta entra en orden natural** (v1.37.0): la pista 2 antes que la 10, por carpeta y
subcarpeta (`naturalOrder`, `main/expand.ts`). Si una carpeta abierta o soltada no tiene
ningún audio, un aviso lo dice en vez de no hacer nada (`notices.noAudioFound`, `App.tsx`).

Se ofrecen solo las listas del usuario (`every user playlist`): la biblioteca entera
no es una selección, y las listas inteligentes que Music trae de fábrica son consultas.

**El selector se agrupa por carpetas, plegables.** Se lee la carpeta padre de cada
lista (`appleMusicPlaylists.ts:27-34`). La carpeta va al final de la fila y el
identificador persistente, que tiene forma fija, se localiza esté donde esté: así un
nombre de carpeta con un tabulador dentro no parte la fila. Las filas escritas antes de
que se leyeran las carpetas siguen cargando (`appleMusicPlaylists.ts:55-59`).

**Qué se importa:** los ficheros que la lista referencia en disco. Las pistas en
streaming y las de iCloud sin descargar no tienen fichero: se cuentan y se dicen en
el aviso posterior, en vez de desaparecer en silencio.

**La pista conserva su formato.** Una pista importada es parte de una colección que
el usuario ya tiene ordenada, así que el botón dice «Actualizar» y reescribe el mismo
formato en vez de convertir al destino por defecto. Solo convierte si el usuario elige
un formato a mano (`format.ts:79`).

**Se rellena lo que el fichero no trae.** Grouping, año, comentario, nº de pista y
disco, BPM y rating se leen también de Music y llenan los campos vacíos
(`appleMusicFill.ts:32`). **Manda siempre el fichero**: es lo que leen los demás
programas del usuario. Medido sobre una biblioteca real: un WAV sin etiquetar lleva
título, artista, álbum, año y género, mientras Music guarda además el grouping.

**También sin importar la lista.** Un fichero arrastrado o abierto desde una carpeta
que está en la biblioteca de Music recibe el mismo relleno, carátula incluida, al
abrirlo en el editor (`useAppleMusicFill.ts:22`, `appleMusicFill.ts:54`). Solo vale
la entrada cuyo fichero es ese mismo: la coincidencia con la biblioteca es por título,
artista y duración, así que otro rip de la canción también coincide y su grouping y su
arte describirían un fichero que el usuario no cargó (`appleMusicPlaylists.ts:262`).
Una carátula quitada a mano no vuelve, y si Music no añade nada la pista no queda con
cambios pendientes.

**Y desde rekordbox y Traktor.** Al abrir una playlist de cualquiera de los dos, las pistas que ya
estaban en la lista reciben el BPM, la tonalidad y las estrellas de su colección, solo en los campos
vacíos, igual que las que entran nuevas (`fillsLoaded`, `lib/sourcePrograms.ts`). No cuenta como
edición y solo pasa al abrirla: un campo vaciado a mano no vuelve al reordenar.

**El rating solo viaja si lo puso el usuario.** Music calcula uno propio y lo reporta
igual (`rating kind: computed`); en una lista real de 400 pistas, ninguna tenía rating
propio. Importar los calculados estamparía estrellas que nadie dio.

**Cada pista queda atada a su entrada de Music** por su persistent ID, así que
convertirla actualiza esa entrada en vez de añadir una segunda copia de la canción.
La atadura sobrevive a cerrar y reabrir la aplicación (`sessionEdits.ts`).

**La carátula que falta se toma de Music, después de enseñar las filas.** Desde v1.16.0
abrir la lista ya no espera a leer cada fichero: las filas salen en cuanto Music da la
lista, y la carátula de las que no traen arte propio se pide a Music por lotes de 10, las
visibles primero y solo las de la lista abierta (`useAppleMusicArtwork.ts:23`,
`applemusic:artwork`). Antes, una lista de 406 pistas en un NAS tardaba 94 s en enseñar la
primera fila; ahora 13 s, medido el 28/10. Si se convierte una pista cuya carátula aún no
ha llegado, se pide justo antes de convertir, así que el fichero convertido no sale sin
ella (`withMusicCover`, `useAppleMusicArtwork.ts:61`; lo fija el escenario
`musicPlaylistSet.test.tsx`). La portada se pinta en la fila, no solo en la ficha.

**Las listas largas salen por tramos** (v1.16.0). Music tarda unos 27 ms por pista en
resolver dónde está cada fichero de un NAS: la lista «Music» de 2.044 pistas tardaba 114 s
en dar algo. Se lee en tramos de 200 (`MUSIC_STRETCH`, `useSourceBrowser.ts:55`;
`buildPlaylistTracksScript`, `appleMusicPlaylists.ts:80`) y las filas aparecen según
llegan: las primeras 200 a los 4 s, medido el 29/10. Un tramo que falla se pide otra vez
antes de dar la lista por fallida. Mientras se relee al volver a la ventana, la lista no
encoge al primer tramo, y el aviso de pistas sin fichero espera a tenerlos todos.

**Una petición a Music cada vez** (v1.16.0). Music atiende de una en una; quince lecturas
mandadas a la vez esperaban dentro de Music hasta caducar todas (−1712) y no abría ninguna
lista. Ahora van en cola (`musicReads`, `appleMusicIpc.ts:178`), las listas antes que las
carátulas, la lectura de una lista que el usuario ya dejó y aún esperaba turno se descarta,
y varias peticiones del listado de listas comparten una sola.

**Trampas de AppleScript, medidas contra Music en macOS 26:**

- `count of tracks of every user playlist` **no devuelve una lista**, sino un único
  número: indexarlo tumbaba el volcado entero con «Can't make item 1 of 0 into type
  Unicode text. (-1700)». Se cuenta lista a lista (`appleMusicPlaylists.ts:12`).
- `POSIX path` dentro del bloque `tell application "Music"` devuelve cadena vacía
  **sin error**: es una coerción del sistema, no de Music. Cada pista parecía no tener
  fichero, y una lista de 400 ficheros reales importaba 0 (`appleMusicPlaylists.ts:66`).
- Leer pista a pista cuesta **10x**: 14,34 s contra 1,39 s en una lista de 400, con el
  mismo resultado. Se piden las propiedades en bloque, por tramos (arriba).
- Un tramo de **una sola pista** devuelve el valor suelto, no una lista de uno, y
  `item 1 of alias` tumbaba la lectura (−1728). Se convierte a lista **fuera** del bloque
  de Music (`if class of … is not list`, `appleMusicPlaylists.ts:120`): pedirle a Music
  `(… of tracks f thru u) as list` le encargaba la conversión a él, y bajo carga falló un
  tramo con «Can't make «class pPIS» … into type Unicode text» (−1700).

Los campos viajan separados por los caracteres de control *unit separator* y *record
separator*, no por tabulador y salto de línea: el grouping y el comentario los escribe
el usuario y pueden contener ambos (`appleMusicPlaylists.ts:145`).

### Playlists de rekordbox en la barra lateral

Nuevo en v1.9.0. La barra lateral (`SourceRail.tsx`) lleva primero la lista de trabajo de
siempre y después las bibliotecas encontradas en el equipo, Apple Music solo en macOS y
rekordbox si hay colección. Una fuente que el equipo no tiene no se dibuja.

**Lectura de solo lectura.** El árbol y las filas se leen de `master.db` abierto en solo
lectura, así que navegar nunca puede dañar la colección (`rekordboxPlaylists.ts:25`). Se
listan carpetas, playlists normales y, desde v1.35.0, listas inteligentes (`Attribute IN (0, 1,
${SMART}, ${CLOUD_SYNCED})`, `:76`). Desde v1.47.0 entran también las playlists que rekordbox marca
con `Attribute = -128` cuando se sincronizan con Cloud Library Sync, que rekordbox enseña como
playlists normales y Surco ya no se saltaba; se leen, se editan y se exportan como cualquier otra
(`CLOUD_SYNCED`, `IS_PLAYLIST`, `rekordboxPlaylists.ts:44-48`; `nodeAttribute`,
`rekordboxPlaylistEdit.ts:63`), y una marcada para el USB en el fichero de sincronización del
pendrive sigue marcada (`rekordboxStickSync.ts:113`). El orden es el de rekordbox, y los separadores se reconocen por lo que son
(pista de 2 s o menos sin título), no por dónde viven (`:32`). Desde v1.48.0, una playlist vacía
cuyo nombre son solo rayas (al menos tres de `-`, `─`, `—` o `_`, como «-----») se dibuja como una
línea divisoria en el árbol de la barra lateral, de esta o de cualquier fuente, porque rekordbox no tiene separadores de playlists y así los hacen
los DJ; sigue siendo su playlist y se selecciona, se renombra, se borra y se mueve. Los nombres
de estrellas, como «*****», siguen siendo playlists (`isSeparatorPlaylist`,
`lib/separatorPlaylist.ts:6-10`; `SourceTree.tsx:407`). Lo mismo en el selector del USB, el
asistente de sesión, el campo Playlists del editor y «Añadir a playlist» (`CheckTree.tsx:84`, `PlaylistTree.tsx:48`,
`TrackContextMenu.tsx:265`).

**Listas inteligentes** (v1.35.0). rekordbox no guarda sus pistas, solo las reglas, así que
Surco las traduce a una consulta sobre la colección (`smartListContent`,
`rekordboxSmartList.ts:164`) y la lista se abre con las pistas que las cumplen. Lee los 23
campos de rekordbox, incluidos BPM, estrellas, duración, color, My Tag y las fechas, y deja
fuera las pistas de streaming, como rekordbox. Sus reglas no se editan: sin arrastrar,
sin soltar pistas y fuera de los destinos (`smart`, `SourceTree.tsx:409-437`). Desde v1.37.0 su
menú ofrece renombrar y borrar (`renamable`, `rekordboxPlaylistEdit.ts`), sin «Pegar tracklist…»
(`SourceTree.tsx:859`). Se exportan a un USB
con las pistas que cumplen las reglas (`smartPlaylistContent`, `usbExportSource.ts:161`). Las
cuentas cuadran con rekordbox en tres listas de prueba de una colección real (1.837, 2.113 y 679
pistas). Una lista cuyas reglas no se entienden no se muestra, en vez de mostrarse mal
(`count === null`, `rekordboxPlaylists.ts:95`).

**Listas inteligentes de Engine DJ**. Engine las guarda aparte de sus playlists, en la tabla
`Smartlist`, y Surco las enseña en el árbol donde Engine las pone, entre o detrás de las
playlists de su carpeta y en su orden (`smartListsByParent`, `enginePlaylists.ts:124`; `90c22357c`).
Un grupo con solo listas inteligentes se ve como carpeta, como en Engine (`1f86c345b`). Como en rekordbox, solo hay reglas,
y Surco las traduce a una consulta sobre la colección (`engineSmartListContent`,
`engineSmartList.ts:118`). Lee los 14 campos de Engine (álbum, artista, comentario, género,
sello, título, tipo de fichero, BPM, año, duración, estrellas, fecha de alta, tonalidad y
rejilla) y las abre con la pista más nueva primero (`readSmartRows`, `enginePlaylists.ts:358`).
Hasta v1.53 eran de solo lectura. Desde v1.54.0 se renombran, se mueven en el árbol y se borran
como Engine (ver «Playlists de Engine DJ» en §11); siguen sin admitir añadir, quitar, reordenar ni
pegar pistas, porque las llenan sus reglas, y el proceso principal rechaza esos cambios
(`touchesSmartList`, `engineEdits.ts`). Se exportan a un USB con las
pistas que cumplen las reglas (`engineUsbSource.ts:56`). Una lista con la regla de Stems sale
en el árbol pero se abre vacía, porque solo Engine sabe qué pistas tienen stems, y lo dice en
una línea (`sources.engineStems`, `openNeedsStems`, `App.tsx:3139`). Una lista con cualquier
otra regla que no se entienda no se muestra.

**Listas inteligentes de Surco** (v1.55.0). Son otra cosa que las dos anteriores. Las reglas viven
en Surco, se evalúan sobre las etiquetas del fichero y cada programa recibe una playlist normal que
Surco mantiene llena; se crean desde el árbol de cada programa y se describen en §11, «Listas
inteligentes de Surco». En el árbol llevan el mismo embudo gris que las nativas, y solo su menú, con
«Editar reglas…», las distingue (`source-node-surco-smart-icon`, `SourceTree.tsx:834-841`;
`ea747cf1e`; el diseño pedía el embudo en acento y se cambió a gris el 21/12).

**Cada fila trae lo de rekordbox**, con título, artista, duración, carátula, una onda pequeña
sacada de su análisis (o la de Surco en caché si el análisis está dañado) y las hot cues como
muestras de color, o la marca de «no analizada». Las pistas sin fichero en el disco se
cuentan en un aviso (`sources.missing*`).

**Añadidas recientemente** (nuevo en v1.10.0). Va con un reloj, en Apple Music la primera del
árbol y en los programas de DJ, desde v1.54.0, detrás de «Todas las pistas» y delante de «Para
revisar» y Matching (`0ea38a535`; en v1.53.0 iba detrás de «Para revisar»)
(`shownTree`, `useSourceBrowser.ts:301-335`), y
lista las pistas que entraron en la colección en los últimos 30 días, de la más nueva a la
más antigua (`StockDate`, `RECENT`, `rekordboxPlaylists.ts:171`, `:194`). Es de solo lectura: no se
renombra, no se borra, no se reordena y no se le añaden pistas. Al abrir un programa de DJ
sin playlist elegida se abre en «Todas las pistas», la primera del árbol, y en nada si la
colección está vacía. La playlist que el DJ eligió antes sigue mandando al volver. Apple Music
se sigue abriendo en «Añadidas recientemente», que va encima de su biblioteca
(`startingPlaylist`, `useSourceBrowser.ts:279-290`).

**Todas las pistas** (nuevo en v1.16.0). En rekordbox, Engine DJ, Traktor y Serato va, desde
v1.53.0, la primera del árbol, con «Para revisar» debajo y «Añadidas recientemente» después, y lista la colección entera, la pista más reciente primero, con el
total en el árbol (`ALL_TRACKS_ID`, `useSourceBrowser.ts:191`; `readRekordboxTrackCount`,
`rekordboxPlaylists.ts:226`; `readEngineTrackCount`, `enginePlaylists.ts:220`;
`readTraktorTrackCount`, `traktorPlaylists.ts:280`). Existe para encontrar las pistas que
no están en ninguna playlist (pedido por djotas: 8.250 en su colección, ~2.000 en
playlists). Es de solo lectura como «Añadidas recientemente», y no se ofrece como destino
de «Añadir a playlist». **Solo se analiza y se busca lo que el usuario ve**: el
autoanálisis y el auto-match se limitan a las filas por las que ha pasado
(`sweepScope`, `App.tsx:2537`), porque abrir la colección es mirar, no importar, y
lanzaría miles de análisis. Las playlists normales siguen analizándose enteras, las
visibles primero. Desde v1.25.0 se analiza antes la playlist abierta y después se sigue con
las que quedaron atrás, sin apartarlas (`useQualityAnalysis.ts`). El auto-match solo arranca
solo en la pestaña de ficheros. Los tres botones de arriba (Analizar, Buscar etiquetas y
Revisar) actúan sobre las mismas pistas, las filas que se ven o las seleccionadas si hay
varias, y su tooltip dice cuántas y de qué playlist (`bulkScopeLabel`, `reviewTarget.ts`).
Analizar mide también las rejillas y la copia de Apple Music solo de esas pistas.
La excepción es Buscar etiquetas en «Todas las pistas», que pide selección para no lanzar
miles de búsquedas con un clic (`toolbarScopeFlags`, `playlistView.ts`). Elegir una playlist
o una pestaña cierra la revisión de metadatos abierta, salvo mientras escribe. La columna de resultados se pliega
por pestaña y, plegada, no busca (`resultsFolded`, `Editor.tsx:580`).

**Independiente de la sincronización.** Ver las playlists no necesita la opción de
sincronizar rekordbox al convertir.

**Engine DJ** (nuevo en v1.11.0). La pestaña aparece si el equipo tiene una biblioteca de
Engine DJ (`engineAvailable`, `useSourceBrowser.ts:75`), y si no, Ajustes lo dice
(`settings.sourceEngineUnavailable`). Lista sus playlists y también «Añadidas recientemente»
(`readEngineRecentCount`, `enginePlaylists.ts:204`), y abre sus pistas en el editor de cues
(ver «Editor de cues de rekordbox», en §11).

**Traktor** (nuevo en v1.12.0). La pestaña aparece si se encuentra un `collection.nml`
(`traktor:available`, `traktorPlaylistsIpc.ts:18`). Lista sus carpetas y playlists y
«Añadidas recientemente», las pistas importadas en los últimos 30 días
(`RECENT_DAYS`, `traktorPlaylists.ts:24`). Se organiza como rekordbox: crear, renombrar y
borrar playlists y carpetas, añadir pistas (arrastrando o desde el menú), reordenar, quitar
y separadores (`traktorPlaylistEdit.ts`). Las listas propias de Traktor (Preparation,
HISTORY, _LOOPS y _RECORDINGS) no se renombran ni se borran, y HISTORY no se edita
(`TRAKTOR_BUILT_IN`, `shared/traktorContent.ts:12`). Una pista que no está en la colección
no se da de alta: se salta y se avisa, igual que en rekordbox
(`notInCollection`, `traktorPlaylistEdit.ts:125`). Con Traktor abierto, una edición del árbol, una
sesión y una conversión esperan en la cola sin preguntar, con el aviso «Se aplica al cerrar
Traktor» y su «Cerrar ahora» (v1.48.0; hasta v1.47.x preguntaba «Cerrar Traktor y aplicar» o
«Aplicar al cerrarlo») (`createAskToApply`, `djProcesses.ts:185-197`; `closedWithoutAsking`,
`libraryFlushes.ts:139`, `:987`). Después relee la colección
después de que Traktor guarde al salir (`applyTraktorBatch`, `traktorCuesWrite.ts:228`) y
guarda antes una copia `.surco-session` por tanda.

**Ocultar una fuente.** Apple Music, rekordbox, Engine DJ o Traktor se pueden quitar de la barra lateral desde
su menú en la propia barra o en Ajustes → General → Fuentes, y volver a mostrar desde ahí
(`hiddenSources`, `settings.ts:120`, `shared/hiddenSources.ts`). Ocultarla solo la quita de la
barra y no cambia su sincronización al convertir (`settings.sourcesHint`).

---

### Serato

Nuevo en v1.22.0. Serato tiene su pestaña, la última del carril. Lee la base `_Serato_` de la
carpeta personal y de cada disco (`seratoLibraryRoots`, `seratoLibrary.ts:27`), con sus crates
(los que tienen subcrates salen como carpeta), «Todas» y «Recientes». Los hot cues y loops se
leen de la etiqueta Markers2 del fichero en MP3, AIFF, WAV, FLAC y M4A (`readSeratoTrack`,
`seratoTags.ts:137`). Con Serato abierto avisa de que los cues pueden no estar al día, porque
Serato solo los escribe al salir (`editor.cues.serato.running`).

**La rejilla es el Tempo Map de Serato** (v1.23.0). Se lee un Tempo Map de un solo tramo, con
el BPM entre 20 y 400 (`readSeratoTempoMap`, `shared/seratoMarkers.ts:238`), y se extiende a
toda la pista desde el primer golpe (`tempoGrid`, `seratoCueSource.ts:17`). Con ella los cues
se ven sobre la onda, se ajustan al golpe y Auto marcar funciona. Si el mismo fichero está en
rekordbox, Auto marcar usa el análisis de rekordbox, y si no, el audio de Surco sobre la
rejilla de Serato (`dropInput`, `seratoCueSource.ts:81`). La rejilla no se edita desde Surco
(`fixedGrid`, `renderer/src/lib/cuePrograms.ts:65`). Una pista sin Tempo Map cuenta como no
analizada y no ofrece Auto marcar ni guardar.

**El editor de cues escribe en el fichero** (v1.23.0). Serato guarda los cues dentro del
audio, así que «Guardar en Serato» reescribe la etiqueta Markers2 del fichero
(`writeSeratoCues`, `seratoCuesWrite.ts:31`). Solo hot cues de la A a la H, con cualquier
color. Serato no tiene CALL, así que no se guardan y el aviso dice cuáles
(`cues-calls-dropped`, `seratoCuesWrite.ts:124`). Las hot cues de Serato por encima de la H,
los bucles y el resto de la etiqueta se conservan (`seratoCuesWrite.ts:125`;
`withSeratoCues`, `shared/seratoMarkers.ts:154`). En MP3 y M4A se quita a la vez el bloque
antiguo de Serato (Markers_), que ganaría al nuevo (`setId3Markers`, `seratoTags.ts:193`;
`applyMarkers`, `:207`). Si ese bloque antiguo no coincide con Markers2, no se escribe y se
pide mover un cue en Serato antes (`seratoQueue.notice.oldBlock`, `seratoCuesWrite.ts:134`).

**Solo con Serato cerrado.** Los guardados van a una cola propia que espera a que Serato se
cierre, como las de rekordbox, Traktor y Engine DJ (`programQueues.serato`, `index.ts:496`;
`seratoCueQueueIpc.ts:7`). Cada escritura trabaja sobre una copia del fichero, la relee, la
decodifica entera, guarda antes el original en Copias sea cual sea la política, y comprueba
otra vez que Serato sigue cerrado justo antes de sustituirlo (`seratoCuesWrite.ts:42-68`). Si
la pista cambió en Serato mientras esperaba, el guardado se descarta
(`editor.cues.serato.queuedStale`). Una conversión y una escritura de Serato nunca tocan a la
vez el mismo fichero. La conversión espera a que acabe la escritura (`processTrack.ts:560`) y
un fichero que se está convirtiendo cancela la tanda de Serato (`seratoCuesWrite.ts:169`).

**Los crates se editan desde su pestaña** (v1.24.0). Crear un crate en la raíz o dentro de otro,
renombrar, borrar, añadir pistas arrastrando o desde otra pestaña, quitarlas y reordenarlas,
como en rekordbox y Traktor, sin separadores, que Serato no tiene (`applySeratoEdit`,
`seratoCrateEdits.ts:306`). Un nombre con `%%` o que ya existe, sin distinguir mayúsculas, se
rechaza (`validCrateName`, `seratoCrateFile.ts:45`; `seratoNameTaken`,
`seratoCrateEdits.ts:73`). Borrar un crate no quita sus pistas de Serato. Va por la misma cola:
con Serato abierto espera a que se cierre, guarda antes una copia y escribe sobre un temporal
que nunca sustituye a un crate a medio escribir (`commitSeratoDraft`,
`seratoLibraryWrite.ts:202`; `recoverSeratoTemps`, `:181`). Una pista de otro disco no puede
entrar en un crate de este (`seratoQueue.notice.otherVolume`). Probado a mano en Serato DJ Pro
5.0 el 4 de noviembre de 2026. Un crate nuevo no cae por orden alfabético en el panel de
Serato, porque `neworder.pref` no se toca. Los smart crates no se editan.

**Ajuste «Biblioteca de Serato»** (v1.24.0, Ajustes, apagado por defecto). Con «Actualizar», el
título, el artista, el álbum y el género que se corrigen en la revisión de metadatos se
escriben en `database V2` sobre la misma pista, sin cambiar su ruta, así que Serato conserva
la valoración (`syncSeratoTags`, `seratoTagSync.ts:48`; `withSeratoTrackFields`,
`seratoDatabaseWrite.ts:55`). Un campo que se cambió en Serato desde la revisión no se pisa.
Desde v1.34.0, con «Actualizar» encendido, el título, el artista, el álbum y el género que
cambian al actualizar una pista en su sitio («Actualizar») también llegan a Serato,
sin pasar por la revisión (`queueSeratoRun`, `libraryFlushes.ts:454`; `seratoTagOps`). Una pista
convertida a otro fichero los lleva si Serato la sigue al fichero nuevo.
Con «Actualizar y añadir», un fichero convertido que Serato no tiene entra en su biblioteca
(`withSeratoTrackAdded`, `seratoDatabaseWrite.ts:85`) y en los crates elegidos para esa pista en
el editor. Elegir crates deja la pista pendiente de convertir. Solo se añade en MP3, WAV,
AIFF, FLAC y M4A (`seratoFileType`, `seratoDatabaseWrite.ts:27`). Añadir al convertir solo está
cubierto por tests, no probado a mano.

**Al reloj de Serato.** Serato coloca los milisegundos de un M4A 1024 muestras antes y los de
un MP3 MPEG-1 detrás de la trama de cabecera, más el retardo del encoder si la cabecera lleva
firma LAME, Lavc o Lavf; WAV, AIFF y FLAC no se mueven (`seratoLeadMs`, `seratoClock.ts:20`).
Surco pasa los cues a su propio reloj al leerlos y los devuelve al de Serato al escribirlos.

**Los flujos llegan a Serato** (v1.23.0). Un punto marcado con un flujo en otro programa
también se aplica en Serato, y uno marcado en Serato llega a los otros, igual que entre
rekordbox, Traktor y Engine DJ (ver «Flujos de cues»). Surco busca el mismo fichero en la
biblioteca de Serato (`libraryTracksOf`, `libraryFileUse.ts:360`). Se apaga en Ajustes → Cues
(`cueFlowToSerato`, encendido por defecto, `settings.ts:93`). Desde v1.41.0 la fila de Serato
sale siempre, y si Surco no lo encuentra la casilla queda desactivada y la fila lo dice
(`cue-flow-target-serato`, `CuesTab.tsx:517-536`).

**Las pistas de Serato se convierten, se editan y se revisan** como las de rekordbox. La
revisión de la lista también las incluye (`listReviewSource.ts`), y sus cues de Serato viajan
con el fichero convertido (ver §8.5). Con «Actualizar» encendido, Serato sigue a la pista cuando
la conversión la mueve (ver «Traktor y Serato siguen al fichero nuevo»).

**Límites conocidos.** El reloj de Serato no se ha medido en Serato con AAC de Apple ni con
MP3 MPEG-2. Un fichero ocupado por una conversión cancela el resto de su tanda, que espera a
la siguiente. Los bucles de Serato no se ven en el editor. Conservar los cues al convertir y
los flujos hacia Serato solo están probados en tests, no comprobados a mano en Serato.

### VirtualDJ

Nuevo en v1.34.0 (12/11/2026). VirtualDJ es el quinto programa de DJ y
el último del carril (`DJ_PROGRAMS`, `shared/djProgram.ts`). Probado en macOS. Desde el 12/11 se
ofrece también en Windows (`PROGRAM_CAN.virtualdj.windows: true`; `offeredHere`,
`renderer/src/lib/platform.ts:15`) escribiendo igual que en Mac, sin haberse probado en un Windows
real: carpeta `Documents\VirtualDJ` o, si ahí no hay `database.xml`, `%LOCALAPPDATA%\VirtualDJ`
(`virtualdjHomeDir`, `virtualdjLibrary.ts`), una base por letra de unidad (`virtualdjDriveRoots`),
proceso `virtualdj.exe` por `tasklist` (`virtualdjProcess.ts`) y rutas `C:\…` o `C:/…` comparadas
sin distinguir separador ni mayúscula de la letra (`virtualdjPaths.ts`). El USB sigue solo en macOS
(`USB_EXPORT_ON`, `shared/djProgram.ts`, que también quita del árbol la entrada del USB donde no hay exportador, en Windows la de Serato y la de VirtualDJ). Lo supuesto está
en `docs/virtualdj-medidas.md`, «Windows (sin medir)». En la barra lateral lleva una píldora «beta» bajo su nombre en
macOS y en Windows (`PROGRAM_BETA`, `shared/djProgram.ts`), y la celda de Windows de la tabla de
`/funciones` dice «Beta» (atada por test a `PROGRAM_BETA`).

**Lectura.** Lee `database.xml` de la carpeta personal (`~/Library/Application Support/VirtualDJ`)
y la de cada disco que VirtualDJ conoce (`virtualdjLibraryRoots`, `virtualdjLibrary.ts`), con
las listas `.vdjfolder` y sus carpetas (`readVirtualdjLists`, `virtualdjLists.ts:98`). Tiene
«Añadidas recientemente», «Todas las pistas» y la colección para pegar un tracklist
(`virtualdjCollection`, `virtualdjLibrary.ts:152`; `SOURCE_READ.virtualdj`,
`renderer/src/lib/sourcePrograms.ts:40`). El id de una pista es `virtualdj:` + su ruta (en Windows, con `\`).

**Listas editables.** Crear, renombrar, borrar y mover listas y carpetas, añadir, quitar y
reordenar pistas, «Pegar tracklist…» y «Sesión automática…», sin restricción de operaciones
(`SOURCE_PROGRAMS.virtualdj.edit`, `sourcePrograms.ts:166`; `virtualdjEditFiles`,
`virtualdjListsWrite.ts:217`). Escribe como el borrador de Serato: lee con huella, copia antes,
escribe en temporal y renombra comprobando que VirtualDJ sigue cerrado (`commitVirtualdjDraft`,
`virtualdjLibraryWrite.ts:119`). `database.xml` y `.vdjfolder` van en CRLF y `order` en LF.
Con VirtualDJ abierto (`isVirtualdjRunning`, `virtualdjProcess.ts:6`) los cambios esperan en su
cola.

**Cues.** El editor escribe hot cues de la A a la H en los `Poi` de `database.xml`, en segundos
del reloj de Surco en todos los formatos (`applyVirtualdjCuesBatch`, `virtualdjCuesWrite.ts:110`).
VirtualDJ no tiene CALL, así que no se guardan y el aviso lo dice (`editor.cues.virtualdj.calls`).
Los hot cues por encima del 8 se conservan. Auto marcar, flujos y pista gemela funcionan como en
el resto; si VirtualDJ no ha analizado la pista, la gemela se coloca sobre la rejilla de Surco
(`twinsOnSurcoGrid`, `renderer/src/lib/cuePrograms.ts:95`). **La rejilla se lee de `Scan` y no se
cambia** (`fixedGrid: 'editor.cues.grid.virtualdj'`), y no entra en el filtro «Rejilla mal»
(`gridVerdict` nulo, `virtualdjCueSource.ts:135`).

**Al convertir.** Con «Actualizar», el `<Song>` se repunta al fichero nuevo con `FilePath`,
`FileSize`, la duración decodificada y los `Poi` movidos lo que mueva la conversión (los que caen
fuera se quitan), y las listas que lo contienen (`repointVirtualdjTracks`,
`virtualdjTrackWrite.ts:276`). El título, el artista, el álbum y el género cambiados llegan al
`<Song>` (`virtualdjTrackWrite.ts:258`). Con «Actualizar y añadir», un fichero convertido que
VirtualDJ no tiene entra en su base (`virtualdjConversionFlusher`, `libraryFlushes.ts:420`). Una
pista de un disco que VirtualDJ nunca ha visto conserva el original. La autocomprobación tras
convertir lee la base otra vez (`checkVirtualdj`, `verifyVirtualdj.ts:51`), y si no la puede leer
la deja sin marcar en vez de darla por perdida.

**Revisión de metadatos.** Las correcciones llegan a VirtualDJ con `syncVirtualdj`
(`syncVirtualdjTags`, `virtualdjTagSync.ts:45`) y la copia que se quita de un duplicado deja sus
listas a la que se queda (`replaceVirtualdjDuplicates`, `virtualdjDuplicates.ts:61`). «Daños» no
repara nada de VirtualDJ (`LIBRARY_REPAIRS.virtualdj: null`, `damageRepair.ts:239`).

**USB y Copias.** Exporta sus listas a un USB de Pioneer por baken, con cues, loops y rejilla
(`usbExportVirtualdj.ts`; `USB_PROGRAM_VIEW.virtualdj`, `UsbExportModal.tsx:134`), comprobado el
11/11 con baken 4.6.1. Cada escritura guarda antes una copia de la base y de las listas juntas, que
se restaura desde Copias con su deshacer (`takeVirtualdjCopy`, `restoreVirtualdjCopy`,
`virtualdjCopies.ts:101`, `:260`).

**Probado a mano** el 11/11 en VirtualDJ real con copia previa: listas, pegar tracklist por la
interfaz, repunte de una conversión, cola con VirtualDJ abierto y Copias con deshacer. La sesión
automática y los flujos hacia VirtualDJ solo están probados en tests.

### Tabla por programa en `/funciones`

Desde el 12/11 la página de funciones lleva una tabla con una fila por función y una columna por
programa (`PROGRAM_TABLE`, `apps/web/src/lib/programTable.ts`). Las filas de Windows, USB, CALL,
guardar la rejilla, seguir a la pista convertida y restaurar en Copias están atadas por test a las
tablas de la app (`PROGRAM_CAN`, `CUE_PROGRAMS`, `LIBRARY_PROGRAMS`; `programTable.test.ts`). Desde v1.52.0 Serato sale como «Sí» al seguir a la pista convertida, con la nota de que pierde las estrellas, y en Copias sin salvedad. Las
salvedades que dice: Engine DJ crea y borra listas pero no las renombra ni mueve
(`kinds: create, add, delete`). Pegar tracklist sale como «Sí» en los cinco desde v1.41.0, que
lee la colección de Engine DJ (`collection: true`, `lib/sourcePrograms.ts:37`;
`programTable.ts:70`); hasta v1.40.0 salía «No» en Engine DJ y el menú del árbol no lo ofrecía
(`readsCollection`, `App.tsx`). La sesión sale como «Sí» en Engine DJ, que crea la playlist y le
añade pistas (`kinds`), y se alcanza desde la paleta y «Rellenar con una sesión…», probada solo en
tests; las dos filas están atadas por test a `SOURCE_READ` y `SOURCE_PROGRAMS`. Traktor solo sigue a la pista convertida en la misma carpeta (`newFile` solo con
`sameDir`, `ffmpeg.ts:2010`), salvo al sustituir, que la sigue siempre y guarda la rejilla en WAV, AIFF y FLAC (y los MP3 de iTunes); Serato
sigue al fichero que se mueve con «Actualizar» encendido, y al que sustituye a otro también con solo «Actualizar y añadir»
(`queueSeratoRun`, `libraryFlushes.ts:901`), y aparece en Copias como los demás (`LIBRARY_PROGRAMS`).

## 11. Destinos

### Apple Music (solo macOS)

Se escriben explícitamente las propiedades de la pista en vez de confiar en que
Music lea los tags, porque ignora varios (año, grouping) (`applemusic.ts:112`).

**Qué llega:** título, artista, artista del álbum, álbum, género, grouping,
comentario, año, nº de pista, nº de disco, BPM y carátula.

**Qué NO llega:** clave, sello, número de catálogo y remixer — solo existen en el
tag del fichero (`applemusic.ts:98-99`). Tampoco rating ni playlists.

**FLAC nunca se envía**, en ninguna plataforma: Music no puede ingerirlo.

**Con «Solo Apple Music» el fichero va a su carpeta** `Music/<Artista del álbum o Artista>/<Álbum>/`
dentro de la carpeta multimedia de Music (`musicFolder`, `processTrack.ts:1315-1329`), para que un WAV, del que
Music no lee etiquetas al importar, no acabe en Unknown Artist/Unknown Album. Sin carpeta
multimedia, o si ese nombre ya existe, se usa el temporal de siempre.

**Bug de macOS 26 (Tahoe):** el `add` de Music puede ejecutarse sin error,
importar nada y no devolver nada. Surco lo detecta sondeando la biblioteca
acotado a entradas añadidas después de arrancar, para no adoptar una copia
antigua (`applemusic.ts:148-160`).

**Reescribir en su sitio sin pasar por Music** (v1.23.0). Cuando una conversión reescribe el
fichero en su sitio y no lo añade a Music, Surco busca la entrada de Music que lo reproduce,
la apunta al nombre nuevo si se renombró (`relinkAppleMusicEntry`, `applemusic.ts:1592`) y le
pide a Music que relea el fichero para que enseñe las etiquetas nuevas (`buildRefreshScript`,
`applemusic.ts:480`; `processTrack.ts:1520`). Con Music cerrado solo lo abre si la biblioteca
de Music que Surco tiene guardada lleva ese título o si el fichero está dentro de la carpeta
multimedia de Music (`insideFolder`, `index.ts:2409`). Si Music no puede decir qué entrada
lo reproduce, el original renombrado se queda en su carpeta.

**Eliminar desde la pestaña de Apple Music** (v1.47.0, solo macOS). En la pestaña de Apple Music
una sola acción, «Eliminar», sustituye a «Quitar de Surco» y «Mover a la papelera» en el menú
contextual, y a ella van también ⌫, el gesto de deslizar la fila, la paleta y la papelera de la
barra (`track-menu-delete`, `TrackContextMenu.tsx:736-743`; `App.tsx:1887-1896`;
`TrackList.tsx:513-518`; `lib/commands.ts:1157-1166`). Siempre pregunta antes, «¿Eliminar la
pista?», aunque el fichero tenga papelera, y el diálogo avisa cuando el fichero se borrará para
siempre (disco sin papelera y «Qué se guarda» en «Nunca»); no hay «Deshacer»
(`deletesEntries`, `undoable`, `hooks/useConfirmFlows.ts:419-532`). Después, en main
(`removeEverywhere`, `main/removeEverywhere.ts`; enganchado en `shell:trash`, `shellIpc.ts:94-159`,
solo en macOS, `main/index.ts:2683-2700`):
- comprueba que la entrada de Music sigue apuntando a ese fichero; si no, no toca nada;
- prepara antes todos los programas de DJ cuya sincronización está encendida, y si uno no está
  listo (pide cerrarlo y el DJ no quiere, o falta su colección) no escribe en ninguno y el fichero
  se queda;
- quita la pista de los programas: rekordbox y Engine DJ la sacan de todas sus playlists y
  conservan la entrada de la colección, con sus cues (`rekordboxUnlist.ts`, `engineUnlist.ts`);
  Traktor la saca de la colección y de todas las playlists que nombran el fichero
  (`removeFromNml`, `traktorNml.ts:1271-1274`); VirtualDJ la saca de su base de datos y de sus
  listas (`virtualdjRemove.ts:42`); Serato la saca de `database V2` y de todos sus crates, con
  «Actualizar» encendido y Serato cerrado (`seratoRemove.ts`). Primero los que solo desapuntan, para que una negativa pare
  antes de borrar ninguna entrada entera (`RUN_ORDER`, `removeEverywhere.ts:47`). Con el programa
  abierto pide cerrarlo (VirtualDJ pide que lo cierre el DJ, «Ya lo he cerrado») y no espera en
  la cola: si sigue abierto, el fichero se queda (`removalLibraryDeps`,
  `libraryFlushes.ts:1529-1652`);
- borra la entrada de Music;
- vuelve a mirar quién usa el fichero, Serato incluido, y si nadie lo usa lo manda a la papelera,
  o a Copias de seguridad en un disco sin papelera (`trashAsConfirmed`,
  `recoverableTrash.ts:61-78`). Si un programa lo sigue listando, o uno no se pudo comprobar, el
  fichero se queda y el diálogo lo dice como en «Mover a la papelera».

Un programa con la sincronización apagada no se toca, pero si lista el fichero lo retiene. La fila sale de la lista en cuanto su entrada sale de Music, aunque el fichero
se quede. Con el teclado, la selección pasa a la fila siguiente. Hay un escenario de punta a punta
con Traktor, Music y la papelera (`e0f3002f4`). rekordbox y Engine DJ solo desapuntan, sin borrar
la entrada. En rekordbox, lo que hace con una entrada borrada aún no está medido
(kits de medida, `53606e744`); en Engine DJ sí, y Surco ya la borra al quitar un duplicado.

### Añadir a rekordbox, Traktor y Engine DJ al convertir

El destino de los archivos y los programas de DJ son dos preguntas distintas. El destino
responde solo a dónde queda el fichero: carpeta de salida, Apple Music, junto al original o
sobrescribir (`Destination`, `destination.ts:6`). Engine DJ ya no es una opción de ese
radio: era «carpeta de salida + registrar en Engine» presentado como un destino.

**Sobrescribir también renombra** (tras v1.22.0). Con «Editar el original», la sección
«Nombre del archivo» sigue a la vista bajo el aviso: si el usuario escribe otro nombre o lo
regenera, el original se reescribe y se renombra en su carpeta, y los programas de DJ pasan a
apuntar al nombre nuevo. Desde v1.41.0, con «Aplicar el patrón automáticamente» encendido
(Ajustes › Nombres), el patrón también renombra el original en este modo, igual que en los
demás destinos (`autoNamesFile`, `useTrackProcessing.ts:408`; `Editor.tsx:1959`); antes solo
cambiaba de nombre cuando el usuario lo escribía o lo regeneraba. Las pistas abiertas desde un
programa de DJ siguen sin renombrarse por patrón (`lib/outputName.ts:22-27`, ver §13). Serato
no sigue el cambio de nombre (ver abajo).

**El original renombrado se queda si otro programa lo usa** (v1.23.0). Antes de retirar el
original de una pista que cambió de nombre, Surco mira quién lo reproduce todavía
(`librariesKeepingOriginal`, `libraryFlushes.ts:204`; `retireOriginal`, `processTrack.ts:796`).
Se queda si lo tiene una biblioteca de rekordbox, Engine DJ o Traktor encontrada pero sin
«Actualizar», si Traktor ya tenía una entrada con el nombre nuevo y dejaría atrás la vieja, si
lo tiene Serato (salvo que sea el fichero que sustituye, ver «Revisar las pistas sustituidas»), o si Music no ha podido responder. El aviso nombra el programa
(`notices.originalHeld`, `App.tsx:1548`). Si no se puede leer una biblioteca, también se queda.

**Los nombres cambiados llegan a Traktor y Engine DJ** (v1.23.0). Si una conversión cambia el
título, el artista, el álbum o el género, el cambio llega a la entrada de Traktor
(`changedNames`, `ffmpeg.ts:1960`; `NmlPatch.tags`, `traktorNml.ts:98`) y a la fila de Engine DJ
después de repuntarla (`updateEngineTags`, `libraryFlushes.ts:695`), solo con el «Actualizar» de
ese programa encendido (`ffmpeg.ts:2161`). Con Engine DJ abierto el cambio espera en su cola junto al repunte y se escribe al cerrarse Engine aunque el tamaño del fichero no cambie (`engineConversionFlusher`, `libraryFlushes.ts:664`; `repointEngineQueued`, `libraryFlushes.ts:836`). Cada campo solo se cambia si el programa aún tiene
el valor que tenía el fichero, así que un nombre editado a mano en el programa se respeta
(`replaceTags`, `traktorNml.ts:547`). Desde el 23/11, un campo que la entrada de Traktor no tenía
(una entrada sin `ARTIST`, por ejemplo) y que el DJ rellenó se escribe en la colección: antes
se leía como vacío y el fichero sustituido no llegaba a retirarse (`TAG_HOSTS`, `traktorNml.ts:562`).

**Los nombres de una sustitución llegan a los cinco programas** (v1.43.0).
Con el «Actualizar» de Traktor, Engine DJ, Serato o VirtualDJ encendido, Surco lee los nombres de
antes de convertir (`namesBefore`, `ffmpeg.ts:2355-2362`). En una sustitución los lee del fichero
sustituido que tienen las bibliotecas, no de la descarga, porque una descarga con otra grafía se
tomaría por una edición del DJ y dejaría fuera los nombres nuevos (`readMeta(replacesPath ?? input)`).
Un campo que el programa tenía vacío y que ahora lleva valor también se escribe. Engine DJ
decide campo por campo (`writeEngineTags`, `engineTags.ts:90-100`), así que uno que Engine escribe
distinto no frena a los demás. En Serato el cambio va en la misma cola que el movimiento que trae
el fichero nuevo, aunque Serato aún tenga el viejo (`queueSeratoRun`, `libraryFlushes.ts:623-625`;
`seratoTagOps`, `seratoTagSync.ts:19-39`). Si el fichero sustituido no se puede leer, no se envía
ningún nombre a ningún programa (`namesBefore && changedNames(...)`, `ffmpeg.ts:2995`). Solo con
tests, no comprobado en un programa real.

**Una recarga a mitad no pierde los cambios** (v1.23.0). Si la ventana se recarga en mitad de
una tanda, los cambios de biblioteca que llevaba se escriben en vez de tirarse
(`foldRekordboxBatch`, `rekordboxBatch.ts:115`; `foldNmlBatch`, `nmlBatch.ts:70`;
`did-start-loading`, `index.ts:914`).

**Un control por programa** (nuevo tras v1.16.0). En Ajustes › Programas de DJ (desde v1.26; antes en Destino), rekordbox, Engine DJ
y Traktor tienen cada uno un control de tres estados (`DjReachRow`,
`DestinationTab.tsx:539`; `settings.djReach.*`), y se pueden activar varios a la vez:

- **No tocar:** Surco no escribe en ese programa.
- **Actualizar:** reapunta y vuelca los datos de las pistas que ya están en la colección
  (`syncRekordbox`, `syncTraktor`, `syncEngineDj`, `settings.ts:80`, `:81`, `:96`).
- **Actualizar y añadir:** además da de alta en la colección las pistas que no están, sin
  playlist y sin análisis; el programa las analiza al abrirlas. Al elegirlo aparece el aviso
  `settings.djReachAddHint` (`addToRekordbox`, `addToTraktor`, `addToEngineDj`,
  `settings.ts:67`-`:69`).

Cada control es un par de ajustes (`DJ_REACH_SETTINGS`, `toDjReach`, `fromDjReach`,
`djReach.ts:6`, `:20`, `:25`): «Actualizar» enciende el de sincronizar y «Actualizar y
añadir» enciende los dos. El de Traktor queda deshabilitado mientras no hay colección
configurada (`DestinationTab.tsx:341`). El de Engine DJ lleva encima la carpeta de su
biblioteca (`EngineLibraryFields`, `DestinationTab.tsx:428`).

**Las playlists son solo el campo por pista.** La playlist fija de Engine («Surco»,
`engineDjPlaylist`) desapareció de los ajustes: ahora una pista llega a una playlist porque
el campo Playlists de su programa la elige (`planEngineTrackPlaylists`,
`engineTrackPlaylists.ts:106`), y sin campo solo se da de alta. En rekordbox el alta sin
playlist exige que la pista traiga tags con los que describirla (`trackOpsFromRun`,
`rekordboxQueueFromRun.ts:30`); en Traktor y rekordbox se distingue del resto de cambios con
`op.add` (`traktorPlaylistEdit.ts:213`, `rekordboxPlaylistWrite.ts:232`).

**Con el programa abierto.** Desde v1.48.0 Surco no pregunta. Antes de convertir mira qué
programas de los que tocará la tanda están abiertos y, por cada uno, deja el cambio en su cola y
lo dice con el aviso «Se aplica al cerrar <programa>» (`createAskToApply`,
`djProcesses.ts:185-197`; `dj:ask-to-apply`, `index.ts:1858`; `askToCloseReached`,
`useTrackProcessing.ts:717-726`; `askToApply`, `lib/appliesLater.ts:25-31`). En rekordbox, Traktor
y Engine DJ el aviso lleva «Cerrar ahora», que cierra el programa para que la cola se escriba, y si
el programa sigue abierto el aviso vuelve; Serato y VirtualDJ no lo llevan porque Surco no puede
cerrarlos (`CLOSE_NOW`, `appliesLater.ts:8`; `useAppliesLaterToasts.ts:11-29`; `dj:quit-program`,
`index.ts:1859`). Si no se puede saber si el programa corre, no avisa de nada. Hasta v1.47.x
preguntaba antes «Cerrar <programa> y aplicar» o «Aplicar al cerrarlo», y Serato y VirtualDJ
ofrecían «Lo he cerrado, aplicar». Todas las escrituras de cambios a un programa pasan por ese
mismo aviso, sea una conversión, una edición del árbol, una sesión, cues, Matching, las playlists
de la copia o la revisión de metadatos (`askToApply` en `CuesSection.tsx:1646`, `useSessionWrite.ts:29`,
`useMatchingEdit.ts:27`, `useCopyPlaylistEdits.ts:76`, `useRekordboxQueue.ts:51`,
`listReviewSource.ts:208`). Las altas y los repuntes de rekordbox, Traktor y Engine DJ esperan en
la cola de cada programa, como las playlists. La tanda mira si el programa corre y, si corre, lo
deja en la cola, que se escribe al cerrarse (`closedWithoutAsking`, `libraryFlushes.ts:139`, usado
en `:987`, `:1064` y `:1127`). Antes de v1.33.0 rekordbox y Traktor pedían cerrarlos en mitad de la
conversión.

**La pregunta de cerrar, en un diálogo de Surco** (v1.48.0). Las escrituras que sí piden cerrar el
programa, como restaurar una copia de su biblioteca, sustituir duplicados o quitar pistas de Engine
DJ o VirtualDJ, preguntan ahora en un diálogo propio de Surco en vez del cuadro nativo del sistema
(`createWindowConfirm`, `main/windowConfirm.ts:25`; `DjCloseConfirm.tsx`; `createEnsureClosed`,
`djProcesses.ts:118`). Si la página no confirma en 1,5 s que lo ha recibido, por ejemplo una
pantalla de error, la pregunta se retira de la ventana y sale en el cuadro nativo; sin ventana va
directa al nativo (`SEEN_WITHIN_MS`, `windowConfirm.ts:14`, `:41`, `:62-68`). Cerrar la ventana,
recargarla o que la página se caiga con la pregunta abierta cuenta como no, y Escape responde solo
a la pregunta, no a la hoja de debajo (`windowConfirm.ts:69-77`; `DjCloseConfirm.tsx:35-47`). Con Engine DJ abierto, una
conversión con Engine en «Actualizar y añadir» no pregunta ni falla: la pista queda en la cola de
Engine, la misma de los cues y las playlists, y se da de alta al cerrarse Engine, con la carátula
incrustada en el fichero (`planEngineTrackPlaylists`, `engineTrackPlaylists.ts:112`;
`engineDjQueued`, `processTrack.ts:666`). Con Engine cerrado se registra en la propia conversión
(`processTrack.ts:1110`), con la carátula procesada, como antes. Si no se puede saber si Engine está
abierto, cuenta como abierto y la pista espera (`processTrack.ts:669`).

**La cola no anuncia lo que el programa ya tiene.** Antes de encolar un alta, Surco mira la
colección (el NML de Traktor, la base de datos de Engine) y descarta la pista si ya está
(`traktorCollectionHas`, `engineLibraryHas`, `libraryFlushes.ts:260`, `:275`; `known`,
`rekordboxQueueFromRun.ts:87`, `:93`). El fichero antiguo de la pista solo cuenta mientras el
«Actualizar» de ese programa esté encendido (`pathsHeld`, `libraryFlushes.ts:256`): sin él, el
programa no sigue los movimientos y la pista nueva sí es un alta.

**El botón de convertir solo nombra la acción** desde v1.34.0: «Convertir a AIFF», o
«Sustituir por AIFF» cuando reemplaza la copia de Apple Music (`exportButtonLabel`,
`exportLabel.ts:30`). Adónde va el fichero y a qué programas llega lo dice una línea debajo:
«Se guarda en …», «Junto al original» o «Edita el original», más «Añade a …», «Actualiza …» o
«Sincroniza …» con los programas (`destinationLine`, `destinationLine.ts:28`). Solo se añaden
los programas en «Actualizar y añadir» a los que Surco llega: su biblioteca se encuentra y, en
Traktor, además está elegido su `collection.nml` (`reachedPrograms`, `djReach.ts:29`). Si la
pista ya cumple y no hay nada que hacer, el botón dice «Sin cambios» (`editor.upToDate`,
`ExportButton.tsx:189`).

**El asistente de primer arranque** pregunta, justo después de la bienvenida y desde v1.26,
por cada programa que encuentra (rekordbox, Engine DJ, Traktor y Serato) con una casilla
(`onboarding-sync-*`) y una fila «Ninguno», y marcarla lo pone en «Actualizar y añadir»
(`reachProgram`). En la primera ejecución vienen marcados rekordbox y Traktor; Engine DJ y
Serato se ofrecen sin marcar, porque escribir en una biblioteca que el DJ no puede reconstruir
se elige. Al terminar, lo que no se marcó deja de verse en la barra lateral y sus campos de
playlists en el editor (`programChoicePatch`, `lib/onboarding.ts`); siguen en Ajustes. Los
catálogos y el token de Discogs van al final, y el token detrás de un botón. Si el programa ya estaba en «Actualizar», se muestra marcado y se
queda así hasta que se pulse. Con Engine DJ marcado muestra su biblioteca debajo
(`OnboardingWizard.tsx:365`). Si hay algún programa marcado y el destino es la carpeta de
salida, dice «Los archivos se guardan en …» con un botón para cambiarla
(`onboarding.djFolder`, `OnboardingWizard.tsx:380`): quien no toca nada acaba con
`~/Music/Surco` y los programas apuntando ahí. Los programas guardan la ruta del fichero, no
una copia, así que esa carpeta es donde viven las pistas.

**Agrupación.** Después de los programas, el asistente pregunta «¿Agrupas tu música?» con un
campo (`onboarding-grouping`, `OnboardingWizard.tsx:510`). Lo que se escribe queda como botones rápidos de Agrupación. En
una primera ejecución, dejarlo vacío quita el campo Agrupación del editor
(`groupingFieldPatch`, `lib/onboarding.ts:189-215`; `OnboardingWizard.tsx:191-195`) y deja de ser obligatorio si lo era; sigue en
Ajustes. Al repetir el asistente, o en un equipo que trae un formulario ya ordenado desde
otro, solo cambia el campo si la respuesta cambió. Saltar antes de llegar a la pregunta no
toca el campo. El foco entra en el campo, no en el título.

**Primer Mac o no (v1.30.0).** Antes de la bienvenida, en una primera ejecución, el asistente
pregunta «¿Es tu primer Mac con Surco?» (`onboarding.macTitle`, `OnboardingWizard.tsx:256`). Con
«Ya lo uso en otro Mac» se elige la carpeta de ajustes y, si tiene un `settings.json`
(`configDirHasSettings`, `main/settings.ts`), se traen sus ajustes y el asistente se reduce a
«Lo que es de este Mac»: dónde guarda este equipo sus ficheros y la colección de Traktor. Si la
carpeta no tiene ajustes de Surco o no se puede usar, lo dice y no cambia nada. Con «Sí,
empiezo de cero» sigue el flujo normal de abajo.

**Ajustes antiguos.** `addToEngineDj` ya era el interruptor de Engine y pasa a ser «Actualizar
y añadir» en Engine con el destino en la carpeta de salida; un `syncX` encendido es
«Actualizar» y apagado «No tocar». Las pistas ya metidas en la playlist fija de Engine se
quedan donde están.

**Sin probar en Traktor real:** el alta en la colección de Traktor (`withCollectionEntry`,
`traktorPlaylistEdit.ts:288`) solo está probada contra copias de `collection.nml` en los
tests. No se ha comprobado que Traktor la abra, la analice y la conserve al salir.

### Engine DJ / Denon

Escribe en la base SQLite real del usuario. El esquema es el de libdjinterop, que
las versiones nuevas de Engine migran solas al abrir (`engine.ts:6-13`). Las
faltas de ortografía del DDL (`currentPlayedIndiciator`, `Heirarchy`) están en el
esquema real de Engine y hay que conservarlas exactas.

**Qué llega:** ruta, título, artista, álbum, género, comentario, BPM, año,
**rating** (escala 0–100) y **carátula** como blob propio — Engine nunca lee el
arte de los tags (`engineLibrary.ts:220-221`). Ya no entra en ninguna playlist fija: las
playlists las elige el campo Playlists de la pista.

**Qué NO llega:** cue points, beatgrid y waveforms se dejan nulos con
`isAnalyzed = 0`, para que Engine analice el audio él mismo al primer load.

**Salvaguardas:** backup antes de cada escritura, escritura atómica, y **se niega
a escribir con Engine DJ abierto** (las altas de una conversión y, desde v1.33.0, las ediciones de
playlists esperan en su cola). Si no puede saber si está abierto (la consulta del
proceso falla), lo da por abierto, como rekordbox y Traktor (desde v1.12.0,
`engineProcess.ts:23`) — Engine carga la biblioteca al arrancar y no
la relee, así que una escritura sería invisible en el mejor caso y machacada en
el peor (`engineLibrary.ts:166-169`). Un lote de 300 pistas paga una
lectura/escritura, no 300.

**Los cues de Engine siguen al recorte.** Al reapuntar una pista convertida sin el silencio
inicial, cada hot cue, el cue principal, cada loop y la rejilla se adelantan lo mismo que se
cortó; lo que caía dentro del corte queda en el nuevo inicio, como en rekordbox y Traktor, y un
loop que empezaba dentro conserva su duración, como en Traktor. Si
además se cambió la frecuencia de muestreo, las posiciones se reescriben en la nueva
(`shiftEnginePerformance`, `engineRepoint.ts:120`). La onda de vista general pierde las
entradas del tramo cortado y su paso se cuenta en la nueva frecuencia. Antes la fila seguía al fichero pero cada
cue sonaba tarde lo que durara el corte. Una pista recortada en su sitio, con la misma ruta,
también mueve sus cues en Engine. Como la fila no cambia de ruta, lo que dice que el corte sigue
pendiente es que Engine aún guarde el tamaño del original, y la misma escritura guarda el nuevo,
así que un reintento no los mueve dos veces (`engineRepoint.ts`, `fromBytes`). Si ese tamaño ya
no coincide, por ejemplo porque las etiquetas se cambiaron antes en el fichero sin que Engine lo
supiera, los cues se quedan como estaban. El desfase de MP3 que se aplica a rekordbox y a
Traktor al cambiar de formato no se aplica a Engine, porque no se ha medido en Engine.

### Cue points de Traktor

Ingeniería inversa del formato: un árbol binario en un frame ID3 PRIV con owner
`TRAKTOR4` en MP3/AIFF, el mismo árbol armado en basE91 dentro de un comentario
Vorbis en FLAC (`traktor4.ts:1-11`).

El checksum se dedujo contra ficheros reales: con el valor a cero, es la suma
llana de bytes del árbol saltando la raíz y los últimos cuatro bytes, *confirmado
en cinco ficheros de biblioteca independientes*. Sin un checksum válido, Traktor
ignora el blob entero.

**El marcador de rejilla es una fase, no una posición.** Traktor dibuja toda la
regla de beats extrapolando desde él, así que lo que debe sobrevivir a un recorte
es su desfase *dentro del beat*. Un recorte de silencio corta al primer
transitorio, casi nunca un número entero de beats, así que restar el corte en
crudo deja la regla entre beats — la deriva que los usuarios corrigen arrastrando
la rejilla a mano (`traktor4.ts:20-27`).

Sin BPM utilizable el blob se descarta entero: *«sin tempo no hay fase que
calcular; tirar el blob hace que Traktor reanalice, que es mejor que devolver una
regla silenciosamente desplazada»*.

**Matriz de conservación** (actualizada 2026-09-02; la tabla anterior daba tres
celdas por perdidas que hoy se conservan):

| Origen → destino | ¿Cues? |
|---|---|
| MP3/AIFF → MP3/AIFF | **Sí** |
| MP3/AIFF → FLAC | **Sí** (re-armado a basE91) |
| FLAC → FLAC | **Sí** |
| **FLAC → MP3/AIFF** | **Sí** (`ffmpeg.ts:2147-2156`, `:2171-2186`) |
| **Cualquiera → WAV** | **Sí** (`ffmpeg.ts:2080-2105`, `:2112-2123`) |
| Cualquiera → **ALAC/M4A** | **No**, a propósito |
| Con «limpiar metadatos» | **No**, a propósito |

**Matriz al sustituir** (v1.43.0). Qué hace cada programa con la
pista cuando el fichero nuevo reemplaza al viejo (`cueMatrix.test.ts`, bloque «a replacement carries
the Serato cues of the file it replaces»):

| Programa | Sigue al fichero nuevo | Cues | Rejilla y análisis |
|---|---|---|---|
| rekordbox | Sí | Movidos lo medido, o iguales si no es fiable | Se conserva con medida fiable, se reanaliza si no |
| Engine DJ | Sí | Igual, y frecuencia y longitud reescritas siempre | Igual que rekordbox |
| VirtualDJ | Sí | Igual | Igual que rekordbox |
| Traktor | Sí, también con solo «Actualizar y añadir» | Los del fichero y los de la colección, movidos lo medido | La de la colección manda, movida igual |
| Serato | Sí, con Serato cerrado y con «Actualizar» o «Actualizar y añadir» | Copiados al fichero nuevo, movidos lo medido | Copiada y movida igual; Serato pierde las estrellas |

Ante una medida dudosa ningún programa mueve nada.

Esta matriz vale cuando el fichero nuevo reemplaza al viejo, es decir con «Sustituir en la
biblioteca» o con «Sustituir» sobre la copia de la biblioteca. Con «Junto al original» o «Carpeta de
salida» sobre una pista de biblioteca (v1.55.1) ningún programa sigue al fichero nuevo ni se le
mueven cues, rejilla ni análisis: se quedan en el fichero de origen (§1, «Dos botones»).

**Las dos grafías de AIFF cuentan.** Los rips llevan `.aif` y `.aiff`
indistintamente, y listar solo la larga hacía que un origen `.aif` fuese a buscar
los cues por la ruta de FLAC, donde un AIFF nunca los ha tenido: se perdían todos
los hot cues y la rejilla, en una conversión que reportaba éxito
(`tags.ts:63-67`). La matriz lleva `.aif` como fila propia.

Los cuatro formatos cruzados están enumerados en un test que recorre la matriz
entera y comprueba que la posición del cue sobrevive
(`cueMatrix.test.ts:127-163`). El comentario dice por qué se enumeró toda:
*«el bug que reportó djotas era una sola celda vacía; enumerar la matriz entera es
lo que convierte "arreglamos el que reportaron" en "los comprobamos todos"»*.

Revisada el 2026-09-23 para v1.0: las celdas del fichero no cambian. Lo nuevo va
en la colección (sync del `.nml`, abajo): los hotcues que solo tiene Traktor se
conservan, y la entrada del original no pierde los suyos cuando la conversión va a
otra carpeta.

M4A queda fuera porque no tiene ID3 donde escribir, la misma razón por la que la
ruta ALAC no lleva cues (`ffmpeg.ts:2115-2116`, test `convertCues.test.ts:758-770`).

Revisada el 2026-10-21 para v1.9.0. Las celdas no cambian, solo las líneas citadas. Esta
matriz es solo de Traktor, cuyos cues viajan **dentro del fichero**. Los de rekordbox viven en
su colección y no dependen del formato (ver §8.5 y el editor de cues más abajo). Al
convertir, Surco **conserva** los cues de Traktor del fichero pero no los edita.

**Calibración al cruzar MP3** (medida el 2026-10-31 en Traktor Pro 4.5.1). Método: una pista
de clics a 120 BPM codificada como WAV, AIFF, FLAC, MP3 con cabecera Xing/LAME y MP3 sin
ella, analizada por Traktor; se comparó el ancla AutoGrid que escribió en el `.nml`. WAV, AIFF
y FLAC comparten línea de tiempo al microsegundo. El MP3 con Xing sale 51,14 ms tarde y el
MP3 sin Xing 24,88 ms tarde. Traktor reproduce el MP3 desde su primera trama, la de la
cabecera incluida (1152 muestras de silencio), y no recorta el retardo del encoder.

Lo que ffmpeg se salta, medido con un clic en muestra conocida (`cueCalibration.test.ts`):
la trama de cabecera (Xing, Info o VBRI) siempre que la hay, y además el retardo
(`delay` de la etiqueta + 529) solo si la etiqueta va justo detrás del ID3 y lleva firma
`LAME`, `Lavf` o `Lavc`. Una Info sin firma, una cabecera VBRI o basura entre el ID3 y la
primera trama dejan el retardo dentro del audio. El fichero convertido guarda lo que ffmpeg
decodificó.

La regla (`cueCalibration.ts`), en muestras a la frecuencia de cada fichero, es lo que
Traktor pinta por delante del audio de la salida (trama de cabecera más el retardo de su
etiqueta, o el de libmp3lame, 1105, si no lo declara; PCM 0) menos lo que ffmpeg se saltó del
origen (PCM 0). La trama son 1152 muestras en MPEG-1 y 576 en MPEG-2 y 2.5. A 44,1 kHz con
MP3 de LAME o de ffmpeg queda así. MP3 con Xing → WAV/AIFF/FLAC −51,18 ms. MP3 sin Xing →
WAV/AIFF/FLAC 0. MP3 con Info sin firma o con VBRI → WAV/AIFF/FLAC −26,12 ms.
WAV/AIFF/FLAC → MP3 +51,18 ms, porque el MP3 de Surco lleva Info firmada `Lavc`. MP3 → MP3
recodificado 0 si el origen tenía Xing firmada y +51,18 ms si no tenía cabecera. La copia sin
recodificar no se mueve. Todo se lee del origen y del fichero ya codificado, saltando el ID3
entero aunque una carátula lo haga pasar del mega. El ajuste de cues de Ajustes («Ajuste de los
cue points», `traktorCueOffsetMs`) se suma encima. Solo afecta a los cues de Traktor; rekordbox y
Engine DJ van por su lado.

**El ajuste de cues se aplica una sola vez** (v1.45.0). Un fichero reescrito en su mismo formato
sobre su propia ruta, o con otro nombre que sustituye al viejo (un cambio de etiquetas que lo
renombra al guardar), ya lleva el ajuste en sus cues, así que no se le vuelve a sumar
(`cueShiftFor`, `ffmpeg.ts:1996-2003`; `rewritesSource`, `processTrack.ts:1209`; `sameAudio`,
`ffmpeg.ts:3217`). Antes, como el editor guarda así en cada Guardar, cada guardado corría los cues lo
que valía el ajuste, en el fichero y en la colección. Cualquier otra salida lo recibe una vez,
también un cambio de formato sobre el original y una copia en el mismo formato a otra carpeta.
Probado en tests con MP3, AIFF y FLAC tras tres guardados, sobre sí mismo y renombrando
(`convertNmlCueShift.test.ts:167-238`). Los cues que ya se corrieron antes no se recolocan: nada
en el código los devuelve.

Sin medir en Traktor: VBRI, MPEG-2 y la basura delante de la primera trama. Se asume que
Traktor las trata como la Xing medida (no se salta nada).

**El editor de cues de Traktor, solo en los MP3 medidos** (desde el 12/11). La pestaña de
Traktor pinta con desfase un MP3 MPEG-1 cuya primera trama va justo detrás del ID3 y que lleva
una de estas tres formas. Xing o Info firmada `LAME`, `Lavf` o `Lavc` (51,18 ms a 44,1 kHz),
ninguna cabecera (0) o cabecera firmada `Appl` con retardo 0, la de iTunes (26,12 ms, medida en unos
27 ms el 03/11). El desfase es lo que ffmpeg se salta de ese fichero, el mismo término que resta
la conversión (`skippedByFfmpegMs`, `cueCalibration.ts`; `traktorLeadOfFile`,
`traktorTimeline.ts`), así que el editor y la conversión no discrepan en esos MP3. Los MP3 sin
medir siguen como antes, sin desfase conocido. Su rejilla sale con «reloj sin medir» y la
exportación al USB los lleva sin cues ni rejilla, aunque la conversión asuma la regla para ellos. Son los VBRI, los MPEG-2 y 2.5, los que llevan basura delante de la primera
trama, los de Info sin firma y los de iTunes con retardo distinto de 0.

**El editor de cues escribe en la colección de Traktor** (nuevo en v1.12.0), nunca en el
fichero. Solo hot cues: Traktor no tiene CALL, así que no se escribe ninguno, y se escriben
como tipo 0, que Traktor pinta en azul sea cual sea el color elegido
(`TRAKTOR_CUE_HEX`, `shared/traktorContent.ts:20`). El botón 1 queda para el AutoGrid de
Traktor, así que el editor da siete letras, de la A a la G, en los botones 2 a 8
(`TRAKTOR_SLOTS`, `shared/traktorContent.ts:17`). Los cues sin botón, los bucles, los de
carga y de fundido y la rejilla se dejan como están (`traktorCues.ts:59`,
`traktorCuesWrite.ts:44`).

**Cues de Mixed In Key.** MIK guarda su JSON en base64 dentro de un GEOB
llamado `CuePoints`; Surco lo traduce al árbol binario de Traktor
(`mixedInKey.ts`, enganchado en `tags.ts:387`, `:438-443`). Si no hay cues devuelve
`null` en vez de escribir un CUEP vacío, que Traktor leería como «analizada, sin
cues».

**Lectura tolerante al padding.** La longitud declarada en la cabecera manda: los
ficheros reales rellenan más allá (basE91 redondea al bloque, y los PRIV de
Traktor arrastran una cola de 512 ceros — en los ocho MP3 de djotas). Exigir que
el recorrido consumiera el buffer exacto hacía que todos leyeran «sin cues»
(`traktor4.ts:62-70`, `:167-176`).

### Sync del `.nml` de Traktor

**Aviso si Traktor lee otra colección** (nuevo en v1.13.0). Si la colección configurada no es
la que usa Traktor, Ajustes → Programas de DJ lo avisa y ofrece «Usar la de Traktor»
(`DestinationTab.tsx:321`, `collectionTraktorUses`, `traktorNmlPath.ts:65`), y el editor de
cues de una pista de Traktor dice que lo que se guarde no le llegará
(`editor.cues.traktor.otherCollection`, `CuesSection.tsx:1487`).

**Las playlists siguen a la pista** (nuevo en v1.12.0). Cuando la conversión cambia el nombre
del fichero (de FLAC a MP3, por ejemplo), las entradas de sus playlists pasan a la ruta nueva.
Traktor nombra cada pista de una playlist por volumen, carpeta y fichero, así que antes la
pista se quedaba fuera de ellas (`rewritePlaylists`, `traktorNml.ts:576`).

Apagado por defecto (`syncTraktor: false`, `settings.ts:80`). Con el control de Traktor en
Ajustes › Programas de DJ en «Actualizar» o «Actualizar y añadir» y la ruta de la colección
configurada, actualiza el `.nml` real: repunta la ruta si cambió la extensión, reescribe las miniaturas que
Traktor tiene cacheadas para que redibuje la carátula, y escribe los `CUE_V2`
del fichero convertido. Desde v1.23.0 también el título, artista, álbum y género que la
conversión cambió (ver «Añadir a rekordbox, Traktor y Engine DJ al convertir»).

**Los cues que solo tiene la colección se conservan** (actualizado para v1.0). La
entrada recibe los cues del fichero y, detrás, los suyos propios que el fichero no
lleva, movidos igual que se movió el audio: gana el fichero en un slot de hotcue
que usan los dos, y un cue de memoria se reconoce como del fichero si cae a menos
de 1 ms de uno del mismo tipo (`collectionOnlyCues`, `traktorNml.ts:277-312`).
Antes se tiraban los hotcues que solo vivían en Traktor.

**Si el fichero no lleva cues propios, se desplazan los de la colección** con el
recorte y la calibración (`shiftEntryCues`, `traktorNml.ts:365`).

**La entrada original conserva sus cues si la conversión va a otra carpeta.** El
árbol leído del convertido solo se escribe en una entrada que describe ese
fichero: la de la ruta de salida o la que el parche repunta allí. Una entrada que
sigue apuntando al original, cuyo audio no cambió, se queda con los suyos
(`patchFor`, `traktorNml.ts:432-440`); si la colección ya tenía una entrada para
el convertido, recibe ahí sus cues.

**El `COVERARTID` se conserva tal cual lo escribió Traktor**, salvo que lo compartan otras
entradas (v1.11.0): entonces la pista convertida suelta el suyo para que Traktor le dibuje su
propia carátula y no repinte el resto del disco (`refreshedCoverIds`, `traktorNml.ts:170`). Borrarlo solo
devolvía la entrada a la misma caché vieja; lo que hace redibujar la portada es
reescribir los tres tamaños cacheados (`traktorCoverCache.ts:73`, enganchado en
`traktorNmlLibrary.ts:85-88`).

**Los cues se reinsertan donde estaban**, no al principio de la entrada. Meterlos
justo detrás de `LOCATION` empujaba por delante de `INFO` y `TEMPO` todo lo que
Traktor hubiera escrito entre medias, convirtiendo el diff mínimo que este módulo
existe para producir en una reescritura del bloque entero (`traktorNml.ts:1-4`).

Se edita como texto y no con un parser XML, porque un round-trip genérico
normalizaría comillas y espaciado de todo el documento y convertiría un cambio de
tres atributos en un diff de la colección entera (`traktorNml.ts:1-4`).

**Exige Traktor cerrado**, y ante la duda no escribe: si la comprobación misma
falla, se responde «puede que esté abierto» en vez de dar vía libre
(`traktorProcess.ts:32`, `:41`). Igual que Engine DJ: Traktor carga el `.nml` al
arrancar y lo reescribe entero al salir, así que escribir con él abierto sería
invisible en el mejor caso y revertido en el peor. Con Traktor abierto, desde v1.48.0 una
conversión no pregunta, y si hay cola de Traktor los cambios de la tanda esperan en ella, con el
aviso «Se aplica al cerrar Traktor», y se escriben al cerrarse Traktor (`traktorHold`,
`closedWithoutAsking(isTraktorRunning)`, `libraryFlushes.ts:978`, `:987`; `holdInQueue`,
`traktorPatchQueue.ts:50`). Fuera de la
conversión (otras escrituras de la colección) Surco se ofrece a cerrarlo, y si el usuario
declina no escribe y avisa (`ensureTraktorClosed`, `traktorSyncFlush.ts:39`).

Salvaguardas notables: un árbol de cues ilegible **no borra** los hotcues
existentes; una rejilla existente se rescata cuando no hay BPM; y un lote de 300
pistas produce **una** escritura, no 300 (`nmlBatch.ts:3-6`). Un backup único,
sobrescrito, porque copias fechadas dejaban basura en la carpeta del usuario.

**La rejilla de la colección manda** (v1.17.0). Si la entrada ya tiene su propia rejilla
(Traktor puede reanalizar y guardarla solo en la colección), se queda la suya, movida como
el resto de cues, y la del fichero no se escribe (`ownGrid`, `traktorNml.ts:405-410`). Un
tag de BPM que es el tempo analizado redondeado no retoca la rejilla (`gridBpmFor`,
`traktorNml.ts:315-330`). **Traktor Play** también vale: el Root Dir se lee de
`Traktor Play Settings.tsi` si no hay ajustes de Traktor Pro (`traktorNmlPath.ts:85-87`).
Las pistas que Surco añade a la colección llegan con carátula, porque se fechan después de
la colección y Traktor la construye al abrirla (`traktorNmlLibrary.ts`,
`traktorPlaylistEdit.ts`).

### Repunte de la colección de rekordbox

Distinto de la exportación XML de más abajo: aquí se escribe **en la colección real**
(`master.db`), reapuntando entradas que ya existen en vez de crear pistas nuevas.

**Apagado por defecto** (`syncRekordbox: false`, `settings.ts:81`; es el «No tocar» del
control de rekordbox). El asistente de
primer arranque lo ofrece solo si encuentra rekordbox en el equipo; a quien no lo use, el
paso no le aparece (`djLibraries.ts`). La ruta se detecta sola y el ajuste solo hace falta
si la colección vive en otro sitio (`rekordboxDbPath`).

**Qué conserva:** la entrada mantiene su identificador, así que **playlists, cue points e
historial siguen en su sitio**, porque rekordbox enlaza por pista y no por ruta
(`rekordboxLibrary.ts:23-25`). Cambian la ruta, el nombre de fichero, el código de formato y
el tamaño, y además el título, artista, álbum, artista del álbum, género, sello, remixer,
comentario, año, números de pista y disco y la carátula (`applyRekordboxMeta`,
`rekordboxMetadata.ts:60`). Un campo vacío en Surco no borra el de rekordbox; BPM, tonalidad
y cues se quedan como los tenga rekordbox. `OrgFolderPath` **no se toca**, porque es el registro de
dónde vino la pista y no una ruta viva (`rekordboxLibrary.ts:199-201`).

**El nombre del fichero no cambia por editar etiquetas.** Una pista abierta desde una
playlist de rekordbox no se renombra con la plantilla aunque esté activo el renombrado
automático, para que una edición de etiquetas no mueva el fichero al que apunta la colección
(`autoNamesFile`, `outputName.ts:22-27`). Desde v1.9.0.

**Dos copias de seguridad, y sin ellas no se escribe** (`rekordboxLibrary.ts:179-188`):
una por tanda de conversión (`.surco-session`), tomada antes de la primera escritura y que
describe la colección antes del lote, y otra antes de escribir (`.surco-backup`). La tanda
entera va en una sola transacción detrás de una sola copia, y si la escritura falla se repone
esa copia (`:113-121`, `:229-233`); antes cada pista pagaba su propia copia de 56 MB.
**Las copias están completas** (desde v1.12.0). La colección va en modo WAL, y los cambios que
rekordbox ya guardó pueden seguir en `master.db-wal`. Antes de copiar se vuelcan a
`master.db` (`foldWal`, `rekordboxLibrary.ts:185`; `checkpointCollection` en etiquetas y
duplicados), y si no se pueden volcar no hay copia ni escritura. La reposición tras un fallo
se hace con la conexión ya cerrada y se niega si el `-wal` aún tiene datos, para no mezclar
la copia con ellos (`restoreCollection`, `rekordboxSessionBackup.ts`).

**Exige rekordbox cerrado**, comprobado dos veces: antes de leer y otra vez tras la copia,
para estrechar la ventana (`rekordboxLibrary.ts:159`, `:192`). **Si está abierto, espera.**
Desde v1.48.0 la conversión no pregunta. Comprueba si rekordbox corre y, si corre, deja el
repunte en la cola y lo dice con «Se aplica al cerrar rekordbox» y «Cerrar ahora»
(`ensureClosed: closedWithoutAsking(isRekordboxRunning)`, `libraryFlushes.ts:1064`). Desde v1.9.0 los repuntes bloqueados entran en la cola de rekordbox
(`rekordboxQueueFromRun.ts:87`), que se guarda en disco y se aplica sola al cerrar rekordbox,
y una pastilla dice cuántas pistas esperan (`rekordboxQueue.pill*`). Antes se omitían.
**La guarda falla cerrada**: si no
se puede averiguar si corre, se asume que sí (`rekordboxProcess.ts`). La coincidencia es
por nombre completo, nunca por subcadena, porque el bundle trae `rekordboxAgent` y
`Upmgr rekordbox`. El cierre es siempre un quit educado, nunca un kill: rekordbox tiene
`master.db` abierto por SQLCipher.

**Nunca lanza:** la conversión ya terminó en disco cuando esto corre, así que cada fallo
devuelve un motivo que el panel de actividad cuenta, sea copia fallida o colección de solo
lectura, ilegible o no escribible. **Y se avisa en
pantalla**: una colección que no pudo seguir a la tanda (solo lectura, ilegible, escritura
o copia fallidas) y las pistas que se quedaron en el fichero antiguo por ambigüedad se
cuentan en un aviso tras la tanda, en el idioma del usuario (`rekordboxFlush.ts`, claves
`rekordboxIssue.*`). Antes solo iban al registro y la colección se quedaba en el fichero
viejo como si todo hubiera ido bien. La colección elegida en Ajustes se guarda.

**Ambigüedad resuelta a la contra:** un mismo fichero con dos entradas (el caso de un
`~/Music/Music` que es enlace simbólico) devuelve un veredicto de ambigüedad y **no elige
nunca** (`rekordboxDb.ts`). Medido sobre una colección real de 1962 pistas: 1808
reapuntables sin ambigüedad, 34 ambiguas, 117 que no están en rekordbox.

**A diferencia de Traktor, reapunta también si la conversión va a otra carpeta**, porque
en rekordbox la ruta es una columna entera. La regla de misma carpeta sigue aplicándose
solo a Traktor.

**Los cues siguen al sonido en el tiempo de rekordbox.** rekordbox guarda los cues en
milisegundos de su propia línea de tiempo, que no empieza donde la de ffmpeg en todos los
formatos. Si la conversión cambia las muestras (formato con pérdida, recorte, normalizado,
remuestreo), Surco mueve los cues lo que se movió el sonido y vacía el análisis para que
rekordbox lo rehaga (`ffmpeg.ts:2546`, `rekordboxLibrary.ts:243`). Si conserva las muestras
no mueve nada y el análisis se queda, que es la misma regla con la que lo juzga la
autocomprobación (`rekordboxAnalysisEmptied`, `verifyRekordbox.ts:169`). En un .m4a manda
el códec y no la extensión, leído de la pista de sonido del `moov` (`m4aPrimingMs`,
`rekordboxTimeline.ts:147`). **ALAC va como PCM, sin desplazamiento.** **AAC va adelantado el
priming que declara el fichero.** Se toma de la lista de edición (`elst`, en la escala de
tiempo de la pista) y, si no la hay, del `iTunSMPB` de Apple, en muestras a su frecuencia. El
AAC de iTunes declara 2112 muestras (48 ms a 44,1 kHz) y el que escribe el ffmpeg de Surco
1024 (23 ms). Un AAC que no declara nada va a 0, porque ffmpeg entonces no recorta nada y
rekordbox queda donde ffmpeg. Solo si el `moov` no se puede leer se supone el AAC de Apple
(2112). Medido el 31/10/2026 en el rekordbox 7 del usuario con una señal sintética (bombo a
120 BPM con el primer golpe en 2,100 s, 44,1 kHz/16 bits) importada en cinco ficheros,
leyendo la rejilla del `ANLZ0000.DAT`. El primer golpe cae en 2099 ms en AIFF y en los ALAC de ffmpeg y de
Apple, a +23 ms en el AAC de ffmpeg y a +48 ms en el AAC de Apple. ffmpeg decodifica los
cinco con el golpe en la misma muestra, así que el desfase es solo de rekordbox. Hasta
entonces todo .m4a se trataba como AAC de 2112, y una conversión entre PCM y ALAC movía los
cues 48 ms fuera del golpe y vaciaba un análisis que seguía valiendo.

**Las filas que escribe Surco llevan el contador local de rekordbox.** Cada escritura
(metadatos, playlists, cues, altas) toma el siguiente `rb_local_usn` de
`agentRegistry.localUpdateCount`, como hace rekordbox, para quedar ordenada detrás de sus
cambios (`rekordboxRows.ts:15-27`). El `usn` de la nube queda nulo y `rb_local_synced` a 0,
como en las altas de rekordbox. **No se ha probado con la sincronización en la nube de
rekordbox**, que está pensado para bibliotecas locales.

### Organizar rekordbox desde Surco

Nuevo en v1.9.0. Desde el árbol de la barra lateral se crean, renombran y borran playlists y
carpetas, se añaden pistas soltándolas sobre una playlist, se quitan y se reordenan, y en el
menú de una pista se puede insertar un separador (`RekordboxPlaylistEdit`,
`shared/types.ts:1334-1356`). Borrar una playlist o una carpeta
nunca borra pistas de la colección, porque una playlist solo enlaza entradas
(`rekordboxPlaylistEdit.ts:3-6`). Las listas inteligentes solo se renombran o se borran, desde v1.37.0 (ver §10).

**Quitar, una sola acción** (10-11). Con una playlist editable abierta, en rekordbox, Traktor o
Serato, quitar una pista siempre la quita de esa playlist, se pida desde el menú («Quitar de
“…”»), con el botón de la cabecera, con ⌘⌫, con ⌫ sobre la fila o deslizándola
(`removeTargets`, `App.tsx`). Antes había además «Quitar de Surco», que solo la sacaba de la
vista y la dejaba en la playlist, y no se distinguía de la otra. Una fila se va de un clic y varias
piden confirmar nombrando la playlist. Fuera de una playlist editable, quitar sigue sacándola
solo de la lista de Surco, salvo en la pestaña de Apple Music, donde desde v1.47.0 el menú, ⌫, el
gesto y la paleta abren «Eliminar» (§11, «Eliminar desde la pestaña de Apple Music»).

**La misma pista dos veces** (v1.49.0). Una playlist de rekordbox, Traktor o VirtualDJ puede tener
la misma pista más de una vez, como en esos programas, y cada copia es su propia fila, que se
selecciona, se arrastra, se mueve y se quita por separado, también con ⌫, y la selección se queda
en la copia elegida aunque una edición renumere las filas (`repeats: true`,
`lib/sourcePrograms.ts:113`, `:139`, `:204`; `b6b517647`, `4a044d596`, `dec371887`). Añadir a mano
(soltar, «Añadir a playlist», pegar un tracklist) pide la repetición; las escrituras automáticas
(convertir, una sesión, la cola aplicada otra vez) no, así que repetirlas no duplica nada (`repeats`
en `add` y `create`, `shared/types.ts:1335-1339`). Desde v1.54.0, al soltar pistas o con «Añadir a
playlist», si la playlist ya tiene alguna Surco pregunta antes, como rekordbox: «N pistas ya están en
“…”», con «Saltar repetidas» (por defecto, con Intro), que añade solo las que no tenía, y «Añadir
igualmente». Pegar un tracklist solo pregunta por las que ya estaban en la playlist, no por las que
el propio set repite (`confirm.repeats*`, `App.tsx:5985`; `alreadyIn`, `lib/playlistEdits.ts`;
`1b4d24964`, `0122247b7`). El recuento del árbol y el de la cabecera de la
lista cuentan filas, como rekordbox (`60d5130a7`, `42e6b6351`). En cualquier otra lista, Tracks
incluida, una pista sale una sola vez. **Engine DJ y Serato no admiten repetidas**, porque Engine DJ guarda
las filas de una playlist por pista y un crate de Serato lista cada archivo una vez, así que ningún
gesto pide la repetición y sus escritores la saltan (`repeats: false`, `lib/sourcePrograms.ts:162`,
`:183`).

**Separadores** (v1.49.0). Surco trae su propio separador, un MP3 de 1 s de silencio sin título
que genera la primera vez en su carpeta de datos (`Surco separator.mp3`, `ensureSurcoSeparator`,
`main/surcoSeparator.ts:14-27`), así que ya no hace falta que la colección tenga uno. Lo usa si el
DJ no tiene separador propio en ella, y si lo tiene usa el suyo. Al pasar el ratón por el hueco
entre dos filas de una playlist vista en su propio orden sale un +, que inserta ahí un separador, y
cada separador lleva su ✕ (`separator-insert-<fila>`, `TrackList.tsx:1645`; `insertSeparatorAt`,
`insertsSeparator`, `App.tsx:6009-6017`). El + y el separador del menú de la pista solo salen en
rekordbox y Traktor, los dos programas con `separator` (`lib/sourcePrograms.ts:97`, `:118`).
VirtualDJ acepta separadores al crear una playlist, por ejemplo desde Matching (ver «Matching»), pero
rechaza insertar uno suelto (`virtualdjListsWrite.ts:530`); Serato y Engine DJ los dejan fuera y lo
dicen en el registro (`seratoCrateEdits.ts:246-247`, `:336`; `breaksLeftOut`, `engineEdits.ts:120`).

**«Añadir a playlist» con carpetas** (v1.47.0). En el menú contextual de una pista, «Añadir a
playlist» enseña las carpetas del programa como submenús, cada una con sus playlists dentro, en
vez de una lista plana (`PlaylistItems`, `FolderPanel`, `TrackContextMenu.tsx:132-305`;
`track-menu-folder-<ids>`). Un submenú abierto no se cierra al hacer clic, dos carpetas con el
mismo nombre se distinguen por su ruta de ids y las playlists de una carpeta caben en la ventana.
Sale en las pestañas cuyo árbol se edita: rekordbox, Traktor (con su colección confirmada), Engine
DJ, Serato y VirtualDJ, no en Apple Music (`trackMenuPlaylist`, `App.tsx:4199-4214`).

**«Mover a…»** (v1.62.0). En el clic derecho de una pista y en ⌘K, lleva la pista, las seleccionadas
o el bloque entero entre dos separadores a una posición. El campo admite un número o el título o
artista de la pista que quedará delante, y enseña antes de aceptar el puesto y detrás de quién cae
(`MoveToModal.tsx`; `moveSpots`, `blocksMoved`, `lib/moveTo.ts`). Una pista se queda pegada a la de
delante, en su mismo bloque. Funciona donde el arrastre: playlist editable vista por «Orden», sin
búsqueda ni filtros.

**Deshacer el orden** (v1.62.0). ⌘Z y ⇧⌘Z deshacen y rehacen un cambio de orden (arrastre, ⌥⌘↑ y
⌥⌘↓, «Mover a…», bloques y «Guardar este orden») en la misma pila que los metadatos, lo último
primero, y una tecla mantenida vuelve de una vez (`useMetaUndo.ts`, `lib/orderUndo.ts`). Si la
playlist ya no está como la dejó el cambio, no se toca y se avisa. Si el cambio aún espera a que se
cierre el programa, sale de la cola (`main/queueWithdraw.ts`). Al cambiar de programa en Surco se
olvidan. Añadir o quitar pistas no se deshace así.

**«Añadir a playlist detrás de…»** (v1.62.0). Una fila aparte en el clic derecho pide, tras elegir la
playlist, detrás de qué pista van, con el mismo campo; sin escribir nada van al final. «Añadir a
playlist» sigue añadiendo al final (`askWhereToAdd`, `App.tsx`; `beforeLinkId`, `shared/types.ts`).
Las tres se han probado en la app con una copia de una colección real de rekordbox; en Traktor,
Engine DJ, Serato y VirtualDJ solo hay tests.

**Mover playlists y carpetas** (nuevo en v1.29.0). En el árbol de rekordbox, Traktor o Serato
se coge una playlist o una carpeta y se suelta en la raíz (el hueco bajo el árbol), dentro de
una carpeta o, en rekordbox y Traktor, entre dos hermanas, con una línea que marca dónde caerá
(`SourceTree.tsx:250`, `:664`; operación `moveNode`, `shared/types.ts:1333`). El árbol se pinta
ya movido, antes de que el programa escriba, y la relectura lo corrige si se rechazó
(`editedTree`, `playlistEdits.ts:201`; `useRekordboxEdits.ts`). Crear, renombrar y borrar se
pintan igual, y una playlist o carpeta recién creada (`pending:`, `playlistEdits.ts:106`) no se
puede abrir, arrastrar ni editar hasta que el programa responde. Va por la misma cola que el
resto de ediciones del árbol. En rekordbox se reasignan padre y orden en `master.db` y, si el
padre cambia, el nodo de `masterPlaylists6.xml` (`moveNode`, `rekordboxPlaylistEdit.ts:444`;
`withNodeParent`, `rekordboxMasterXml.ts`): solo se mueven playlists y carpetas, no las
inteligentes, y nunca dentro de sí mismas ni de algo que no sea una carpeta. En Traktor se
recoloca el nodo en el `.nml` (`traktorPlaylistEdit.ts:177`) y no se mueven Preparation, HISTORY,
_LOOPS ni _RECORDINGS (`TRAKTOR_BUILT_IN`) ni las inteligentes. **En Serato los crates no tienen
orden**: se sueltan sobre otro crate o en la raíz, nunca entre dos, y mover un crate cambia el
nombre del archivo `.crate` de él y de sus subcrates. Se rechaza si el destino ya tiene un crate
con ese nombre, sin distinguir mayúsculas, o si se suelta dentro de sí mismo
(`seratoNameTaken`, `seratoCrateEdits.ts:73`; `:357`). Si el crate movido estaba abierto, se
reabre bajo su nombre nuevo cuando Serato ya lo ha escrito (`movedCrateId`,
`playlistEdits.ts:141`). Si Surco mismo quita o mueve la playlist que estaba abierta, la lista no
avisa de que «ya no está» (`ownRemovals.ts`). Desde v1.54.0 Engine DJ también mueve playlists,
carpetas y listas inteligentes (ver «Playlists de Engine DJ»).

**Ordenar un grupo por nombre** (nuevo en v1.58.0). En el menú de una carpeta o de un grupo de
rekordbox, Traktor, Engine DJ o VirtualDJ, «Ordenar por nombre» coloca de una vez todo lo que
cuelga directamente de ella: playlists, carpetas y listas inteligentes. No entra en las subcarpetas.
Ordena como se lee («House 2» antes de «House 10», sin distinguir mayúsculas ni acentos), y las
playlists que hacen de línea separadora se quedan en su sitio, con cada tramo ordenado aparte
(`childrenByName`, `lib/separatorPlaylist.ts`). Es una sola edición (`sortNodes`,
`shared/types.ts`), con una sola copia, y el aviso ofrece Deshacer (también ⌘Z), que escribe el orden
anterior. No sale si el grupo ya está en orden, ni en Serato, que enseña los crates por nombre.

**Playlists de Engine DJ** (nuevo en v1.33.0). En la pestaña de Engine DJ se crean playlists,
se les añaden pistas (soltándolas o desde el menú de la pista) y se borran. Desde v1.54.0 también
se renombran y se mueven en el árbol playlists, carpetas y listas inteligentes, se borran listas
inteligentes (y las que cuelgan de una carpeta borrada), se quitan pistas de una playlist y se
reordenan, también con «Guardar este orden» (antes «Renumerar»), y tras añadir pistas sale «Deshacer» (`kinds`,
`lib/sourcePrograms.ts:149-158`; `engineEdits.ts`; `2aae2b8a6`, `6b2b9739c`, `de6eb3d2e`,
`d8fbb8cd1`; diseño en `docs/superpowers/specs/2026-12-18-engine-editar-todo-design.md`). Cada
operación escribe lo que Engine 5.3 escribe al hacerla él, medido en una biblioteca de prueba, y
solo con el esquema medido (`schemaVersionMajor` 3 o más; con otro, main la rechaza como solo
lectura). Siguen sin existir crear carpetas (Engine no tiene esa operación; una carpeta es una
playlist que contiene otras), separadores, la misma pista dos veces y editar las reglas de una lista
inteligente, que no admite añadir, quitar ni reordenar porque la llenan sus reglas. Se rechazan el
punto y coma en los nombres, mover una lista dentro de sí misma y una edición que contaría dos veces
una pista en una carpeta. Probado en Engine DJ 5.3 real el 18/12 con la biblioteca de prueba
restaurada idéntica después (`folders: false`, `editCan`, `App.tsx`). Se escribe en la base de Engine por su cola, la misma de los cues y las
altas (`applyEngineEdit`, `engineEdits.ts:199`; `engineEdit`, `enginePlaylistEditIpc.ts:10`).
Una pista que no está en la biblioteca de Engine no se da de alta: se cuenta y se avisa
(`notInCollection`, `engineEdits.ts:52`). Con Engine DJ abierto, una edición del árbol o una
sesión esperan en la cola sin preguntar, con el aviso y su «Cerrar ahora» (v1.48.0; antes pedía
cerrarlo una vez) (`createAskToApply`, `djProcesses.ts:185-197`; `applyEditOps`,
`enginePlaylistEditIpc.ts`). Crear, añadir y borrar playlists solo tienen tests contra copias de la
base (`engineEdits.test.ts`); las operaciones de v1.54.0 se probaron además en Engine DJ 5.3.

**Pegar un tracklist** (nuevo en v1.28.0). En el menú de una playlist de rekordbox, Traktor,
Serato, VirtualDJ y, desde v1.41.0, Engine DJ, «Pegar tracklist…» abre un modal de dos pasos (`PasteTracklistModal.tsx`): se pega
el texto de una sesión, con o sin tiempos, y Surco busca cada línea en la colección entera
del programa, que llega como título, artista y ruta por un IPC propio (`*:collectionTracks`,
`readRekordboxCollection`, `readTraktorCollection`, `seratoCollection`, `virtualdjCollection` y
`readEngineCollection`, `enginePlaylists.ts:225`). El emparejamiento
(`lib/tracklistMatch.ts`) tiene cuatro niveles: encontrada (título igual y artista en
común), dudosa (mismo artista y otra mezcla, errata de hasta un 20 % del título o la mayoría
de las palabras), parecida (mismo título y otro artista, o una línea sin artista) y no está.
Cada fila lleva su casilla (`pasteTracklist.include`): encontradas y dudosas vienen marcadas,
y también las encontradas se pueden dejar fuera; las parecidas esperan a que se marquen. Desde
v1.46.0 las que no están se listan en su sitio del set, atenuadas y fuera, con su propio contador
«N faltan» que filtra como los demás; antes no salían y una frase arriba decía cuántas se
ignoraban. Desde v1.46.0 cada una lleva una lupa, y desde v1.49.0 la lleva cada línea, también
las encontradas y las dudosas, para cambiar a mano una propuesta que no es la buena
(`paste-tracklist-find-<n>`, `PasteTracklistModal.tsx:493-519`). La lupa abre bajo la línea una
búsqueda en la colección del programa, ya escrita con el artista y el título sin la mezcla; las flechas y Enter eligen sin
enviar el diálogo, Escape cierra solo la búsqueda y una X la vacía (`FindTrack`,
`PasteTracklistModal.tsx:74-178`; `searchQuery` y `searchCollection`,
`lib/tracklistMatch.ts:262-330`). La búsqueda encuentra artistas unidos y cualquier alfabeto,
salta las pistas ya elegidas y enseña hasta 8; la elegida pasa a encontrada y entra
(`pickTrack`, `:247`). «Copiar las que faltan» (desde v1.41.0) copia las líneas que siguen sin
encontrar tal como se pegaron, una por línea, sin las encontradas a mano
(`paste-tracklist-copy-absent`, `PasteTracklistModal.tsx:387`; `absentLines`,
`lib/tracklistMatch.ts:338`; tests `PasteTracklistModal.test.tsx:291-488`). Los contadores de cada nivel filtran la lista para revisar uno solo
(desde v1.29.0), el modal se cierra con Escape o con su botón y un clic fuera no lo cierra, y
mientras está abierto los atajos globales y la paleta no actúan sobre la lista. Nada se escribe
hasta el botón final; las pistas entran al final de la playlist en el orden del set. Desde v1.49.0, en
rekordbox, Traktor y VirtualDJ una pista que suena dos veces en el set entra dos veces. La segunda
línea viene marcada si nombra la pista con el mismo título que la primera, y si no espera a que se
marque, para que una mezcla que la colección no tiene no repita la que sí tiene (`reviewRows`,
`chosenTracks`, `lib/tracklistMatch.ts:228-240`, `:310-318`). En Engine DJ y Serato, que no admiten
repetidas, entra una vez y la casilla de la otra línea queda apagada (`rowsTakenElsewhere`, `:324`;
`PasteTracklistModal.tsx:213-249`). Sobre una carpeta, «Nueva playlist desde tracklist…» crea la playlist con sus pistas.
Desde v1.41.0 lo hace en una sola escritura, la playlist y sus pistas juntas (`App.tsx:3674`),
en los cinco programas; antes creaba y después añadía, y con el programa abierto la creación
quedaba en la cola sin las pistas, que se perdían (`c460bf252`). El aviso dice cuántas
entraron y cuántas no estaban en la colección, como al añadir (`editMessage`,
`lib/playlistEdits.ts:77`).
La lectura (`lib/tracklistParse.ts`) descarta notas (`=<`, enlaces, un final en mayúsculas),
separa guiones pegados a la palabra de la izquierda, admite el tiempo sin espacio antes del
texto y, si alguna línea lleva tiempo, ignora las que no. Al emparejar, el artista admite una
errata de una letra en nombres de 6 o más letras y se ignoran los espacios; entre candidatas
del mismo nivel va primera la cuya mezcla, lo que lleva entre paréntesis, más se parece a la que
nombra el tracklist (`mixScore`, `lib/tracklistMatch.ts`); una línea sin guion entre artista y
título se empareja como parecida si coincide con «artista título» de una candidata. Medido contra una colección real de 2100
pistas con tres sets (96 líneas): el set de 31 que el usuario había pasado a mano dio 28
solas y 3 con un clic, 0 falsas (`tracklistMatch.test.ts`, con un fixture de 1234 pistas).
En Engine DJ el menú «Pegar tracklist…» aparecía desde v1.33.0 sin encontrar ninguna pista,
porque Surco no leía su colección; desde v1.41.0 la lee entera, título, artista y ruta
(`collection: true`, `lib/sourcePrograms.ts:37`), solo probado en tests contra copias de la base
(`engineReads.test.ts`), no en un Engine DJ real. Los títulos en alfabetos no latinos no se
emparejan solos; desde v1.46.0 se pueden buscar a mano desde su línea.

**Lista de preparación.** En las pestañas de rekordbox, Traktor, Engine DJ, Serato y VirtualDJ,
la tecla P manda la pista señalada, o la selección, a «Preparación», sin elegir destino. Hace lo
mismo «Añadir a Preparación» en el menú de la pista, la paleta (⌘K) y soltar las pistas sobre la
fila «Preparación» del árbol, en Lista y en el Reproductor (`add-to-prepare`,
`shared/shortcutDefaults.ts:78`; `addToPrepare`, `App.tsx:6195`; `dropOnPrepare`, `:7262`). La tecla
se cambia en Ajustes. Con el foco dentro de Recorte, P sigue recortando; con el foco en una fila
manda a Preparación aunque Recorte esté abierto. Cada programa tiene la suya, la guarda Surco en
`prepare.json` y sigue ahí al reabrir la app (`createPrepareStore`, `main/prepareStore.ts:52`); el
programa no se toca hasta guardarla. Si Surco convierte una pista y cambia su fichero, la lista la
sigue (`followPrepared`, `:144`), también cuando el original se retira más tarde, tras la comprobación
(`createReplacements`, `landedPath.ts`). La fila del árbol solo sale cuando lleva pistas, con su cifra; una
pista que ya no está en la biblioteca del programa deja de salir y de contar, sin aviso
(`preparedEntriesFor`, `lib/prepare.ts`). La misma pista no entra dos veces («Ya estaba en
Preparación»). Dentro, Suprimir o «Quitar de Preparación» la sacan. Las pistas mandadas o quitadas
seguidas comparten un aviso y un Deshacer, también con ⌘Z (`offerPrepareUndo`, `App.tsx:6085`).

El menú de la fila tiene «Guardar como playlist» y «Vaciar». Guardar pide el nombre, crea la playlist
en la raíz del programa con las pistas en orden y las saca de Preparación (las que la colección ya no
tiene se conservan, y vuelven a salir si su archivo vuelve), con un solo aviso que dice
dónde quedaron («Guardada en «nombre»»), y abre la playlist nueva para ordenarla, salvo que mientras
se escribía se haya abierto otra lista o quede en la cola; Vaciar no pregunta. Los dos se
deshacen devolviendo las pistas a la lista, y Deshacer no borra la playlist creada (`savePrepare`,
`App.tsx:7316`; `emptyPrepare`, `:6166`). Guardar solo sale si Surco puede escribir en el programa.

Límites: no existe en Apple Music ni en Pistas. Las pistas salen en el orden en que entraron y dentro
no se reordenan; se ordena la playlist ya guardada. Si el programa no admite alguna pista al guardar,
la lista se conserva entera. Con el programa abierto la playlist queda en la cola y Preparación se
vacía ya, así que descartar esa cola no devuelve las pistas. La sesión automática no la ofrece como
origen. Probado en la app compilada solo con una copia de una biblioteca de Engine DJ.

**El campo Playlists.** En el editor, el grupo «Playlists», debajo del resto de campos, tiene una
fila por programa (`metadata-playlists`, `MetadataForm.tsx`). La de rekordbox elige en qué playlists está
cada pista, también sobre varias a la vez, y puede crear una playlist nueva al escribir
(`PlaylistsField.tsx`). Se escribe al convertir o actualizar la pista; desde v1.45.0, si el
programa ya tiene una copia de la misma grabación, el campo actúa sobre esa copia al momento (ver
«En tu biblioteca» en el editor). Si la pista no estaba
en la colección, Surco la da de alta sin análisis (`insertContent`,
`rekordboxContentAdd.ts:86`) y rekordbox la analiza al abrirse, medido el 18/10 en rekordbox
7.2.19 (`docs/llevar-a-rekordbox-medidas.md`). Soltar sobre una playlist, en cambio, solo
añade pistas que ya están en la colección y dice cuántas no estaban
(`sources.edit.notInCollection*`). El campo aparece solo la primera vez que hay colección
(`useOfferRekordboxField`). Desde v1.46.0, tras convertir a otro formato una pista de rekordbox
o Traktor, el campo vuelve a leer sus playlists cuando la cola ha escrito la biblioteca; antes se
quedaba con la respuesta vacía que dio antes de esa escritura y ofrecía añadir la pista a una
playlist en la que ya estaba. Una playlist abierta se relee también solo después de esa escritura
(`useTrackProcessing.ts`; escenario `scenarios/libraryRowPlaylists.test.tsx`).

**Campos Playlists de Traktor y Engine DJ** (nuevo en v1.16.0). Cada biblioteca tiene su
propia fila en el grupo «Playlists» del editor, igual que rekordbox, escrita por la cola de cada
programa. Si la pista no estaba en la biblioteca, se da de alta al convertirla, con el campo
relleno o, con el programa en «Actualizar y añadir», también sin playlist: en Engine DJ
(`planEngineTrackPlaylists`, `engineTrackPlaylists.ts:106`) y en Traktor solo si el fichero
está en un disco que Traktor ya conoce (`volumeOf`, `withCollectionEntry`,
`traktorPlaylistEdit.ts:259`, `:287`). El de Traktor queda deshabilitado hasta confirmar la
colección en Ajustes, la única en la que Surco escribe (`'unconfirmed'`,
`useRekordboxPlaylists.ts:155`).

**Mostrar en la biblioteca tras convertir** (nuevo en v1.16.0). Si la pista convertida se
mandó a playlists, el icono de rekordbox, Engine DJ o Traktor junto al resultado
(`editor.showInLibrary`, `ConvertFooter.tsx:682`) abre esa biblioteca en Surco con la pista
seleccionada y sus cues abiertas (`useLibraryReveals.ts`, `lib/revealCue.ts`).

**Con rekordbox abierto, los cambios esperan.** Cada gesto pide cerrarlo una vez; si sigue
abierto, el cambio entra en una cola guardada en disco (`rekordboxQueue.ts`) que se aplica
sola al cerrar rekordbox, y una pastilla dice cuántos cambios esperan. La sesión automática
pregunta lo mismo y, si se elige esperar, entra en la cola (`queued`,
`rekordboxPlaylistsIpc.ts:165`), y la pastilla nombra lo que espera. La cola se puede descartar. Desde v1.14.0 hay una cola por colección, en el mismo fichero
(`createRekordboxQueue`, `rekordboxQueue.ts`), igual para Engine DJ y Traktor: lo que se
preparó para otra colección espera en la suya, nunca se aplica a la actual y se aplica al
volver a ella. La pastilla cuenta lo de la colección en uso y avisa de lo que espera a otra
(`rekordboxQueue.elsewhere_*`). Si la colección configurada está en un disco desconectado,
los cambios de una conversión se guardan para ella, Actividad dice «Se aplicará al conectar
el disco» y la pastilla dice que espera al disco (`unplugged`, `rekordboxQueue.ts:250`).
Antes se descartaban. Si la playlist cambió en rekordbox entretanto, el cambio se rechaza
en vez de pisarla (`stale`).

**Lo que espera ya se ve** (v1.49.0, solo rekordbox). Con rekordbox abierto, una playlist nueva,
pistas añadidas, movidas o quitadas, separadores y el campo Playlists del editor se ven al momento
en Surco como quedarán al cerrar rekordbox. El árbol, la playlist abierta y la pertenencia de cada
pista se leen de la colección con la cola rejugada encima, con las reglas del escritor, así que lo
que el escritor rechazaría tampoco se pinta (`readThroughQueue`, `main/queueRead.ts:46`, `:119-130`;
`replayQueue`, `main/queueReplay.ts:553`; `createQueueView`, `main/queueView.ts:310`). Una lectura
nunca mezcla la colección de antes y la de después de una escritura, sino que espera a que termine y se
repite. rekordbox no ve nada hasta que se cierra y la cola se escribe, como antes. La réplica es
solo de rekordbox (`index.ts:1981`); en Traktor, Engine DJ, Serato y VirtualDJ sigue valiendo lo de
«Mover playlists y carpetas», con el árbol pintado antes de que el programa escriba.

**Lo que la cola no pudo hacer, una fila por motivo** (v1.45.0). Cuando la cola de un programa de
DJ se aplica, el aviso dice en una línea lo que hizo y debajo pone una fila por motivo y por
playlist con lo que se quedó fuera: pistas que no se añadieron, playlists que cambiaron, cues que no
se guardaron o que se movieron, con el icono de lista, cue o etiqueta, el porqué y los títulos
afectados (`noticeRows`, `lib/rekordboxQueueText.ts:229-259`; `ToastRow`, `lib/toastQueue.ts`). Los
cinco programas dicen lo mismo con su nombre (`*_QUEUE_WORDS`, `:71-152`). La fila de cues fuera de
los golpes lleva «Ir al cue». El aviso se va solo como cualquier otro, a los 8 s si lleva filas y a
los 5 s si no (`App.tsx:1068`, `:1070`); antes el que llevaba «Ir al cue» se quedaba hasta
cerrarlo y los motivos iban juntos en el texto.

**Copia y transacción.** Antes de escribir se pliega el WAL en `master.db`, se toma la copia
de la sesión y otra de la escritura, y todas las operaciones van en una transacción que cubre
también `masterPlaylists6.xml`. Un fallo se deshace con el rollback de SQLite; `master.db`
solo se repone desde la copia si su estado es desconocido (`rekordboxPlaylistWrite.ts:67-75`,
`:109-114`). Si ni eso es posible, el aviso dice cómo reponer la copia a mano
(`sources.edit.refused.writeUnknown`).

### Listas inteligentes de Surco

Nuevo en v1.55.0. La regla «grouping» de las listas inteligentes de rekordbox filtra por el color
de la pista, no por el texto de la Agrupación, y ese era el motivo. Una lista inteligente de Surco
guarda sus reglas en Surco y escribe en cada programa de DJ una **playlist normal** (un crate en
Serato) con las pistas que las cumplen, así que un USB o un CDJ la leen sin saber nada de reglas
(diseño en `docs/superpowers/specs/2026-12-20-listas-inteligentes-surco-design.md`;
`createSmartSync`, `main/smartListSync.ts:208`). **No confundir** con las listas inteligentes
nativas de rekordbox y Engine DJ (§10), que Surco lee y traduce a una consulta sobre la base del
programa: aquí las reglas no salen de Surco y el programa solo ve una playlist.

- **Dónde.** En el árbol de cada programa de DJ con «Actualizar» encendido en Ajustes (rekordbox,
  Traktor, Engine DJ, Serato y VirtualDJ; `smartListPrograms`, `main/index.ts:2486-2489`), nunca
  en Apple Music, que ya tiene las suyas. Un botón «Nueva lista inteligente» junto a «Nueva
  playlist», y en el menú de una carpeta, o de un crate en Serato, «Nueva lista inteligente» dentro
  (`source-tree-new-smart`, `source-tree-new-smart-inside`, `SourceTree.tsx:1038-1062`,
  `:1250-1263`). Sin ningún programa sincronizado el botón sale atenuado. El menú de una lista de
  Surco lleva «Editar reglas…», «Renombrar», «Duplicar» y «Borrar», que pregunta y avisa de que se
  borra de todos los programas (`sources.smart.*`, `SourceTree.tsx:1152-1190`).
- **Campos y reglas.** Los campos visibles del formulario en Ajustes › Campos, campos propios
  incluidos, salvo comentario, número y total de pista y de disco, copyright, codificado por, ISRC
  e ID y URL de Discogs (`SMART_EXCLUDED_FIELDS`, `shared/smartList.ts:62-73`; `offered`,
  `SmartListModal.tsx:92-95`). Un campo que se oculta después sigue en su regla, atenuado en el
  menú. Detrás de ellos van siempre «Puntuación», que no es un campo del formulario, «Duración»
  (`SMART_DURATION_FIELD`), «Formato» (`SMART_FORMAT_FIELD`), «Reproducciones» (`SMART_PLAYS_FIELD`)
  y «Añadida» (`SMART_ADDED_FIELD`), que no son etiquetas ni se quitan en Ajustes. Agrupación y Género: «tiene» y «no tiene», que miran cada valor separado con el separador
  de Ajustes («tiene Bases» encuentra `Bases / Melodía` y no `Bases Raras`), y «contiene» y «no
  contiene», que miran el texto entero. Texto: «es», «no es», «contiene», «no contiene» y «empieza
  por». Año, año original, BPM, rating, energía y reproducciones: «es», «mayor que», «menor que» y «entre». Tonalidad:
  «es» y «es una de», comparadas en Camelot sea cual sea la notación (`OPS`,
  `shared/smartList.ts:84-89`; `matchesMulti`, `:123-134`; `matchesKey`, `:177-183`). Sin distinguir
  mayúsculas. La lista «cumple todas» o «alguna». Una regla sin valor no cumple nunca, tampoco las
  negativas, y un valor que no es un número o un «entre» que acaba por debajo de donde empieza se
  marca y no se guarda (`matchesRule`, `:185-187`; `smartValueProblem`; `rulesOf`,
  `main/smartListIpc.ts`).
- **Duración y formato** (v1.62.0). La duración es la que dice cada programa, en segundos enteros como en la
  lista: «mayor que», «menor que» y «entre», escrita como `6:30` o en minutos (`7` pasa a `7:00`).
  Si el programa no la sabe, la pista se queda como estaba. El formato es la extensión del archivo,
  con `aif` y `aiff` como uno solo: «es» y «no es», elegido en un menú (`matchesDuration`,
  `smartFormatOf`, `shared/smartList.ts`).
- **Las estrellas de Engine DJ.** Engine las guarda solo en su biblioteca, así que allí la regla de
  valoración mira las suyas (`CollectionTrack.rating`, `tagsIn` en `main/smartListSync.ts`). En los
  demás programas mira las del fichero. Una pista sin estrellas no cumple ninguna regla de valoración.
- **Las etiquetas del fichero, no la base del programa.** BPM, tonalidad y rating (salvo en Engine) salen de lo que
  muestra el formulario de Surco, así que una regla dice lo mismo en todos los programas. Cada
  programa recibe solo las pistas que ya están en su colección, así que las cifras pueden ser
  distintas en cada uno: **una lista nunca da de alta pistas** (`planSmartList`,
  `main/smartListPlan.ts:79-133`). Una pista que la colección tiene dos veces se queda fuera
  (`heldTwice`, `:86`), y los separadores nunca entran.
- **Reproducciones.** Nunca mira el fichero: cada programa la evalúa con las
  suyas, las mismas del «Orden por reproducciones», así que la misma lista puede tener pistas
  distintas en cada uno. Una pista nunca pinchada cuenta como 0. Si el historial de Engine DJ no se
  puede leer, la playlist se queda como está y su cifra no sale, en vez de vaciarse
  (`matchesSmartList`, `shared/smartList.ts`; `readEnginePlays`, `main/enginePlays.ts`).
- **Periodo de las reproducciones, solo Engine DJ** (v1.60.0; varios a la vez desde v1.62.0). La regla «Reproducciones» lleva en
  su misma fila, detrás del campo, un periodo: «Siempre», «Este año», «El año pasado» o un año con
  escuchas en la biblioteca de Engine DJ (`smart-rule-<n>-period`, `SmartListModal.tsx`). Se
  pueden marcar varios y la regla cuenta la suma, cada año una sola vez aunque lo digan dos
  (`periodYears`, `shared/smartList.ts`). Así «sonó entre 2023 y 2025 y este año no» son dos reglas:
  mayor que 0 en esos tres años y menor que 1 en «Este año». Se ofrece si
  las listas se sincronizan con Engine DJ o si la regla ya lo lleva. «Este año» y «El año pasado»
  siguen al reloj: cambian en la primera sincronización tras Año Nuevo. En rekordbox, Traktor, Serato
  y VirtualDJ una regla con periodo deja la playlist como está, una lista nueva no se crea ahí y su
  cifra no sale, salvo que las demás reglas decidan sin ella. Una pista con alguna reproducción sin
  fecha legible se queda como está en una playlist que ya existe, fuera de una nueva y sin contar en
  la ventana (`unknownForNoDate`, `shared/smartList.ts`). Una versión de Surco anterior a la 1.60.0
  ignora el periodo y evalúa la regla con el total de siempre, y una que solo sabe de un periodo
  deja como está la playlist de una regla con varios.
- **Añadida** (v1.62.0). El día en que el programa dio de alta la pista, así que cada uno usa la
  suya y la misma lista puede tener pistas distintas: `StockDate` en rekordbox, `IMPORT_DATE` en
  Traktor, `dateAdded` en Engine DJ, `tadd` en Serato y `FirstSeen` en VirtualDJ
  (`CollectionTrack.addedAt`). «En los últimos» y «hace más de» llevan un número de días, 30 de
  entrada, y cuentan por días del calendario; «desde», que incluye ese día, y «antes de» llevan una
  fecha (`matchesAdded`, `shared/smartList.ts`). Las listas con días se repasan solas al cambiar de
  día aunque Surco siga abierto (`createDayWatch`, `main/smartListDays.ts`). Una pista sin fecha se
  queda como está en una playlist que ya existe, fuera de una nueva y sin contar en la ventana.
- **Índice de etiquetas.** Surco guarda en `tag-index.json`, en su carpeta de datos, los campos que
  una regla puede leer de cada pista de cada colección, con la ruta y un sello de fecha y tamaño
  (`createTagIndex`, `main/tagIndex.ts:70`; `ruleFields`, `:63-68`; `main/index.ts:677`). Al
  arrancar, después de pintar la ventana, relee las etiquetas de todo, por lo que cambió con Surco
  cerrado (`main/index.ts:3715`); después solo lee los ficheros que escribe el propio Surco y las
  pistas que el índice no ha visto. Sin ninguna lista no lee nada. La primera escritura en un
  programa espera a que el índice de su colección esté completo (`indexComplete`,
  `smartListPlan.ts:93`), y una pista que no se puede leer, por ejemplo con el NAS sin montar, no
  se añade ni se quita.
- **Siempre al día, sin botón.** Se recalcula al arrancar, cuando Surco guarda etiquetas en
  ficheros, cuando copia una Agrupación desde Music (§8.6), cuando se cierra un programa de DJ y al
  cambiar en Ajustes la sincronización, la biblioteca de un programa o los separadores
  (`syncSmartLists`, `main/index.ts:686`; `SMART_LIST_SETTINGS`, `main/settings.ts:875-884`). Una
  etiqueta cambiada por otro programa con Surco abierto se lee en el siguiente arranque. Cada pasada
  escribe solo la diferencia (las nuevas al final, fuera las que dejan de cumplir, el resto donde
  está) por la cola de ediciones de cada programa, así que con el programa abierto espera a que se
  cierre. Surco manda: lo que el DJ añada o quite a mano en esa playlist dentro del programa vuelve
  a quedar según las reglas, y en Surco sus pistas no se editan a mano y no es destino de «Añadir a
  playlist» ni de «Llevar a» (`smartPlaylistIds`, `shared/smartList.ts:212`;
  `useSmartPlaylistIds`, `hooks/useSmartTree.ts`).
- **Contador pendiente.** Bajo las reglas, un icono y una cifra por programa sincronizado con
  cuántas pistas de su colección cumplen, recalculados al teclear (`previewCounts`,
  `main/smartListSync.ts:934-955`; `smart-count-<programa>`, `SmartListModal.tsx:322-345`). Mientras
  quedan pistas que el índice no ha leído, la cifra es un giro, con «leyendo las pistas» para el
  lector de pantalla, y se pide otra vez sola al acabar la lectura (`smartLists:indexed`,
  `useSmartTree.ts:113-119`).
- **Nombres repetidos.** Engine DJ, Serato y VirtualDJ no admiten dos playlists del mismo nombre en
  una carpeta (Serato y VirtualDJ sin distinguir mayúsculas), así que un nombre que otra playlist ya
  tiene donde iría la lista, o que un programa sincronizado no admite, se marca en rojo y no se
  guarda, también al renombrarla en el árbol (`nameTaken`, `smartListSync.ts:884-932`;
  `playlistNameTaken`, `shared/playlistNames.ts:41-53`; `sources.smart.nameRefused`). rekordbox y
  Traktor admiten repetidos. «Duplicar» pone «Nombre (2)», un nombre que no tiene ninguna lista ni
  ninguna playlist de ningún programa (`smartLists:duplicate`, `main/smartListIpc.ts:128-137`). Una
  playlist del DJ con el mismo nombre nunca se toma por la de la lista, salvo que sea la única ahí y
  todas sus pistas cumplan las reglas; si no, Surco hace la suya al lado (`adoptable`,
  `holdsOnlyMatches`, `smartListSync.ts:333-367`).
- **Sitio, nombre y borrado.** Al crearla, en los demás programas va a una carpeta del mismo nombre
  si existe y si no a la raíz; después cada programa la tiene donde la ponga el DJ, y Surco
  sincroniza pistas, reglas y nombre, nunca la posición (`createParent`, `smartListPlan.ts:68-77`).
  Renombrada dentro del programa, recupera el nombre de Surco, también en Serato y VirtualDJ, donde
  el id sale del nombre. Borrada dentro de un programa, deja de sincronizarse ahí y sigue en los
  demás (`kind: 'drop'`, `smartListPlan.ts:108`; `dropped`, `smartListSync.ts:553`). Borrada en
  Surco, se borra en todos, y un programa apagado la borra cuando vuelve a encenderse. Una lista
  vacía se crea igual. Las listas viven en `smart-lists.json` (`main/index.ts:673-676`).

Hay tests de extremo a extremo sobre colecciones de prueba de rekordbox y Traktor
(`smartListSync.integration.test.ts`, `9b0c45476`); no consta una prueba con los cinco programas
reales ni con una colección grande.

### Llevar a otro programa

Nuevo en v1.54.0. Lleva pistas y playlists de rekordbox, Traktor, Engine DJ, Serato o VirtualDJ a
cualquier otro de ellos. Se abre con clic derecho › «Llevar a ›» en una playlist, una carpeta o la
colección del árbol, o en varias pistas de la lista; el submenú solo ofrece los programas que la
barra lateral enseña, nunca el de origen (`ab20bc700`, `dcb683f16`; `TransferModal.tsx`; diseño en
`docs/superpowers/specs/2026-12-16-llevar-a-otro-programa-design.md`). El modal enseña el árbol con
casillas y el plan: cuántas pistas ya están en el destino (sus cues se sustituyen), cuántas son
nuevas, qué playlists se crean y los avisos plegados (`shared/transferPlan.ts`; `transfer.*`).

**Qué viaja.** Cada pista viaja una vez, con sus cues y, en rekordbox, Traktor y Engine DJ, con su
rejilla, la del origen, que sustituye a la del destino; Serato y VirtualDJ no reciben rejilla. Una
pista que el destino no tiene se da de alta (en Engine DJ recibe sus cues cuando se lleva otra vez
después de que Engine la analice). Las playlists solo viajan si se eligen, rehechas con sus carpetas
y en su orden, y una playlist con el mismo nombre en el destino se sustituye; las filas repetidas
viajan donde el destino las admite y se avisa en Serato y Engine DJ (`0b3de2b45`, `78349dcd2`).
Las listas inteligentes, el historial, las etiquetas, las estrellas y el color de pista no viajan.
Los CALL solo existen en rekordbox, y en otros destinos se quedan fuera con aviso (a rekordbox van
como mucho diez, `83596662a`); Traktor recibe 7 hot cues porque su pad 1 es la rejilla, y lo que no
cabe se avisa. Un loop que la pista ya tenga en el destino se queda en su pad, y el cue que iba a
ese pad cuenta como uno que no cabe. Si la rejilla no la admite el destino (cambios de tempo en
Traktor y Engine DJ, varios marcadores en Traktor, un tempo fuera de 40 a 300 BPM) viajan solo los
cues y se avisa. Los cues se colocan con el desfase de cada programa medido por formato
(`53f78bdfb`, `c916981eb`, `12aa2ffd3`); una pista en un formato cuyo reloj no está medido en el
destino (MP3 sin etiqueta de LAME o de otro codificador, VBR, ALAC, M4A sin el priming medido)
viaja sin cues y se cuenta (`36fda2175`, `2585c2f1d`, `d03e186d5`).

**Discos.** Pistas en un NAS, en un disco externo o en el disco del sistema: Surco pregunta a cada
disco una vez y con un límite fuera del hilo principal, y las pistas de un disco que no responde, de
uno donde no puede escribir o que el destino aún no conoce quedan fuera con su motivo
(`0ea14a821`, `d86924575`, `52c3735df`). En Windows Serato no es destino y las rutas de red se
rechazan en Serato y VirtualDJ (`f9064c8a4`, `f3ea248ce`).

**Escritura y vuelta atrás.** Se escribe por la cola de cada programa, con su copia de seguridad
antes, en dos pasadas y por tandas para no congelar Surco (rekordbox por tandas de unas 300 pistas,
medido con 8.000; `c52e4305b`, `ecb0cec3b`). Con el destino abierto espera a que se cierre y «En
segundo plano» deja la píldora de la cola. «Deshacer» del resultado deja el destino como estaba con
la copia de su primera escritura, y «Cancelar» lo para mientras nada se ha escrito (`4be923430`,
`2da97eefa`). Probado de verdad el 18/12 con 54 pistas de un NAS de rekordbox a Traktor, Engine DJ,
VirtualDJ y Serato, con copias; Serato y VirtualDJ con un NAS dormido pueden tardar en responder,
como en el resto de la app.

### Copiar tracklist

Nuevo en v1.52.0. El clic derecho de una playlist de cualquier programa, Apple Music incluido,
ofrece «Copiar tracklist» (`sources.tree.copyTracklist`, `SourceTree.tsx`), también en árboles de
solo lectura, playlists bloqueadas y listas inteligentes, y sin haber abierto la playlist. No sale
en carpetas, playlists vacías, «Todas las pistas», «Añadidas recientemente», Matching, «Para
revisar» ni en la biblioteca entera de Music. Copia al portapapeles una línea «Artista - Título»
por pista, sin numerar y en el orden de la playlist, con las repetidas repetidas y sin
separadores (`tracklistText`, `lib/tracklistText.ts`). Los nombres salen de la colección del
programa y, si falta alguno, de las etiquetas del fichero; un nombre de fichero con forma
«Artista - Título» solo rellena lo que falta si la etiqueta de título lo confirma. Una pista sin
fichero en el disco (de la nube de Music, de streaming en rekordbox) no se puede nombrar: el
aviso dice cuántas quedaron fuera, y si no hay ninguna en el disco el portapapeles no se toca.
Una copia elegida después cancela la anterior. Music se lee de su biblioteca y, si no se puede,
por tramos que esperan su turno sin cortar las lecturas de la lista
(`applemusic:playlistTracksInTurn`, `appleMusicIpc.ts`). «Pegar tracklist…» lee de vuelta casi
todas las líneas, pero no una que empieza como una hora (un grupo como «2:54»), que hace leer el
texto como un set con tiempos, ni un título sin artista que lleva guion.

### Matching

Nuevo en v1.35.0. rekordbox guarda como Matching las parejas de pistas que un DJ marca para
pinchar juntas. Surco las lee (`readMatchingPairs`, `rekordboxMatching.ts:19`) y las enseña en
una entrada fija «Matching» del árbol, que no se edita ni acepta pistas (`MATCHING_ID`,
`SourceTree.tsx:414`), agrupadas en bloques (`matchingBlocks`, `shared/matchingBlocks.ts:1`).
Desde v1.36.0 cada bloque es una pista seguida de las que se guardaron como pareja suya, en el
orden guardado; una pista que está en varios bloques sale en cada uno, y la búsqueda encuentra
el bloque entero. «Crear playlist» hace con ellas una playlist del programa. Desde v1.49.0 pone un
separador entre cada bloque en rekordbox, Traktor y VirtualDJ, con el separador del DJ o el de
Surco (ver «Separadores» en «Organizar rekordbox desde Surco»); Serato y Engine DJ crean la playlist
sin separadores (`blockRefs`, `shared/separatorRefs.ts:5-13`; `onCreate`, `App.tsx:7120-7145`). La sección «Matching» del editor lista las parejas de la pista elegida y salta a
una, un buscador siempre a la vista encima de ellas (v1.39.0, antes tras un enlace «Añadir») busca otra pista
en la colección y «Quitar» deshace la pareja (`MatchingSection.tsx:57`); en la lista, las
parejas de la pista elegida llevan los dos anillos de rekordbox, y con dos pistas seleccionadas
el menú ofrece «Hacer matching». Desde v1.39.0, con tres o más seleccionadas en la pestaña de
un programa de DJ el menú las guarda como un bloque, con la primera en pantalla de cabeza y las
demás como parejas suyas (`matchBlockOf`, `App.tsx:4142`; `TrackContextMenu.tsx:640`). Surco escribe y
borra la pareja en rekordbox como lo hace rekordbox (`addMatching`, `removeMatching`,
`rekordboxMatchingWrite.ts:9`, `:38`), con rekordbox cerrado o en la cola si está abierto.

**Varias pistas seleccionadas** (v1.48.0). Con dos o más pistas seleccionadas en la pestaña de
un programa de DJ, la sección Matching del editor habla por todas. Lista solo las parejas que
comparten todas, y elegir una pista en el buscador o quitar una pareja lo hace en cada una
(`sharedPartners`, `lib/matchingPartners.ts:109`; `sharedMatchingPartners`, `removeSharedPartner`,
`addSharedPartner`, `App.tsx:4547-4601`). Entre el buscador y las parejas, el botón «Emparejar entre sí» las empareja como
lo haría el menú de la fila, una pareja con dos, un bloque con más o la fusión de los bloques que
ya tengan, y se queda atenuado con «Ya están emparejadas entre sí» cuando no cambiaría nada
(`selectionPlan`, `pairSelection`, `App.tsx:4604-4631`; `matching-pair-selection`,
`MatchingSection.tsx:320-336`). Con varias pistas no salen sugerencias.

**El buscador nombra el programa** (v1.48.0). El campo dice «Buscar en rekordbox», «Buscar en
Traktor» y así según la pestaña, donde antes decía siempre rekordbox (`editor.matchingSearch`,
`MatchingSection.tsx:235-241`; `program`, `App.tsx:4638`, `:4670`).

**Parejas que esperan a rekordbox** (v1.48.0). Una pareja hecha con rekordbox abierto sale ya
entre las parejas de la pista, atenuada y con un reloj que dice «Se guarda al cerrar rekordbox»,
y deshacerla la saca de la cola sin esperar a rekordbox (`partnersOf`, `queued`,
`lib/matchingPartners.ts:64-100`; `editor.matchingQueued`, `MatchingSection.tsx:362-371`). Con
varias pistas, una pareja que aún espera en alguna sale como pendiente para todas. Descartar una
sugerencia o quitar una pareja desde el editor lleva Deshacer en el aviso, como en la lista
(`notices.suggestionDismissed`, `App.tsx:4386`; `notices.matchingRemoved`, `App.tsx:4088`).

**«Probar la mezcla»** (v1.49.0). En la sección Matching del editor, cada sugerencia de «Las pinchas
juntas a menudo» lleva un ▶ que abre el modo Reproductor con la pista del editor en el deck A y la
sugerencia en el B (`TryButton`, `MatchingSection.tsx:33-55`, `:421`; `tryPair`, `App.tsx:5255-5265`;
`tryMix`, `hooks/useMixDecks.ts`). Una pareja que el programa no lista con id propio no se carga. Ver
«Modo Reproductor» en §12.

**Editar bloques** (v1.36.0). En la entrada Matching, el menú de la fila ofrece «Invertir orden»
para una pareja, «Quitar del bloque» para sacar una pista y, con varias pistas seleccionadas,
«Fusionar bloques» (`TrackContextMenu.tsx:666-682`, `App.tsx:4177`). Solo aparecen si no hay filtro
que oculte filas del bloque. Si la edición necesita varios pasos, con rekordbox abierto Surco avisa una vez de que espera
(antes de v1.48.0 preguntaba) y se para en el primero que rekordbox rechace. «Quitar de Matching» quita el bloque entero de cada
pista elegida, y antes pregunta cuántas pistas salen (`App.tsx:4211`).

**En los demás programas.** Traktor, Engine DJ, Serato y VirtualDJ no tienen Matching, así que
Surco guarda las parejas por ruta de fichero en este Mac (`matching-pairs.json`,
`main/index.ts:528`) y ofrece la misma entrada, sección, anillos y menú. Al convertir una pista
la pareja sigue al fichero nuevo (`followConversion`, `matchingStore.ts:66`). Si los dos ficheros
están también en la colección de rekordbox, la pareja se copia allí.

**Sugerencias.** Bajo la entrada Matching y en la sección del editor, «Las pinchas juntas a
menudo» propone las parejas que el DJ ha pinchado seguidas en tres sets o más
(`MIN_TIMES_TOGETHER`, `shared/matchingSuggestions.ts:1`), sacadas solo de las playlists de
mezclas de cualquier programa, no del historial de rekordbox (`readPlayedSequences`,
`rekordboxMatching.ts:71`). «Descartar» la quita para siempre en este Mac
(`matchingDismissed`, `shared/types.ts:291`). Un icono en la barra de la lista
las pliega y las despliega, y la elección se recuerda (`MatchingSuggestionsToggle`,
`MatchingSuggestions.tsx:99`; `matchingSuggestionsOpen`, `shared/types.ts:394`). «Crear
playlist» es otro icono de esa barra (`MatchingCreate.tsx`).

**Suenan parecido** (nuevo en v1.48.0). Surco escucha las pistas de la colección del DJ y, para
una pista, encuentra las de esa misma colección que suenan parecido. No hay catálogo externo.
- **Ajuste de este equipo.** Se enciende en Ajustes › Opciones con «Buscar pistas que suenan
  parecido», apagado de serie (`similarSound`, `main/settings.ts:230`;
  `settings/EditorTab.tsx:272-282`). No viaja con los ajustes sincronizados ni lo cambia restaurar
  una copia de los ajustes, porque el motor y las huellas están en este disco
  (`main/settings.ts:277-280`, `MACHINE_STATE_KEYS`, `:643-646`).
- **Descarga solo al activarlo.** Encenderlo descarga YAMNet, un modelo de sonido de Google, y el
  motor WebAssembly de onnxruntime-web, dos ficheros de unos 31 MB en total
  (`EMBEDDING_ASSETS`, `EMBEDDING_TOTAL_MB`, `shared/embeddingAssets.ts:24-39`). Vienen de un commit
  fijo de surco-releases, para que un fichero sustituido en la rama no rompa las versiones
  instaladas, y cada uno se comprueba contra su SHA-256 antes de quedarse
  (`BASE_URL`, `shared/embeddingAssets.ts:8-12`; `downloadEmbeddingAssets`,
  `main/embeddingDownload.ts:53-105`). Con la función apagada, onnxruntime-web ni se carga
  (`main/embeddingEngine.ts:33-44`).
- **Pregunta antes.** «Buscar parecidas» con la función apagada abre el diálogo «¿Activar «Suenan parecido»?», que dice
  cuántos MB descarga y que todo se queda en el ordenador, con «Descargar» y «Ahora no»
  (`enableSimilar`, `App.tsx:5459-5486`; claves `confirm.similar*`). La casilla de Ajustes no
  pregunta. Si la descarga falla, la fila de Ajustes lo dice y ofrece reintentarla sin perder las
  huellas (`settings.similarSoundRetry`, `EditorTab.tsx:141-160`).
- **Escucha en segundo plano.** Con el motor listo, Surco escucha la colección de la pestaña
  abierta, sea de un programa de DJ o de Apple Music, de una pista en una y con la prioridad baja
  del limitador de análisis, para que lo que pide el editor vaya antes (`App.tsx:3972-4014`;
  `useSimilarIndex`, `hooks/useSimilarIndex.ts:37-93`; `main/embeddingIpc.ts:259-260`). De cada
  pista toma 32 trozos de 2 s repartidos de principio a fin, a 16 kHz en mono, y su huella es la
  media de los 32 vectores (`windowsOf`, `meanRows`, `main/embeddingEngine.ts:6-29`). La inferencia
  corre en un hilo propio que arranca con la primera pista y se termina al apagar
  (`createEmbeddingThread`, `main/embeddingThread.ts:5-40`). Las huellas se guardan aparte de la
  caché de análisis, para que su límite de tamaño no las borre, y una pista que ya tiene huella
  no se vuelve a escuchar mientras el fichero no cambie (`main/embeddingStore.ts`; `similar:missing`,
  `embeddingIpc.ts:271-297`). El progreso sale en la píldora de barridos como «Suenan parecido»,
  con Detener para esa pestaña, y la descarga como «Descargando YAMNet» con los MB
  (`SweepsPill.tsx:22-25`); en Ajustes, «Escuchando tu música · N de M pistas» y luego «YAMNet
  descargado · N pistas escuchadas».
- **Se pausa con un programa de DJ abierto.** Como los demás barridos, se para mientras la
  ventana de Surco no está delante y hay un programa de DJ abierto, y sigue al volver
  (`useSweepGate`, `hooks/useSweepGate.ts:7-38`; `useSimilarIndex.ts:71`). Con Surco delante sigue
  aunque el programa esté abierto.
- **«Buscar parecidas»** en el clic derecho de una fila, en la pestaña de cualquier programa de DJ
  o de Apple Music, que son las que se escuchan, y no en Tracks (`onFindSimilar`,
  `App.tsx:6695`; `trackList.context.similar`). Atenuado mientras se descarga el motor. La
  lista pasa a enseñar esa pista seguida de hasta 100 de la colección ordenadas por sonido, con
  una pastilla con su título junto al orden que la cierra, y al cerrarla vuelve el orden de antes
  (`showSimilar`, `findSimilar`, `App.tsx:5487-5511`; `SIMILAR_VIEW_LIMIT`, `:600`;
  `similarEntries`, `:3196`; `closeSimilar`, `:1025`; `SimilarLead`,
  `QualityFilterBar.tsx:351`). El tono de una fila va en el color de acento si casa con el de la
  elegida (`keysFit`, `shared/mixable.ts:3`; `TrackList.tsx:2515`). La vista no tiene un título propio,
  la nombra esa pastilla. Desde v1.49.0 la sección Matching del editor ya no enseña pistas parecidas (`33eea3740`).
- **Cómo ordena.** Por el coseno entre huellas, restando antes la media de las pistas candidatas,
  porque todas comparten una parte común que juntaría todos los cosenos cerca de 1
  (`rankSimilar`, `shared/similar.ts:85-107`). Solo entran pistas de la colección abierta que ya
  tienen huella.
- **Bases y cantados.** Dentro del 2 % más cercano por sonido (como mucho 50 pistas) van primero
  las del tipo contrario a la elegida: a un cantado le salen antes bases y a una base, cantados,
  porque dos voces chocan en la mezcla. El resto sigue por sonido. Como el tramo es un 2 % de la
  colección, una de menos de 100 pistas escuchadas queda en orden de sonido
  (`VOICE_POOL`, `VOICE_SHARE`, `shared/similar.ts:14-15`, `:99-106`). El orden lo da `similar:rank`
  (`main/embeddingIpc.ts:308-319`). El tipo lo lee una sonda lineal
  sobre la misma huella, sin volver a escuchar: 98 % de acierto en 200 pistas separadas a mano y
  85 % frente a los títulos de 2.392 más (`isVocal`, `shared/voice.ts:105-109`).
- **Al desactivarlo** se para la escucha, se termina el hilo y se borran el motor descargado y
  todas las huellas; volver a encenderlo descarga y escucha otra vez (`similar:disable`,
  `main/embeddingIpc.ts:228-246`). Un borrado que un cierre dejó a medias se termina al arrancar
  (`embeddingIpc.ts:100-108`).
- **Todo en el equipo.** Lo único que sale a la red es la descarga de esos dos ficheros. Las
  pistas se escuchan y se comparan en el ordenador, y las huellas no salen de él
  (`main/embeddingIpc.ts`).

### Sesión automática

Nuevo en v1.31.0. «Sesión automática…» monta una playlist en el programa de DJ a partir de
playlists que ya tiene el DJ. Se abre desde la paleta de comandos (`commands.newSession`), desde
el menú de una carpeta del árbol y, sobre una playlist vacía, con «Rellenar con una sesión…»
(`source-tree-session`, `source-tree-fill-session`, `SourceTree.tsx:754`). Va donde va la edición
del árbol (`edit={editableSource ? treeEdit : undefined}`, `App.tsx`), así que rekordbox, Traktor
(con la colección confirmada), Serato, VirtualDJ (desde v1.34.0, ver §10) y, desde v1.33.0, Engine
DJ, que ya acepta crear playlists y añadirles pistas (`kinds`, `lib/sourcePrograms.ts:142`). En
Engine DJ y VirtualDJ solo está probado en tests (`engineEdits.test.ts`), no en el programa real.

**Tres pasos** (`SessionWizard.tsx`, `SessionWizardSteps.tsx`). Duración (60, 90 min, 2 h, 3 h u
otra; por defecto 90). Playlists, elegidas en el mismo árbol del editor, cada una con su papel:
«Bases», «Vocales» o Mezcladas (`PlaylistRole`, `shared/sessionTypes.ts:1`); una carpeta entera
toma un papel de golpe, y las carpetas que se llaman como un papel (Bases, Cantaditas, Vocals,
Sets, Tracklists, Combos, Bolos…) se ofrecen marcadas con un clic (`suggestRoles`,
`lib/sessionTree.ts:29`). «Ver solo las elegidas» filtra el árbol a las marcadas, y vuelve a la lista entera si se desmarca la última. Las playlists separador no se listan. Carácter: alternar instrumental y
con voz, preferir combos probados, pesar lo que más gusta (estrellas y escuchas), sorpréndeme,
mezcla armónica Camelot (libre, vecinos o mismo tono), tiempo que suena cada pista (1 a 10 min,
por defecto 2) y porcentaje de pistas nuevas (0 a 40 %, por defecto 15 %)
(`DEFAULT_SESSION_WIZARD`, `shared/sessionSettings.ts:3`). El último paso dice dónde se escribirá: el nombre y la carpeta de la playlist nueva, o la que rellena o sustituye (`SessionDestination`, `SessionWizard.tsx`), y mientras escribe el botón pasa a «Montando…». ⌘⏎ avanza de paso o monta. El asistente mantiene la misma altura en los tres pasos. Los ajustes de carácter se recuerdan;
las playlists elegidas y sus papeles no, cada asistente empieza sin playlists.

**Cómo elige** (`buildSession`, `shared/sessionBuild.ts`). La duración se cuenta con el tiempo
que suena cada pista, no con el fichero (`secsOf`); una pista sin duración cuenta como 6 min o
el tiempo por pista si es menor, y la banda lo dice. Un combo es una pareja seguida que se
repite en al menos dos playlists Mezcladas elegidas (`MIN_PLAYLISTS_PER_COMBO`,
`lib/sessionRun.ts:7`; `mineCombos`, `shared/sessionCombos.ts`); los separadores cortan la
secuencia. Sin Mezcladas no hay combos, y el asistente y la banda lo explican. Una pareja vista una sola vez
no es combo, pero si la segunda pista es del rol que toca y cabe en tempo y armonía se prefiere
como «partner», «Sonó justo después en un set» (`nextByCombo`, `partnerFits`). El tempo se
encaja con ±4 BPM y, si nada cabe, ±8 (`TEMPO_TIGHT`, `TEMPO_WIDE`); si ninguna pista del rol
que toca está a ±8 se toma la de tempo más cercano antes que repetir el rol (`fitTier`). Desde
el 10-11 esos dos márgenes se aprenden de las Mezcladas elegidas cuando dan al menos 30 saltos
medidos: la mediana del salto de BPM y su percentil 80 (`learnMixing`, `shared/sessionLearn.ts`).
De ahí sale también cuánto pesa el tono, según cuánto superan esos sets al azar en transiciones
armónicas (`keyCare`). Las sesiones que escribió Surco en ese
Mac no enseñan nada, ni combos ni márgenes: se recuerdan por id (`sessionsMade`, local) para que
una sesión guardada en una carpeta de sets no se dé la razón a sí misma.

**Sorteo, no la mejor.** Entre las que encajan, cada pista se sortea con un peso que suma el
gusto (estrellas y escuchas, al cubo), la cercanía de tono, un tempo que sube poco a poco del
cuarto más lento de las elegidas al cuarto más rápido (`arcWeight`) y la fase del set; el mismo
artista seguido pesa un 30 % (`pickWeighted`, `liking`, `keyWeight`, `actWeight`). El arranque es
siempre una cantada si las hay, porque una canción con voz abre mejor (lo pidió el DJ; 15 de sus
23 bolos ya abren así), y se sortea entre los combos que salen de una cantada, con más peso cuanto
más probado; «Sesión desde esta pista…» manda sobre esto. Un mismo tema no suena dos veces aunque
esté en dos ficheros (`song`, `lib/sessionCandidates.ts`). Dos nuevas nunca van seguidas.
**Alternar va antes que el tono** (v1.33.0): si ninguna pista del rol que toca casa en tono, se
toma una del rol aunque no case, antes que repetir rol (`fit = fitTier(..., 'free')`,
`shared/sessionBuild.ts:307`), así que la sesión no encadena vocales cuando ninguna base mezcla
por tono. **Fases**: las
playlists elegidas que se llaman como una parte del set, en los ocho idiomas (Warm
Up, Comienzos, Cierre, Fijas, Himnos…), marcan sus pistas como apertura, cierre o fija
(`libraryPhases`, `lib/sessionTree.ts`). Las que no se eligieron no cuentan, porque pueden ser
playlists de amigos importadas de su NML (`runSession`, `lib/sessionRun.ts`). Una de apertura pesa ×4 en el primer cuarto y ×0,15
después; una de cierre, ×4 desde el 80 % y ×0,15 antes; una fija, ×2,5. Con
Bases y Cantaditas conocidas y «Alternar» activado la alternancia es estricta (`strict`): las
pistas sin rol, que solo están en Mezcladas, no se usan de relleno, no arrancan la sesión ni se
encadenan por un set. Entran como pareja de un combo repetido en dos sets, o cuando se acaba el
rol que toca, y entonces ocupan su hueco. El rol de una pista que solo está en una Mezclada se saca
de las otras playlists elegidas cuyo nombre dice Bases o Cantaditas (`libraryRoles`,
`lib/sessionTree.ts`); si la pista está solo en un rol allí, ese es el suyo; en los dos, o en
ninguno, sigue sin rol. Las playlists sin elegir no se leen ni dan rol.
El rol que el usuario dio a una playlist elegida manda sobre el de la biblioteca. Nueva es una pista añadida
en los últimos 30 días; si el programa no da fechas, una sin escuchas ni estrellas cuando otras
sí las tienen (`isNew`, `recencyOf`, `lib/sessionCandidates.ts:36-75`). Desde v1.41.0 la fecha de
alta cuenta en los cinco programas. rekordbox la da como texto y Traktor, Engine DJ, Serato y
VirtualDJ como instante, que antes se ignoraba (`dateAdded`, `rekordboxPlaylists.ts:129`;
`addedAt`, `traktorPlaylists.ts:111`, `enginePlaylists.ts:132`, `seratoLibrary.ts:167`,
`virtualdjLibrary.ts:205`). Las escuchas las dan los cinco, Traktor desde
v1.41.0 (`playCount`; de dónde sale en cada uno, en §12, «Orden por reproducciones»).
Las estrellas, rekordbox, Traktor y Engine DJ (`rekordboxPlaylists.ts:125`, `traktorPlaylists.ts:107`,
`enginePlaylists.ts:129`). En Serato y VirtualDJ, sin estrellas, el gusto sale solo de las
escuchas, que también dicen si es nueva una pista sin fecha de alta. Si ninguna tiene
escuchas, el gusto no pesa y deciden tempo, tono y combos.

**El resultado.** La playlist se llama «Sesión del 9-11» con un número si ya existe en esa
carpeta (`sessionDateLabel`, `uniqueName`, `shared/sessionName.ts`). Se crea y se llena; si el
llenado falla, se borra la recién creada, y rehacer crea la nueva antes de borrar la anterior
(`useSessionWrite.ts`). **Con el programa abierto** no pregunta desde v1.48.0. Avisa con «Se
aplica al cerrar <programa>» (`createAskToApply`, `djProcesses.ts:185-197`;
`hooks/useSessionWrite.ts:29`) y la sesión queda en la cola de cada programa (`queued`, `hooks/useSessionWrite.ts:36`;
`rekordboxPlaylistsIpc.ts:165`, `traktorPlaylistEditIpc.ts:60`, `seratoPlaylistEditIpc.ts:48`,
`enginePlaylistEditIpc.ts:40`), el asistente se cierra y la playlist se abre cuando el programa
se cierra y la cola la escribe (`noteCreated`, `hooks/useSessionRun.ts:232`). Mientras espera,
«Rehacer» y «Ajustar…» no hacen nada (`recent.waiting`, `useSessionRun.ts:217`). La lista de la
sesión lleva una banda con la duración contada, los combos, las nuevas y las armónicas cuando hay
alguna, y lo que suman los ficheros (`audioSecs`, `summarizeSession`; `session-band-stats`), y «Rehacer», «Ajustar…» y «Quedármela así» (`SessionBand.tsx`). Desde
v1.33.0 las filas son las de cualquier playlist, con la tonalidad en la notación de Ajustes
(ver §7): ya no hay línea de motivos bajo cada pista, ni candados, ni «Cambiar» (quitados en
`bcb4fd67d`, `3a9a92755`, `9a07c9c89`). La fila no muestra el tempo. Al quedársela queda como
una playlist normal y un aviso lo dice. «Rehacer» vuelve a sortear la sesión entera y solo
conserva la pista con la que se empezó si se montó desde una (`keepStart`,
`useSessionRun.ts:186`); «Ajustar…» empieza de cero. Con el menú de
una pista de una playlist abierta, «Sesión desde esta pista…» (`track-menu-start-session`,
`TrackContextMenu.tsx`) abre el asistente con esa playlist ya elegida como Mezclada y monta la
sesión empezando por esa pista (`SessionOptions.startWith`, `runSession` la busca por ruta), y
«Rehacer» la conserva la primera. Si no está en las playlists que se
acaban eligiendo, la sesión se monta como siempre. Medido el 9-11 con la colección real, 20 sesiones por caso y el rol de cada pista según las
carpetas Bases y Cantaditas: con las carpetas enteras, 0 de 880 parejas seguidas repiten rol.
Con «Top» de Bases, «Top» de Cantaditas y la Mezclada «rockola-spook-2016», que antes repetían
rol en un 26 a 40 % de las parejas con tramos de hasta 9, queda en 0 con 2 y 3 min por pista y en
un 2,7 % con 1 min, solo al final, cuando se acaban las cantaditas. Con los roles de la
biblioteca queda en 0 también con 1 min, sin pistas sin rol, y las de rockola pasan de ser el 6 a
7 % del plan al 40 a 52 %. Se probó deducir el rol de
una pista sin rol por la vecina en el set y acierta un 51 %: los sets reales no alternan
(`?BVBBVBVVVVBVVVBVBB…`), así que no se usa. Medido el 10-11 con la misma colección, 20
semillas por caso: antes del sorteo, con Mezcladas elegidas las 20 sesiones arrancaban con la misma
pista y, sin ellas, «Rehacer» repetía el 82 a 89 % de las pistas; ahora salen de 13 a 20 arranques
distintos y repite un 15 a 26 %. Las pistas distintas en 20 sesiones pasan de 172 a unas 300 de
2035. Los 23 bolos del usuario son un 26 % armónicos (el azar da un 20 %) y las sesiones, con el
tono aprendido, un 23 a 28 %. Esos bolos llevan un 66 % de pistas de sus Fijas, y las sesiones,
un 60 a 65 %; ponen una de cierre en el último 20 % 5 veces más que antes (12 % frente a 2,5 %), y
las sesiones, 4 veces. Solo 3 de los 23 bolos abren con una de apertura, por eso la apertura pesa
y no obliga. No hay medida de cuántas sesiones da por buenas un DJ.

**Matching y aviso de alternancia** (v1.35.0). Las parejas de Matching entran en la sesión como
combos y salen una detrás de otra (`withMatching`, `shared/sessionCombos.ts:33`). Bajo
«Alternar bases y vocales» el asistente avisa cuando las playlists elegidas no dan para alternar
hasta el final, con cuántas bases o vocales hay para cuántas pistas (`alternateGap`,
`shared/sessionBuild.ts:428`). Antes la sesión dejaba de alternar en silencio.

### Editor de cues de rekordbox

Nuevo en v1.9.0. La sección Cues del editor aparece cuando la pista se abrió desde una
playlist de rekordbox (`rekordboxCue`, `Editor.tsx:301`). Si rekordbox aún no la ha analizado, se abre
sobre la rejilla de Surco (ver «Pistas que rekordbox no ha analizado», abajo), y solo si
Surco tampoco encuentra pulso dice que no está analizada (`editor.cues.unanalysed`). Dibuja la onda en color de rekordbox con su rejilla y la línea
roja en cada compás que la rejilla marca como golpe 1, como rekordbox
(`CueWave.tsx`, `CueWaveDetail.tsx`). Desde v1.47.0, en la onda ampliada la línea del primer
tiempo de cada compás va en rojo sobre la onda (opacidad 0,9) y el resto de tiempos son dos
marcas cortas de 7 px arriba y abajo, no líneas enteras; con el zoom lejano, si dos tiempos
quedan a menos de 8 px se dejan de dibujar, y si cuatro tiempos caben en menos de 10 px solo
queda una línea de compás de cada cuatro (`BAR_LINE_OPACITY`, `NOTCH_PX`, `MIN_BEAT_GAP_PX`,
`MIN_BAR_GAP_PX`, `CueWaveDetail.tsx:49-55`, `:589-593`). Desde v1.31.0 la onda ampliada se dibuja con
1000 niveles por segundo medidos del propio audio, en el reloj de cada programa, en vez de
los 150 de rekordbox (`CUE_WAVE_FINE_PER_SECOND`, `main/cueWaveFine.ts:5`; `cueWaveFineCache.ts`),
y la pista queda cargada desde que se abre el editor, así que Play suena al momento
(`useCueAudition.ts`).

**Frases de rekordbox bajo la onda** (v1.41.0, de vuelta). Con la sección maximizada, bajo la
onda de toda la pista va una banda con las frases del análisis de rekordbox, cada una con su
nombre si cabe y las seguidas del mismo nombre juntas en un bloque (`CuePhraseBand`,
`CuePhraseBand.tsx:14`; `CuesSection.tsx:2450`). El estribillo va en el color de acento, la
subida en acento más suave, la bajada aparte en gris y la intro y el outro casi sin color
(`TONE`, `CuePhraseBand.tsx:4-10`), porque una regla puede pedir un cue solo en una bajada (ver
«Flujos de cues»). Una pista sin frases de rekordbox no lleva banda (el componente no pinta
nada con la lista vacía).

**Qué se edita.** Hot cues de la A a la H (máximo 8, el límite de rekordbox,
`HOT_KINDS`, `shared/cueRules.ts:353`) y CALL (memory cues). Se ponen en el cabezal o con el
menú sobre la onda, se arrastran, se borran y se les cambia el color. Al moverlas se ajustan
al compás o al golpe (`cueQuantize`, por defecto compás, `shared/cueQuantize.ts`). Los bucles
se muestran pero Surco no los mueve ni los cambia (`editor.cues.loop`). Desde v1.34.0, un clic
derecho en la onda ampliada añade ahí un hot cue o un CALL (`CueWaveDetail.tsx:710`), y uno
sobre un cue lo convierte en hot cue o en CALL, lo lleva al golpe si está fuera y, si cada
letra es un pad fijo, le cambia la letra intercambiándola con la otra (`editor.cues.menuToHot`,
`menuSnap`, `menuLetter`, `CuesSection.tsx:2602`). Deshacer y rehacer con
⌘Z y ⇧⌘Z (`lib/cueKeys.ts`).

**Panel o pantalla completa, con teclas.** Espacio reproduce, ← → saltan N compases
(ajustable), ⇧← ⇧→ un golpe, C centra en la rejilla, M pone un CALL en el cabezal, 1 a 8 la
hot cue A a H, ⌫ borra la seleccionada, + − hacen zoom (`cueKeyAction`, `lib/cueKeys.ts`).
Estas teclas viven en la sección, no en la tabla de atajos rebindables.

**⌘S guarda** (v1.47.0). ⌘S (Ctrl+S fuera de macOS) guarda la pista abierta desde el editor de
cues, plegado o a pantalla completa, y hace lo mismo que el botón de guardar, «Guardar y
siguiente» incluido si es el elegido (`commandChord`, `lib/cueKeys.ts:40-44`;
`CuesSection.tsx:1462-1465`). No hace nada sin cambios, mientras guarda ni mientras se arrastra la
rejilla, y una tecla mantenida no repite, para que «Guardar y siguiente» no recorra la lista. ⌃⌘S
sigue siendo el de la barra lateral. Intro acepta las propuestas de Auto marcar si las hay y, si
no, coloca el flujo en el cabezal (`CuesSection.tsx:1452-1453`, `:1496-1499`).

**Dos dedos en el trackpad** (v1.47.0). Deslizar dos dedos de lado sobre la onda ampliada, plegada
o a pantalla completa, mueve el cabezal por la pista, golpe a golpe desde donde está, y se para en
el primer y el último golpe (`wheel`, `CueWaveDetail.tsx:452-502`). La inercia del trackpad al
levantar los dedos no cuenta (`MOMENTUM_STEPS`), un deslizamiento más vertical que horizontal no
mueve nada y ⌘ o Ctrl con la rueda siguen haciendo zoom. Mientras se sujeta una línea, un cue o la
onda, no hace nada.

**Guardar, descartar y borrar** (v1.20.0). En el editor plegado hay un solo «Guardar», que
guarda la pista abierta. Desde v1.44.0 es un botón partido: su flecha abre un menú con
«Guardar» y «Guardar y siguiente», marca con un ✓ el que hace el botón, y Surco recuerda la
elección (`cues-save-more`, `cues-save-mode-*`, `CuesSection.tsx:1796-1848`; `cueSaveThen`,
`Editor.tsx`). Con «Guardar y siguiente», al terminar de guardar abre la pista siguiente de la
lista, salvo que mientras guardaba se haya abierto otra. Guardar ya no cierra el editor de
cues. El mismo menú ofrece «Guardar N pistas» cuando hay otras pistas con cues sin guardar, y
«Descartar cambios» es un botón aparte (`cues-discard`). «Borrar todos los cues» es una
papelera junto a deshacer. El menú «Flujo» solo lista flujos y Manual. A pantalla completa
siguen los botones de siempre en la cabecera y la barra.

**Se escribe solo en la colección de rekordbox.** «Guardar en rekordbox» escribe
`djmdCue`, actualiza `contentCue` y sube `CueUpdated` de la pista (`applyCueChanges`,
`rekordboxCues.ts:216`), como hace rekordbox al poner un cue a mano. No se escriben en el
fichero ni en los otros programas, salvo los puntos de un flujo (ver «Flujos de cues»). El guardado pasa por la misma cola que las
playlists (`rekordboxCuesIpc.ts:75-78`). Con rekordbox cerrado se aplica al momento, con copia
de seguridad, y con rekordbox abierto espera a que se cierre. Si la pista cambió en rekordbox
mientras esperaba, el guardado se descarta y se muestra lo que tiene rekordbox
(`editor.cues.queuedStale`). Salir con cues sin guardar abre un diálogo de Surco (v1.50.0) que
nombra las pistas con cues sin guardar y ofrece «Guardar y salir», «Salir sin guardar» o Cancelar;
sin nada pendiente sale sin preguntar (`QuitConfirm`, `components/QuitConfirm.tsx:51`;
`createQuitConfirm`, `main/index.ts:1330`). **Diez CALL en rekordbox** (v1.50.0). rekordbox solo
enseña los diez primeros cues de memoria de una pista, así que Surco no añade un CALL más allá de
diez, ni a mano, ni con Auto marcar, ni con un flujo; mover uno que ya está sí se puede
(`REKORDBOX_SLOTS`, `shared/cueSlots.ts`; `shared/cueRules.ts:368`).

**También para Engine DJ** (nuevo en v1.11.0). Una pista abierta desde la pestaña Engine DJ
usa el mismo editor, Auto marcar incluido, y «Guardar en Engine DJ» escribe en la biblioteca
de Engine. Engine solo guarda hot cues: los CALL no se escriben y el aviso dice cuáles
(`engineCuesWrite.ts:112-115`, `editor.cues.engine.calls`). Desde v1.58.0, un cue que
Surco añade o cambia se guarda como «Cue N», según su pad, igual que hace Engine; el nombre que
escribió el DJ se conserva. Igual que con rekordbox, espera a
que Engine DJ esté cerrado, hace copia antes de escribir y descarta el guardado si la pista
cambió en Engine mientras esperaba (`engineCuesWrite.ts:105`).

**También para Serato** (nuevo en v1.23.0). Una pista abierta desde la pestaña Serato usa el
mismo editor, con la rejilla de Serato, y «Guardar en Serato» escribe los hot cues en el
fichero con Serato cerrado (ver «Serato» en §10).

**La escucha va en el tiempo de rekordbox** (v1.10.0). Chromium reproduce un MP3 con
cabecera LAME un frame antes de donde rekordbox coloca los milisegundos, así que el editor
desplaza el cabezal y los saltos ese frame, 26 ms a 44,1 kHz (`rekordboxLeadMs`,
`rekordboxTimeline.ts:63`). Medido en Electron y contra 142 MP3 LAME de una colección real;
en M4A, WAV, AIFF y MP3 de ffmpeg ya coincidían. Un MP3 sin cabecera sigue saltando con
algo de error, porque Chromium no puede buscar en él con exactitud.

**Más de 8 hot cues y guardados comprobados** (v1.54.0). Una pista con más de 8 hot cues del DJ
(rekordbox rechazaba entero el guardado con «cues-too-many») guarda la rejilla y los cambios de
Surco y conserva todos los hot cues del DJ; el límite solo frena los que añadiría Surco
(`hotCuesFit`, `shared/cueRules.ts:453`; `5edca270f`), y Mi flujo conserva las letras del DJ
pasada la H (`ca019e5bf`). El guardado del DJ en el editor ya no se da por hecho al encolarlo: espera
a que el programa escriba y relee la pista, comparando solo lo que ese programa guarda; si no
coincide, el borrador se queda sin guardar con «No se pudo guardar en …» (`saveTaken`,
`lib/saveTaken.ts`; `fc653b1d6`, `bb9fda56d`). «Guardar N pistas» comprueba igual cada pista, cuatro a
la vez, sigue ocupado hasta la última y avisa al abrir una que el programa rechazó, hasta que se
guarda o se descarta (`b13d988cb`, `2355d1e4b`).

### Frases entre CALLs

Nuevo en v1.35.0. Al pie de los cues del editor, «Frases» (hasta v1.38, «Frases entre CALLs»)
cuenta en una sola línea las frases de 32 golpes de la rejilla entre cada CALL y el siguiente
(`phraseCount`, `shared/phraseCount.ts:24`; `PhraseCountRow.tsx:8`). Un icono al final de la
línea, «Poner en el comentario», escribe el recuento delante del comentario y sustituye el
anterior si lo había (`withPhraseCount`, `:43`); pasa a una marca de hecho cuando el comentario
ya lo lleva. Con varias pistas, «Poner frases en
los comentarios» lo hace en toda la selección y deja sin tocar las que no tienen dos CALLs.

**Bloque «Frases» en Ajustes › Cues** (v1.47.0). Dos casillas (`CuesTab.tsx:657-689`).
«Mostrar bajo los cues» (`cuePhrasesShown`, encendida por defecto, `main/settings.ts:111`) enseña
la línea «Frases» del editor y el botón «Poner frases en los comentarios» del lote; apagada, los
quita (`Editor.tsx:2353-2363`; `cues-batch-phrases`, `CuesBatchSection.tsx:417-427`). «Poner en el
comentario al guardar los cues» (`cuePhrasesAuto`, apagada por defecto, `main/settings.ts:112`)
solo se puede marcar con la primera encendida. Con las dos, cada vez que se guardan los cues, en
el editor de una pista o en la sección de varias, el recuento de las pistas guardadas va delante
del comentario del formulario, sustituyendo un recuento anterior (`putsPhrasesAfterSave`,
`putPhrasesAfterSave`, `App.tsx:355-356`, `:3497-3512`; `commentsAfterSave`,
`lib/phraseCountBatch.ts:92-106`; `handOverSavedCues`, `CuesSection.tsx:1618-1635`,
`CuesBatchSection.tsx:366-392`). Solo cambia el campo Comentario del formulario, con ⌘Z: no
escribe en rekordbox ni en el archivo por su cuenta, y llega al archivo y al programa cuando se
guarda el formulario o se convierte. Solo cuenta pistas de la lista abierta, ya analizadas por su
programa (cualquiera de los cinco con rejilla leída), con dos CALLs o más y no guardadas sobre la
rejilla provisional de Surco (`phraseCountBatch.ts:54-71`). Como fuera de rekordbox no hay CALL, en
la práctica es para pistas de rekordbox. En los demás programas la línea «Frases» solo sale si hay algo que contar.

**Guardar los comentarios** (v1.42.0 solo en rekordbox; desde v1.43.0 también en el archivo).
Tras «Poner frases en los comentarios», si alguna pista es de rekordbox sale «Guardar N
comentarios» con «Descartar» al lado (`CuesBatchSection.tsx:453-579`; hasta v1.42.0 decía
«Guardar N comentarios en rekordbox»). Es un botón partido. La flecha abre «Opciones de guardado»
con dos elecciones que se recuerdan (`commentsToFile`, `commentsReplace`, `main/settings.ts:124-125`,
`CuesBatchSection.tsx:521-559`).
- **«Archivo y rekordbox»** (por defecto) o **«Solo en rekordbox»**.
- **«Delante del comentario»** (por defecto) o **«Sustituir el comentario»**, que deja solo el
  recuento y, si lo había, el bloque `/* My Tags */` detrás (`phrasedComment`,
  `shared/phraseCount.ts:62`). Cambiar esta opción recompone los comentarios pendientes.

Guardar pide cerrar rekordbox como el resto de escrituras y deja en su cola una operación que
escribe solo `Commnt`, `rb_local_usn` y `updated_at` de la pista (`planComment`,
`rekordboxPlaylistWrite.ts:387-396`; `cues:saveComments`, `cuesIpc.ts:146-181`). El recuento
se compone sobre el comentario que rekordbox tiene en ese momento, no sobre el del archivo, así que
se conservan el bloque `/* My Tags */` y el texto a mano, y un recuento anterior se sustituye. Un
comentario de rekordbox hecho solo de números («1998») se toma por un recuento anterior y se
sustituye. La copia de seguridad se anota como «Antes de corregir metadatos».

Con «Archivo y rekordbox», además, escribe los archivos de uno en uno, una vez dejada la
operación en la cola de rekordbox. En cada uno compone el recuento sobre el comentario que el archivo tiene y reescribe
solo esa etiqueta, en el campo que leen los programas de DJ (en MP3, un comentario guardado solo
en un TXXX pasa al COMM); el audio y las demás etiquetas no se tocan, y Sound Check, gapless y
los demás comentarios con descripción se quedan (`writeCommentToFile`,
`commentFileWrite.ts:14-35`; `rewriteTagFields`, `main/index.ts:1770-1779`;
`keepDescribedComments`, `tagFieldSet.ts:270`). Espera a que acabe
una escritura de cues de Serato pendiente sobre el mismo archivo, y lleva el BPM, la tonalidad,
la rejilla, la onda y el auto-emparejado guardados a la fecha nueva del archivo, para que la
pista no se mida otra vez (`carryAnalysis` con `AUDIO_ONLY_NAMESPACES`,
`carriedAnalysis.ts:16-30`). El botón se llena con el progreso, «Guardando… N/M», y un clic
mientras guarda cancela tras el archivo en curso; los que no llegaron a escribirse se quedan
pendientes (`cues:cancelComments`, `cuesIpc.ts:182-184`). Si rekordbox guardó pero algún archivo
no, lo dice con «No se pudo escribir en N archivos» y esos quedan pendientes.

Después, con «Solo en rekordbox», Guardar devuelve el comentario del formulario al de antes de
poner frases (salvo que se editara a mano), para que un Convertir posterior no lo escriba en el
archivo; con «Archivo y rekordbox», Surco relee la pista del archivo, que ya lleva el recuento
(`phrasedCommentsSaved`, `App.tsx:3549-3555`). Descartar siempre devuelve el comentario de antes.
Solo vale para pistas de rekordbox, y las de otros programas no entran en el botón. Sin comprobar en
un rekordbox real que cambiar un My Tag conserve el recuento.

### Cues mal (antes «Cues fuera de la rejilla»)

Nuevo en v1.21.0. En las pestañas rekordbox, Traktor y Engine DJ, el filtro deja solo las
pistas con algún cue (hot cue o CALL) que no cae en un golpe (`isOffGrid`,
`renderer/src/lib/triage.ts:335-343`; `QualityFilterBar.tsx:182`). Para cada pista se toma la
distancia del cue más alejado al golpe más cercano, alargando la rejilla antes del primer golpe y
después del último (`cueGridDrift`, `shared/cueGrid.ts:30`). La rejilla sale del análisis de cada
programa: el PQTZ del ANLZ de rekordbox (`gridDriftOf`, `rekordboxPlaylists.ts:311`), el marcador
de rejilla del .nml de Traktor (`gridBeatsOf`, `traktorPlaylists.ts:166`) y el beatData de
Engine DJ (`gridDriftOf`, `enginePlaylists.ts:380`). Una pista sin cues o sin rejilla no entra.

**«Cues mal»** (v1.53.0). El filtro se llama así desde v1.53.0 (`sidebar.filter.offGrid`) y en
rekordbox suma dos motivos más. Para el cue antes de que suene la música, Surco lee dónde empieza
el sonido en el análisis de rekordbox y mira los cues de la pista, los de un guardado en cola si lo
hay y sin los bucles (`silentCues`, `main/rekordboxCues.ts:80`; `hooks/useSilentCues.ts`, que lo
pregunta por tandas de 200 pistas en reposo). Para los cues fuera del 1 del compás cuenta, de los
cues que caen a 20 ms o menos de un golpe, los que no caen en el primer tiempo, «algunos» o «todos», sin contar
los bucles (`cuesOffBar`, `shared/cueGrid.ts:38`; `rekordboxPlaylists.ts:311-327`). Traktor y
Engine DJ siguen midiendo solo el golpe. Cada fila dice el motivo con una nota corta («Silencio»,
el desvío en ms, «Compás») y la frase entera al pasar el ratón; el silencio y el desvío van como
aviso y el compás más tenue, porque depende de que el programa contara bien el compás, y si
ningún cue cae en el 1 la frase avisa de que el 1 de la rejilla puede estar corrido (`cueNotes`,
`lib/cueNote.ts:9`; `App.tsx:3452`; `trackList.cueSilence`, `cueOffBarAll`).

**La tolerancia se elige** en Ajustes › Cues, «Tolerancia de la rejilla», entre 5, 10 y
20 ms, por defecto 10 (`CUE_GRID_TOLERANCE`, `shared/cueGrid.ts:1`; `CuesTab.tsx:601`). Se
sincroniza como el resto de ajustes de cues. Cambiarla recalcula el filtro sin releer la
biblioteca.

**El filtro solo encuentra las pistas.** Desde v1.22.0 el editor señala cuáles son: los cues
fuera del golpe se pintan aparte en las dos ondas y una barra encima los nombra uno a uno
con su desvío firmado; «Al golpe» los lleva a su golpe en un paso que se deshace
(`offGridCues`, `shared/cueGrid.ts:55`; `CueOffGridBar.tsx:45`). Si todos se desvían lo mismo
(dentro de 5 ms) y el editor está maximizado, la barra ofrece «Mover la rejilla N ms» en su
lugar. Si la culpa es de la rejilla, ver «Ajustar la rejilla». Medido en una
biblioteca real de rekordbox, 2077 pistas, 1592 con cues: con 10 ms salen 38, y las que
pasan de 20 ms están claramente mal.

### Ajustar la rejilla

Nuevo en v1.22.0. Con la sección de cues maximizada aparece, en la misma fila que los pads,
la fila de la rejilla (`CueGridControls.tsx:198`): el BPM (con menú para escribirlo, ×2 y ½
conservando el compás), mover a izquierda y derecha 5 ms por pulsación (1 ms con ⇧; ⌥← ⌥→
desde el teclado), estrechar y ensanchar ±0,01 BPM, primer tiempo en el cabezal, ancla en el
cabezal (solo rekordbox) y «Cuadrar» (antes «Auto»). Junto al tiempo se ve «Rejilla aquí» y «al final»: cuánto
se desvían las líneas pintadas de los golpes medidos cerca del cabezal y al final
(`gridOffsets`, `shared/gridEdit.ts:534`). La rejilla va en el borrador, así que ⌘Z la deshace
y no se guarda hasta «Guardar», salvo la que deja Auto desde v1.53.0 (abajo).

**La rejilla a mano** (v1.47.0). Con la sección maximizada, la rejilla se arrastra sobre la onda
ampliada: con ⌥ pulsado o con el botón «Arrastrar la rejilla» encendido se coge la línea más
cercana esté donde esté, y sin nada se puede coger una línea a 6 px o menos, siempre que sus
vecinas estén al menos a 40 px (`cues-grid-drag`, `CueGridControls.tsx:298`; `grabAt`,
`CueWaveDetail.tsx:420`; `GRAB_MIN_GAP_PX`, `lib/gridDrag.ts`). Con ⇧ se mueve a un cuarto de
velocidad. Mientras se arrastra, una etiqueta dice cuánto se ha movido y una lupa amplía ±45 ms
alrededor del bombo (`CueGridLoupe.tsx`; `CueWaveDetail.tsx:1016-1041`). «Imán al golpe»,
encendido por defecto, pega la línea arrastrada al bombo cuando pasa a 7 px o menos
(`cues-grid-magnet`, `CueGridControls.tsx:322`; `MAGNET_PX`, `CueWaveDetail.tsx:44`;
`cueGridMagnet`, `main/settings.ts:110`); ⇧ lo suelta, y si Surco no encuentra golpes que medir
el botón queda apagado con el motivo «Sin golpes que medir». Todo el arrastre es un solo ⌘Z y
Escape lo cancela y devuelve la rejilla a como estaba al empezar (`cancel-grid-gesture`,
`lib/cueDraft.ts:638`; `CueWaveDetail.tsx:313-318`). Un doble clic lleva al bombo el golpe de la
rejilla más cercano, se dibuje o no, así que con la vista por compases no cambia cuál es el golpe 1;
pide ⌥ o el modo de arrastre solo cuando un clic pondría un cue (`onDoubleClick`,
`CueWaveDetail.tsx:674-677`). Los botones de mover a izquierda y derecha repiten mientras se
mantienen pulsados, a los 380 ms y luego más deprisa, y toda la pulsación es un solo ⌘Z, igual que
⌥← ⌥→ mantenidas (`useHoldRepeat`, `repeatDelayMs`, `lib/gridDrag.ts`; `lib/cueDraft.ts:578-618`).
Los cues van con la rejilla como al moverla con los botones (abajo). Vale donde vale la fila de la
rejilla: rekordbox, Traktor y Engine DJ, nunca Serato ni VirtualDJ (`gridOff`,
`CuesSection.tsx:699-704`, `:761`; `gridGate`, `lib/gridGate.ts`).

**Auto** mide los golpes del audio por tramos de 32 golpes y toma la mediana de los tramos
cercanos al cabezal; un tramo suelto mal medido no decide. El BPM se corrige con la pendiente
mediana de esos tramos a lo largo de la pista (`fitGrid`, `shared/gridEdit.ts:409`). Si el BPM
del detector es el doble o la mitad, conserva el del DJ y solo corrige la fase. Desde v1.24.0, Auto lleva
además cada cue a su golpe más cercano de la rejilla nueva, salvo los loops bloqueados. Desde
v1.30.0 también lo hace al mover la rejilla a mano, pero solo con los cues que estaban sobre un
golpe de la rejilla anterior: cada uno se queda en el mismo golpe de la nueva (con el doble o la
mitad de golpes si el tempo cambia a uno el doble o la mitad); un cue fuera de golpe se queda
donde estaba (`carryOntoGrid`, `shared/gridEdit.ts`; `set-grid` y `fit-grid` en
`lib/cueDraft.ts:578-618`). Rejilla y cues se deshacen juntos con un ⌘Z. Desde v1.31.0
Auto da una sola respuesta por tramo de rejilla (zona) esté donde esté el cabezal (`phaseIn`,
`shared/gridEdit.ts:377`) y no se va medio golpe cuando el detector oye el contratiempo: lo
distingue del bombo con la rejilla que analizó el programa y lo pliega (`offbeatFolded`,
`fitGrid`, `shared/gridEdit.ts:406`).

**Auto juzga antes de tocar** (v1.53.0). Auto ya no cambia la rejilla en cuanto mide, sino que la pasa
por el mismo juicio que el lote (`judgeAuto`, `lib/gridAdjust.ts:108`; `judgeOnScreen`,
`CuesSection.tsx:2104-2148`). Una rejilla que ya va con los golpes no se toca. Se deja como estaba
y el botón dice por qué cuando el ajuste movería algún cue más de medio golpe («Un cue se movería
N ms», o el motivo de tempo si además Surco oye otro tempo), cuando oye un tempo que no tiene que
ver con el del programa y el ajuste se queda en la rejilla dada («Surco oye N BPM y rekordbox dice
M»), cuando el ajuste no la acerca a los golpes o la deja igual («Cuadrarla no la mejora»), o
cuando no hay golpes que medir (`judgeFitted`, `lib/gridAdjust.ts:149-233`; `leftForTempo`, `:96`;
`gridAsideReason`, `lib/gridAsideReason.ts:7`). El ajuste se juzga sobre los golpes tal como el
programa los guardará, en rekordbox redondeados al milisegundo (`wholeMs`, `:222`). Si pasa el
juicio y en la pista no espera nada más por guardar, Auto guarda en el acto y la pista lleva el
aviso «Surco cuadró esta rejilla el …» con «Volver a la anterior» (`autoFit`,
`CuesSection.tsx:2155-2190`; `GridReviewNotice.tsx:71`; `40f56decc`). Un ajuste que partiría en
tramos una rejilla de un solo tempo se pinta sin guardar, y el botón dice «Sin guardar.
Mírala antes», y el DJ decide si lo guarda (`splitsOneTempo`, `lib/gridAdjust.ts:55`;
`CuesSection.tsx:2171-2174`).

**Clavar** (nuevo en v1.31.0). «Clavar» o la tecla G fija la rejilla en el golpe medido más
cercano al cabezal; con ⇧, justo en el cabezal (`pinGrid`, `shared/gridEdit.ts:560`;
`CuesSection.tsx:848`). El primer clavo desplaza la rejilla; el segundo en la misma zona ajusta
el BPM para que los dos caigan en golpe, y en rekordbox, si hacen falta más, pone un ancla y
abre zona. Bajo la onda de toda la pista, seis comprobaciones repartidas por el tema dicen en
ms cuánto se separa la rejilla del bombo medido, en verde dentro de la tolerancia de Ajustes ›
Cues y en ámbar fuera, con un clic que lleva allí el cabezal (`CueGridStrip.tsx`, `CHECKS = 6`).

**«Ajustar rejilla» en el editor pequeño** (v1.33.0). Con la sección de cues sin maximizar, la
cabecera plegada lleva «Ajustar rejilla», hoy «Cuadrar», tras «Auto marcar» (`cues-fit-grid`,
`CuesSection.tsx:2160-2175`). Hace lo mismo que «Auto». Los dos se llaman ahora «Cuadrar», en el
editor plegado y a pantalla completa, y el lote «Cuadrar N pistas» (`editor.cues.grid.fit`,
`editor.cues.gridBatch.adjust`). El resultado ya no es un punto en la esquina del botón: desde
v1.54.0 el botón es siempre compacto, un icono y la palabra «Cuadrar», del mismo ancho en todos los
estados, en el editor plegado y a pantalla completa, y el estado lo dice el icono por su forma y su
color: las barras de la rejilla en reposo o cuando va fuera, barras que laten mientras mide, un
visto verde si ya cuadra, un visto en acento si la ha cuadrado, un punto ámbar si el guardado no
pasó, = atenuado si no mejora, ≠ ámbar si oye otro tempo, una flecha ámbar si movería un cue, un
corte si pide tramos, un aro si no hay golpes, dos ondas si es otro audio y un candado con el botón
apagado (`gridResultView`, `lib/gridResultView.ts`; `GridFitControl.tsx`; diseño en
`docs/superpowers/specs/2026-12-18-cuadrar-compacto-design.md`). Nunca escribe el estado en
palabras: la frase entera («Rejilla cuadrada. Iba a 18 ms de los golpes y ahora a 2 ms», «Cuadrarla
no la mejora», «Surco oye N BPM y rekordbox dice M», el motivo de un botón apagado) va en el
tooltip y en la descripción accesible del botón, que se llama siempre «Cuadrar», y un aviso para
lectores de pantalla la dice una vez por cada pulsación que da un resultado, y nada al abrir la
pista o volver a ella. Durante el desarrollo de v1.54.0, sin llegar a publicarse, el estado fue
un hueco de 176 px con dos o tres palabras al lado del botón. «Cuadrar» se ilumina en acento solo
cuando la lectura tomada al abrir la pista dice cuántos ms va fuera u otro tempo; en una pista cuya
lectura falló o no pudo medir se queda apagado. Tras una pulsación que dice que pulsar no hace nada
en esa rejilla (no mejora, ya cuadra, sin golpes, movería un cue, los dos tempos) el botón se apaga,
y vuelve a iluminarse solo con otra rejilla; «pide tramos» no lo apaga. Con el botón apagado su
palabra se atenúa y el tooltip dice por qué. «Ajuste fino» se pliega por debajo de 1.362 px de
ventana (`DECK_LINE.fineFold`). El resultado sigue tras guardar aunque rekordbox redondee los
golpes al milisegundo (`storesTheSame`). Mientras corre el guardado que «Cuadrar» lanza, el botón
sigue con el aspecto de trabajo y no admite otra pulsación, y pone el visto solo cuando el guardado
vuelve aceptado. Si el programa rechaza el guardado de la rejilla cuadrada, o falla, o la cola de la
biblioteca se lo queda sin poder escribirlo (la colección de solo lectura, su copia fallida), el
icono es el punto ámbar de «sin guardar» con la frase de guardado fallido en el tooltip, y también
sale el aviso de guardado fallido bajo el editor; se quitan en cuanto la cola escribe la pista o el
DJ vuelve a guardar. Cuando «Auto marcar» cuadra la rejilla antes de colocar, el botón da el mismo
resultado que una pulsación de «Cuadrar», sin dibujar debajo la rejilla de antes, y lo que «Auto
marcar» dice de su paso por la rejilla se va con el ⌘Z que quita los cues que colocó y vuelve con el
rehacer. No cuadra una rejilla cuyo ajuste llevaría un cue antes del inicio de la pista: rekordbox
no guarda un cue ahí, así que dice «Movería un cue» y la deja como estaba (`judgeFitted`); un cue
que el ajuste llevaría menos de 5 ms antes del inicio se deja en 0:00 y la rejilla sí se cuadra
(`a8a71f05e`). Cuando
«Cuadrar» pone él mismo una rejilla en pantalla, cuadrada o partida en tramos, la onda ampliada,
plegada y a pantalla completa, puede enseñar debajo la rejilla que tenía tal como se veía al pulsar,
en discontinuo y atenuada y con la forma de la rejilla viva, con las muescas cortas en cada golpe y
la línea entera solo en el primer golpe del compás, así que un compás movido un golpe se ve. No se
dibuja la línea vieja que cae a menos de medio píxel de su línea nueva, ni con el zoom que deja
solo una línea cada cuatro compases, ni con una línea de la rejilla en la mano. En la esquina de
abajo a la derecha dice cuánto la movió («+46 ms»), lo que se movió la rejilla dentro del compás
en el primer golpe, solo si sin tramos ese movimiento cambia menos de 1 ms del primer golpe al
último. Con tramos o un tempo que se separa más no hay cifra, porque el movimiento cambia a lo
largo de la pista y lo cuentan las líneas. Va con el resultado del botón (deshacer, rehacer, mover la
rejilla a mano, Descartar y otra pista se la llevan) y no cuenta para colocar cues ni para coger
líneas (`gridBefore`, `CueWaveDetail.tsx`; `gridMoveMs`). Con otro tempo o «Movería un cue» no hay
nada que enseñar, porque «Cuadrar» no ha puesto ninguna rejilla en pantalla; lo que Aceptar cuadra
tampoco lo enseña. Los avisos de «Para revisar» dicen su motivo entero con su pastilla
(`GridReviewNotice.tsx`). Hasta v1.48.0 iba en acento solo cuando la pista lo necesitaba según el
criterio de «Rejilla mal» (`needsFix`). Mientras falta la medida de los golpes queda deshabilitado.

**La rejilla de antes, solo un momento** (v1.55.0; en v1.54.0 quedaba dibujada). Como «Cuadrar»
guarda en el acto lo que pone, la rejilla de antes no es un borrador que espere respuesta, y dibujada
para siempre se leía como dos rejillas. Ahora, con la cifra de la esquina, se ve unos 2 s cada vez
que una acción pone la rejilla cuadrada (pulsar, rehacer o un deshacer que la devuelve) y se va con
un fundido de 200 ms; al volver a la pista, o cuando el guardado de «Cuadrar» monta el editor otra
vez, no se vuelve a enseñar sola (`GRID_BEFORE_HOLD_MS`, `gridBeforeShown`,
`lib/gridBeforeShown.ts:4`, `:28-82`; `flash`, `CuesSection.tsx:3913`; `GRID_BEFORE_FADE`,
`CueWaveDetail.tsx:73-74`). Vuelve mientras el puntero está sobre «Cuadrar» o el foco del teclado,
visible, está en él (`onPointerEnter`, `onFocus`, `GridFitControl.tsx:251-260`; `540c60ce4`). Con
«reducir movimiento» aparece y se va sin fundido. En la revisión de una en una (abajo) la rejilla del
programa sí queda a la vista todo el rato, porque juzgar la propuesta contra ella es la revisión.

**La rejilla nueva llega desde la anterior** (v1.55.0). Al ponerla, sus líneas se deslizan desde
donde estaban las de antes en 200 ms (`--duration-state`) si todas las que se ven se mueven juntas,
a menos de 1 px unas de otras, y no más de 24 px; cada línea de compás se compara con el compás
viejo más cercano y cada golpe con el golpe viejo, así que un compás movido un golpe no pasa por
quieto. Si se abren en abanico con otro tempo o se mueven más, la rejilla nueva aparece con un
fundido desde el 40 % (`gridLaidMotion`, `GRID_SLIDE_MAX_PX`, `GRID_SLIDE_SPREAD_PX`,
`GRID_FADE_FROM`, `lib/gridLaid.ts:6-35`). Con «reducir movimiento» nunca se desliza, solo funde
(`prefersReducedMotion`, `CueWaveDetail.tsx:926`). El movimiento sigue con la pista si el guardado
monta el editor otra vez a mitad (`keepLaid`, `bf6c8603b`).

**⌘Z tras el guardado de «Cuadrar»** (v1.53.0; orden y olvido desde v1.55.0). Un guardado deja el
borrador sin pasos, así que Surco recuerda aparte, solo para la última pista, cómo volver de la
rejilla que «Cuadrar» guardó (`keepAutoSavedGrid`, `lib/autoSavedGrid.ts:20`). Desde v1.55.0, si el
DJ sigue editando la pista después, ⌘Z deshace primero esos pasos del borrador, que son más nuevos,
y solo cuando no queda ninguno deshace el guardado y devuelve la rejilla y los cues de antes
(`autoSaved`, `CuesSection.tsx:3123`; `3608d4dc2`). El camino de vuelta se olvida en cuanto otro
guardado escribe la pista, del DJ o de cualquier otro camino, porque deshacer escribiría la rejilla
vieja encima de un trabajo más nuevo; mientras ese guardado corre se retiene, y si al final no
escribió nada se conserva (`savingOverAutoSavedGrid`, `lib/autoSavedGrid.ts:39-58`; `02f332b67`,
`fd65a3ff1`). Vive en memoria: al cambiar de colección o reiniciar se pierde.

**El aviso de «Para revisar» en el editor plegado es una pastilla** (v1.55.0). Antes era una fila
entre los botones y la onda que bajaba la onda 36 px en cada pista con algo que revisar. Ahora es la
pastilla sola en la cabecera, junto al título, con lo que decía la fila y sus acciones («Volver a la
anterior», «Revisada») en un menú bajo ella; la cifra se queda si cabe y si no solo la marca, nunca
cortada, y su nombre accesible la dice entera (`GridReviewBadge.tsx:13-17`; `a8ab12f94`). Si
«Volver a la anterior» no pudo devolver la rejilla, la pastilla cerrada lo dice con su tono y su
nombre (`084350da8`). A pantalla completa el aviso sigue como antes.

**Auto primero** (v1.49.0). «Auto» en la fila de la rejilla y «Ajustar rejilla» en la cabecera van
en acento en cada pista, tenga cues o no, hasta que la rejilla es la que dejó Auto, para que el DJ
la cuadre antes de poner cues o CALL, porque Auto la pone sobre los golpes mejor que el programa aunque las
desviaciones parezcan buenas (`asksForAuto`, `CuesSection.tsx:930-935`; `data-needs-fix`,
`CueGridControls.tsx:283-293`). Una rejilla movida después a mano vuelve a pedirlo. La rejilla que
dejó Auto se recuerda solo en la sesión, en memoria (`autoFittedGrid`, `keepAutoFittedGrid`,
`lib/cueSession.ts:239-245`), así que tras reiniciar Surco vuelve a pedirse también en una pista ya
ajustada y guardada. Sin medida de los golpes (`gridFit` nulo) no se pide salvo que «Rejilla mal» lo
diga.

**Barra del deck y «Ajuste fino»** (v1.49.0). En el editor maximizado, la fila de la rejilla deja
siempre a la vista el grupo Tempo, con el BPM y «Cuadrar»; Desplazar, Abrir y cerrar y Marcar caben al
lado si el panel mide 1.260 px o más, y si no se pliegan tras un botón «Ajuste fino» que los abre en
un panel sobre la fila, con el botón en acento mientras el arrastre de la rejilla está armado
(`cues-grid-fine`, `cues-grid-fine-panel`, `CueGridControls.tsx:296-330`; `9a8ead804`). La línea
entera necesita hasta 1.252 px en japonés, y así no se sale de la ventana en su tamaño mínimo. El
reloj de la pista se lee antes que los compases hasta el CALL (`9a8ead804`).

**Con varias pistas, solo lo que sirve para todas** (v1.59.0). El editor deja fuera las secciones
que son de una sola pista y el clic derecho, las opciones que no actúan sobre todas. Recortar y
renombrar en lote acaban con una línea que dice lo hecho y su «Deshacer», donde estaba el botón
(`BatchDoneLine.tsx`), y cada lote deja su fila en Actividad.

**Ajustar en lote** (v1.33.0). Con varias pistas seleccionadas en una playlist de un programa
de DJ, el panel de Cues lleva un bloque «Rejilla» (`GridBatchBlock.tsx`, dentro de
`CuesBatchSection.tsx`) que mide las seleccionadas y dice cuántas no van con los golpes, cuántas
ya van y cuántas no tienen golpes que medir; «Verlas» lleva a ellas. «Cuadrar N pistas»
(`grid-batch-adjust`, `GridBatchBlock.tsx`) recorre solo las que cuenta el botón
(`adjustGrids`, `lib/cueGridBatch.ts:141`) con el mismo juicio que Auto en el editor (`adjustGrid`,
`lib/gridAdjust.ts:58`), y los cues y CALL se mueven con la rejilla (`fit-grid`). Una pista se
aparta, sin tocarla, si el ajuste movería algún cue más de medio golpe, si Surco oye otro tempo, si
el ajuste no la mejora o si la fila de la rejilla no se puede editar en esa pista (formato sin
medir, pista sin analizar, varias zonas fuera de rekordbox; `gridGate`, `lib/gridGate.ts`).
Desde v1.53.0 también se apartan una rejilla que el DJ bloqueó en rekordbox y Surco nunca escribió
(«Bloqueada en rekordbox», leída de nuevo antes de decidir, `cueGridBatch.ts:95-107`) y un ajuste
que partiría en tramos una rejilla de un solo tempo («Cuádrala en el editor», el mismo texto que el motivo anterior,
`adjustGrid`, `gridAdjust.ts:85-87`), que el DJ ve en el editor.

**El lote guarda** (v1.53.0). Hasta v1.52.x cada ajuste quedaba como borrador hasta «Guardar».
Ahora el lote guarda de una vez lo que ajustó en las pistas donde no esperaba nada del DJ, y relee
cada una para no contar como guardada una que rekordbox no aceptó («rekordbox no guardó el
cambio»); una pista con cambios del DJ sin guardar o en cola se queda ajustada sin guardar, en
«Cuadradas sin guardar», hasta que el DJ la guarda (`saveAdjustedGrids`,
`lib/cueGridBatch.ts:233-300`). Las ajustadas y las apartadas, con su motivo, quedan en «Para
revisar» del programa (`keepGridAsides`, `:199`; `toReviewEntriesFor`, `lib/toReview.ts:74`;
almacén en `main/gridReviewIpc.ts`), también tras reiniciar. Desde allí, con una o varias
seleccionadas, «Volver a la anterior» devuelve la rejilla y los cues que tenía una ajustada, y
«Revisada» la da por buena (`grid-batch-back`, `GridBatchBlock.tsx`; `putGridsBack`,
`lib/putGridsBack.ts:74`). Una rejilla que cambió después, en el programa o a mano, no vuelve y se
dice («N no se pudo devolver porque cambió después»). «Deshacer» del bloque devuelve lo que hizo
ese lote, también tras reiniciar (`undoAdjustedGrids`, `cueGridBatch.ts:306`). Una rejilla que el
DJ movió y guardó él mismo cuenta como revisada y el lote no la vuelve a tocar (`42a4c0e05`,
`5ece60d49`). El banco sintético de rejilla y cues mide el juicio (`scenarios/gridCueBench`); no
está medido sobre una biblioteca real cuántas aparta.

**Revisión de una en una de las apartadas** (v1.55.0). «Revisar» en el pie del bloque «Rejilla», en lugar de
«Verlas» cuando hay apartadas, y junto al título de «Para revisar» abre a pantalla completa una cola
con solo las pistas que el lote apartó sin tocar, en el orden de «Para revisar» (`ReviewRunStart`,
`ReviewRun.tsx:15`; `GridBatchBlock.tsx:514`; `reviewQueueOf`, `lib/reviewRun.ts:48-59`; diseño en
`docs/superpowers/specs/2026-12-21-repaso-rapido/design.md`). Cada pista llega con la rejilla del
programa en discontinuo y, si la hay, la propuesta encima, con la cifra de ms, la pastilla del
motivo, «3 de 11» y la onda en 4 compases sobre el compás que más mueve la propuesta (o el primero
con bombo); nadie pulsa «Cuadrar» (`judgingPointMs`, `:160`; `RUN_ZOOM_BARS`, `:267`).
- **Teclas.** A acepta, D deja, ← y → pasan de pista sin decidir, ⌘Z deshace la última decisión y
  vuelve a esa pista, y Esc o ✕ salen. Tras decidir, el hueco dice «Cuadrada» o «Sin tocar» y a los
  0,6 s pasa sola a la siguiente; cualquier tecla menos ⌘Z y Esc pasa ya. Mantener A o D pulsada
  decide una sola pista, y ↑ ↓ j k Inicio Fin AvPág RePág no se escapan a la lista. Con pasos en el
  borrador, ⌘Z es del editor y deshace primero lo que el DJ tocó (`ADVANCE_MS`, `runKeyOf`,
  `lib/reviewRun.ts:13`, `:113-140`). Mientras el DJ mira una pista, la siguiente ya se va leyendo
  (`lib/reviewPrefetch.ts`).
- **Qué motivos tienen propuesta.** Solo «la parte en tramos», «Cuádrala en el editor» y «el
  programa no guardó» (`mayPropose`, `shared/gridReview.ts:115-116`). La propuesta es la que pondría
  «Cuadrar» con el cabezal en 0:00, guardada por el lote si su huella sigue valiendo o calculada al
  llegar, y pasa por el mismo juicio que «Cuadrar» (`proposalToJudge`, `lib/reviewRun.ts:144`;
  `reviewFitOf`, `judgeOnScreen`, `CuesSection.tsx:2965-3010`; `asideFor`, `lib/gridAdjust.ts:118`).
  Solo un veredicto «cuadrada» deja Aceptar encendido; si el juicio no lo da, la pista se queda sin
  propuesta. «Un cue se movería», «no la mejora», «otro tempo», «bloqueada en rekordbox», otro audio,
  el audio desplazado y la fila de la rejilla cerrada no tienen propuesta, y solo se pueden dejar
  o pasar; Aceptar queda en su sitio, apagado y atenuado.
- **Aceptar** coloca la propuesta y la guarda por el mismo camino que el guardado de «Cuadrar», con
  la cola del programa y la barrera de otro audio como siempre, y quita la pista de «Para revisar»
  (`acceptReviewed`, `CuesSection.tsx:3082-3105`; `saveFitted`). Si el programa no la guarda, el
  hueco dice el fallo y no avanza. Una pista con un borrador propio del DJ o con un guardado suyo
  en la cola no se acepta con A. **Dejar** la da por revisada sin tocar la rejilla, como «Revisada»
  (`leaveReviewed`, `:3107`; `reviewGrid`). ⌘Z de un Aceptar devuelve la rejilla y la entrada de
  «Para revisar»; si la rejilla cambió después en el programa, no vuelve y se dice
  (`undoLastDecision`, `lib/reviewRunActions.ts:38`).
- **Al final**, «N revisadas · N cuadradas · N sin tocar», y «sin revisar» si quedó alguna, con
  «Salir» (`runSummary`, `lib/reviewRun.ts:91-105`; `ReviewRunEnd`, `ReviewRun.tsx:293`). ⌘S en la
  revisión guarda y se queda en la pista, y cuenta como decidida. La cola vive en memoria: al cerrar
  Surco se pierde y las pistas siguen en «Para revisar». No hay revisión de una en una en el modo Reproductor, donde
  el editor está oculto.

La revisión nunca guarda una rejilla que «Cuadrar» y ⌘S no guardarían en el editor. Probado con tests
y escenarios; no consta cuánto tarda sobre una biblioteca real.

**«Comprobar otra vez»** (v1.54.0). En la cabecera del bloque «Rejilla» con varias pistas, relee la
rejilla que cada programa guarda ahora, por si el DJ la cambió allí, y solo vuelve a medir las que
cambiaron; no vuelve a oír el audio de las demás, porque las mismas líneas sobre el mismo audio dan
la misma cifra (`checkAgain`, `GridBatchBlock.tsx:186`; `readGridsAgain`). Si la relectura falla, el
bloque devuelve «Comprobar otra vez» y «Cuadrar» (`afa794e5a`).

**Cuadrar tras una pausa y en lo que ya iba bien** (v1.54.0). Cuando el bombo vuelve tras una pausa
entre un cuarto y medio golpe más tarde que la línea de antes, «Cuadrar» ya no lo toma por un
contratiempo ni pone esa parte de la rejilla sobre los contratiempos: las lecturas se asientan por
tramos y no una a una (`settleHalves`, `shared/halfBeat.ts:94`), y un tramo de charles de hasta 24
golpes tras la pausa no arrastra la rejilla (`03d1090cf`). Una rejilla algo más de un cuarto de golpe
fuera del bombo se deja, en vez de llevarla al contratiempo (`85fdd2d5a`); la zona entre un cuarto y
medio golpe sigue siendo un hueco conocido. Y un ajuste que saca de los golpes un tramo que iba en
ellos no se da por mejor (`putsOffWhatWasOn`, `lib/gridAdjust.ts`, `shared/gridAudit.ts`). Todo ello
lo vigila el banco sintético (`scenarios/gridCueBench`); no está medido sobre una biblioteca real
cuántas pistas cambian.

**El motor de rejilla de la build oficial** (v1.55.0). La app se construye con un motor de rejilla
que el código abierto trae vacío: el básico no pone nada, no pide oír nada y deja todo como hasta
v1.54.0 (`basicGridEngine`, `shared/gridEngine/basic.ts`; `GridEngine`,
`shared/gridEngine/engine.ts`). Si el motor falla, Surco sigue como con el básico (`engineSays`). Con
el motor de la build oficial, **solo con el DJ delante, al pulsar «Cuadrar» en el editor** (y en la
revisión de una en una, arriba), la rejilla puede ir
al golpe que el motor oye aunque quede a casi medio golpe de las líneas del programa, al otro lado;
sin motor, Surco pliega ese golpe al lado de las líneas del programa o deja la rejilla si el lado no
está claro (`beatFor`, `laysOnHeard`,
`shared/gridEdit.ts:652-669`; `editorFitOf` con `watched: true`, `lib/gridAdjust.ts:66-78`). Si el
motor lo pide, esa pulsación vuelve a oír la pista una vez antes de cuadrar, y no se vuelve a oír en
esa pista (`pressCuadrar`, `CuesSection.tsx:2897-2930`; `79b76ac20`). El lote, el Aceptar de las
propuestas con «Cuadrar también la rejilla» y Auto marcar nunca cruzan las líneas del programa por
el motor: el lote aparta esa pista con «Cuádrala en el editor» y le guarda la propuesta para la
revisión (`asideFor`, `lib/gridAdjust.ts:118-146`; `CuesSection.tsx:1624-1633`). La revisión sí
puede aceptarla, porque su propuesta es la de «Cuadrar» con el DJ delante y vuelve a oír la pista si
el motor lo pide (`reviewFitOf`, `CuesSection.tsx:2965`). Lo que oye el motor no se describe aquí;
cifras en el banco privado, no publicables.

**Zonas, solo en rekordbox.** Una rejilla con varios tempos o un compás que se reinicia se lee
como hasta 8 zonas, cada una con su tempo y su ancla; todo edita la zona bajo el cabezal y
el ancla abre o cierra una zona (`editableGridOf`, `shared/gridEdit.ts:117`;
`toggleAnchor`, `:216`). Una rejilla de un solo tramo que rekordbox curva unos ms se endereza
al tocarla. En Traktor y Engine DJ no hay zonas: una rejilla con varios tempos deshabilita la
fila.

**Dónde se guarda.** rekordbox: PQTZ del `.DAT`, cabecera de PQT2 del `.EXT` y el BPM de la
pista, con copia de los ANLZ antes de escribir y la original de la sesión guardada aparte
(`writeGridFiles`, `rekordboxGridWrite.ts:46`). rekordbox lo acepta sin reanalizar y un CDJ
lee la rejilla escrita (probado con un USB exportado). Traktor: el marcador de rejilla y el
tempo de la entrada en `collection.nml` (`withTraktorGrid`, `traktorCuesWrite.ts:92`).
Engine DJ: la lista ajustada del beatData y el BPM analizado (`encodeAdjustedGrid`,
`engineBlobs.ts:193`). Desde v1.30.0 Surco deja bloqueada la rejilla que escribe, para que
volver a analizar la pista en el programa no la borre: en rekordbox pone el bit `0x80` de
`Analysed` (`GRID_LOCK`, `rekordboxGridWrite.ts`), en Traktor `LOCK="1"` con su hora en la
entrada (`withGridLock`, `traktorCuesWrite.ts`) y en Engine DJ `isBeatGridLocked = 1`
(`engineCuesWrite.ts`). Ya no deshabilita la fila una rejilla bloqueada en Traktor o Engine DJ:
Surco guarda encima y la deja bloqueada. Solo hay tests de escritura; no está probado reanalizando
la pista en el programa real.

**Formatos.** rekordbox, todos. Engine DJ, solo WAV, AIFF y FLAC, donde Surco ha medido que su
reloj coincide con el del programa. Traktor, WAV, AIFF y FLAC con desfase 0 y los MP3 de las
tres formas medidas (ver «El editor de cues de Traktor, solo en los MP3 medidos»), que son
Xing o Info firmada por LAME o ffmpeg (51,18 ms a 44,1 kHz), sin cabecera (0) e iTunes con
retardo 0 (26,12 ms). Con ese desfase se corrigen la onda, la onda fina, la escucha y el ajuste
de rejilla en la pestaña de Traktor, y Auto marcar cuando trabaja sobre las palabras de Surco.
Cuando rekordbox tiene el mismo fichero, Auto marcar usa su análisis en el reloj de rekordbox
sin este desfase, como antes. Un cue puesto en el instante 10000 ms del audio de un MP3 de LAME
se guarda en Traktor en 10051,18 ms. La exportación de Traktor al USB usa el mismo desfase. El
resto (M4A y los MP3 de cualquier otra forma o cuya cabecera no se lee) sale con el motivo
«reloj sin medir».

### Filtro «Rejilla mal»

Nuevo en v1.22.0. En la barra de filtros, «Rejilla mal» deja las pistas cuya rejilla no cae
en los golpes medidos (`hasBadGrid`, `triage.ts:336`). Desde v1.27.0 se mide con el análisis:
sola con «Analizar todo al importar», al pulsar «Analizar», o al elegir el filtro
(`measuringGrid`, `App.tsx:2168`). El progreso es un anillo que se cierra alrededor del icono,
y el recuento queda sin número hasta medir.

**Medido sobre la rejilla del programa** (v1.35.0). El filtro, el bloque «Rejilla» del lote y
el acento de «Ajustar rejilla» preguntan lo mismo (`needsGridFix`, `shared/gridAudit.ts:130`).
Ya no comparan la rejilla con la que calcula Surco: escuchan el audio sobre los pulsos del
propio programa, en tramos de 16 pulsos, y miden dónde arranca el golpe en cada uno
(`auditGrid`, `main/beatGrid.ts:481`). La rejilla está corrida si la mediana de los tramos
fiables pasa de la «Tolerancia de la rejilla» de Ajustes › Cues, o lo está a trozos si cuatro
tramos seguidos pasan de ella (`gridVerdictOf`, `shared/gridAudit.ts:120`). Si casi ningún tramo
es fiable, la pista no se culpa: o Surco oye golpes con otro tempo («tempo») o no hay golpe que
medir, como en un acapella, y queda fuera (`checkOfAudit`, `:94`). El golpe se pone donde
arranca, como rekordbox, no en la subida más brusca, que en un bombo con el bajo detrás llega
más tarde (`hitStart`, `main/beatGrid.ts:31`). Antes una pista cuyo tempo Surco oía a la mitad,
o sin golpe, salía marcada, y el filtro llegaba al 22 % de una colección. Medido el 14-11 sobre
510 pistas reales de rekordbox con 10 ms de tolerancia: marca el 12 %, sin falsos positivos en
30 revisadas a ojo; se escapan derivas rápidas y algún tema sincopado. Con Traktor no hay
medida sobre una colección real.

**Se mide en el proceso principal** desde v1.35.0, en un solo trabajo que decodifica, mide y
guarda, con caché por rejilla (`grid-audit-v1`, `main/beatGridCache.ts:10`). La ventana lo pide
con dos a la vez (`WORKERS = 2`, `hooks/useGridChecks.ts:13`) a prioridad baja
(`auditCheckOf(…, 'low', …)`, `:100`) para no retrasar la pista abierta. Juzga la
rejilla que se guardaría: la de un borrador sin guardar o un guardado en cola si lo hay, y si no
la del programa (`appliedGrid`, `lib/appliedGrid.ts:14`), y vuelve a medir cuando cambia un
borrador o se relee la pista. Las pistas cuya rejilla no se puede editar no entran (`gridGate`).
Cada fila lleva al lado el motivo corto («−92 ms» corrida, «−4,9 ms/min» deriva) y la frase entera
al pasar el ratón (`gridNote`, `lib/gridNote.ts:18`). Mismos formatos que «Ajustar la rejilla».

**Lectura continua y rejilla de rekordbox entera** (v1.53.0). La medida lee el golpe de forma
continua en cada tramo, oyendo cada trama del golpe, y ya no salta un paso entero por un
milisegundo de diferencia (`GRID_DETECTOR = 3`, `main/beatGrid.ts:51`; `37756d61a`, `5e1ee35ac`).
La rejilla guardada de rekordbox se oye con los microsegundos que rekordbox guarda por golpe en
el PQT2 del `.EXT`, además del milisegundo del PQTZ; un PQT2 que no cuadra con el PQTZ, o que
rekordbox vació al bloquear la rejilla, se ignora (`heardBeats`, `main/anlz.ts:55-70`). Lo que
Auto escribiría se oye como se escribirá, sin esas fracciones. El tempo ya no se tuerce con un
break largo, porque el refinado para en el último múltiplo que el golpe aún sostiene (`main/tempo.ts:169`;
`6f0d886cf`). Las medidas y ajustes que guardó el detector anterior se muestran hasta que se
vuelven a oír una vez, al abrir la pista o pulsar Auto, o con el barrido de la lista detrás de todo
lo demás, a prioridad de renovación (`heardAgain`, `main/beatGridCache.ts:24-40`;
`useGridChecks.ts:136`). Mientras tanto Auto y el lote nunca juzgan sobre una medida vieja, y un
fichero que no se puede oír (un volumen sin montar) conserva la que tenía (`f37564d08`,
`848572279`). El espacio de caché sigue siendo `grid-audit-v1`, así que nada se reanaliza de golpe.

### Pistas que rekordbox no ha analizado

Nuevo en v1.10.0. Se pueden poner cues sin abrir rekordbox.

**La rejilla la calcula Surco.** El tempo es el del detector de BPM de siempre y el primer
golpe se busca en la subida más brusca de la energía plegada por periodo, no en su pico, que
cae unos 100 ms después del bombo (`fitBeatGrid`, `beatGrid.ts:49`). Luego se pasa al tiempo
de rekordbox según el formato y el codificador del MP3 (`rekordboxShiftMs`,
`rekordboxTimeline.ts:159`). Medido contra el análisis de rekordbox en 2006 pistas de una
colección real: la BPM coincide a ±0,02 en el 93 % y el golpe cae a 10 ms o menos en el
83 %. **El compás no se sabe**: todos los golpes van sin número (`provisionalGrid`,
`beatGrid.ts:57`), así que no hay líneas de compás y «Cuantizar a compás» se ve pero queda
apagado (`barQuantize`, `CueDeck.tsx:357`; `CuesSection.tsx:2403`). La cuenta atrás de los flujos funciona porque solo cuenta
golpes. La onda es la de Surco en el formato de rekordbox (`rekordbox:surcoGrid`, `rekordboxCuesIpc.ts:105`).

**Auto marcar deduce el compás** (v1.24.0). Solo para proponer, Surco
numera los golpes buscando dónde cambia el bajo: compara la energía grave de los 8 golpes
siguientes con la de los 8 anteriores y elige, de los cuatro golpes posibles, el que suma los
cambios más grandes (`withBars`, `shared/barPhase.ts`). Medido en 281 pistas de una colección
real contra el compás de rekordbox: acierta el 92 %, y cuando falla casi siempre es por un
golpe. Las propuestas coinciden con las que saldrían con el compás de rekordbox en el 92 % de
las pistas. «Cuantizar a compás» sigue apagado, porque ahí un compás mal deducido movería sin
avisar los cues puestos a mano.

**Se guarda igual.** La cola escribe en una pista sin analizar el conjunto de cues que montó
el editor, pero no un guardado antiguo que solo trae los puntos, que necesita la rejilla de
rekordbox (`rekordboxPlaylistWrite.ts:341`). Probado una vez en un rekordbox real: los cues
escritos antes de su primer análisis siguen en los mismos milisegundos después de él.

**Luego se ajusta a la rejilla de rekordbox.** Cada guardado así queda apuntado en
`rekordbox-provisional.json`. Al abrir Surco, y al cerrar rekordbox con Surco abierto, las
pistas que rekordbox ya analizó se ajustan: cada cue va al golpe más cercano si está a un
cuarto de golpe o menos, y si no se queda donde está y se avisa (`onRekordboxGrid`,
`rekordboxProvisional.ts:52`, `FIT_SHARE_OF_BEAT`). Si los cues se cambiaron en rekordbox
mientras tanto, no se tocan. El aviso dice cuántos se movieron y cuánto el que más. Desde
v1.11.0 la vigilancia del cierre de rekordbox arranca al guardar, así que con Surco abierto
el ajuste llega al cerrar rekordbox sin reiniciar (`createProvisionalList`,
`rekordboxProvisional.ts:28`). Si un cue se queda fuera, el aviso trae **«Ir al cue»**, que
abre «Añadidas recientemente», selecciona la pista y deja el editor maximizado con el cabezal
en ese cue (`revealStep`, `lib/revealCue.ts`; `focusCue`, `lib/cueSession.ts`).

**El editor recoge el análisis en cuanto llega** (v1.45.0). rekordbox analiza una pista mientras
sigue abierto y lo escribe al momento en su biblioteca, pero el editor de cues guardaba su lectura
para siempre, así que una pista que salía con la rejilla de Surco seguía así hasta reiniciar.
Ahora, mientras la pista espera su análisis, el editor vuelve a leerla al abrirla, cada 5 s y al
volver a la ventana de Surco, y en cuanto la lectura trae el análisis relee todo lo de la pista
(`useAnalysisArrival`, `hooks/useAnalysisArrival.ts:14-31`, `ANALYSIS_LOOK_MS`; enganchado en
`CuesSection.tsx:2911`). Nunca con cues sin guardar, porque el borrador va atado a la lectura y se
perdería. El código lo hace con cualquier pista que el editor pinta con la rejilla de Surco
(`wantsSurcoGrid`, `CuesSection.tsx:2898`; `surcoGrid`, `lib/cuePrograms.ts`), pero los tests son
de rekordbox (`useAnalysisArrival.test.tsx`).

**«Esperan a rekordbox»** (v1.49.0). Las pistas que Surco da de alta en la colección de rekordbox, al
convertir o desde el campo Playlists, se apuntan cuando se escriben hasta que
rekordbox las analiza o deja de listarlas (`noteSettled`, `createAwaitingList`,
`main/rekordboxAwaiting.ts:16-55`). Mientras quede alguna, la barra de herramientas lleva una pastilla
con el anillo de «sin analizar» y el número; al pulsarla dice cuántas pistas siguen sin analizar en
rekordbox, cuántas tienen cues puestos sobre la rejilla de Surco, que se ajustarán solos al
analizarse (ver arriba), y ofrece «Ver pistas» y «Abrir rekordbox» (`RekordboxAwaitingPill.tsx`;
claves `rekordboxAwaiting.*`; `awaitingPill`, `App.tsx:3290-3310`). «Ver pistas» abre «Todas las
pistas» de rekordbox con el filtro «Esperan a rekordbox» puesto y sin búsqueda
(`showAwaitingTracks`, `App.tsx:3575-3583`). Desde v1.55.0 también en el modo Reproductor, donde el
filtro sale como pastilla con su ✕ y los decks siguen sonando; solo hace falta que rekordbox sea una
fuente (`canShowAwaiting`, `:3586`; `3b01ca0d2`). «Abrir rekordbox» queda apagado con rekordbox ya abierto y en
Windows. El filtro está en la sección «Audio y cues», solo en la pestaña de rekordbox, y solo se lista
mientras cuenta alguna pista o está puesto (`awaitingRekordbox`, `lib/triage.ts:188`, `:286`;
`HIDDEN_WHEN_EMPTY`, `QualityFilterBar.tsx:133-139`). Surco no analiza la pista por rekordbox, y la
pastilla solo recuerda que falta abrirlo para que lo haga.

### Análisis hecho sobre otro audio

Nuevo en v1.54.0, solo rekordbox. Si el fichero cambió después de que rekordbox lo analizara (otro
máster, unos ms recortados, un silencio más largo), su rejilla, su onda y sus cues son de otro audio.
Surco lo detecta de dos maneras:

- **Diferencia grande** (la duración del análisis y la del fichero se separan más de un 2 % y más de
  1 s, leída de la cabecera del fichero sin descodificarlo). El editor enseña solo la onda propia de
  Surco, sin rejilla, frases ni cues del programa; Cuadrar, Auto marcar, Aceptar y Guardar quedan
  cerrados, y main rechaza cualquier escritura de cues, rejilla o comentario de esa pista
  (`otherAudioOf`, `main/cuesIpc.ts:57`). El aviso dice «rekordbox analizó otro audio. Vuelve a
  analizarla allí.», el lote la aparta con ese motivo y la fila lo enseña como icono
  (`8315d0655`, `0ebdbb3a9`, `e34899652`).
- **Diferencia pequeña** (unos frames). Surco mide por tramos cuánto se movió el audio frente a la
  onda del análisis (`shared/analysisShift.ts`) y el editor enseña «rekordbox analizó otro audio» con
  la cifra de cada tramo (`AnalysisShiftNotice.tsx`). Si la medida es segura ofrece «Recolocar», que
  lleva los cues, los loops, la rejilla y las frases de cada tramo al audio de hoy en el borrador; al
  guardar, Surco escribe en el análisis de rekordbox la onda del fichero actual
  (`282feaf32`, `eb31bc63c`, `9c9af1b94`). El lote y los caminos automáticos la dejan sin tocar
  hasta que el DJ la revisa (`842a65401`, `dd2702716`).

Probado por Vicent en una pista real («Music After Death»); unas diez pistas de su colección tienen
el análisis de otro audio.

### Flujos de cues

Un flujo es una lista de reglas que, a partir de un punto, pone hot cues y CALL
(`shared/cueFlows.ts`). **El punto lo marca el usuario** con un CALL que no está sobre una
hot cue (`findDrops`, `shared/cueRules.ts:37`), o lo propone Auto marcar (abajo).

**Flujos incluidos:** «Mix in 64», una hot cue 16 compases (64 golpes) antes del punto,
«Mix in 32», a 8 compases, y «Mix in 64 ×3», tres hot cues con su CALL a 16, 32 y 48 compases,
en azul, verde y rojo (`MIX_IN`, `MIX_IN_32`, `MIX_IN_3X64`, `BUNDLED_FLOWS`, `shared/cueFlows.ts:124-169`). Los tres
aparecen también en una instalación anterior, delante de los flujos propios. Desde v1.54.0 vienen once
(«Cinco flujos más y el de serie», abajo). Cada regla elige
desde dónde cuenta (el punto, el primer o último golpe, o cada intro, subida, bajada,
estribillo u outro del análisis de frases de rekordbox), el sentido, la distancia en compases,
cuántas veces repite, una condición (siempre, si cabe, si no hay otra cue en ese compás, si no
hay otra antes del punto), si pone hot cue, CALL o ambos, y el color. Los flujos propios se
crean en Ajustes → Cues, con una vista previa sobre una pista de ejemplo a 128 BPM. La
cuenta atrás aprendida de la colección se puede convertir en flujo desde el + de la lista de
flujos, con «Desde cómo marcas» (`cue-flow-add-learned`, `settings/CuesTab.tsx:330`, v1.26.0).
Desde v1.41.0 el mismo + ofrece «Desde «título de la pista»» (`cue-flow-add-track`,
`settings/CuesTab.tsx:340-358`) cuando la vista previa está sobre una pista marcada a mano, o con
los puntos que encuentra Auto marcar, de la que se puede deducir un flujo que aún no existe, y
lo crea con el nombre «Como «título»» sin mover la vista previa de esa pista. Ese flujo queda
elegido en la pestaña pero no pasa a ser el de por defecto, a diferencia del de «Desde cómo
marcas». Se aprende de esa única pista, la cuenta atrás de hot cues antes de cada marca y el cue
de inicio, y de las condiciones posibles se queda con la que reproduce los hot cues de la pista
con menos diferencias (`learnFlowFromTrack`, `shared/learnFlow.ts:383`; `flowFromTrack`,
`lib/cueExample.ts:104`). Solo probado en tests (`learnFlowFromTrack.test.ts`).

**Cinco flujos más y el de serie** (v1.54.0). El menú ofrece ocho flujos: Mix in 64, Mix in 32, Mix in
64 ×3 y, nuevos, Solo drops (un CALL en cada drop), Frases de
rekordbox (un CALL en cada drop y un hot cue donde empieza el outro), Después del drop (hot cue 16
compases después), Entrada y drop (inicio y 16 compases antes) y Entrada y salida (inicio, antes
del drop y donde empieza el outro) (`BUNDLED_FLOWS`, `shared/cueFlows.ts`; `1cede91af`). La marca
del outro sale del análisis de frases de rekordbox y el menú lo avisa con la etiqueta «rekordbox»;
ningún cue de estos flujos cae después de que acabe la música (`d558928b8`, `45ba64e4f`). Una
instalación nueva empieza en Entrada y drop; una que ya tenía ajustes sigue en su flujo, y unos
ajustes sin flujo guardado se leen como Mix in 64 (`NEW_INSTALL_CUE_FLOW_ID`,
`shared/cueFlows.ts:274`; `baseOf`, `main/settings.ts`; `2f6a8f4e9`). El menú de flujos dibuja lo
que cada uno pone sobre una pista de ejemplo, con su descripción de una línea y cuántos hot cues y
CALL deja en el programa de la pista o de la selección (`fde203415`, `2d398173b`). Medidos en el
banco sintético con una segunda pasada de Auto marcar que no debe cambiar nada (`7323aea5b`); no
probados en la colección de Vicent.

**Compartir un flujo** (v1.55.0). En Ajustes › Cues, el menú de cada flujo lleva «Copiar enlace» y
«Exportar archivo…», y el + de la lista «Importar archivo…» (`cue-flow-import`,
`settings/CuesTab.tsx:415-426`, `copyLink`, `exportFlow`, `:239-259`; diseño en
`docs/superpowers/specs/2026-12-21-compartir-flujos-design.md`).
- **Qué viaja.** El nombre, si pone o no el punto y las reglas, con sus condiciones, colores y las
  reglas de cues ajenos, en un JSON con versión (`{ surcoflow: 1, flow }`); el id del flujo no
  viaja, ni ninguna pista, cue o ajuste más (`packCueFlow`, `shared/cueFlowPackage.ts:13-16`). El
  archivo es `.surcoflow`, de como mucho 256 KB al leerlo (`CUE_FLOW_MAX_BYTES`,
  `main/cueFlowIncoming.ts:8`). El enlace lleva ese mismo JSON en base64url tras el `#`,
  `https://getsurco.app/marcar#…`, así que el servidor nunca lo recibe (`cueFlowWebLink`,
  `shared/cueFlowPackage.ts:57`); «Copiar enlace» dice «Enlace copiado».
- **Por dónde entra.** «Importar archivo…», un `.surcoflow` soltado en la ventana o abierto con
  doble clic, y un enlace `surcoapp://flow/…`, que es lo que abre «Abrir en Surco» de la página
  web (`dialog:importCueFlow`, `main/exportIpc.ts:171-179`; `openCueFlowFile`, `App.tsx:2260`;
  `cueFlowArgs`, `textOfAppLink`, `main/cueFlowIncoming.ts:37-53`). El doble clic y el protocolo
  `surcoapp` se registran solo en las builds empaquetadas de macOS y del instalador de Windows; en
  Linux, en una build de desarrollo y en el paquete de la Microsoft Store solo valen «Importar
  archivo…» y soltarlo en la ventana (`registersAppScheme`, `main/cueFlowIncoming.ts:25`;
  `fileAssociations`, `protocols`, `electron-builder.yml:189-228`). El `appx-manifest.xml` de la
  Store no declara ni el protocolo ni la extensión, aunque el comentario de `registersAppScheme`
  diga que sí.
- **Qué pasa al importar.** Se abre Ajustes › Cues con el flujo elegido en la pestaña; no pasa a
  ser el de por defecto ni toca los flujos del DJ. Si ya hay uno con las mismas reglas, se elige ese
  y no se añade otro; si el nombre está cogido, va con un número detrás, «Nombre 2»
  (`addImportedFlow`, `shared/cueFlowPackage.ts:72-89`; `sameFlowRules`, `shared/cueFlows.ts:564`;
  `CuesTab.tsx:228-236`). Varios que llegan seguidos entran en orden, y si llega con el asistente u
  otra ventana encima espera a que se cierre (`openCueFlow`, `App.tsx:7475-7499`). Un archivo o
  enlace que no es un flujo dice «Esto no es un flujo de Surco.», y uno de una versión más nueva
  pide actualizar Surco (`unpackCueFlow`, `shared/cueFlowPackage.ts:20-36`).
- **La web.** `getsurco.app/marcar#…` dibuja el flujo del enlace sobre una pista de ejemplo, con
  sus reglas en frases y sus colores, y ofrece «Abrir en Surco», «Descargar archivo» y, si no se
  abre, «Descarga Surco»; un enlace roto lleva a «Maneras de marcar» (`apps/web/src/components/SharedFlow.tsx`).
  La página `/maneras-de-marcar` (`/marking-ways` en inglés), enlazada en la cabecera, el pie y la
  sección de cues de la home, lista los ocho flujos de serie con su onda, para abrirlos en Surco
  (`MARKING_WAYS`, `apps/web/src/lib/markingWays.ts:15`; `nav.ts:34`), y pide que le manden los
  enlaces propios; los que lleguen se añaden a mano.

**Botón del flujo en el editor de cues.** Su ancho nunca sale del nombre del flujo elegido; un
nombre que no cabe acaba en puntos suspensivos y el nombre accesible lo dice entero, y el tooltip
también, solo cuando el botón lo corta, y la lista abierta siempre enseña los nombres enteros
(`cues-flow-box`, `FLOW_PICKER_ROOM`, `components/flowPickerRoom.ts`). Plegado, el flujo, «Auto
marcar» y «Cuadrar» van en una sola línea desde una cabecera de 393 px, la de una ventana de
1.280 px, en los ocho idiomas y en todos los estados (`FLOW_LINE`). El que cede es el botón del
flujo, porque «Auto marcar» y «Cuadrar» no cambian de ancho; toma lo que deja la línea, como mucho
lo que enseña entero el nombre de serie más largo de su idioma (150 px en castellano, 140 en
inglés, 150 en catalán, 143 en alemán, 158 en francés, 136 en italiano, 150 en portugués y 176 en
japonés, `FLOW_PICKER_WHOLE`), y nunca menos de 52 px, que dejan ver la flecha y un par de letras.
A 393 px le quedan 108 en castellano, 126 en inglés, 54 en catalán, 86 en alemán, 123 en francés,
116 en italiano, 90 en portugués y 109 en japonés; a 438 px, la de una ventana de 1.440 px, 150,
140, 99, 131, 158, 136, 135 y 154. El botón invisible que pliega la sección comparte
la línea de estos controles, que nunca se parte (`section-header-status`, `SectionHeader.tsx`),
así que donde la llenan mide 0 px y no ocupa fila; antes iba en la fila del título, que sí se
parte, y bajaba a una tercera fila y la onda quedaba 8 px más abajo a 1.280 px, y a 1.440 px en catalán, alemán y japonés. Por
debajo de 393 px, donde no cabe ni así, la línea se parte en dos en vez de salirse del panel: el
flujo y «Auto marcar» comparten fila, el selector cediendo, y «Cuadrar» pasa a la siguiente
(`FLOW_PAIR`, desde 245 a 299 px según el idioma); a 1.180 px el alemán usaba tres. Más estrecho,
como en la ventana mínima de 1.080 px, son tres filas. A pantalla completa mide 218 px, donde caben
enteros todos los nombres de serie. Antes medía lo que el nombre, de 75 a 149 px, y cambiar de
flujo pasaba «Auto marcar» o «Cuadrar» a otra línea y bajaba la onda 40 px; y con un ancho fijo
pensado para 413 px, a 1.280 px «Cuadrar» bajaba a otra línea en todos los idiomas.
Este menú y todos los menús colocados de la app (`useCloseOnMove`, `components/menuPlacement.ts`)
se cierran al desplazar algo solo si su botón se movió en pantalla; un desplazamiento en otro
sitio, o el del navegador que mantiene la vista mientras algo carga encima, ya no los cierra.
Cambiar el tamaño de la ventana los sigue cerrando siempre.

**Dos condiciones más** (v1.26.0). «hasta la marca anterior», solo en reglas que cuentan hacia
atrás desde el punto, deja que la cuenta atrás cruce los estribillos que no tienen marca y la
para en la marca anterior (`misfit`, `shared/cueRules.ts:153`). «si no viene otro cue en los
siguientes» N compases (8 por defecto, `ROOM_GAP`, `shared/cueFlows.ts:77`) deja fuera la cue
cuando otra cae dentro de esos compases por delante (`allowed`, `shared/cueRules.ts:203`). Cada
regla solo ofrece las condiciones que le aplican (`conditionsFor`, `CueRuleRow.tsx:59`), y
debajo dice qué hace la elegida (`settings.cueFlows.whenHint`).

**Condiciones de cada cuadro de color** (v1.41.0). Además de la condición de la regla, cada
cuadro de color lleva sus propias condiciones, en el menú que abre el cuadro, bajo la paleta de
16 colores en dos filas (`CueRuleRow.tsx:555-605`). Se marcan como casillas y se pueden
combinar; la cue solo sale si cumple todas. Son «si cabe», «sin cue antes» y «sin cue después»
(su frase entera, «sin otro cue en los compases anteriores» o «siguientes», va como nombre y en
el tooltip), cada una con sus compases elegidos en un menú (32 y 16 por defecto, `NEAR_DEFAULT`,
`CueRuleRow.tsx:56`; opciones `NEAR_BARS`, `shared/cueFlows.ts:76`), y «Solo en» con cinco
pastillas, intro, subida, bajada, estribillo y outro, rellenas cuando están puestas, donde
varias valen por cualquiera de ellas (`FLOW_SECTIONS`, `shared/cueFlows.ts:75`). Con «un color
por repetición» cada cuadro habla de su repetición; con «un color», y en una regla «en el mismo
golpe», el único cuadro vale para toda la regla. El cuadro con condiciones propias se dibuja en
contorno del color del cue (`data-own`, `CueRuleRow.tsx:531`) y la línea de ayuda las dice con
una frase por cuadro («El de 16, solo si cabe y en una bajada.»). «Otro cue» son los que han
puesto las reglas de más arriba, no las demás repeticiones de la misma regla ni las cues que ya
tenía la pista, y una cue justo a esa distancia no cuenta (`unmet`, `shared/cueRules.ts:173`). La
regla va primero y puede cortar la cuenta; una repetición que no cumple lo suyo se queda fuera y
la cuenta sigue. La vista previa la dibuja como fantasma con su motivo, entre ellos «Fuera de esa
sección» y «Otro cue demasiado cerca». Se guardan como una palabra por repetición en `whenEach`
(`formatRepeatWhen`, `shared/cueFlows.ts:276`): las que ya existían se escriben igual, las
combinaciones nuevas y las de una regla de un color (`all:`) hacen que una versión anterior de
Surco aparte la regla entera sin aplicarla ni perderla. Solo probado en tests, no a mano en la
app.

**El orden de las reglas es su prioridad** (v1.41.0). Con dos o más reglas, el número de
cada una es un asa («Arrastra para cambiar el orden»). Se arrastra para soltarla en el sitio de
otra, o con el foco en él Alt y flecha arriba o abajo la mueven, y el foco sigue a la regla
movida (`cue-rule-<n>-move`, `CueRuleRow.tsx:412-427`; `moveRule`, `settings/CuesTab.tsx:143`). Las
reglas que esta versión no entiende conservan su sitio. El arrastre con ratón está sin probar
en la app.

**La vista previa de Ajustes usa la pista seleccionada** (v1.26.0). Si la pista abierta está
analizada y tiene alguna marca, la vista previa se dibuja sobre ella, con su onda y su rejilla,
y el selector deja volver a «Pista de ejemplo»; si no tiene marca, busca los puntos de Auto
marcar (ver «Pistas sin marcas propias») y, si no hay ninguno, lo dice y usa la de ejemplo. Va
fijada arriba de la pestaña mientras se desplazan las reglas (`cue-flow-bench-pin`,
`settings/CuesTab.tsx:442`).

**Qué añade y qué quita** (v1.41.0). Sobre una pista real, la línea de estado dice cuántos hot
cues nuevos pone el flujo y cuántos de los que tiene la pista quitaría, «2 nuevos y 1 que se
quita» (`hotDiff`, `lib/cueExample.ts:138`; `CueFlowPreview.tsx:343-378`); si salen los mismos,
un punto verde junto al título lo dice («Los mismos hot cues que tiene ahora esta pista»,
`cue-preview-same`). En la onda, los nuevos van señalados («Nuevo con este flujo. La pista no
lo tiene») y los que se quitarían van en una fila propia bajo los cuadros, con su letra en el
nombre y el tooltip («La pista tiene el B y el flujo no lo pondría»). Pulsar el recuento (o
pasar el ratón por él) atenúa el resto de cues para ver solo las diferencias. Un conmutador de dos iconos, varita «Con el
flujo» y reloj «Ahora», solo aparece cuando hay diferencias, y «Ahora» dibuja los cues que la
pista tiene hoy y dice cuántos quitaría el flujo (`cue-preview-mode`, `CueFlowPreview.tsx:617-651`).
Cambiar de flujo o de pista vuelve a «Con el flujo». Las cues que el flujo deja fuera ya no van
en una lista bajo la onda, sino como fantasma en su sitio, con un tooltip que dice la regla y el
motivo (dentro de un estribillo, pasa de otra marca, antes del inicio, después del final, fuera
de esa sección u otro cue demasiado cerca; `rejectedCues`, `droppedLabel`,
`CueFlowPreview.tsx:567-578`). Probado en tests (`CueFlowPreview.test.tsx`).

**Cualquier pista de cualquier programa** (v1.41.0). El selector de pista ofrece todas las pistas
de la colección de un programa, tengan marcas o no, por orden alfabético, con el artista en gris
y un buscador que nombra el programa, esté abierta la playlist que esté abierta
(`collectionChoices`, `lib/cueExample.ts:108`; hasta 100 resultados, `MAX_CHOICES`). Cerrado,
el selector lleva una nota en el color de acento, el título de la pista elegida y, detrás y más
tenue, su artista (`cue-preview-track-artist`), que se recorta antes que el título. Sirve con
rekordbox, Traktor, Engine DJ, Serato y VirtualDJ, los que Surco encuentre en el equipo y no
estén apagados en Ajustes › General › Barra lateral, y en Windows solo los que se ofrecen allí
(`previewPrograms`, `settings/CuesTab.tsx:125-133`). Con dos o más, lo
primero del desplegable es una fila con un botón por programa (`cue-preview-program-<programa>`),
que se recorre con las flechas izquierda y derecha; empieza en el programa de la pista con la
que se abrió la vista previa, si no en el que está abierto en la ventana principal y si no en el
primero, y recuerda el elegido mientras la pestaña Cues sigue abierta. Cambiar de programa
cambia la lista y vacía la búsqueda, y la pista elegida sigue en la vista previa. Solo se lee la
colección del programa que se mira, la primera vez que se abre el desplegable o se elige ese
programa, y queda en la caché que comparte con el resto de la app; mientras se lee, bajo «Pista
de ejemplo» gira una fila de carga (`cue-preview-track-loading`). Sin ningún programa, con una
colección vacía o si la lectura falla, solo sale «Pista de ejemplo», sin buscador ni mensaje.

**Pistas sin marcas propias** (v1.41.0). Fuera de rekordbox no hay CALL, así que casi ninguna pista tiene
marcas. Al elegir una pista analizada sin ninguna, la vista previa busca los puntos que
encontraría «Auto marcar» en ella, con la misma detección y el mismo gusto aprendido que el
editor (`dropInputOf`, `dropsOnGrid` y `withoutCallInBar`, `lib/cueAutoMark.ts`), y cuelga el
flujo de ellos. En rekordbox lee la onda que guarda rekordbox; en los demás programas puede
tener que leer el audio. La búsqueda solo se lanza al elegir una pista sin marcas y se guarda
en caché; mientras dura se ve la onda de la pista con sus cues y la línea de estado dice
«Buscando los puntos de la pista…» (`cue-preview-finding`). Los puntos encontrados se dibujan
como un aro en vez del triángulo de un CALL (`data-auto`, `CueWave.tsx`), con el texto «Punto
que encuentra Auto marcar». La comparación con los hot cues de la pista, el conmutador «Con el
flujo» / «Ahora» y «Desde «título de la pista»» funcionan igual, y ese flujo se deduce contando desde los puntos
encontrados (`flowFromTrack`). Si no se encuentra ningún punto o la pista no se puede leer, la
vista previa lo dice y usa la pista de ejemplo. Una pista con marcas propias no lanza ninguna
búsqueda.

**La cuenta atrás y los estribillos** (v1.16.0). En una regla que cuenta hacia atrás «si
cabe», la cue que cae donde empieza una racha de estribillos se queda, porque es donde se
entra a mezclar, y la cuenta atrás termina ahí; entre dos estribillos seguidos no se pone
ninguna, porque la energía aún no ha bajado (`startsStrongRun`, `shared/cueRules.ts:154`).

**El inicio en el primer golpe que suena** (v1.53.0). Una rejilla puede empezar en el silencio de
antes de la música, y un cue ahí arranca el deck sobre nada. En rekordbox, que guarda dónde empieza
el sonido en el `.EXT` (`soundStartMs`, `main/anlz.ts:157`), el cue de inicio de un flujo va al
primer golpe que suena, el primero que el sonido alcanza a un cuarto de golpe (`firstBeatOf`,
`shared/cueRules.ts:137-142`), y una cuenta atrás que caería en ese silencio no se pone
(`cueRules.ts:266-268`). Al volver a marcar una pista, el cue de inicio que Surco dejó en el primer
golpe de la rejilla, en el silencio, se mueve con su memory cue al primer golpe que suena; uno que
el DJ movió o bloqueó, o un bucle, se queda (`5f44b8ce9`, `ef2177889`). Aprender un flujo toma ese
inicio antiguo por el mismo cue de inicio (`shared/learnFlow.ts:309-311`). En los demás programas
Surco no sabe dónde empieza el sonido y el inicio sigue en el primer golpe de la rejilla.

**Vista previa y clic.** Al pasar el ratón por la onda ampliada se ve lo que pondría el flujo en
ese punto, y un clic lo coloca ahí; lo que no cabe se dibuja en discontinuo en vez de callarlo
(`editor.cues.trimmed*`, `tooMany`). Desde v1.20.0 la vista previa solo existe mientras el
cursor está sobre la onda ampliada: en reposo las dos ondas enseñan solo los cues de verdad
(`CuesSection.tsx`, `hoverGhost`). La onda general, mientras tanto, solo añade lo que cae fuera
de la ventana ampliada y una línea donde está el cursor (`stripGhost`). Las hot cues de la
vista previa se dibujan en contorno del color del cue, nunca rellenas (`CueWave.tsx`,
`CueWaveDetail.tsx`). Intro y M colocan el flujo en el cabezal sin vista previa; se deshace con
⌘Z. Hay también un modo Manual sin flujo.

**Auto marcar** (nuevo en v1.10.0). Propone dónde rompe la pista a partir del análisis de
rekordbox y la rejilla, y dibuja
lo que pondría el flujo. Desde el 17/12 pulsarlo coloca en el borrador todo lo que encuentra,
seguro y dudoso, por el mismo camino que «Aceptar», y un solo ⌘Z lo deshace con la rejilla; solo
esperan respuesta las propuestas que llegan solas, al abrir una pista sin cues o dejadas por el
lote, y las que «Aceptar» no puede colocar (`pressFound`, `CuesSection.tsx`). Las propuestas viven en la misma caja que el botón «Auto marcar», igual
plegado y a pantalla completa: el destello con la cifra, «Aceptar» (✓ relleno, primero y el más
grande, porque se deshace con ⌘Z) y «Quitar propuestas» (✕ tenue y menor, porque no se deshace;
quitar de una en una es el ✕ grande de cada etiqueta en la onda), con cuántas son
seguras y cuántas dudosas en el tooltip de la cifra (`cues-auto-review`, `cues-auto-box`,
`CuesSection.tsx`). La caja mide desde el primer momento lo que su estado más ancho, la palabra o
las propuestas, así que ni llegar ni aceptarlas ni quitarlas mueve «Cuadrar» ni la onda; sin propuestas, el botón llena la caja (`AUTO_BOX`, `flowPickerRoom.ts`); antes,
plegado, tenían una barra propia encima de las ondas que bajaba la onda 36 px. Mientras lee la
pista el botón conserva su palabra y su peso, sin atenuarse, y el destello late. Se aceptan con Intro,
todas o de una en una. Desde v1.44.0 aceptar solo coloca los cues propuestos y no guarda
nada; se guardan con el botón de guardar, como cualquier cue. Una propuesta se quita sola con el
✕ de su etiqueta en la onda ampliada o con el ✕ que sale al pasar el ratón por su línea en la
onda general (`onDropProposal`, `CueWave.tsx`). Con varias filas seleccionadas de una playlist,
«Marcar N pistas», en el bloque «Marcas», las calcula todas (`autoMarkTracks`,
`lib/cueAutoMark.ts`) y sus filas suman la selección. «Aceptar N cues» las guarda directamente en
el programa, con «✓ N cues guardados en M pistas» y un «Deshacer» que devuelve las propuestas
(`lib/acceptedMarks.ts`); si solo algunas son seguras, su flecha ofrece aceptar esas. Desde v1.41.0 cada línea del recuento del lote se pulsa y deja en la lista
solo las pistas que cuenta (ver «Menú de filtros» en §12). El motor abierto necesita las frases
del análisis de rekordbox: fuera de rekordbox la pista le llega sin frases (`phrases: []`,
`seratoCueSource.ts:60`, `virtualdjCueSource.ts:67`, `:125`) y no propone nada. Desde v1.55.0 el
motor de la build oficial predice las frases de una pista que llega sin ellas, así que también
propone en Traktor, Engine DJ, Serato y VirtualDJ; su acierto ahí está medido solo en el banco
privado. Desde v1.26.0 dos
propuestas muy próximas se reducen a la más fuerte, y un mismo build-up recibe la cuenta atrás
entera en vez de dos cortadas. La build oficial lleva el motor de auto cue propio de Surco; el
código abierto trae uno más sencillo.

**Lo que se quita con su ✕ no vuelve** (v1.55.0). Una propuesta quitada de una en una con el ✕ de
su etiqueta no se vuelve a proponer en esa pista, ni al abrirla, ni al pulsar «Auto marcar», ni en
el lote, ni en «Marcar las pistas nuevas con mi flujo»; una pista cuyas propuestas se quitaron todas
así sale de todas las filas del lote (`refuseProposal`, `lib/proposalRefusals.ts:28`;
`removeProposal`, `CuesSection.tsx:1775-1780`; `withoutRefused`, `:1442`; `370e7af0e`,
`182a7578c`). «Quitar propuestas», que las quita todas de golpe, no lo apunta. Cuenta como la misma
la propuesta que cae a menos de 4 golpes de la quitada sobre la rejilla del programa, así que un
análisis nuevo que la mueva un golpe o dos no la trae de vuelta (`REFUSAL_BEATS`, `withoutRefused`,
`shared/proposalRefusals.ts:25`, `:56-64`). La pista se reconoce por un hash de su id en el programa
y su duración al segundo, con ±1 s de margen porque rekordbox da a veces la parte analizada y a
veces la pista entera; el fichero no guarda ninguna ruta (`refusalTrackOf`, `sameRefusalTrack`,
`:13-37`). Se guarda en `cue-refusals.json`, en la carpeta de datos de este equipo y no en la de
ajustes sincronizados, porque el id es de esta biblioteca, con un máximo de 2.000 (`MAX_REFUSALS`,
`createCueRefusals`, `main/cueRefusals.ts:5`, `:31-50`; `main/index.ts:1336`). Se olvida cuando el
DJ guarda un drop en ese compás (`forgetCoveredRefusals`, `lib/proposalRefusals.ts:52-85`). **Una
pista guardada sin ningún drop** (ningún CALL fuera de una hot cue, aunque tenga hot cues) borra lo
que el gusto aprendido había sacado de ella, sin contar como lección; si Surco nunca leyó su
duración, la lección se queda (`recordCueEdits`, `lib/cueTasteEdits.ts:35-61`; `forget`,
`main/cueTaste.ts:268`; `e2e837a30`, `99267a143`). Un lote que deja propuestas sin responder no
enseña nada (`e10cd8672`, `caa3158c9`). Ajustes › Cues dice, cuando el gusto ajustado propone algo
menos pero acierta más, «Ajustado a ti. Acierta N de cada 10 que propone»
(`settings.cueProfile.autoTunedRight`, `CueProfileCard.tsx:237-242`).

**Propuestas al abrir una pista sin cues** (v1.47.0). Al abrir a pantalla completa una pista sin
ningún cue, ni en el borrador ni en el programa, Auto marcar trae sus propuestas sin pulsar nada,
salvo con el flujo Manual (`CuesSection.tsx:1078-1102`). Se decide una vez por apertura; en
rekordbox sale al momento y en los programas cuyo audio hay que leer espera 400 ms y no sigue si el
DJ ya tocó algo (`AUTO_MARK_SETTLE_MS`). Si no encuentra nada no dice nada. En el editor plegado no
lo hace. Se apaga en Ajustes › Cues con «Sugerir marcas al abrir una pista sin cues»
(`cueAutoMarkOnOpen`, encendido por defecto, `main/settings.ts:113`; `CuesTab.tsx:626-633`). Una
pista cuyas propuestas se aceptaron, se quitaron (todas o la última con su ✕) o cuyos cues se
guardaron, en el editor o en el lote, no las vuelve a recibir sola; «Auto marcar» a mano sigue
funcionando (`answeredAutoMarks`, `keepAutoMarkAnswered`, `lib/cueSession.ts:35`, `:279`). Ese
registro vive en la memoria de la ventana: al reiniciar Surco se olvida. Mientras siguen como
llegaron, estas propuestas no cuentan en los filtros de Auto marcar ni en el lote
(`cameOnTheirOwn`, `CuesSection.tsx:968-987`); al quitar una o mover la rejilla bajo ellas pasan a
contar como las pedidas.

**«Cuadrar también la rejilla»** (v1.47.0, antes «Ajustar también la rejilla»). Cuando la rejilla no va con los golpes según el
criterio de «Rejilla mal», la caja de las propuestas lleva este botón, tras Aceptar, pulsado de entrada
(`cues-auto-grid`, `CuesSection.tsx:1953-1977`, `gridOffered`, `:1103-1104`). Pulsado, Aceptar
ajusta antes la rejilla como «Auto» y lleva las propuestas a la rejilla ajustada
(`:1115-1145`). Mover la rejilla a mano lo suelta, para que Aceptar no ajuste encima de lo que hizo
el DJ (`:749-752`, `:780`, `:859-862`).

**Seguras y dudosas** (nuevo en v1.15.0). Cada propuesta es segura o dudosa según lo
seguro que esté el detector: las seguras se dibujan con
línea continua y las dudosas discontinuas. En la onda ampliada la etiqueta de cada una lleva
primero el ✕ para quitarla, el más grande (20 px con 28 px de zona, que no sube hasta la franja
de los cues del DJ), luego la hora, sola en una segura y entre «¿?» en una dudosa, y el ✓ para
aceptarla; el lector de pantalla sigue oyendo «Rompe aquí 2:08» o «¿Rompe aquí? 3:12»
(`cue-proposal-*`, `CueWaveDetail.tsx`). Lo que el flujo pondría se dibuja en contorno, como un
pad vacío, CALL incluidos, y los cues del DJ rellenos (`GhostCall.tsx`). Cada propuesta dice
cuántos compases con poco grave había antes o que no hubo parón de grave; es lo que se oyó, no
la razón de la seguridad. Solo lo dice si el motor lo midió: el motor abierto (`basic.ts`) lee
las frases de rekordbox sin escuchar el grave, deja `quietBars` fuera y sus propuestas no llevan
línea. A pantalla completa va siempre en la etiqueta, tras la hora, como antes;
plegado, la onda es baja y cuelga bajo la etiqueta a la que apunta el ratón o llega el teclado,
encima de la onda sin mover nada. Con varias pistas, la flecha de «Aceptar N cues» ofrece
«Solo los N seguros», que acepta solo esos y deja las dudosas propuestas (`acceptAutoMarks`, `lib/cueAutoMark.ts:111`).

**Tu forma de marcar** (nuevo en v1.15.0). En Ajustes → Cues, una tarjeta
(`CueProfileCard.tsx`) lee la colección de rekordbox en solo
lectura, las pistas con CALL (`readCollectionMarks`, `main/rekordboxLearnFlow.ts:35`), y junta
lo que el DJ ha guardado en el editor de cues de Surco. Con eso:
- ajusta Auto marcar a ese DJ, y **solo se queda con el ajuste si encuentra mejor sus marcas
  en las pistas que aparta para comprobarlo**; hacen falta pistas marcadas suficientes;
- enseña cuántos de cada 10 sitios donde marca encuentra Auto en esas pistas apartadas, la
  cuenta atrás aprendida, cuántas veces lleva su CALL debajo y si suele poner cue de inicio.
  Desde v1.26.0 el flujo aprendido se ofrece en el + de la lista de flujos («Desde cómo
  marcas»), la tarjeta resume en una línea de cuántas pistas aprendió y de dónde (rekordbox,
  guardadas en Surco) y el detalle se abre con «Lo que aprendió Surco»
  (`cue-profile-details`, `CueProfileCard.tsx:230`). Antes y después de aprender va al
  final de la pestaña, tras «Aplicar los flujos también en» y «Editor manual», siempre a la vista.
Traktor y Engine DJ no tienen CALL, así que de ellos solo aprende lo que el DJ guarda en
Surco. «Aprender mientras corriges» (activado por defecto) suma cada pista guardada
(`recordCueEdits`, `lib/cueTasteEdits.ts`). Desde v1.30.0 no hay botón de aprender: aprende
solo la primera vez, diez segundos después de abrir Surco, si hay pistas marcadas en rekordbox o
ediciones guardadas, y vuelve a aprender a las 10 pistas guardadas, a las 3 corregidas o cuando
otro Mac trae ediciones nuevas (`RELEARN_EVERY`, `RELEARN_AFTER_CORRECTIONS`, `refresh`,
`main/cueTaste.ts`). Cada pista guardada anota si el DJ aceptó la propuesta de Auto, la corrigió
o la puso a mano, y las corregidas pesan más al ajustar (`cueOutcomeOf`,
`lib/cueTasteEdits.ts`). Se guardan las últimas 300 con tres decimales (`MAX_EDITS`). El detalle
«Lo que aprendió Surco» cuenta cuántas pistas guardadas se corrigieron y el editor avisa cuándo
Auto va a aprender de un cambio. Con la carpeta de ajustes sincronizada, cada Mac escribe sus
ediciones allí un minuto después de la última (`SHARE_AFTER_MS`, `cueTasteShared.ts`) y aprende
también de las de los demás. Sin carpeta sincronizada, todo se queda en el Mac del usuario.

**En todos los programas** (nuevo en v1.13.0). Al guardar, los puntos marcados con un flujo
llegan también a la misma pista en rekordbox, Traktor y Engine DJ, y desde v1.23.0 en Serato. Surco busca el mismo
fichero en cada colección (`libraryTracksOf`, `libraryFileUse.ts:180`) y vuelve a ejecutar el
flujo allí, con la rejilla y las cues de ese programa (`twinPlans`, `lib/cueTwins.ts:135`). No
se copian los cues resultantes, así que cada programa puede quedarse con algo distinto. Por
ejemplo, si en rekordbox las hot cues no caben, allí solo queda el CALL, mientras que en un
Engine DJ vacío sí entran. Antes de guardar, el editor dice qué recibirá cada programa
(`TwinRows`, `CuesSection.tsx:459`), y el lote de varias pistas cuenta cuántas van a cada uno.
Solo viajan los puntos de un flujo marcados desde el último guardado, cada uno con el flujo
que lo colocó, aunque el DJ cambie de flujo entre un punto y otro (`carriedBreaks`,
`lib/cueTwins.ts:71`). En los otros programas el flujo solo añade: las cues que ya estaban
allí no se mueven, ni cambian de letra o color, y lo nuevo ocupa las letras libres
(`onlyAdded`, `lib/cueTwins.ts:106`, v1.14.0). Las cues puestas a mano se quedan donde se
ponen, y quitar un punto no se propaga. Una pista con cambios sin guardar en el otro programa no se toca, salvo que se
pida con «Ponerlo también ahí y perder esos cambios». Si la colección no tiene la pista, o la
tiene dos veces, se omite sin decir nada. Se elige a qué programas llega en Ajustes → Cues
(`cueFlowToRekordbox`, `cueFlowToTraktor`, `cueFlowToEngine`, `cueFlowToSerato`, encendidos,
`settings.ts:90-93`).
Desde v1.41.0 cada programa ocupa una fila de «Aplicar los flujos también en» (`cue-flow-targets`,
`settings/CuesTab.tsx:517`), con lo
que recibe a la derecha (en rekordbox hot cues y CALL, en los demás solo hot cues, en Traktor en
azul) o, si no está en este equipo, que no se ha encontrado. Lo que hay que saber de Traktor,
Serato y VirtualDJ al guardar va tras el icono de información de su fila.
El punto se ajusta al golpe más cercano del otro programa, nunca a su compás
(`contextOf`, `lib/cueTwins.ts`). Medido sobre 19 pistas que una colección real tiene en
rekordbox y en Engine DJ (AIFF): las rejillas coinciden a menos de 13 ms en 16 de ellas y a
26 ms en otra, pero en 2 Engine llama golpe 4 al golpe 1 de rekordbox, y en 1 su rejilla se
separa hasta 230 ms a lo largo de la pista. Ajustar al compás movía esas cues un golpe.
Probado con copias de esa colección: las cues de Engine caen a 16, 32 y 48 compases exactos
del punto y a 1 ms del golpe de rekordbox, también en una pista con el compás desplazado.
Con Traktor y con MP3 no se ha medido; un desfase de MP3 de decenas de ms lo absorbe el
ajuste al golpe, que solo fallaría pasado medio golpe (unos 230 ms a 128 BPM).

**Letras en orden de la pista** (`cueLettersByTime`, encendido por defecto,
`settings.ts:85`). Al poner o quitar cues las letras se reasignan por tiempo, así que la A
es siempre la primera (`lib/cueDraft.ts:416-420`). Se apaga en Ajustes → Cues para quien usa
cada letra como un pad fijo.

**Completar al cerrar rekordbox** (`completeCuesOnClose`, apagado, `settings.ts:80`). Al
cerrar rekordbox aplica el flujo activo a las pistas analizadas que tienen CALL y ninguna hot
cue, también las que no se han abierto en Surco (`rekordboxCompleteOnClose.ts:15-62`). Antes
de encenderlo dice cuántas pistas completará.

**Marcar las pistas nuevas con mi flujo** (nuevo en v1.48.0; `cueAutoMarkNew`, apagado de serie,
`main/settings.ts:115`; `settings.cueFlows.autoMarkNew`, `settings/CuesTab.tsx:637-656`). Con el
ajuste encendido, cada pista que una conversión da de alta en un programa de DJ queda apuntada en
disco (`auto-mark-pending.json`, `main/index.ts:663-697`; `afterFlush`, `autoMarkWiring.ts:37-53`).
Cuando el programa puede recibir cues, Surco le aplica el flujo activo con los mismos pasos que
Aceptar todas las propuestas de Auto marcar, deja los cues en la cola del programa y, una vez
escritos, lista la pista en «Para revisar» de ese programa (`autoMarkNew`,
`shared/autoMarkNew.ts:28-59`; `markOne`, `main/autoMarkNew.ts:78-135`; `settleMarks`,
`main/autoMarkNew.ts:211-231`). Usa la rejilla del programa si la pista está analizada y si no
la de Surco, con los cues ajustados al golpe en vez de al compás porque ahí el compás solo se
adivina por el bajo (`readingOf`, `main/autoMarkNew.ts:48-76`). El análisis va con prioridad
baja, detrás del editor. No toca una pista que ya tiene cues del DJ, sin contar el CALL que
rekordbox pone al analizar ni los bucles, fundidos y marcas de carga de Traktor (`hasDjCues`,
`shared/djCues.ts`). Espera, sin perder la pista, mientras la biblioteca del programa no se puede
leer, mientras la tiene dos veces, mientras su archivo no está accesible (un disco
desconectado), mientras el DJ la tiene abierta con cambios sin guardar o con cues en la cola, y
si al escribir sus cues habían cambiado; antes de encolar vuelve a comprobar que nada cambió
durante el análisis (`markPending`, `main/autoMarkNew.ts:158-209`). Deshacer, guardar encima o
descartar la cola la olvida sin volver a marcarla (`forgetLost`, `:137-149`; `discarded`,
`autoMarkWiring.ts:64-74`). Con el flujo manual activo la casilla está apagada, y apagarla
olvida las pistas que esperaban (`main/settings.ts:815`).

### Exportar a un USB

Nuevo en v1.9.0. Exporta playlists y carpetas de rekordbox a un USB que los reproductores leen
y que rekordbox puede seguir sincronizando. Se abre desde el menú de una playlist o carpeta
en la barra lateral, desde ⌘K y desde el aviso que sale al conectar un USB (`App.tsx:712-756`).

**Qué escribe.** Lo hace baken, una herramienta externa compilada con los parches de Surco
(`bakenRun.ts`, `electron-builder.yml:34-43`): `export.pdb`, la base OneLibrary
(`exportLibrary.db`), los análisis de rekordbox (onda, rejilla, cues) y el audio. Además
escribe la identidad de la colección y `playlists3.sync`/`playlists3Plus.sync`, que es lo que
deja a rekordbox reconocer y seguir sincronizando las playlists del USB
(`rekordboxStickSync.ts:1-4`). Copia los ajustes de reproductor del usuario (My Settings). La
música que ya está en el USB se aprovecha. Medido contra un export de rekordbox 7.2.19, pistas,
playlists y metadatos coinciden fila a fila y ondas y rejilla son idénticas byte a byte
(`docs/export-usb-medidas.md` §1).

**Salvaguardas.** Exige rekordbox cerrado y se ofrece a cerrarlo (`usbExport.ts:520-522`).
Un ensayo previo calcula el espacio y rechaza si no cabe. Si el USB cambia durante el ensayo,
no se escribe. Avisa antes de exportar de lo que los reproductores no leen, como exFAT (el CDJ-2000
no lo lee), NTFS, GPT (ni CDJ-2000 ni NXS2) y una carpeta que no es la raíz del USB, y de las
pistas cuyo volumen de origen no está montado (`usbExport.ts:280-300`). Desde v1.46.0 ya no avisa
de las pistas FLAC o hi-res que un CDJ-2000 quizá no lea: van tal cual (`85e3f3340`).

**Lo que Surco tenía en cola entra en el USB** (v1.46.0). Antes de leer la colección, la
exportación escribe lo que Surco retenía para ese programa mientras estaba abierto, por ejemplo
el repunte de un FLAC convertido a MP3 con sus cues. Si no se puede escribir, no exporta nada y
lo dice: en rekordbox y Engine DJ «no se pudieron guardar», y desde Traktor, Serato o VirtualDJ
pide cerrar el programa y exportar otra vez (`usbExport.ts:563-564`, `engineUsbExport.ts:640-641`,
`usbExportIpc.ts:182`, `:252`, `:328`; claves `usbExport.errors.rekordbox-pending`, `engine-pending` y `usbExport.errorsFrom.*.rekordbox-pending`; escenario
`scenarios/flacToMp3Usb.test.tsx`). Antes el USB podía llevarse el FLAC con los cues viejos, o
nada si el MP3 ya lo había sustituido.

**Plataformas.** macOS y Windows. En Linux no se ofrece (`usbExportIpc.ts:46-52`).

**Para Engine DJ** (nuevo en v1.11.0). Desde el árbol de Engine DJ, «Exportar a USB» escribe
en el USB una biblioteca de Engine (`Engine Library`) con la música copiada al lado
(`createEngineUsbExporter`, `engineUsbExport.ts:378`). Si el USB ya tiene una biblioteca que
escribió Surco, aprovecha sus copias y sustituye las playlists del mismo nombre. Si la
biblioteca la hizo otro programa, o es de otra versión de Engine, no toca nada
(`engineUsbExport.ts:201-210`). Exige Engine DJ cerrado y nunca va a la vez que un export de
rekordbox. Sin las opciones propias de rekordbox (My Settings, sincronización).

**USB de Pioneer desde Serato y Traktor** (v1.24.0). «Exportar a USB» en el árbol de Serato
(crates y subcrates) y de Traktor (playlists y carpetas) escribe el mismo USB de Pioneer, sin
pasar por rekordbox (`readSeratoExportSelection`, `usbExportSerato.ts:81`;
`readTraktorExportSelection`, `usbExportTraktor.ts:90`). Lleva título, artista, álbum, género,
tonalidad y BPM, los cues, los bucles y la rejilla pasados al reloj de rekordbox, y de Traktor
además la valoración. La onda la calcula baken del audio. Sin identidad de rekordbox, sin
ficheros de sincronización y sin My Settings, así que el reproductor conserva sus ajustes
(`bakenRun.ts:134`). Una pista cuyo desfase no se conoce, por ejemplo un M4A desde Traktor, va
sin cues ni rejilla y el plan lo avisa (`usbExport.warnings.cuesLeftOut`). Si el USB lo exportó
Surco desde otra pestaña, el plan lo dice antes de rehacerlo. Probado el 4 de noviembre de 2026
contra una imagen FAT32 (cues y rejilla en su sitio en los cinco formatos), **no en un CDJ ni
abierto en rekordbox**.

### Tu propia copia de rekordbox

Cada escritura en la colección deja las copias `.surco-session` y `.surco-backup` en la
carpeta de copias de Surco (`backups/` dentro de sus datos, `libraryBackups.ts`), no junto a
`master.db`. Lo mismo vale para Engine DJ y Traktor. Desde v1.18.0 la pantalla **Copias** del
rail (`CopiesScreen.tsx`) enseña por programa su estado, la última copia y las guardadas: las
5 últimas copias fechadas de cada colección (`HISTORY_KEEP`, `libraryHistory.ts:9`), con el
motivo de cada una («Antes de convertir», «Antes de guardar cues»…) y **Restaurar esta**.
Restaurar guarda antes una copia de cómo está ahora y avisa de los cambios en cola que se
descartarían. En la misma pantalla, «Archivos de música» lista Copias de seguridad. El changelog de v1.9.0 aconseja además hacer la propia copia de la biblioteca
desde rekordbox antes de que Surco escriba. Ese consejo no aparece dentro de la app.

### Sustituir la copia de la biblioteca

Cuando la pista cargada ya está en la biblioteca, el botón actúa sobre esa copia en vez de
añadir una segunda: desde v1.45.0 la **actualiza** o la **sustituye** (`exportLabel.ts:61-67`,
`useLibraryVerdict.ts`; ver «Actualizar o sustituir la copia» abajo). Antes de sustituir, la sección «En tu biblioteca»
del editor compara las dos copias y dice cuál es mejor (`compareCopies`, `lib/bestCopy.ts:190`; ver
«En tu biblioteca» más abajo; hasta v1.42.0 lo hacía «Calidad de audio»); la fila de la copia abre una
tarjeta con la frase que lo justifica y una tabla con corte, volumen, dinámica y muestras en el
techo. Si el veredicto lo decidió un limitador, la tarjeta dibuja las ondas de las dos copias
(`LimiterGlimpse.tsx`); si lo decidió el espectro (corte, fuente con pérdidas, agudos
reprocesados o upsampleo), desde v1.20.0 dibuja los dos espectros apilados a la misma escala,
cada uno con su corte y con la banda que le falta a la peor copia teñida
(`SpectrumGlimpse.tsx`). En Apple Music, por
debajo, es añadir y luego borrar — Music deja leer la ubicación de una pista, nunca
escribirla — pero en un solo paso (`processTrack.ts:321`).

**Actualizar o sustituir la copia** (v1.45.0). Con una sola pista y una copia de la misma
grabación en Apple Music o en un programa de DJ (la que elige `pickLibraryCopy`,
`lib/libraryCopy.ts`; Apple Music primero), el menú del botón de convertir empieza por esa
copia, con su programa y su formato de cabecera, y dos opciones: «Actualizar» («Mantiene su audio»)
y «Sustituir» («Con este archivo»); sobre otra versión las precede una tercera, «Convertir»
(`FormatDestinationMenu.tsx`). Con varias pistas no hay
copia que elegir (`pickedCopyOf`, `:426`).
- **Elegir en el menú no ejecuta nada**, solo cambia lo que hace el botón, que pasa a decir
  «Actualizar» o «Sustituir»; desde v1.46.0, si la copia de la biblioteca es mejor, «Sustituir»
  sigue diciendo una palabra y lleva el tono de aviso y un punto, y su nombre accesible dice por qué
  (`exportLabel.ts:52-57`, `ExportButton.tsx:266-267`, `:492`); hasta v1.45.x decía «Sustituir igualmente»
  (`pickLibraryAction`, `ExportButton.tsx`; `pickLibraryCopyAction`, `Editor.tsx`).
  La elección se guarda en los ajustes y vale para las pistas siguientes; de fábrica es
  «Actualizar» (`libraryCopyAction`, `main/settings.ts:106`, `:420-421`). No se guarda si se elige
  sobre otra versión, sobre una copia peor que el archivo abierto o mientras la copia aún se
  compara: ahí vale solo para esa pista y esa copia, y manda en ella sobre la elección guardada
  durante la sesión. Se guarda por el id de la pista, así que el mismo archivo arrastrado otra vez
  empieza de cero (`TrackPick`, `trackPickKey`, `lib/libraryCopy.ts`; `libraryCopyPicks`,
  `App.tsx`, porque el editor se remonta al cambiar de pista). Una vez convertida la pista al lado
  de otra versión, el menú deja de ofrecer las tres filas, como con cualquier copia.
- **Actualizar** reescribe las etiquetas y la carátula de la copia en su ruta exacta, sin tocar su
  audio ni el archivo abierto (`updateLibraryCopy`, `useTrackProcessing.ts:691-740`;
  `tagsInPlace`). La copia conserva su formato, y ni el volumen, ni los clics, ni el recorte, ni los
  ajustes de calidad la alcanzan (`processTrack.ts:545-556`; `qualityPins`, `ffmpeg.ts:2383-2387`).
  Si aun así la escritura fuera a cambiar su audio, se niega y la copia se queda como estaba
  (`libraryCopyAudioWouldChange`). No deja otra copia al lado ni da de alta la pista en Engine DJ
  (`processTrack.ts:562-568`). Una copia de Apple Music se actualiza en su entrada de Music.
- **Sustituir** es lo que se describe en el resto de esta sección: el archivo abierto ocupa el
  sitio de la copia. No es el «Sustituir en la biblioteca» del menú de una pista de biblioteca (§1,
  «Dos botones»), que cambia de formato el fichero que el programa ya usa. Mientras el cuerpo del
  editor actúa sobre una copia, ese menú esconde sus destinos. «Sustituir» avisa de que Serato perderá las estrellas, y también una conversión que mueve
  un fichero que Serato tiene, con «Actualizar» encendido (`useSeratoLosesStars.ts`).
- **Cuando solo cabe una.** Una copia en un formato que Surco no escribe solo se puede sustituir, con
  «Actualizar» apagado. Una copia que es el mismo master con más silencio cuya música empieza más
  de 5 s antes o después solo se puede actualizar, porque Sustituir no encontraría el desfase de sus
  cues (`replaceReaches`, `lib/libraryCopy.ts`; `libraryCopyOfferOf`;
  `REPLACE_REACH_SECONDS`, `shared/replaceShift.ts:7`). Mientras la copia se sigue comparando, el
  botón espera atenuado y enseña un indicador giratorio en vez del verbo (v1.49.0), porque
  el veredicto puede cambiar la acción: un «Actualizar» atenuado se encendía como «Sustituir» bajo
  el puntero. Su nombre accesible y su tooltip dicen «Comparando» (`comparing`, `ExportButton.tsx`). En esa
  espera la mitad de formato enseña el formato elegido, no el de la copia; el menú no marca
  ninguna fila salvo la que el DJ haya elegido para esa pista; no hay aviso de copia mejor; y la
  paleta y el menú de fila nombran la acción «Comparando». Elegir la única acción que una copia
  permite no cambia la elección guardada (`remembersPick`, `lib/libraryCopy.ts`).
- **Convertir también sobre la misma grabación** (v1.51.0). El menú enseña «Convertir» («Como pista
  nueva») delante de «Actualizar» y «Sustituir» con cualquier copia, no solo con otra versión. Así el DJ
  que guarda esa copia como está puede tener además este archivo en otro formato al lado; la elección
  vale solo para esa pista y esa copia (`TrackPick`, `libraryCopyOfferOf`, `lib/libraryCopy.ts`; fila
  `library-copy-convert`, `FormatDestinationMenu.tsx`).
- **Otra versión.** Si la única copia es otra versión, el botón convierte al lado como siempre y
  el menú enseña tres filas sobre ella: «Convertir» («Como pista nueva»), marcada mientras sea lo
  que hace el botón, «Actualizar» y «Sustituir». Decidir si es la misma pista es cosa del DJ; lo
  que se elija vale solo para esa pista y esa copia, y volver a elegir «Convertir» lo deshace
  (`otherVersionOf`, `libraryCopyActionOf`, `withTrackPick`, `lib/libraryCopy.ts`;
  `libraryCopyPicks`, `App.tsx`; fila `library-copy-convert`, `FormatDestinationMenu.tsx`). Hasta v1.48.0 las dos
  filas salían sin marcar bajo un botón que decía «Convertir», y se leía como un fallo. No se actualiza
  sola porque escribiría las etiquetas de este archivo sobre otro edit y no dejaría añadirlo como
  pista propia (`libraryCopyActionOf`, `lib/libraryCopy.ts:473-488`).
- **Archivo mejor que la copia.** Si la copia es la misma grabación y la comparación mide mejor el
  archivo abierto, el botón dice «Sustituir» aunque la elección guardada sea «Actualizar» (v1.49.0). Solo cuenta
  una victoria medida del archivo (`fileBetter: verdict === 'here'`, `lib/libraryCopy.ts:224`), y un
  empate, «Son el mismo» o una copia aún comparándose no lo cambian, y una copia que Sustituir no
  alcanza (la de más de 5 s de desfase de arriba) sigue en «Actualizar»
  (`libraryCopyActionOf`, `:484-486`). Elegir «Actualizar» en el menú vale solo para esa pista y esa copia, se recuerda al
  volver a la pista y no cambia la elección guardada; también vale si se eligió mientras la copia
  aún se comparaba, salvo que resulte ser otra versión, que vuelve a «Convertir» (`fileBetter`, `libraryCopyActionOf`, `lib/libraryCopy.ts`).

**El orden es lo que no se puede equivocar:** la ruta vieja se lee **antes** de tocar
Apple Music, o el repunte apuntaría al fichero del que se quería salir; y en Music se
**añade antes de borrar**, para que el peor caso sean dos copias visibles y no una pista
fuera de la biblioteca.

**La entrada nueva hereda lo que el DJ construyó sobre la vieja** (`applemusic.ts`,
`buildCarryOverScript`). Antes de borrar, Surco copia de la entrada vieja las reproducciones,
la fecha de la última escucha, la valoración (solo si la puso el usuario, no la calculada del
álbum) y el favorito, y mete la entrada nueva en cada lista normal donde estaba la vieja. Las
listas inteligentes no se tocan, porque Music responde -54 y se rellenan solas con sus
reglas; tampoco la biblioteca, las carpetas ni las listas de Music. La pista entra **al final
de cada lista**, no en la posición que tenía, porque Music no deja insertar en un punto
concreto. Si cualquier paso falla, la entrada vieja no se borra y se avisa
(`editor.removeOldCopyCarry`). Quedan las dos copias en Music y no se pierde nada.

**Con «Solo Apple Music» se comprueba la entrada nueva antes que nada.** El orden es añadir,
comprobar que la nueva apunta a la carpeta multimedia de Music y no al temporal, copiar listas
y reproducciones, y solo entonces borrar la vieja. Si Music dejó la nueva sobre el temporal, se
deshace solo la nueva y la vieja queda intacta (`errors.appleMusicNoMediaCopyKept`). Antes la
comprobación iba después del borrado y la pista desaparecía de Music.

**Una pista abierta desde Apple Music y convertida a otro formato se sustituye igual**
(`processTrack.ts`, `formatMatchesInput`). Antes solo se reetiquetaba la entrada vieja, el
fichero nuevo se borraba y Music seguía sonando el de siempre aunque la app dijera que estaba
añadido. Ahora, si la entrada de Music está en otro formato que la salida, se añade la nueva,
hereda listas y reproducciones, se borra la vieja y su fichero se ofrece a la papelera. Si el
formato es el mismo sigue siendo una simple actualización de etiquetas. Cuando la conversión es
de sin pérdida a sin pérdida con la misma frecuencia y profundidad las muestras no cambian, y
rekordbox conserva la rejilla, la onda y los cues que ya tenía analizados.

**Avisa de la pérdida de calidad, nunca bloquea** (`replaceWarning.ts`): sin pérdida que
pasa a con pérdida, corte de frecuencias peor entre dos con pérdida, o lossless falso. El
margen para llamar «peor» a un corte son 2100 Hz, la dispersión medida sobre 39
codificaciones LAME; por debajo, dos copias del mismo tema a 320 se acusarían entre sí.

**Un lote no puede mezclar** pistas que sustituyen con pistas que se añaden: se pide
separarlas (`replaceSelection.ts`).

**El fichero sustituido se ofrece a la papelera** al acabar, por pista o el lote entero
(`supersededFile.ts`, `selectionStatus.ts`). Se le pregunta al sistema de ficheros si
guarda papelera (`trashSupport.ts:7-16`): APFS, HFS y exFAT sí; un SMB no, y ahí el
fichero va a Copias de seguridad en vez de borrarse (actualizado para v1.7.0, antes el
aviso decía que podía ser definitivo). Es una lista blanca, así que un sistema de
ficheros imprevisto también va a Copias de seguridad. El aviso dice antes adónde irá cada
fichero (claves `confirm.cleanUpMessageBackups*` y `*Mixed*`). Con Copias de seguridad en
«Nunca», ese fichero se borra del todo y el aviso lo dice antes de confirmar (claves
`confirm.cleanUpMessagePermanent*` y `*MixedPermanent*`, desde v1.7.1).

**Un repunte rechazado no cancela la sustitución:** el fichero ya está en disco y la copia
de biblioteca sigue mereciendo actualizarse. El motivo viaja hacia arriba para contarlo.

### Revisar las pistas sustituidas

Nuevo en v1.43.0. Diseño en `docs/superpowers/specs/2026-11-22-revisar-sustituidas-design.md`.
Vale para una sustitución, es decir «Sustituir» sobre una pista que la biblioteca ya tiene
(`job.replacesPath`), y desde v1.45.0 también para una conversión que cae junto a una copia que
ya tenía un programa de DJ que Surco sigue (`reviewAgainst`, `shared/types.ts:914-916`). Esa copia
es el propio archivo convertido si el programa lo tiene o, si no, una entrada con su título y
artista, sea cual sea su duración (`formerCopyIn`, `useProgramCopies.ts:136-143`; `formerCopyOf`,
`useTrackProcessing.ts:267-281`). Una conversión que solo reescribe etiquetas en su
sitio, o que reescribe la propia copia, no entra; tampoco una conversión normal sin copia previa en
ningún programa: sus cues siguen moviéndose por el adelanto del códec y no hay lista de revisión.

**Una conversión normal se mide, pero no mueve cues** (v1.49.0; diseño en
`docs/superpowers/specs/2026-12-04-sin-mover-medir-design.md`). Hasta entonces toda conversión
junto a una copia entraba «sin mover» con un motivo que hablaba de una medida que no se había
hecho. Ahora, antes de colocar el fichero nuevo, Surco compara el temporal terminado con la copia
que tenían los programas, con la misma medida de dos ventanas que «Sustituir» y la misma
cancelación (`measureShiftFrom`, `reviewShiftOf`, `ffmpeg.ts:3389-3430`;
`replaceShiftMeasure.ts:78-84`). El resultado solo informa: ningún programa mueve un cue por él
(`ReplaceShift`, `shared/replaceShift.ts`).
- **Cuándo se mide.** Solo cuando la copia de referencia es el propio fichero que se convierte, es
  decir, cuando todos los programas que encontraron la pista tienen ese mismo fichero. Si alguno
  tiene otra copia, encontrada por título y artista, no se mide nada, porque una medida sobre el
  fichero convertido se leería como cierta para un programa que tiene otro, y la pista entra «sin
  mover» con «Surco no pudo comparar los dos ficheros» (`formerCopyOf`,
  `useTrackProcessing.ts:262-281`; `isSameFile`, `ffmpeg.ts:3421`; `recordReplacement`,
  `replacedStore.ts:248-252`). Una conversión en su sitio no se mide (no tiene entrada).
- **Copia de flujo.** Si el audio se copia sin recodificar y sin recorte, cuadra sin decodificar
  nada, así que «Actualizar» una biblioteca entera no se vuelve más lento (`ffmpeg.ts:3424`).
- **Recorte.** El recorte de inicio que la conversión ya aplicó a los cues se descuenta, para que
  solo quede el desfase que nadie ha corregido. Las ventanas se colocan donde el recorte dice que
  está la música y, si lo que queda no da para las dos a 90 s de cada extremo, van a un tercio y a
  dos tercios de lo conservado, así que no hace falta el mínimo de unos 190 s de «Sustituir»
  (`measureReplaceShift`, `ffmpeg.ts:4372-4395`). Nunca busca otro master, porque es el mismo audio.
- **Adelanto del códec.** Un MP3 de LAME o sin cabecera cuadra con su propia conversión sin
  pérdida: lo que rekordbox y Traktor dibujan por delante lo corrige la regla del códec sobre los
  cues, no es un desfase del audio (test `convertReplaceShift.test.ts:603`).
- **Qué dice.** Con 2 ms o menos de desfase, pastilla verde «cuadran» y, en el editor maximizado,
  «El fichero nuevo cuadra con el viejo.» (`{ lined: true }`). Con más, pastilla ámbar con los ms y
  «El audio nuevo empieza N ms antes.» o «… después.», seguido de «Escucha los cues.»
  (`{ offBy }`). Si no se pudo medir, «Surco no pudo comparar los dos ficheros.» o «El principio y
  el final se movieron distinto.», también con «Escucha los cues.» (`editor.cues.replaced.*`,
  `ReplacedPill.tsx`). Las entradas que ya estaban en la lista toman estos textos sin migrar nada.
- **Aunque cuadre, la pista sigue en «Para revisar»**: todo cambio de formato se revisa.
- Una medida que falla nunca hace fallar la conversión; una cancelación durante la medida cancela
  la conversión (tests `convertReplaceShift.test.ts:685`, `:707`).

**Traktor y Serato siguen al fichero nuevo.** Antes solo seguían rekordbox, Engine DJ y VirtualDJ:
la entrada de Traktor y la de Serato se quedaban en la ruta vieja y, al retirar el fichero viejo,
la pista salía perdida con sus cues.
- **Traktor** lleva su entrada de la colección al fichero nuevo con sus cues, con «Actualizar» o
  solo con «Actualizar y añadir» (`traktor`, `processTrack.ts:1233-1236`). El fichero viejo
  espera a Traktor hasta que la entrada se mueve.
- **Serato** lleva al fichero nuevo los cues y la rejilla, movidos lo que se movió el audio
  (`carrySeratoCues`, `ffmpeg.ts:2776-2793`), y reapunta la ruta en `database V2` y en cada
  crate, con «Actualizar» o «Actualizar y añadir» de Serato (`queueSeratoRun`,
  `libraryFlushes.ts:599-640`). Solo con Serato cerrado y por su cola. Antes de sustituir,
  el botón avisa de que Serato perderá las estrellas de la pista, con una o con varias
  seleccionadas (`editor.seratoLosesStars`, `ConvertFooter.tsx:759`). Conserva BPM, tonalidad,
  reproducciones y crates. Si el fichero nuevo ya estaba en la biblioteca de Serato, solo se
  quita la fila vieja del crate. Si los cues no se pueden llevar al fichero nuevo (la rejilla no se
  puede mover, o el DJ vació las etiquetas de Serato del nuevo), Serato se queda en el fichero viejo,
  que no se retira, y la pista no entra en «Para revisar» por Serato (`seratoCarryFailed`,
  `replacedStore.ts:241`).

**Cuánto se movió el audio** (`measureReplaceShift`, `ffmpeg.ts:4372`; constantes y regla en
`replaceShiftMeasure.ts:19-26`). Antes de colocar el fichero nuevo, y contra el temporal ya
terminado, Surco decodifica una ventana de 5 s del viejo y del nuevo a 90 s del principio y
otra a 90 s del final, con un margen de búsqueda de ±5 s, y las correlaciona en el worker para
no bloquear el proceso principal.
- **Solo pistas de unos 190 s o más.** Con menos no caben las dos ventanas y la medida sale
  «sin alinear».
- **Fiable** cuando las dos ventanas casan con correlación de 0,95 o más y coinciden a 2 ms. El
  resultado es `{ moved }`, en milisegundos.
- **Un audio en bucle se rechaza.** Si otra posición a 50 ms o más ajusta casi igual de bien (una
  intro o un outro que se repiten compás a compás), la ventana no cuenta, porque los cues
  caerían compases enteros fuera.
- **No fiable** si una ventana no casa o el fichero viejo no se lee. Con el principio y el final
  desfasados distinto (otro edit, otra duración) sale «sin mover» con motivo `noMatch`, `drift` o
  `unreadable` (`replaceShift.ts`). Entonces los cues no se tocan.
- Los umbrales salen de un barrido sobre 234 pares reales (`replaceShiftSweep.test.ts`): 156 se
  mueven, 58 son otro master, 17 ambiguas, 2 demasiado cortas y 1 con deriva; ningún par de control
  se mueve. Un edit con paso constante entre principio y final se queda sin mover.
- Una cancelación mata los ffmpeg de la medida y solo se da por cerrada cuando el proceso hijo ya
  salió (`45102edd8`); un decode fallido no para a los demás.

**Los cinco programas mueven los cues lo medido** más la diferencia de adelanto del códec entre
el fichero viejo y el nuevo, cada uno con el suyo (`rekordboxRepointFor`,
`rekordboxRepointFor.ts:56-62`; `traktorReplaceShift`, `replaceCueShift.ts:7`; las marcas de Serato
ya citadas; Engine DJ y VirtualDJ restan un recorte negativo). Un MP3 sin cabecera en Traktor se
mueve solo por lo medido, sin el retardo de libmp3lame encima.
- **Si la medida no es fiable, los cues quedan como estaban** en los cinco.
- **rekordbox, Engine DJ y VirtualDJ reanalizan** el fichero nuevo cuando ninguna medida respalda
  que sea el mismo audio (`reanalyse`, `rekordboxRepointFor.ts:70`; `engineRepoint.ts:462`;
  `virtualdjTrackWrite.ts:267`): vacían onda y rejilla y conservan los cues. Con una medida fiable
  se conserva el análisis, que puede llevar una rejilla corregida a mano. No se ha subido ningún
  namespace de caché ni se fuerza reanálisis en Surco.
- **Engine DJ reescribe la frecuencia y la longitud** de la fila en cada sustitución, haya movido
  cues o no (`engineShift`, `rekordboxRepointFor.ts:82-90`), porque guarda los cues en muestras de
  la frecuencia del fichero viejo.
- **Los nombres de los cues de Traktor se conservan** cuando Surco mueve un cue (`59a0e522e`).
- Un fichero viejo solo se retira si es un fichero normal, nunca una carpeta ni un enlace
  (`retireSuperseded.ts`, `b9193d927`).

**«Para revisar»** (`sources.toReview`). Nodo fijo en la pestaña de cada programa de DJ, debajo de
«Añadidas recientemente», que se esconde cuando está vacío y lleva su recuento
(`useSourceBrowser.ts:261-270`; `toReviewEntriesFor`, `lib/toReview.ts:48`). Como los otros nodos
fijos, no se edita, no se arrastra y no recibe pistas.
- **Mostrar u ocultar.** «Mostrar Para revisar» en Ajustes › Cues, encendido de serie y
  sincronizado entre Macs con los demás ajustes (`toReviewShown`, `CuesTab.tsx:659`). El clic
  derecho sobre el nodo ofrece solo «Ocultar», sin renombrar, borrar ni pegar
  (`sources.tree.hideToReview`, `SourceTree.tsx:874`), que apaga ese ajuste y saca un aviso
  «Para revisar oculta» con «Deshacer» o ⌘Z (`notices.toReviewHidden`, `App.tsx:5217`). Si la
  lista estaba abierta, la vista vuelve a la playlist de inicio. Ocultarla no borra nada. Surco
  sigue apuntando las pistas y el editor sigue mostrando su pastilla. Mientras está oculta, Surco
  no lee la colección entera solo para contarlas (`useSourceBrowser.ts:190-193`).
- **Qué entra.** Toda pista sustituida, se haya movido o no, en cada programa al que Surco llegó,
  y toda conversión junto a una copia que tenía un programa, cuadre o no
  (`recordReplacement`, `replacedStore.ts:227-254`). Un programa se queda fuera si su entrada no pudo
  seguir al fichero (no tenía la pista, el movimiento se descartó, la entrada se quedó en el viejo
  o el nuevo ya no existe). Desde v1.45.0 entra también una pista sin cues en ese programa:
  un archivo nuevo sin cues junto a la copia vieja que sí los tenía es el que más necesita una
  mirada (`reviewableByPath`, `lib/toReview.ts:35-46`); hasta v1.44.x se quedaba fuera. Una pista
  sustituida otra vez desde su fichero anterior empieza la revisión de nuevo.
- **Qué sale.** Solo dos cosas. Guardar los cues de esa pista en el editor de una sola pista,
  que la quita de los programas donde se guardó (`savedReviews`, `lib/toReview.ts:101`;
  «Guardar solo en este programa» solo de ese); o pulsar «Revisada», que la quita de todos a la
  vez, sin preguntar, con aviso y «Deshacer» o ⌘Z. No sale por abrirla, escucharla ni con el
  tiempo, ni por un guardado de cues en lote.
- **Cómo se ve.** Orden con las sin mover y las desfasadas primero y luego la más reciente
  (`lib/toReview.ts:74-79`). Cada fila lleva un icono verde (cues movidos, o «Cues en su sitio»
  cuando cuadran) o ámbar (sin mover o desfasada) con su `aria-label` (`trackList.cuesMoved`,
  `trackList.cuesLined`, `trackList.cuesNotMoved`, `TrackList.tsx:1149-1182`), sin texto ni
  números de posición.
- **En el editor**, junto al título de «Cues» y en el editor completo bajo el de la pista, una
  pastilla (`ReplacedPill.tsx`) verde con los milisegundos movidos o «cuadran», o ámbar con los
  milisegundos de desfase o «sin mover», con su motivo en una frase (`editor.cues.replaced.*`) y el
  botón «Revisada»; en el editor maximizado va en un aviso con el mismo color y el mismo botón. Cuando la pista deja
  la lista, el editor sigue en ella hasta que el DJ elija otra (`keepOpenRows`,
  `lib/toReview.ts:86`).
- **Dónde vive.** Un fichero en la carpeta de datos, con versión y rutas NFC, que sigue al fichero
  si una conversión posterior lo mueve (`replacedStore.ts`). Un fichero roto se aparta, nunca se
  sobrescribe, y un fallo al escribirlo no hace fallar la conversión. Vive en la carpeta de datos de
  este Mac (`replaced-tracks.json`, `index.ts:492`).
- **Probado en programas reales.** Que Traktor y Serato sigan la sustitución se probó el
  23/11/2026 en un Mac con un Traktor real, sobre su colección real, y con un Serato real, donde
  la sustitución llevó los cues y los crates. Además lo cubren tests con fixtures sintéticos.

### Autocomprobación tras convertir

Desde v1.18.0, al acabar cada pista Surco relee lo que acaba de tocar y solo entonces da el ✓
(`verifyRegistry.ts`, `shared/verification.ts`). Un sitio no tocado no se mira ni se lista.

- **El fichero** (`verifyFile.ts`, `verifyPcm.ts`): existe donde dice, se decodifica entero,
  y cuando las muestras debían quedar iguales (sin pérdida a sin pérdida, misma frecuencia y
  profundidad) el resumen del audio decodificado coincide con el del origen. Se hace siempre,
  también en un NAS; el tiempo límite crece con el tamaño y la duración. Las etiquetas
  escritas se releen.
- **Apple Music** (`verifyMusic.ts`): una sola entrada para la pista, apuntando al fichero
  nuevo.
- **rekordbox, Engine DJ y Traktor** (`verifyRekordbox.ts`, `verifyEngine.ts`,
  `verifyTraktor.ts`): la entrada apunta al fichero nuevo y conserva cues y análisis respecto a
  la foto de antes de escribir. Con el programa abierto el cambio queda en cola y la pista
  sale **pendiente**, sin ✓, hasta que se aplica. Desde v1.25.0, si la conversión pedía
  playlists, comprueba que la pista está en cada una y dice cuál falta
  (`verifyRekordbox.ts:208`, `verifyTraktor.ts:78-101`, `verifyEngine.ts:270`). Una pista
  que el programa no tenía antes también se lista.

Si algo no cuadra la pista sale en ámbar, sin ✓, dice qué y dónde, y ofrece **Reintentar**. El
fichero viejo no se ofrece a la papelera mientras algo lo siga usando (`supersededFile.ts`). Si
todo cuadra, un escudo discreto junto al aviso abre la lista de lo comprobado
(`VerifiedPopover.tsx`). En lote el pie dice cuántas se comprobaron y cuántas no cuadran, y la
revisión tiene el filtro «No cuadran».

En Engine DJ, tras un recorte o un cambio de frecuencia, comprueba que cues, loops y las dos
rejillas (la ajustada y la de por defecto) cayeron donde debían respecto a la foto, con un
margen de 1 ms; si no, la pista sale en ámbar con «Los cues de Engine DJ no siguieron al audio» (`engineCuesMisplaced`, `verifyEngine.ts:255`). También sale
así una pista recortada en su sitio cuyos cues Engine no dejó mover, aunque lo primero que
no cuadre sea el tamaño.

**Lo que no mira:** la posición exacta de cada cue de rekordbox (cuenta los cues, no dónde
caen).

### Exportación a rekordbox, Serato, Traktor y M3U8

Cuatro ficheros puente. **Ninguno lleva cue points, rating ni carátula.** No confundir con
la exportación a USB de arriba, que sí lleva cues, rejilla y ondas.

- **rekordbox** (`.xml`): metadatos y rutas. La URL debe ir percent-encoded o la
  importación descarta la pista en silencio.
- **Serato** (`.crate`): binario. **Solo rutas** — Serato lee los metadatos del
  fichero. Las rutas son relativas al volumen donde vive el crate, así que un
  crate en un USB pierde el prefijo del volumen.
- **Traktor** (`.nml`): fichero nuevo, distinto del sync anterior.
- **M3U8**: la lingua franca para todo lo que no es software de DJ.

### «Ya está en tu biblioteca»

Volcado completo de la biblioteca en una sola llamada, y emparejado local
puntuado: título 0.45, artista 0.40, duración 0.15, umbral 0.7. El plegado de
nombres cubre casos reales de rips («DJ F.R.A.N.K.» ↔ «DJ. Frank», «A Seven» ↔
«A7»).

**Co-artistas** (v1.55.0). El artista se corta por coma, «&», «feat.», «presents» y, desde
v1.55.0, también por «;», que es como un FLAC junta dos artistas («Head Horny's; DJ Miguel Serna»)
y antes se leía como un solo artista que la biblioteca no tenía (`COLLAB_SEP`,
`lib/appleMusicLibrary.ts:71`). Cualquier co-artista de tres letras o más que aparezca en el crédito
de la biblioteca vale como el artista, no solo el primero, porque un sello o Discogs pueden abrir
con un nombre que la biblioteca deja fuera (`coArtists`, `:142-149`).

**Dos mezclas con nombre del mismo título** (v1.55.0). Si las dos copias llevan una versión entre
paréntesis distinta («Club Vocal Mix» frente a «Extended Hitradio Full Vocal Mix»), solo son la
misma grabación si duran lo mismo con 1 s de margen; si se separan más, el título no cuenta y no se
toma por la misma pista. Se midió en una biblioteca real: cada pareja así a entre 1 y 8 s era dos
mezclas, y la misma mezcla escrita de dos maneras («Klubb Mix», «Klubbmix») estaba a 0,00 s
(`SAME_RECORDING_SEC`, `:42`; `titleScore`, `:223-233`; `e04eef816`). Sin duración en uno de los
lados sigue como antes, con el título a medias.

El propio código lo califica: **es un indicio, no una garantía**
(`appleMusicLibrary.ts:385`).

Si la biblioteca de Apple Music o de Engine DJ no se puede leer, un aviso lo dice
(las pistas no se marcan como incluidas) y se reintenta al volver a la ventana
(`useLibraryMembership.ts`, claves `libraryCheckFailed*`).

Si la base de Engine DJ rechaza el cambio de una pista (una restricción o un disparador de su
esquema), esa pista se queda entera como estaba, las demás del lote se escriben y un aviso dice
cuál fue (`writeEngineRow`, `engineLibrary.ts`; `engineIssue.turnedDown`). En la cola sale como
«sigue con el archivo original» y no se reintenta.

### «En tu biblioteca» en el editor

Nuevo en v1.43.0. Sección fija arriba del editor, antes de los metadatos (`'library'` en
`pinned`, `shared/editorSections.ts:109`; `LibrarySection.tsx`), que dice dónde más está la pista
abierta y cómo es cada copia respecto a ella. **Solo sale con una pista de la lista Tracks**, no
en las pestañas de los programas ni con varias pistas, y se puede esconder en Ajustes › Secciones
(`libraryShown`, `Editor.tsx:986`). Hasta v1.47.x no salía sin ninguna copia encontrada. Desde
v1.48.0 sale siempre que haya alguna biblioteca activa, la tenga o no, y guarda su sitio mientras
busca, así que el editor no salta al llegar la respuesta (`showLibrary`, `Editor.tsx:2155`).
- **Una fila por biblioteca** a la que el DJ manda pistas (v1.48.0, antes solo las que la
  tenían). Apple Music cuando es el destino en macOS (`musicRow`, `musicLibraryRow`,
  `Editor.tsx:2048-2083`, `:2145-2153`), y cada programa de DJ con su «Actualizar» o «Actualizar y
  añadir» encendido (`useActiveCollections`, `useProgramCopies.ts:79-117`; `programRows`,
  `Editor.tsx:2133-2143`). La que no la tiene dice «No la tienes», y si no la tiene ninguna
  lo dice también la cabecera, solo plegada (`editor.libraryStateAbsent`, `LibrarySection.tsx`). Mientras busca
  dice «Buscando», también mientras Discogs aún puede encontrarla con la grafía del lanzamiento,
  para no decir que no la tiene y desdecirse (`discogsSettling`, `Editor.tsx:2130`). Un programa
  que solo la tiene sin archivo dice «No se encuentra», no «No la tienes». En cada programa la
  busca primero por la ruta del propio archivo y, si no, por título, artista y duración con el
  mismo índice puntuado de arriba, también con el título y artista del lanzamiento sugerido, y por
  último sin la duración, para que otra versión del mismo título salga como tal en vez de
  esconderse (`useProgramCopies.ts:205-213`). Cada fila lleva el icono del programa, el formato de
  la copia y su estado, siempre en una línea. En un panel estrecho el formato suelta datos enteros
  por el final, primero los kHz, y un tooltip sobre el nombre o el formato los dice todos
  (`FormatFigures`, `LibrarySection.tsx`).
- **Estados** (`STATE`, `LibrarySection.tsx:32-50`; claves `editor.libraryState*`). «Son el
  mismo» (mismo audio por huella o por diferencia medida, con la misma frecuencia y profundidad
  real, `isSameAudio`, `lib/bestCopy.ts:167-190`; desde v1.45.0 también el mismo master sin nada
  que las separe, con la misma duración a ±2 s o con el hueco de silencio confirmado de abajo,
  `verdictState`, `lib/libraryVerdict.ts:6-15`; hasta v1.44.x decía «Parecidas»), «La nueva es
  mejor», «La nueva es peor», «Misma calidad» (nada las separa pero no consta que sean el mismo
  master; hasta v1.44.x «Ni mejor ni peor»), «Otra versión · duración» (otra duración y otro audio,
  `acrossLengthGap`, `lib/bestCopy.ts:81-110`), «Es este archivo», «No se encuentra» (la ruta de la copia no
  existe), «No se puede leer», «No se puede medir», «N copias» (Apple Music tiene varias y no sabe
  cuál), «Comparando» mientras mide, «Buscando» y «No la tienes». El veredicto sale del análisis
  completo de las dos copias (`compareCopies`, `lib/bestCopy.ts:191`); mientras falta, responde la
  comprobación rápida de formato y corte.
- **Sin pérdida frente a con pérdida de banda completa** (v1.48.0). Una copia con pérdida sin el
  filtro de paso bajo del códec (sin codo), que llega a 19,5 kHz o más, sin procesar, a la misma
  frecuencia que la copia sin pérdida y frente a una sin pérdida de 16 bits, ya no pierde por el
  contenedor. Decide la comparación de audio, como entre dos copias sin pérdida, y si nada medido
  las separa dice «Misma calidad», nunca «Son el mismo» (`audibleLoss`, `losslessBesideLossy`,
  `lib/bestCopy.ts:242-265`; `GOOD_CUTOFF_HZ`, `lib/quality.ts:15`). Un espectro procesado, un corte por
  debajo de 19,5 kHz o un master hi-res siguen con la regla del contenedor, porque la sonda decodifica
  a 16 bits y 44,1 kHz y no ve el hi-res.
- **Copias de Apple Music empatadas** (v1.48.0). Cuando Music tiene varias entradas de la pista y
  no sabe cuál es, la fila de Music se despliega en una subfila por copia, cada una nombrada por su
  formato y su carpeta y comparada por separado con el archivo abierto, con su propia comparación
  desplegable (`tiedRows`, `Editor.tsx:2005-2046`; `copies`, `LibrarySection.tsx:365-380`). Plegada,
  la fila dice el estado que importa, «La nueva es peor» si alguna copia es mejor, el estado común
  si todas coinciden, y si no cuántas hay (`tiedState`, `LibrarySection.tsx:386-412`). Mientras
  Music no ha dicho dónde está el archivo, la subfila lleva su nombre de archivo o su entrada, para
  que nunca quede en blanco.
- **«No se puede medir» con Music cerrado** (v1.48.0). Surco ya no abre Music para saber dónde está
  la copia. Con Music cerrado responde con lo que Music dijo mientras estaba abierto, y una copia
  que no localizó en esa sesión dice «No se puede medir» en vez de «No se encuentra»; se vuelve a
  preguntar cuando Music puede haber vuelto, por ejemplo al volver a la ventana de Surco
  (`musicEntryLocationIfOpen`, `main/applemusic.ts:305-322`; `musicRowVerdict`,
  `lib/libraryVerdict.ts:35-55`; `hooks/useLibraryVerdict.ts:237-262`). Tampoco abre Music para las
  carátulas de la lista, que salen de las ya guardadas y se piden a Music solo si está abierto
  (`fetchAppleMusicArtwork`, `main/appleMusicArtwork.ts:48-75`). Convertir sí puede abrirlo para
  incrustar la carátula de Music en el archivo (`withMusicCover`, `opensMusic: true`,
  `hooks/useAppleMusicArtwork.ts:96-115`), y una pista abierta desde un Music cerrado no recibe
  campos de Music en vez de reabrirlo.
- **La misma grabación.** Una copia cuenta como la pista (rellena los campos vacíos, el campo de
  playlists actúa sobre ella, Actualizar y Sustituir la usan) si su duración está a ±2 s de la del
  archivo, o si la comparación confirma el mismo master con más o menos silencio (`lengthsMatch`,
  `countsAsCopy`, `lib/libraryCopy.ts:42-70`; `VERSION_GAP_SEC`, `shared/copyVersion.ts:3`). Eso pide que la
  búsqueda ancha alinee el primer minuto y que, quitado el silencio de cada extremo con la misma
  detección que el recorte de silencio y con un mismo umbral para las dos (el más alto de los
  suyos, para que un relleno con dither y un fundido lento se lean igual), la música dure lo mismo
  a ±2 s (`sameMasterAcrossGap`, `silenceAcrossGap`, `lib/bestCopy.ts:111`; `pairOnsets`,
  `lib/trim.ts:65`).
  Esa detección lee la onda entera de las dos copias, así que solo se pide para los pares que la
  búsqueda ancha ya alineó. Si la música de la copia empieza más de 5 s antes o después, solo se
  ofrece Actualizar, porque Sustituir no encontraría el desfase de los cues; y si Surco no puede
  escribir su formato, se convierte como siempre. Sin esa confirmación decide la duración y la
  copia es otra versión.
- **El campo Playlists actúa sobre la copia** (v1.45.0). Si un programa de DJ ya tiene una copia
  de la misma grabación, su campo Playlists enseña las playlists de esa copia y marcar o desmarcar
  una la mete o la saca en el programa al momento, por el mismo camino que el árbol de la barra
  lateral, sin esperar a convertir (`usePlaylistsSpec`, `useRekordboxPlaylists.ts:111-220`;
  `useCopyPlaylistEdits.ts:65`; la copia la elige `copyPathIn`, `lib/libraryCopy.ts:80-90`, y
  `copyPathOf`, `Editor.tsx:1141`). Con varias pistas seleccionadas, cada una actúa sobre su copia,
  buscada en las colecciones por título, artista y una duración a 1 s o menos, porque ahí no hay
  comparación de audio (`useSelectionCopies`, `sameLengthCopyIn`, `useProgramCopies.ts:87-96`,
  `:132-158`). Una pista con playlists ya preparadas para ese programa sigue preparándolas para la
  conversión, para que nada preparado se aplique sin verse.
  - **Deshacer.** El aviso de añadir o quitar lleva «Deshacer», también con ⌘Z. Deshacer un
    añadido saca solo las filas que añadió, no la que el DJ ya tenía. Deshacer una quitada devuelve
    cada copia a su sitio en la playlist, delante de la fila que la seguía, aunque se quitaran
    varias de sitios distintos; en Traktor se relee la playlist antes de cada movimiento porque
    numera las filas por posición (`takeOut`, `putBack`, `placesOf`, `useCopyPlaylistEdits.ts:41-60`,
    `:149-187`). Una copia que estaba dos veces vuelve como una. El aviso cuenta pistas, no filas.
  - **Con el programa abierto** el cambio espera en la cola, el campo lo enseña como lo dejó el DJ
    hasta que la lectura coincide, y desmarcar un añadido que aún espera avisa de que entrará
    igualmente al cerrar el programa (`editor.playlists.copyQueuedStays`).
  - **Traktor queda bloqueado** hasta que se confirma su colección en Ajustes: mientras la
    comprobación no responde que sí, un campo que solo actúa sobre copias se ve apagado y no
    escribe (`gated`, `traktorCanSave`, `useRekordboxPlaylists.ts:137-160`).
  - **Playlists que el programa no puede quitar.** Engine DJ no quita pistas de una playlist
    (`kinds: create, add, delete`, `lib/sourcePrograms.ts:141`), así que las playlists de la copia
    quedan marcadas y bloqueadas, alcanzables con el teclado, con «Quítala en Engine DJ» al pasar
    el puntero (`editor.playlists.removeIn`, `PlaylistTree.tsx:289`; `lockedOnCopies`,
    `useRekordboxPlaylists.ts:222-233`). Con varias pistas solo se bloquean las que comparten todas
    sus copias, y ninguna si alguna pista no tiene copia, porque esa solo se prepara.
- **Los campos vacíos se rellenan con la copia** (v1.45.0). Al abrir una pista, la copia de la
  misma grabación rellena los campos que el archivo trae vacíos, salvo título, artista y
  «codificado por», y también los campos propios (`fillFromCopy`, `lib/fillFromCopy.ts:8-24`). Manda
  la de Apple Music si la conversión la sustituiría; si no, la primera copia de un programa de DJ
  con la duración del archivo, y nada se lee mientras la primera copia candidata se sigue
  comparando ni mientras Apple Music o una colección se están leyendo (`fillCopyPath`,
  `lib/libraryCopy.ts:110-120`; `Editor.tsx:2179-2188`). Si la copia está en Music, lo que Music
  guarda solo en su base de datos, como la agrupación de un WAV, rellena lo que el archivo deja
  (`useReplacedCopyFill.ts:33-70`). Lo tecleado no se pisa.
  - **Otra versión presta menos.** Sin copia de la misma grabación, otra versión presta solo la
    agrupación y la carátula, porque su álbum, año o sello son de otro lanzamiento
    (`groupingFromCopy`, `lib/fillFromCopy.ts:28-36`; `versionCopyPath`, `lib/libraryCopy.ts:147-155`),
    y sus playlists de cada programa se marcan en el campo de la pista para que la conversión las
    aplique, una vez por pista y programa y sin pisar lo ya preparado (`useVersionCopyPlaylists.ts:32`;
    `versionCopyIn`, `lib/libraryCopy.ts:157-167`). Solo en un campo Playlists visible: con los
    metadatos plegados o una sección maximizada espera (`Editor.tsx:2219-2228`).
  - **La carátula de la copia gana** a la del archivo y a la de un emparejado automático, porque es
    la que el DJ ve en su biblioteca, salvo que el DJ la quitara o eligiera otra a mano; la misma
    imagen no cambia nada (`copyCoverWins`, `lib/fillFromCopy.ts:51-61`). La carátula de la base de
    Music solo entra si ni la copia ni la pista tienen imagen.
  - **Una apertura, un Deshacer.** Todo lo que presta la copia en una apertura se deshace con un
    solo ⌘Z (`lendGroup`, `Editor.tsx:2206`). Una copia cuyas etiquetas no se pudieron leer, por
    ejemplo en un NAS que se despierta, se vuelve a intentar en otra apertura.
- **Un estado común se dice una vez.** Si todas las copias están igual, el estado sube a la
  cabecera de la sección y las filas lo callan; plegada, la cabecera dice el que más importa, por
  ejemplo «Mejor copia en rekordbox» (`sharedState`, `LibrarySection.tsx:424-437`;
  `aggregateLibraryVerdict`, `lib/libraryVerdict.ts:57`). El porqué del veredicto va en la
  ayuda del estado.
- **Se abre para comparar.** Una fila con veredicto entre dos copias distintas se despliega con la
  comparación, que lleva la frase que lo justifica, la tabla de corte, volumen, dinámica y muestras en el
  techo, los dos espectros a la misma escala y, si lo decidió un limitador, las dos ondas
  (`renderComparison`, `Editor.tsx:1933`; `CopyComparison`, `SpectrumGlimpse.tsx`,
  `LimiterGlimpse.tsx`). «Son el mismo» con el mismo audio, «No se encuentra» y «No se puede leer» no
  se abren; el mismo master que no es idéntico sí, y con otra duración la tabla empieza por las dos.
- **Lo que no dice.** Encontrar la pista es el mismo indicio puntuado por etiquetas y duración que
  arriba, no una huella sobre toda la biblioteca, así que una copia con otras etiquetas puede no salir. Y
  solo mira los programas activos en Ajustes › Programas de DJ.

### Revisar metadatos: grafías y duplicados

Nuevo en v1.7.0. Una vista que ocupa la columna de la lista, agrupa lo que está escrito de
varias formas y las pistas repetidas, y lo arregla con una hoja de confirmación antes de
escribir y un resumen al terminar. Diseño en
`docs/superpowers/specs/2026-10-06-revisar-metadatos-music-design.md` y
`2026-10-08-revisar-metadatos-lista-design.md`.

**Dos fuentes, un motor.** «Revisar metadatos en Apple Music…» y «Mostrar duplicados en
Apple Music…» leen la biblioteca de Music en bloque por AppleScript; están en Archivo, en
⌘K y en la pantalla de inicio, **solo en macOS** (`appMenu.ts:59-60`,
`commands.ts:384-399`, `appleMusicIpc.ts:82`). «Revisar metadatos de la lista…» usa las
etiquetas que la lista ya leyó, en todas las plataformas; está en el menú Pistas, en ⌘K y
en un botón de la cabecera de la lista, y se desactiva mientras corre una conversión
(`list-review`, `commands.ts:535`, `TrackListHeader.tsx:276`). Al soltar una carpeta o elegir
ficheros, si las pistas cargadas tienen grafías o duplicados pendientes, un aviso lo dice y
abre la revisión con un clic (`useListReviewNotice.ts`). Las filas cuya lectura falló o no
ha terminado se quedan fuera, y la vista dice cuántas.

**Grafías** (`musicSpelling.ts`). Artista y artista del álbum por actos (una colaboración
se parte por comas, «&», «feat.» y demás), álbum dentro del mismo artista del álbum, género
por valores (cada género de una pista que lleva varios se compara por separado) y título solo por caracteres
invisibles (`musicSpelling.ts:120-135`). Cuatro tipos: invisibles, mayúsculas y acentos
(NFC incluido), signos y espacios, y posible errata. Los tres primeros son seguros y la
grafía mayoritaria va marcada; en empate no se marca ninguna. **Una errata nunca entra sola
en la tanda**: es una sola edición (Damerau) entre
nombres de 8 letras o más con los mismos dígitos, y nunca en género ni título
(`musicSpelling.ts:77`, `:98-102`, `:259`). Medido sobre una biblioteca real: por debajo de
8 letras casi todos los pares eran artistas distintos.

**Duplicados** (`duplicates.ts`). Misma grabación (actos como conjunto, título sin «(Original
Mix)» ni «feat.») y duración a 5 s o menos (`SAME_RECORDING_SEC`, `duplicates.ts:18`). Con
más diferencia es otra versión, se muestra aparte y su botón no se destaca.

**Duplicados que solo delata el audio.** Dos pistas del mismo artista cuyo título solo cambia en
lo que va entre paréntesis o corchetes, con 2 s o menos de diferencia, se comparan por el audio
(`audioCandidates`, `duplicates.ts`). Son duplicados si el principio y el final coinciden con
una correlación de 0,98 o más (`sameAudioThroughout`, `ffmpeg.ts`); lo que no se puede medir no
se marca. Va en segundo plano, de una pareja en una, y el veredicto se guarda en la caché de
análisis. Salen en el filtro «Duplicados», en las marcas de la lista y en la revisión, donde
ninguna copia viene elegida: quitar queda apagado hasta que el usuario dice cuál se queda. El
aviso al soltar ficheros no los cuenta, porque sale antes de medir. Una versión que solo cambia
una palabra a mitad de pista puede pasar por la misma.

**Arreglar una grafía** es una escritura mínima por TagLib sobre una copia: solo los frames
del campo, `assertDecodable`, copia de seguridad del original y renombrado, sin pasar por la
conversión (`musicFieldWrite.ts:19-21`). En la revisión de Music, Music es la guarda: el
fichero solo se toca si Music seguía diciendo lo que se leyó y si el fichero dice
exactamente ese valor; si no, se corrige solo Music y se dice
(`musicReviewApply.ts:56-57`). En la de la lista la guarda es el fichero, y la entrada de
Music, si la hay, se corrige después con su propia guarda. Lo que cambió llega a rekordbox,
Engine DJ y Traktor si su sincronización está activa, con la app cerrada y copia de su base;
en rekordbox la pista se reapunta a la fila bien escrita en vez de renombrar la fila
compartida, y Engine DJ y Traktor no guardan artista del álbum (`libraryTagSync.ts`,
`rekordboxTags.ts`, `engineTags.ts:21`). Si un programa tenía otro texto que el
fichero, deja la pista como estaba y la hoja final dice en cuántas (`tagSyncOf`,
`libraryTagSync.ts:13`). **Deshacer** restaura las copias de seguridad de
la última tanda y devuelve los valores antiguos a Music y a las bibliotecas DJ
(`useMusicReview.ts:592`).

**Quitar un duplicado.** Los sitios de la copia quitada en las playlists de rekordbox,
Engine DJ y Traktor pasan a la que se queda. En Serato, con «Actualizar» encendido y Serato
cerrado, su entrada y sus filas de crate pasan a la que se queda, o se borran si Serato tenía
las dos (`seratoDuplicates.ts`); en Music, sus playlists normales pasan a la que
se queda y la entrada sale de Music. Solo entonces su fichero va a la Papelera, o a Copias de
seguridad en un disco sin Papelera (`duplicateReplace.ts:15-19`, `recoverableTrash.ts`).
**El fichero se queda** si la copia que se queda es el mismo fichero real (enlace simbólico,
enlace duro, el mismo recurso montado dos veces), si una biblioteca aún lo usa o no se pudo
leer, o si Music aún lo tiene en otra entrada (`listReviewIpc.ts:74-122`,
`libraryFileUse.ts:19`). En la lista, una ruta con dos entradas de Music es ambigua y no se
toca ninguna.

**La copia quitada sale de la colección de Engine DJ** cuando Engine tenía las dos, con sus cues, su onda y su
carátula si ninguna otra pista la usa, y las playlists que la tenían quedan con la fecha del cambio
(`engineDrop.ts`). Es lo que hace Engine con «Remove from Collection», comparado sobre una biblioteca real
(esquema 3.0.2). El historial está en otra base y no se toca. rekordbox conserva la entrada fuera de las
playlists, así que ahí el fichero se queda (`keepsReplaced.ts`). Sin probar con un USB o SSD sincronizado.

**Cuando el programa solo tenía la copia quitada**, su fila pasa al fichero que se queda como
en un Reemplazar, porque ese fichero puede ser otra descarga, otro rip u otro máster. Antes de
escribir, Surco mide el desfase entre los dos audios con la copia quitada aún en disco, una
pareja cada vez y solo si algún programa mueve esa fila (`duplicateReplace.ts`,
`measureDuplicatePair` en `ffmpeg.ts`). Los cues se mueven ese desfase en rekordbox, Engine
DJ, Traktor y VirtualDJ. Como en un Reemplazar, rekordbox, Engine DJ y VirtualDJ analizan el
fichero de nuevo cuando la medida no asegura que es el mismo audio, y Traktor conserva su
rejilla. Si no se pudo medir, la fila pasa igual y ningún cue se mueve. La pista queda en
«Para revisar» con los programas que la movieron. Cuando los dos ficheros estaban en el
programa no se mide nada, porque la fila que se queda ya tiene sus cues y su análisis.

**Serato no se lleva los cues.** Sus cues viven en las etiquetas del fichero quitado, y
copiarlos obligaría a escribir en el fichero que el DJ eligió conservar. Su entrada y sus
crates pasan a la copia que se queda sin los cues, y la pista queda en «Para revisar» para
que el DJ los ponga de nuevo (`seratoDuplicates.ts`). Si la copia que se queda ya tiene cues
de Serato en sus etiquetas, Serato muestra esos y no se avisa de nada. Si sus etiquetas no se
pueden leer, se avisa igual.

**Ignorar es para siempre**, por equipo, y separado entre Music y la lista
(`musicReviewIgnored` y `listReviewIgnored` en `LOCAL_KEYS`, `settings.ts:172-174`).

**Cada paso queda en Actividad** mientras se aplica, y el resumen final tiene una fila por
destino (fichero, Music y cada biblioteca DJ) con lo que hizo o por qué no.

**Daños** (filtro de «Revisar metadatos de la lista…», no del de Music). Busca en las pistas
cargadas lo que dejaron mal los cinco bugs que arreglaron v1.18.3 y v1.18.4, y lo repara
con copia antes de escribir. Diseño en `docs/superpowers/specs/2026-10-31-reparar-danos-design.md`.

- **Géneros ID3v2.3** (MP3, AIFF, WAV) que TagLib reescribió como número de ID3v1
  (`(35) Deep House`) o con los paréntesis doblados. Se leen del frame crudo, porque ni
  ffprobe ni TagLib lo ven (`genreFrame.ts`), y solo se listan con señal: un `(N)` de la
  tabla de ID3v1 o `((`. `damageV23` reproduce el daño y se compara con TagLib real en un
  test (`genreDamage.ts`).
- **Cues de Traktor**: la entrada del MP3 que se quedó con los cues calibrados de su AIFF,
  FLAC o WAV, y el fichero convertido con la regla vieja de calibración (−51 ms fijo o 0)
  (`traktorCueDamage.ts`, `traktorCueDamageScan.ts`).
- **Engine DJ**: posiciones que no siguieron a un cambio de frecuencia o a un recorte, y
  `Track.length` que no cuadra con su propio `trackData` (`engineDamage.ts`). El recorte se
  mide contra la copia del original en Copias, a nivel de muestra (`headOffsetMs`).

**Dos niveles.** «Seguro» entra en la tanda al abrir: el género que guarda una biblioteca o
el INFO del WAV, sin daño propio, y que el daño reproduce exacto; en Traktor, el árbol de
cues del MP3, al menos dos cues con el mismo desfase y el registro de Copias que une el MP3
con su conversión; en Engine DJ, cues y loops iguales que en la copia de la biblioteca
anterior a la conversión. «Probable» nunca entra solo, como una errata: un género antiguo
como `(35)Deep House` puede estar escrito así a propósito, y unos cues pueden haberse movido
a mano. Cada hallazgo enseña su prueba con números.

**Guardas.** Cada reparación lleva lo que se leyó al escanear y no escribe si ya no está:
el texto exacto del TCON, el estado de la entrada de Traktor, el `trackData` de Engine DJ y
las posiciones del árbol de cues del fichero (`damageRepair.ts`, `engineRepoint.ts`). Con
Traktor o Engine DJ abiertos queda **Pendiente** en su cola y no se puede volver a poner en
la tanda, aunque se escanee otra carpeta o se reinicie la app: lo pendiente se lee de la
propia cola, y una reparación repetida no se suma a la que ya espera. La comprobación final vuelve a escanear y lo que sigue apareciendo sale como
«No cuadra». **Deshacer** devuelve los géneros desde sus copias; los cues de Traktor y Engine
DJ se recuperan con «Restaurar esta» en Copias.

**No repara**: lo que no está en la lista cargada, un recorte de Engine DJ sin copia del
original (solo avisa para volver a analizarla en Engine DJ), un `/` cambiado por `;` sin otra
señal, Apple Music como prueba de géneros ni nada de rekordbox, que ningún bug tocó.

**Incompletas** (v1.19.0, en las dos revisiones). Las pistas a cuyo fichero le falta un
campo obligatorio de Ajustes → Campos. La revisión escribe siete: título, artista, artista
del álbum, álbum, género, año y grouping (`REVIEW_WRITE_FIELDS`, `incompleteReview.ts:14`).
Para cada hueco propone, por este orden, lo que la app ya muestra en la fila, la sugerencia
de búsqueda o lo que sale del nombre del fichero (`proposalOf`, `incompleteReview.ts:51`), y
se puede usar el mismo valor en las demás pistas. **Solo rellena lo vacío**: un valor que
el fichero ya tiene no se toca. Escribe en el fichero y en Music si la pista está allí,
nunca en rekordbox, Engine DJ ni Traktor; si Music ya tenía el valor, se escribe solo el
fichero y Deshacer no toca Music. Un obligatorio que la revisión no escribe (un campo
propio, por ejemplo) se manda al editor con «Abrir en el editor». El filtro «Faltan
obligatorios» de la barra lateral lleva a esta pestaña con «Completarlas en Revisar
metadatos».

---

## 12. La aplicación

### Recuperación de sesión

Se guardan las rutas cargadas y las ediciones no aplicadas, con debounce de 1 s y
escritura atómica.

La oferta de reabrir la sesión está en la lista vacía de Pistas, bajo «para elegir»
(`components/ReopenSession.tsx`). No caduca ni se descarta: se va al cargar cualquier pista y,
si no se usa, el siguiente arranque la vuelve a ofrecer (`useSessionPersistence.ts`). Un
archivo que Surco ya ha leído se da por presente sin preguntar al disco (`expandPaths`): si se
borró con la app abierta, su pista vuelve con lo que tenía sin aplicar y a los pocos segundos,
al comprobarlo, queda marcada como sin archivo.
Si no queda ninguno de los que Surco no recuerda, o si la sesión anterior que abre ⌘K ya no tiene
archivos, la pantalla lo dice y la oferta, si la había, sigue ahí. Desde v1.0 la sesión guarda también el
volumen y la reparación de clics de cada pista (`main/session.ts`, `lib/sessionEdits.ts`).
Desde v1.27.0 vuelve también la vista: filtros, orden, búsqueda, la pista seleccionada y las
demás seleccionadas, las pistas escuchadas y la posición de la pista que sonaba
(`SessionView`, `lib/sessionView.ts:20`).

**«Reabrir la última sesión»** (v1.41.0). Un comando de la paleta y del menú Archivo
(`reopen-last-session`, `commands.ts`; `appMenu.ts:53`) vuelve a abrir la lista anterior,
también desde otra pestaña o con la oferta del arranque ya retirada. Antes, empezar una lista nueva pisaba la sesión
guardada y no había vuelta atrás; ahora, la primera vez que la lista guardada pasa a ser otra
en cada arranque, Surco aparta la anterior en `session.prev.json` (`keepPreviousSession`,
`main/session.ts:233`), y el comando reabre la que ofrecía el arranque o, si ya se empezó otra,
esa anterior. Solo está activo con la lista de ficheros vacía (`canReopen`,
`useSessionPersistence.ts`). Si no se puede apartar
la anterior, el registro lo dice y la lista nueva se guarda igual (`89831fb3e`).

### Menú de filtros

Desde v1.27.0 las secciones van a la izquierda y sus filtros a la derecha, y el menú se
abre en la última sección mirada. Escribir con el menú abierto busca el filtro en todas las
secciones. Los filtros puestos se listan bajo la barra, cada uno con su botón para quitarlo.
Secciones nuevas en v1.27.0:

- **Escucha**: «Sin escuchar» y «Escuchadas». Una pista cuenta como escuchada tras 5 s
  sonando de verdad; los saltos por la onda no suman (`LISTENED_SECONDS`,
  `hooks/usePlayer.ts:27`).
- **Selección**: «Seleccionadas».
- **Estrellas**: «Sin estrellas», «3 o más», «4 o más» y «5 estrellas», y la lista se ordena
  por «Estrellas».
- **Mejor que Music** (sección Apple Music): las pistas que la comparación medida prefiere a la
  copia que ya está en Apple Music (`isBetterThanLibrary`, `lib/triage.ts:262`). Una copia
  `.m4a` se juzga por su códec, AAC con pérdida y ALAC sin pérdida. Se mide como «Rejilla mal»,
  con el análisis o al elegirlo. No existe el filtro inverso.

Filtros nuevos en v1.41.0, en la sección «Audio y cues»:

- **Bits rellenados**. Los ficheros que declaran 24 bits con audio de 16 rellenado, lo mismo que
  la pastilla del editor (`hasPaddedBits`, `lib/triage.ts:319`; ver §4.7).
- **Posible reescalado**. Los hi-res medidos como reescalados desde 44,1 kHz (`isUpsampled`,
  `lib/triage.ts:323`; ver §4.3). Se llama «posible» como en el editor, y un test lo exige en
  los ocho idiomas (`hiResWording.test.ts`). Los dos son neutros, no defectos, y solo cuentan
  pistas ya analizadas (`QualityFilterBar.tsx:134-135`).
- **Auto marcar**. «Con propuestas», «Ya marcada», «Sin propuestas» y «Sin análisis», que solo
  se listan mientras cuentan alguna pista o están puestos (`HIDDEN_WHEN_EMPTY`,
  `QualityFilterBar.tsx:133-139`). Se
  llega a ellos desde el lote de cues, donde cada línea del recuento de «Auto marcar las
  seleccionadas» es un botón que pone ese filtro sobre las pistas de ese lote
  (`cues-batch-tally-<tipo>`, `CuesBatchSection.tsx:588`; `showMarked`, `App.tsx:4377`), y la
  lista cuenta las mismas que el panel (`2ac955962`). El filtro vuelve con la sesión
  (`lib/sessionView.ts`). Desde v1.49.0 no se guarda al cambiar de pestaña, porque su lote es de
  la lista que se deja (`App.tsx:1734-1739`).

Desde v1.49.0 la sección «Audio y cues» lleva también **«Esperan a rekordbox»**, solo en la
pestaña de rekordbox (ver «Pistas que rekordbox no ha analizado» en §11).

**Un filtro por pestaña** (v1.49.0). Cada pestaña, Tracks y la de cada programa o Apple Music,
guarda su propio filtro, como ya guardaba su búsqueda y su selección. Al volver a una pestaña
vuelve el filtro que tenía, y un filtro puesto en otra ya no esconde en Tracks lo que se añade
después (`filterBySource`, `App.tsx:1596`, `:1733-1740`). La sesión guarda el de Tracks, que es la
lista cuyos archivos reabre (`tracksListView`, `App.tsx:1754-1768`).

**Lo añadido no se esconde** (v1.49.0). Desde v1.42.0 añadir archivos quitaba la búsqueda que los
escondía. Ahora, en Tracks, se juzgan la búsqueda y el filtro que había al soltarlos. Si alguno de
los archivos nuevos no los cumple, se quitan; si todos los cumplen, se quedan, para que otra versión
del tema que se buscaba caiga a su lado. La búsqueda espera a las etiquetas de los archivos como
mucho 1 s y luego se juzga con lo que se sepa, su nombre y las etiquetas ya leídas; el filtro, que
pregunta más que un nombre, espera a que se lean todos o como mucho 5 s, así que un filtro de calidad
queda quitado porque a los 5 s nada está analizado (`ARRIVAL_SEARCH_WAIT_MS`,
`ARRIVAL_FILTER_WAIT_MS`, `App.tsx:506-509`, `:3635-3700`). Una búsqueda o un filtro que el DJ
cambia después de soltar es suya y se queda, y mientras se juzgan la sesión los guarda vacíos. La
lista solo se desplaza a la fila añadida si estaba escondida y aparece en el primer segundo.

**Vaciar la búsqueda vuelve a la fila elegida** (v1.50.0). Al borrar la búsqueda con la X o Escape,
la lista se desplaza hasta la pista elegida, en Lista y en el Reproductor
(`revealOnSearchEmptied`, `App.tsx:842-857`).

**El filtro de Lista sigue en el modo Reproductor** (v1.55.0; hasta v1.54.0 el Reproductor
enseñaba la playlist entera y el filtro volvía al salir). El Reproductor no tiene botón de filtros,
pero aplica el que se puso en Lista y lo enseña en su cabecera, entre el título y los controles,
como pastillas con su ✕, una por filtro y aunque sea uno solo; quitarla quita ese filtro también
para Lista. Las pastillas ceden su sitio antes que la búsqueda, y la cifra de la cabecera cuenta
las pistas filtradas (`PlayerFilters`, `QualityFilterBar.tsx:386-406`; `TrackListHeader.tsx:951`;
`7217493a2`, `f8dd53172`).

### Archivos que ya no están

**En Tracks, la fila atenuada** (v1.48.0). Una fila de Tracks cuyo archivo ya no está, por
ejemplo porque se borró o renombró su carpeta, sale atenuada como las de rekordbox, y eso es lo
que lo dice (`data-file-missing`, `TrackList.tsx:749`, `:846`). Desde v1.44.0 un aviso contaba
cuántos archivos faltaban sin decir cuáles; en v1.48.0 ese aviso se quitó
(`notices.metaFilesMissing` ya no existe).

**En las playlists de los programas y de Apple Music** se siguen quitando. Una fila cuyo
archivo falta al abrir la playlist, o que la comprobación en segundo plano da por desaparecido
después, sale de la lista, y la playlist lleva en la barra lateral un punto ámbar junto a su
recuento con cuántas pistas no tienen archivo en el disco (`onFilesChanged`,
`useTrackLibrary.ts:1414-1440`; `setMissingFiles`, `App.tsx:1111-1117`, `:1735-1750`;
`MissingFilesDot`, `SourceTree.tsx:635-641`, `:982`; `sources.missing`). Si no queda ninguna, la
lista dice «No se encuentran sus archivos.» en vez de quedarse vacía (`filesAway`,
`sidebar.search.away`, `App.tsx:6074-6083`), y una relectura posterior ya no vuelve a añadir,
analizar y quitar el archivo que falta (`useTrackLibrary.ts`).

**Pistas sin archivo.** En los cinco programas DJ, el clic derecho en «Todas las pistas» y ⌘K
abren «Pistas sin archivo…», con el título y la ruta que guarda el programa
(`LostFilesModal.tsx`, `lostFiles.ts`). Lee la biblioteca entera y lista cada carpeta una sola vez,
sin preguntar archivo por archivo. Las de un disco que no está conectado se cuentan aparte, porque su
archivo no se ha perdido. No salen las de streaming. Al abrirse mira ya
en las carpetas donde estaban los archivos y en sus subcarpetas (`searchBefore`), salvo si la carpeta es un
disco entero o la del usuario. Lo encontrado sale primero, agrupado por la carpeta de antes. «Buscar en una
carpeta…» busca solo lo que falta, se abre en la carpeta de antes o en la más cercana que quede, y conserva lo ya
encontrado. La ventana se puede cerrar mientras busca, no mientras repara. La búsqueda solo da por bueno
un archivo con el mismo nombre y extensión y la misma duración, con un segundo de margen, si es el
único, si no lo usa otra pista y si sus etiquetas no dicen otro título y otro artista a la vez. Las
demás dicen por qué se quedan. Con una sola pista, «Elegir archivo…» le da el que se indique aunque se llame de otra
forma (`choose`): dice las dos duraciones si no coinciden, porque los cues quedarían en los tiempos del audio de antes, y no
acepta uno que ya use otra pista ni uno ilegible. «Reparar» cambia la ruta por la cola del programa (`programQueues`), que hace la
copia de seguridad antes, espera si el programa está abierto y conserva cues, rejilla y playlists. Una
pista solo se da por reparada tras releer la biblioteca. «Lista de preparación» y Matching
siguen a la pista reparada. Si no se pudo leer parte de la carpeta, no empareja nada y dice cuál. Con un
Traktor detectado pero sin colección elegida en Ajustes, enseña la lista y no deja reparar. La lista va por delante de
las demás lecturas del disco y cede un turno de cada diez (`sourceStat.ts`); la búsqueda aprovecha las
carpetas que la lista ya leyó. Probado en la app con bibliotecas inventadas de Engine DJ, Traktor,
Serato y VirtualDJ, y con una copia de una colección real de rekordbox (2.443 pistas en un NAS, 28 s).

**Filtro «Sin archivo»** (v1.62.0). En «Audio y cues», solo en las pestañas de los programas DJ. Cambia la lista por las
pistas de la playlist abierta cuyo archivo no está, con la ruta donde estaba (`LostFilesList.tsx`,
`lostFilesView.ts`). No son filas de la lista, porque sin archivo no hay nada que oír, analizar ni convertir. El
buscador también las filtra. Su cifra sale sola: contarlas lee la biblioteca entera, así que se hace una vez por
programa con Surco en segundo plano o un minuto sin tocar el Mac y sin nada sonando (`listIdle`). Hasta entonces, y con el disco
sin conectar, es «–». Al elegir el filtro se vuelven a leer.
El clic derecho repara la pista o las seleccionadas y, en una playlist editable, las quita de ella. «Reparar…»,
arriba, va con todas las que se ven.

**Eliminar de la biblioteca desde «Sin archivo».** El clic derecho las borra de la colección de Engine DJ, Traktor, Serato
o VirtualDJ, con sus cues y sus sitios en las playlists, tras confirmar, porque no tiene Deshacer
(`lostFiles.remove`, `removalLibraryDeps`). Hace antes la copia de la biblioteca, pide cerrar el programa y vuelve
a mirar el disco, así que deja las pistas cuyo archivo haya vuelto o cuyo disco no esté. No sale en rekordbox, donde
Surco solo sabe quitarlas de las playlists, ni con «Actualizar» apagado para ese programa (`canRemoveFrom`).

**Rejilla sin error.** Medir «Rejilla mal» sobre una pista cuyo archivo ya no está, también si
desaparece mientras se descodifica o si su carpeta es ahora un fichero, no da error y la
pista queda sin medir, como una ilegible (`isGone`, `auditPcm`, `main/ffmpeg.ts:4779-4797`).

**rekordbox con el nombre de archivo desfasado** (v1.48.0). Cuando un archivo se renombra y
rekordbox lo vuelve a apuntar, cambia `FolderPath` pero deja `FileNameL` con el nombre viejo
(87 de 2.366 filas en una colección real, renombradas por Music). Surco buscaba solo por
`FileNameL` y esas pistas no aparecían. Ahora busca también por el final de `FolderPath`, tras
«/» o, en una ruta UNC, tras «\\», y descarta las filas sin ruta (`SAME_FILE_NAME`,
`sameFileNameArgs`, `fileNameForms`, `main/rekordboxDb.ts:172-196`; también en
`verifyRekordbox.ts:73`).

**Biblioteca de Apple Music movida** (v1.47.0). Surco guarda dónde está cada fichero de Music para
no preguntárselo en cada lectura, y si la biblioteca se movía a otro disco o carpeta seguía con las
rutas viejas y daba sus pistas por perdidas. Ahora, al leer la biblioteca, comprueba en el disco
una ruta guardada por cada raíz (la carpeta hasta `Media.localized` o el volumen), con 2 s de
límite; de las que faltan pregunta a Music dónde están, y si Music da otra ruta vuelve a resolver
todas las pistas de esa raíz (`readLibraryPlaylist`, `mediaRoot`, `movedRoots`,
`main/appleMusicPlaylists.ts:398-467`; `EXISTS_TIMEOUT_MS`, `:406`). Un disco que no responde
a tiempo no hace releer nada: se confía en lo guardado. No consta probado con una biblioteca movida
de verdad en la app.

### Reproductor

El reproductor de abajo, el de una pista que se abre con Espacio. El de dos decks es el «Modo
Reproductor», más abajo.

Al cambiar de pestaña en la barra lateral el reproductor se cierra y la pista deja de sonar
(`selectSource`, `App.tsx:1711-1742`, v1.20.0); antes seguía sonando una pista que esa pestaña no enseña.

**Reproducción en curso de macOS** (v1.44.0). La pista que suena se anuncia al sistema con
título, artista, álbum y carátula, y las teclas multimedia, los AirPods y el Apple Watch la
pausan, saltan a la siguiente o la anterior de la lista y la mueven en el tiempo
(`useMediaSession`, `hooks/useMediaSession.ts`). Sin carátula incrustada, el sistema no
recibe imagen. Desde v1.47.0 reproducir y pausar desde el sistema pasan por el Play/Pausa del
reproductor, así que también arrancan una pista parada (`useMediaSession.ts:40-45`;
`App.tsx:3614-3619`).

**Una pista parada se mueve con un clic** (v1.47.0). Un clic en la onda del reproductor con la
pista parada lleva allí el cabezal sin hacerla sonar, y Play arranca desde ahí, por ejemplo para
saltar un tramo dañado (`seekFrom`, `Player.tsx:255`; `scrub`, `hooks/usePlayer.ts:449-461`).
Play sobre una pista parada sigue desde el cabezal (`playPause`, `usePlayer.ts:415-436`).

**Una pista que falla** (v1.47.0). Si una pista que ya sonaba falla, se recarga una vez en el
mismo punto; si vuelve a fallar se prueba una conversión de rescate, y si tampoco se queda parada
hasta que el DJ pulse Play, sin bucles de recarga: como mucho 3 recargas por minuto
(`MAX_ERROR_RELOADS`, `ERROR_RELOAD_WINDOW_MS`, `lib/errorReloads.ts:14-15`; `usePlayer.ts:280-358`).
El editor de cues recarga una vez y después se para en Play (`useCueAudition.ts:170-183`).

Servidor propio con soporte real de rangos HTTP: el elemento `<audio>` busca
re-pidiendo un rango de bytes, y solo respeta el salto si el servidor responde 206
con `Content-Range` (`serveTrack`, `main/mediaProtocol.ts:93`, `:148-156`; registrado en
`main/index.ts:3086`). Desde v1.47.0 cada reproducción va atada a la versión del fichero con la
que empezó: si el fichero se reescribe, los rangos se rechazan (409) y la pista se recarga
(`mediaProtocol.ts:110-132`).

Chromium no decodifica AIFF, el formato por defecto de Surco. Desde v1.47.0 un AIFF suena al
momento: Surco lo sirve como un WAV por rangos, leyendo solo la cabecera, sin convertirlo entero
(`resolvePlayable`, `main/playback.ts:173-186`; `aiffAsWav`, `mediaProtocol.ts:208`;
`wavRangeStream`, `main/aiffWav.ts:245`). Vale para AIFF y AIFC sin comprimir (`NONE` o `sowt`) de
16, 24 o 32 bits, mono o estéreo (`parseAiff`, `aiffWav.ts:71-137`). El resto, y un AIFF cuyo WAV
pasaría de 4 GiB o cuyo FORM declara menos bytes de los que tiene, se sigue transcodificando entero
a un WAV temporal, que se borra cuando el fichero se reescribe. Por eso Surco sigue precalentando la
pista seleccionada tras 400 ms de reposo (`PREWARM_SETTLE_MS`, `usePlayer.ts:39`, `:382-389`).

**Comparación A/B sincronizada por fotograma.** El original y el reparado suenan a
la vez; el conmutador solo cambia cuál es audible. Los dos elementos arrancaban
con ~450 ms de desfase medido; corrigiendo solo en `timeupdate` quedaban 44 ms.
Se corrige cada fotograma con tolerancia de 20 ms, porque un A/B desincronizado
*«compara dos momentos distintos de la canción aunque siga sonando como una
comparación»* (`useDeclickAb.ts:69-93`).

### Salida de audio

Nuevo en v1.52.0. «Salida de audio», en Ajustes › General debajo de Idioma, elige el aparato por
el que suena Surco: «Predeterminada del sistema» y, debajo, los conectados, sin cambiar la salida
del resto del Mac (`settings.audioOutput`, `GeneralTab.tsx`). Se guarda como ajuste de este
equipo, no se sincroniza entre Macs, y se aplica a todo lo que suena: los decks, el
minirreproductor, las escuchas del editor de cues, la comparación de «Quitar clics» y el
recorte (`setSinkId`, `useMixDecks.ts`, `useCueAudition.ts`, `useDeclickAb.ts`,
`TrimSection.tsx`). Si el aparato se desconecta, Surco sigue por la salida del sistema y el
desplegable lo enseña atenuado con un icono de enchufe y «Sin conectar»; al volver a conectarlo,
el sonido vuelve a él.

### Preescucha por auriculares

Dentro del modo Reproductor (ver «Modo Reproductor, dos decks y un mixer») se puede oír una pista
por unos auriculares mientras la sala no la oye, como con el CUE de una DJM. Se activa eligiendo un destino en
Ajustes › General, en «Auriculares», debajo de «Salida de audio» (`settings.headphones`,
`GeneralTab.tsx:230-238`). Es un ajuste de este equipo, igual que la salida de audio, no se sincroniza
entre Macs y una copia de seguridad no lo lleva, porque el aparato y los canales son los de la
interfaz de este Mac (`MACHINE_STATE_KEYS`, `settings.ts:677-682`).

- **Qué ofrece el desplegable.** «Ninguno» (de serie), «Canales 3 y 4», «Dividido en un solo cable»
  y, aparte, cada aparato de salida por su nombre (`headphonesOptions`, `GeneralTab.tsx:95-131`).
  «Canales 3 y 4» sale atenuado cuando la salida de la sala tiene menos de 4 canales; mientras se
  mide sigue disponible, y si el aparato no se puede abrir cuenta como estéreo y se atenúa
  (`outputChannels`, `audioOutput.ts:122-132`; `disabled`, `GeneralTab.tsx:101`). Un aparato
  elegido y desenchufado sigue en la lista con el icono de enchufe y «Sin conectar», y uno que
  comparte aparato con la sala lleva la nota «Es la salida de la sala» (`GeneralTab.tsx:104-130`).
- **Los tres modos** (`route`, `headphoneBus.ts:127-171`).
  - «Canales 3 y 4». La sala sigue en los canales 1 y 2 de la salida de la sala y los auriculares
    salen por el 3 y el 4 del mismo aparato, para una interfaz con salida de cabina y de cascos.
    Necesita un aparato con 4 canales o más; con menos, el mixer suena como sin auriculares y el
    cue no suena en ningún sitio (`headphoneBus.ts:129-148`).
  - «Dividido en un solo cable». Una sola salida estéreo con la sala en el lado izquierdo y el cue
    en el derecho, para separarlos con un cable en Y o un adaptador. La sala sale en mono, la suma
    de L y R, para que ninguno de los dos lados pierda media pista (`headphoneBus.ts:149-162`).
  - Un aparato. El cue suena en un segundo contexto de audio con su propia salida, sin tocar la de
    la sala. Si el aparato se desenchufa, ese contexto se cierra, y al volver se abre de nuevo;
    si el aparato lo rechaza, los auriculares se quedan callados (`openPhones`, `follow`,
    `headphoneBus.ts:64-101`, `:163-171`).
- **En el mixer.** Con un destino activo aparece un botón CUE bajo los cuatro mandos de cada canal,
  que se enciende con el color de su deck, y entre los dos canales una columna con LEVEL arriba y
  MIX debajo, con un icono de auriculares a la izquierda de MIX y uno de altavoz a la derecha
  (`Channel`, `MixDecks.tsx:1761-1830`; `Phones`, `:1871-1925`; `Mixer`, `:1936-1946`). Se muestran
  mientras haya cualquier elección guardada, aunque el sonido quede en silencio (ver abajo), para que el mixer
  no cambie de ancho al cargar. Con «Ninguno» no hay CUE ni columna, y queda la raya de siempre
  (`headphones: headphonesOutput() !== null`, `useMixDecks.ts:638`, `:777`).
- **De dónde se toma el cue.** De cada canal después del ecualizador (Hi es el último filtro) y
  antes del fader del canal y del crossfader, como en una DJM, así que una pista se oye en los
  auriculares con su fader a cero y sin salir a la sala. El Trim y el EQ del canal sí cuentan
  (`strip.hi.connect(ear.input(...))`, `useMixDecks.ts:828-841`, `:767-775`).
- **MIX y LEVEL.** MIX va de lo cueado solo (izquierda) a la sala sola (derecha), con ley de
  potencia igual: el cue sube con el coseno y la sala con el seno, así que en el centro ambos
  suenan a 0,707 y el volumen no se hunde a media vuelta (`setMix`, `headphoneBus.ts:42-45`). LEVEL
  es el volumen de todo lo que oyen los auriculares, tras la mezcla (`level`, `:33`, `:40`, `:179`).
  La columna enseña el reparto en porcentajes, y doble clic en LEVEL lo devuelve a 75 %
  (`PHONES_LEVEL_REST`, `MixDecks.tsx:123`). Los valores de partida son CUE apagado en los dos
  canales, MIX en el centro y LEVEL en 0,75. No se guardan, y cada vez que se monta el mixer, y al
  salir del reproductor, vuelven a estos (`FRESH_PHONES`, `useMixDecks.ts:399`, `:2646`).
- **El cue nunca llega a la sala.** Los auriculares no caen nunca a la salida del sistema, que es
  la de la sala. Quedan en silencio, con el CUE y la columna a la vista, en cuatro casos
  (`cueOutput`, `headphones.ts:26-29`; `headphoneBus.ts:62-63`).
  - Si el aparato elegido es el mismo por el que suena la sala. Un aparato concreto conectado se
    compara solo por su identificador, porque Chromium puede dar el mismo grupo a dos salidas de un
    mismo equipo (altavoces y toma de auriculares). Solo «Predeterminada del sistema», que cuenta
    como la sala cuando no hay otra elegida o la elegida no está conectada, se resuelve a un
    aparato real: primero por su nombre, que es el final de su etiqueta tras un prefijo que Chromium
    puede traducir (el más largo si hay varios), y si no coincide uno solo, por
    el grupo (`groupId`) cuando lo tiene un único aparato. Si sigue sin resolverse, todos los
    aparatos cuentan como la sala y callan, el lado seguro (`sharesRoomDevice`, `audioOutput.ts`).
  - Mientras no se ha listado ningún aparato. Hasta que la primera enumeración responde, un aparato
    se trata como el de la sala. Se vuelve a decidir con cada cambio de aparatos y con cada cambio
    de la salida de la sala (`watchRoomDevice`, `headphones.ts:31-65`).
  - En «Canales 3 y 4» con una salida de menos de 4 canales, aunque el ajuste se hubiese guardado
    antes (`headphoneBus.ts:129`). Si la salida de la sala cambia después, el ruteo se rehace en
    el aparato nuevo (`sinkchange`, `useMixDecks.ts:896-899`).
  - Si el aparato rechaza abrirse o desaparece (`openPhones`, `headphoneBus.ts:76-78`).
  - En esos casos la columna y los CUE siguen en su sitio, con el mismo tamaño, pero atenuados
    (`aria-disabled`), y el CUE dice «Los auriculares no tienen salida» (`cueLive`,
    `HeadphoneBus.live`). Que el cue suene de verdad lo dice el bus: cable dividido siempre,
    canales 3 y 4 solo con 4 o más canales, un aparato solo cuando su contexto ya llegó a él.
  - Un cambio de aparatos que deja la salida como estaba no vuelve a rutar el bus, porque rutar
    corta la sala un instante; y al cambiar la salida de la sala, el destino vuelve a estéreo
    antes de cada cambio de salida (también al conectar o desconectar el aparato, y en el primero del
    mixer) y se ensancha cuando el cambio termina, haya o no `sinkchange` (`onSinkSwitch`,
    `audioOutput.ts`; `routeBus`, `useMixDecks.ts`).
- **Con «Ninguno» no cambia nada.** El mixer es el de antes, no cuelga nada de los canales, no se
  crea ningún contexto más y no hay CUE ni columna (`useMixDecks.ts:754-756`, `:777`).
- **Reposo.** El contexto de los auriculares duerme y despierta con el del mixer, para no gastar
  nada con los decks parados (`useMixDecks.ts:856-873`, `:1843-1852`).
- **Sin comprobar con aparatos reales.** «Canales 3 y 4» y «Dividido en un solo cable» no se han
  probado con una interfaz de verdad, solo en tests. Tampoco se ha comprobado con
  aparatos reales que el nombre o el grupo de la entrada por defecto lleven al aparato al que
  apunta; es lo que decide el silencio de arriba. Tampoco se ha comprobado con aparatos reales un
  cambio de aparato (enchufar o quitar una interfaz) con el contexto de 4 canales abierto. No hay que prometerlo en la web hasta probarlo.

### Modo Reproductor, dos decks y un mixer

Nuevo en v1.49.0. Un conmutador «Lista | Reproductor» en la barra de herramientas, o ⌘⇧P, pone sobre
la lista dos decks y un mixer para probar una mezcla antes de pincharla (`playerMode`, `inPlayer`,
`App.tsx:1046`, `:3014`; `togglePlayer`, `shortcutDefaults.ts:98`; `MixDecks.tsx`,
`hooks/useMixDecks.ts`). Es un modo para toda la app y no se guarda, así que Surco siempre abre en Lista.

- **Solo sobre la pestaña de un programa de DJ.** Los decks leen la onda, los cues y la rejilla de
  la biblioteca, así que el modo existe en rekordbox, Traktor, Engine DJ, Serato y VirtualDJ, no en
  Tracks ni en Apple Music. Entrar desde una de esas dos abre el último programa usado y salir
  devuelve a ella; sin ningún programa activo el conmutador queda apagado con «El reproductor
  necesita la onda y la rejilla de una biblioteca DJ» (`enterPlayer`, `leavePlayer`, `playerOff`,
  `App.tsx:5122-5143`). «Para revisar» no sale en el reproductor, que abre «Todas las pistas».
  Mientras tanto el editor está oculto y la lista va compacta, sin ondas por fila ni botón de
  filtros; el filtro puesto en Lista se sigue aplicando y sale como pastillas con su ✕ (ver
  «Menú de filtros»).
- **Cargar.** Se arrastra una fila a un deck, se hace doble clic (carga en B), Intro (B) o ⇧Intro (A)
  sobre la fila, ⇧← o ⇧→ con la pista elegida, o «Cargar en A» y «Cargar en B» en el menú de la fila
  (`TrackList.tsx:1300-1325`; `loadRowA`, `loadRowB`, `rowTakesDeck`, `App.tsx:5270-5281`;
  `TrackContextMenu.tsx:543`; `shortcutDefaults.ts:150-151`). Una fila sin archivo o que no está en la
  biblioteca del programa no se carga y el menú dice por qué. Al entrar, la pista elegida va al deck A
  si está vacío. Si al entrar suena el minirreproductor, su pista pasa al deck A en el punto donde
  iba y sigue sonando, y el minirreproductor se cierra (`mix.handOver`, `App.tsx:5348`;
  `handOver`, `useMixDecks.ts:2368`). «Probar la mezcla» en Matching carga la pista del editor en A y la sugerencia en B
  (ver «Matching» en §11). «Editar» en un deck, o ⌘Intro con una fila elegida, vuelve a Lista con esa pista en el editor.
  El título de un deck se arrastra a una playlist del árbol como una fila de la lista, y la pista se
  añade a esa playlist; no se añade otra vez a la playlist abierta que ya la tiene (v1.50.0;
  `draggable`, `MixDecks.tsx:1172`; `lib/reorderDrag.ts`).
- **Cada deck.** Carátula (la misma de su fila, también la de Apple Music cuando el archivo no lleva;
  `coverOf`, `App.tsx:5482`), título, tiempo que queda, tono y BPM; la onda de toda la pista con sus cues;
  ocho hot cues de la A a la H con su color y su tiempo; la onda de cerca con una línea por golpe y
  zoom; Play, Cue y los pasos de CALL; Loop de 8 golpes que se parte o se dobla entre 1 y 32; Salto
  adelante y atrás de 1 a 32 golpes; tempo con fader y rango de ±6, ±10 o ±16 %, frenar y acelerar
  mientras se mantiene, Sync, Master («Marcar el tempo») y Key lock (`HOT_KINDS`, `BEAT_SIZES`,
  `RANGES`, `MixDecks.tsx:98-100`, `:1271-1330`, `:745-900`). Quantize, encendido de serie, es uno para los dos decks y
  lleva al golpe cada salto de cualquiera de ellos (`MixQuantize`, `:1824-1841`;
  `quantized`, `useMixDecks.ts:1465`). Sync sigue el tempo y el golpe del
  Master, y corrige un desliz doblando el tempo del que sigue, como con el jog (`useMixDecks.ts:36-81`).
  «Alinear los drops» mueve el deck que sigue para que su drop caiga sobre el del Master. En los
  dos decks toma el drop más cercano al cabezal, así que el que sigue da un empujón hasta la parte
  donde se dejó y no vuelve a la intro (v1.51.0; `nearest`, `alignDrops`, `useMixDecks.ts`;
  `AlignDrops`, `MixDecks.tsx:399`). Los dos decks van en espejo alrededor del mixer.
- **Mixer.** Por canal, Trim hasta +9 dB, Hi, Mid y Low hasta +6 dB, vúmetro y fader; entre los dos,
  el crossfader (`TRIM_TOP_DB`, `EQ_TOP_DB`, `MixDecks.tsx:106-107`; `Channel`, `Crossfader`,
  `:1653-1786`). La salida pasa por un limitador para que dos bombos a la vez no saturen
  (`LIMIT_DB`, `useMixDecks.ts:82-93`). «Guardar la pareja» guarda las dos pistas como Matching
  (`SavePair`, `MixDecks.tsx:1788`).
- **Teclas.** Las de Performance de rekordbox, solo en este modo. Z y N reproducen A y B, A y H su Cue,
  Q e Y su Sync, 1 a 4 y 6 a 9 los pads A a D de cada deck (`shortcutDefaults.ts:145-172`).
- **Ondas, cues y rejilla del programa.** Cada deck lee lo que el programa analizó de la pista
  (`cues:trackCues`, `cues:deckLead`, `useMixDecks.ts:1189-1192`). Si el programa no la ha analizado,
  rekordbox, Traktor y VirtualDJ usan la rejilla que mide Surco, la misma del editor de cues, con el
  aviso «Rejilla de Surco. <programa> aún no ha analizado esta pista»; el deck suena mientras se mide,
  hasta 30 s, y se queda con esa rejilla hasta que se vuelve a cargar (`surcoGrid`,
  `lib/cuePrograms.ts`; `measuring`, `MEASURE_WAIT_MS`, `useMixDecks.ts:362`, `:1196`, `:1250`). Engine
  DJ y Serato no tienen rejilla de Surco, y sin análisis el deck dice «Esta pista no está analizada en
  <programa>» en vez de la onda de cerca (`surcoGrid: false`; `mix-not-analysed`,
  `MixDecks.tsx:370-379`).
- **Motor de audio propio.** Una pista se descodifica con ffmpeg, la misma descodificación que dibuja
  la onda, para que sonido e imagen compartan reloj, y suena desde memoria
  (`deckPcmStream`, `main/deckPcm.ts`; `loadDeckPcm.ts`; `deckVoice.ts`). **Suena mientras carga**
  (v1.50.0): el deck se puede tocar en cuanto tiene descodificados sus primeros segundos, sin esperar
  a la pista entera. Play y Cue responden al momento; un hot cue, un clic en la onda, un salto o un
  loop que caería en una parte aún no descodificada no hace nada; lo pulsado antes de que el deck
  pueda sonar se cumple en orden. «Probar la mezcla», «Alinear los drops» y el paso del
  minirreproductor al deck A esperan a las pistas enteras (`decodedMs`, `useMixDecks.ts:134`;
  `decodedWhole`, `:1194`). Key lock usa
  signalsmith-stretch en un AudioWorklet (`createStretch`, `lib/deckEngine/stretch.ts`); si no
  arranca, el deck suena sin bloqueo, con el tono moviéndose con el tempo (`noKeyLock`,
  `deckVoice.ts`). **Una pista larga no cabe en memoria.** Pasados 660 s a 44,1 kHz (unos 606 s a
  48 kHz y 303 s a 96 kHz, porque cuenta muestras a la frecuencia del dispositivo), como un set grabado,
  suena desde el fichero por un elemento de audio, sin key lock (`MAX_VOICE_FRAMES`,
  `elementVoice.ts:7`; `keyLockAvailable: !streamed`, `useMixDecks.ts`).
- **Nada suena fuera de pantalla.** Salir del reproductor, sea con el conmutador, ⌘⇧P, «Editar» en un
  deck, Escape con los dos decks vacíos o al llegar a Tracks o Apple Music por otro camino, expulsa
  los dos decks, deja el mixer como al montarlo y apaga Encaje (`mix.eject`, `App.tsx:5170-5182`).
  Escape con un deck cargado no sale, para no cortar una mezcla (`App.tsx:6678-6686`). Una revisión o
  Copias abiertas desde el reproductor tapan los decks sin vaciarlos, pero los paran
  (`decksHidden`, `App.tsx:5187-5191`).

- **Aviso al salir con música** (v1.54.0). Salir de Surco mientras suena el reproductor de la lista o un deck pregunta antes «¿Salir de Surco?», con la pista
  que se dejará de oír, o «Se dejarán de oír los dos decks», y «Salir» o «Seguir escuchando», que es
  la salida segura y la que toman Intro y Escape. Las preescuchas no cuentan. Si además hay
  conversiones, un USB o cues sin guardar sale el aviso de siempre, y todos los avisos de salir tienen
  ahora el mismo dibujo de alerta (`quit.playing*`, `QuitConfirm.tsx:264`; `e416d361e`, `099292ca4`).
- **Más pistas a la vista** (v1.54.0). La lista del reproductor va siempre compacta y sus filas miden
  28 px, con los cues sobre la mini onda en una línea y la carátula a 22 px (`estimatedRowPx`,
  `ListRow.tsx:33`; `84d89d98a`). Con clic derecho sobre los decks, o en el menú Ver, «Ondas apiladas»
  quita los carriles de onda apilados sobre los decks; se guarda en los ajustes y de serie se ven
  (`showStackedWaves`, `main/settings.ts:191`; `view.stackedWaves`, `MixDecks.tsx:2399`; `appMenu.ts`).
  Medido en la app compilada a 1.560 × 1.150 px: de 14 filas a la vista a 17 con la fila de 28 px y a
  23 sin los carriles.
- **Decks y lista, de un vistazo** (v1.54.0). Las filas de las pistas cargadas se tiñen del color de
  su deck (azul A, ámbar B) y llevan su letra en lugar del número de fila (`82b03496e`,
  `a9d26b390`). Con un deck de referencia, la pastilla de tono de las pistas que encajan con él se
  rellena de verde y las demás se apagan, en vez de un punto en cada fila (`keyFit`,
  `TrackList.tsx:487`; `a2faeb986`). El tempo del deck lleva un decimal, como un CDJ (`19486946a`).
  Los pads A a H y las marcas de la onda de toda la pista responden al pulsar, sin hueco muerto entre
  pads y con 24 px de zona en cada marca; el editor de cues no cambia (`0719dca77`). La parte de la
  onda de toda la pista que aún no se ha descodificado se ve apagada, porque un salto allí espera a la
  descodificación (`mix-overview-undecoded`, `MixDecks.tsx:1347`; `89e8c4c02`).

**«Encaje con»** (v1.49.0). En la barra de la lista, un segmentado «No · Auto · A · B» (en la app,
«No» en vez de «Off») enciende Encaje y elige el deck de referencia. Auto toma el Master si tiene
pista y si no el deck cargado, A o B lo fijan, y una línea bajo la letra dice a cuál sigue Auto
(`FitReference.tsx`; `referenceDeck`, `lib/fitReference.ts`; `App.tsx:3021-3023`). Arranca en «No» cada
vez que se entra, para que cargar una pista no reordene una playlist que el DJ numeró a mano. Con
Encaje encendido y algún deck cargado la lista pasa a ordenarse por la columna «Encaje», una vez por
activación; un orden que el DJ elija después se respeta, y el de antes vuelve al apagarlo o al vaciarse
los dos decks (`orderOnDecks`, `lib/orderOnDecks.ts`; `fitActive`, `App.tsx:3071`). La nota de cada
fila va de 0 a 100 y pesa el tipo (base o cantada) un 45 %, el tempo un 25 %, el tono un 20 % y el
sonido un 10 %, y desde v1.54.0, solo cuando la pista del deck tiene una subida larga hasta el drop
(16 compases o más, `LONG_RISE_BARS`), entra también la subida, con el mismo peso que el tempo y
los pesos repartidos de nuevo: una candidata con una subida parecida suma y una sin
medir cuenta como neutra (`rise`, `FIT_WEIGHTS`, `shared/fit.ts:15`; `riseBars`, `shared/rise.ts`;
`main/risesIpc.ts`, que la lee de la onda de color ya guardada sin descodificar); un tipo complementario suma, así que con una base en el deck suben las cantadas y al
revés; un tono compatible suma; el tempo vale menos cuanto más hay que moverlo y nada pasado un 6 %;
lo que no se puede juzgar cuenta como neutro; una pareja guardada vale 100 y una que el DJ pincha
seguida sube a mitad de camino hacia 100 (`FIT_WEIGHTS`, `TEMPO_LIMIT`, `fitScore`, `shared/fit.ts`;
`useFitScores`, `hooks/useFitScores.ts`). Los pesos son un juicio del 07/12 sobre el historial del DJ
(sus parejas guardadas son complementarias en tipo el 86 % de las veces y casan en tono solo el 15 %),
no un ajuste medido (`shared/fit.ts:8-10`). **El tipo y el sonido salen de «Suenan parecido»** (§11,
«Matching»). Con ese ajuste apagado, o con pistas aún sin escuchar, esas dos partes cuentan como
neutras y la nota solo se mueve por tono, tempo y parejas (`useFitScores.ts:52-55`). La fila lleva un
micrófono en las cantadas y «Sin escuchar» donde no se sabe (`FitCells.tsx`).

**Columna «#» y «Guardar este orden»** (v1.49.0, llamado «Renumerar» hasta v1.54.0). Las columnas del reproductor empiezan por «#», con el puesto
de cada pista en el orden propio de la playlist sea cual sea el orden de la lista, y una pista que la
playlist tiene dos veces lleva los dos puestos. En las demás listas del reproductor (recientes, todas
las pistas, una lista inteligente o un ranking) lleva el puesto en el orden propio de esa lista, que
no se puede renumerar (v1.51.0; `ownPositions`, `lib/playlistView.ts`; `listPositions`, `App.tsx`). Pulsar «#» vuelve al orden de la
playlist. Con clic derecho en «#», «Guardar este orden» escribe en la playlist del programa el orden que se ve
en pantalla, en rekordbox, Traktor, Serato, VirtualDJ y, desde v1.54.0, Engine DJ, y tras escribirlo la lista vuelve a «#»
(`RenumberMenu`, `TrackListHeader.tsx:199-256`; edición `reorder`, `renumberInRekordbox`,
`App.tsx:5888-5907`). Se atenúa con el motivo en estos casos y en este orden, «Esta lista no se puede
reordenar» (una lista inteligente o un crate de Serato repartido en dos discos; Engine DJ reordena
desde v1.54.0), «Vacía la búsqueda para guardar este orden», «Hay pistas de la playlist que no se ven» (una fila
sin archivo, que acabaría al final) y «La lista ya está en el orden de la playlist»
(`renumberReason`, `lib/playlistView.ts`). Con el programa abierto espera
en su cola como cualquier edición. Hasta v1.54.0 solo existía en el modo Reproductor; desde v1.55.0
está también al pie del menú de orden de Lista sobre una playlist (§12, «Otros»).

**Columnas a elegir** (v1.51.0). Con clic derecho en los nombres de las columnas del reproductor
sale «Columnas»: Vista previa y Carátula; Título, Artista, Álbum, Género, Sello, Remixer, Nombre del
mix y Año; Tiempo, BPM, Tono, Puntuación y Comentarios; Tipo de archivo (la extensión), Tasa de bits y
Frecuencia de muestreo; Fecha de adición, Reproducciones y Encaje. Título y Carátula no se quitan, y «Restablecer las columnas por
defecto» vuelve a las de serie (`MENU_GROUPS`, `LOCKED`, `DEFAULT_COLUMNS`, `lib/playerColumns.ts`;
`TrackListHeader.tsx`). Doble clic en el nombre de una columna de texto la ajusta a lo que contienen
sus filas, el Título con las marcas que lleva detrás (`fitColumn`, `TrackListHeader.tsx`;
`lib/columnLayout.ts`). Las columnas elegidas y los anchos ajustados se guardan en los ajustes. Fecha de adición
se atenúa en las listas cuyas filas no tienen fecha, y una fecha sin hora se lee como ese día local,
el que muestra rekordbox. Reproducciones, que en la cabecera se lee «Reprod.», va apagada de serie, lleva la
cifra sola a la derecha, ordena con un clic en su nombre y deja la celda vacía en una pista sin
reproducciones; si no las tiene ninguna, el nombre se atenúa (`row-col-plays`, `TrackList.tsx`; `hasPlays`,
`lib/playlistView.ts`). kbps y kHz se leen del archivo solo cuando la fila ha salido en pantalla.
Vista previa, la onda de cada fila, va encendida de serie salvo para quien apagó las ondas de la lista.

### Rendimiento

- **Listas largas** (v1.16.0). Pasadas 500 filas, la lista solo monta las que están
  cerca de la pantalla (`VIRTUALIZE_MIN_ROWS`, `TrackList.tsx:136`; `@tanstack/react-virtual`).
  Medido en la app el 28/10: con 8.250 pistas el scroll pasa de 13-15 a ~60 fps y la
  memoria de 1 GB a ~100 MB; con 20.000 queda en ~20 fps, así que **no prometer fluidez
  con colecciones de ese tamaño**. Teclado, selección, reordenar arrastrando y el gesto para
  quitar una fila funcionan igual; Inicio, Fin y la paleta traen a la vista una fila aún no
  montada (`revealRowRef`, `useListNavigation.ts`).
- **Esqueletos al leer** (v1.16.0). Mientras se lee una playlist o la lista de playlists se
  ven filas fantasma con la forma de las reales (`TrackListSkeleton.tsx`,
  `source-tree-loading` en `SourceTree.tsx:374`).
- **Importación en red:** 560 carpetas en un SMB cuestan ~20 s de round trips
  aunque esté caliente, pero el primer fichero se conoce en ~1 s. Las filas se
  publican según se identifican (`expand.ts:47-79`).
- **Ventana negra al arrancar:** `ready-to-show` disparaba a los 232 ms mientras
  el primer frame llegaba a los ~4000. Con `paintWhenInitiallyHidden` la ventana
  aparece justo después del primer frame (`main/index.ts:427-439`).
- **Limitador de análisis** con tres prioridades: seleccionar una pista y darle a
  play ponía cinco pasadas de ffmpeg a la vez, y la onda que el DJ estaba
  esperando era la que más sufría (`analysisLimiter.ts:4-9`).
- **Caché de análisis** por ruta+mtime, con una garantía: cualquier fallo recae en
  cálculo en vivo, así que la caché solo puede acelerar, nunca cambiar un
  resultado (`analysisCache.ts:200-206`). Desde v1.55.0 cada entrada se escribe entera en un
  temporal al lado y se renombra encima, así que una lectura encuentra la de antes o la de
  después, nunca una cortada que tomaba por ausente y volvía a medir la pista; un solo escritor
  por entrada deja siempre el último valor pedido, y mientras Windows retiene el fichero las
  lecturas reciben ese valor de memoria (`TEMP_SUFFIX`, `:69-78`; `24e102270`, `c9763c2ac`,
  `6cb913060`). Los temporales viejos se borran en la limpieza (`:375-380`). Al abrir una pista, lo que ya está en
  caché (onda, espectro, loudness, clics, BPM y clave) se pinta sin esperar turno
  (`audio:peek`, `useDiskCacheSeed.ts`), y lo que falta arranca en el acto, sin
  la espera fija de antes.
- **Fechas recordadas entre arranques** (v1.19.0). La caché se busca con la fecha de
  modificación vista la última vez en vez de preguntársela al disco: en un NAS pedir 2.000
  fechas antes de enseñar la lista costaba 11-19 s (medido el 01/11). Cada fecha servida así
  se comprueba en segundo plano una vez por sesión, una fila cuyo fichero cambió se vuelve a
  leer, una que desapareció sale de la playlist, y antes de convertir se pregunta siempre al
  disco (`fileSignatures.ts`).
- **Auto-match recordado** (v1.19.0). El resultado de cada fichero se guarda y se repite
  mientras el fichero y sus etiquetas no cambien, y se vuelve a buscar si cambian las
  fuentes (`useAutoMatch.ts:163`). La cola solo busca las filas que dejan a la vista el
  filtro y la búsqueda.
- **Apple Music al momento** (v1.19.0). Las playlists se enseñan como se listaron la última
  vez y Music se relee al abrir su pestaña, no en cada vuelta a la ventana
  (`appleMusicPlaylistCache.ts`); las carátulas ya traídas salen de su copia y solo se pide a
  Music el resto (`artworkCopies.ts`).
- **Auditoría de rendimiento de v1.48.0** (`docs/PERFORMANCE_AUDIT.md`, resumen en
  `docs/PERFORMANCE_RESULTS.md`). Las cifras son del Mac Apple Silicon del desarrollador con el
  build de producción sin empaquetar y bibliotecas sintéticas; sirven para comparar antes y
  después en esa máquina, no como valores absolutos.
  - **Ventana en reposo sin trabajo.** Los anillos del estado vacío laten tres veces y se paran,
    en vez de latir sin fin (`empty-disc-ping … 3 both`, `index.css:1340-1346`). Con la ventana en
    reposo sin pista elegida, GPU y renderer pasan de 3,5 % y 1,3 % a 0,0 %.
  - **Lista repintada como mucho cada 500 ms** mientras llegan resultados de análisis; el primero
    tras un rato sin resultados se pinta en el siguiente fotograma (`LIST_REFRESH_MS`,
    `hooks/useTracksView.ts:27-31`, `:118`). En un barrido de 20.000 pistas, la CPU del renderer
    baja de ~60 % a ~17-19 %, su memoria de 0,9-1 GB a 0,6-0,7 GB, y el análisis avanza un 15 % más
    rápido.
  - **Poda de la caché por tramos.** Recorrer la caché de análisis para podarla o medirla va de
    256 entradas en 256 en vez de lanzar una consulta al disco por entrada a la vez (`SLICE`,
    `inSlices`, `main/analysisCache.ts:211-221`). Arrancar con 150.000 entradas en caché deja la
    app usable en 357-457 ms en vez de 1.020-1.054 ms, el peor bloqueo del proceso principal baja
    de 517-546 ms a 11-30 ms y su memoria de ~620 MB a ~355 MB.
  - **Traktor sin lecturas de disco por fila.** El nombre del disco de arranque se lee una vez por
    cada lectura de la colección de Traktor, no una vez por pista, y una respuesta vacía no se
    guarda (`bootVolume`, `main/traktorCueSource.ts:65-70`); las instalaciones de Traktor solo se
    buscan si falta la colección elegida en Ajustes. Abrir 20.000 pistas de Traktor deja las
    lecturas de cues del proceso principal en 188-203 ms en vez de 701-705 ms.
  - El propio informe dice que ningún cambio se probó en la app empaquetada ni con la biblioteca
    real de un usuario. Lo pendiente es la escritura en lote de rekordbox (6,7 s de bloqueo,
    conocida) y medir Engine DJ, Serato y VirtualDJ con bibliotecas grandes.

### Otros

**El Mac no se duerme mientras Surco convierte** (v1.52.0). Mientras haya una pista o un lote en
marcha, incluidas las esperas entre pistas y la escritura final de las bibliotecas DJ, Surco
impide el reposo del sistema; la pantalla sí se puede apagar (`powerSaveBlocker`,
`main/keepAwake.ts`). Lo suelta 30 s después de lo último, y un trabajo que lleva 2 horas sin
avanzar deja de retenerlo, así que uno colgado no deja el Mac despierto toda la noche
(`GRACE_MS`, `STALL_MS`, `keepAwake.ts:14`, `:20`).

- **Búsqueda en cualquier alfabeto** (v1.48.0). El texto con el que se busca en la lista, se
  emparejan resultados de Discogs, se buscan duplicados y se lee un tracklist se pliega quitando
  acentos, en minúsculas, con «&» como «and» y los separadores como un espacio. Hasta v1.47.x ese
  plegado dejaba solo letras latinas y números, así que un título en cirílico, griego, japonés o
  hindi se quedaba vacío y no se podía buscar. Ahora conserva las letras de cualquier alfabeto y
  las marcas que forman parte de la letra en kana, hangul, escrituras índicas y tailandés; en
  cirílico la й no se confunde con la и ni la ї con la і, y la ё se busca como е (`foldText`,
  `lib/normalizeText.ts:6-25`).
- **77 comandos con atajo rebindable** en macOS (76 en Windows), con detección de conflictos que bloquea
  el guardado (`shared/shortcutDefaults.ts:28`). Entre ellos ⌘I, que abre la ventana
  Info con la ficha técnica del archivo (también desde la paleta, el menú de la pista
  y el menú Archivo).
- **Errores traducidos:** los errores del proceso principal y los títulos de sus
  diálogos salen en el idioma del usuario, no en castellano fijo (`main/i18n.ts`).
- **El editor dice qué hará al convertir.** Recorte, clics y volumen plegados
  muestran una frase con lo que pasará en la conversión, y la de clics también una pastilla
  con los que se estiman. Tras convertir, un solo enlace ofrece
  limpiar a la vez el original, los ficheros sustituidos y la copia vieja de Apple
  Music. Desde el 30/11 (v1.46.0) el botón dice una sola palabra, con una pista y con una
  selección: «Convertir», «Actualizar», «Añadir» o «Sustituir» (`exportButtonLabel`,
  `exportLabel.ts:34-59`); el formato va en la mitad de la flecha. Desaparecen «Convertir de
  nuevo» (también «a AIFF»…), «Actualizar de nuevo», «Actualizar etiquetas y audio», «Actualizar
  igualmente», «Sustituir igualmente» y la cuenta
  de seleccionadas. El vocabulario
  es único en toda la app: Convertir, Actualizar (cuando se copian los bytes, y
  en un fichero que se reescribe en su sitio y en su formato aunque un filtro toque el audio,
  `exportLabel.ts:48`), Volumen, Dudosa, Por confirmar (emparejamiento sin corroborar),
  Emparejar y Agrupación. Seleccionar todo, rellenar, vaciar y papelera viven
  también en el menú Pistas.
- **Ocho idiomas** en la app: español, inglés, alemán, francés, portugués de
  Brasil, japonés (nuevo en v1.14.0), catalán e italiano (`LanguagePref`, `shared/types.ts:22`). Por
  defecto sigue el idioma del sistema.
- **Plataformas:** macOS (Apple Silicon e Intel, notarizado), Windows (NSIS) y
  Linux (AppImage — el único target que electron-updater puede actualizar en
  sitio).
- **Descarga desde la web.** El botón de getsurco.app elige el instalador del sistema y, en Mac, de
  su chip, con la lista de versiones de la API de GitHub. Esa API da 60 consultas por hora y por
  IP, y una oficina o un operador móvil las agotan, así que desde v1.55.0, si falla, el botón arma
  la URL directa del instalador con la versión de la app con la que se construyó la web
  (`directInstallerUrl`, `apps/web/src/components/DownloadButton.tsx:115-128`; `a0ef4ad0d`). En Mac
  la línea de debajo dice «¿Tu Mac es Intel o tiene macOS 12?» (o «Apple Silicon» desde un Intel),
  en su propia línea, con un enlace al instalador del otro chip y otro a la v1.2.3, la última que
  abre en macOS 12 (`download.otherMac`; `MONTEREY_VERSION`, `apps/web/src/lib/os.ts:75`;
  `cee3ca0d6`).
- **Firma:** macOS va notarizado por Apple (`electron-builder.yml`, `notarize:
  true`). Windows no lleva firma de código, así que SmartScreen avisa la primera
  vez por tratarse de una app nueva.
- **Actualizaciones automáticas** con re-comprobación cada 2 horas y backoff de
  60 s → 5 min → 15 min. Nunca avisa por estar sin conexión: *«no tener wifi es
  vida normal, no una incidencia»*.
- **Canal beta opcional** (Ajustes → General, `betaUpdates`). Apagado por
  defecto. Las betas se publican en el mismo repositorio marcadas como
  prerelease, y `electron-updater` sólo las ofrece con `allowPrerelease`
  (`index.ts`), así que quien no lo active no puede recibir una. El ajuste es
  por equipo (`LOCAL_KEYS` en `settings.ts`): el mismo usuario puede probar en un
  portátil y dejar el equipo de directo en estable. `brew install` sigue
  instalando siempre la última estable.
- **Sin telemetría por diseño**, sin cuenta y sin nube. El renderer va en sandbox
  con lista blanca de ficheros: sin ella, un renderer comprometido podría leer
  cualquier fichero del disco a través de un `<audio src>` (`mediaAccess.ts:1-8`).
- **Nada se borra sin avisar.** Todo borrado va a la papelera del sistema si el disco la
  guarda, y si no (un NAS, o cualquier unidad de Windows, que responde 0 a `statfs`) a
  Copias de seguridad (`trashSupport.ts:7-16`). Los borrados automáticos (quitar duplicados
  en la revisión, la copia vieja de Music, quitar de la lista) pasan por `trashRecoverably`
  y guardan su copia sea cual sea el ajuste (`recoverableTrash.ts:24,34-46`); si Copias de
  seguridad no puede guardarlo, el borrado falla y el fichero se queda. El que confirma el
  usuario en el diálogo de papelera o de limpiar pasa por `trashAsConfirmed`
  (`shellIpc.ts:33-36`, `recoverableTrash.ts:61-78`): con «Nunca» y un disco sin papelera
  se borra del todo, pero solo si el diálogo lo dijo y el usuario lo confirmó; sin esa
  confirmación main se niega. El diálogo dice antes adónde irá cada fichero (claves
  `confirm.trash*Backups*`, `*Mixed*` y `*Permanent*`, `useConfirmFlows.ts:199-236`).
  Desde v1.37.0, «Mover a la Papelera» no abre el diálogo cuando todos los ficheros tienen
  papelera del sistema, porque desde ahí se recuperan. Desde v1.41.0 tampoco lo abre con un
  fichero en un disco sin papelera (un NAS, una unidad de Windows) mientras «Qué se guarda» no
  esté en «Nunca». El fichero va a Copias de seguridad y el aviso «N pistas movidas a Copias»
  lleva «Deshacer», que lo restaura desde Copias y devuelve su fila a la lista
  (`recoverable`, `useConfirmFlows.ts:494`; `offerTrashUndo`, `App.tsx:2153`;
  `trashRecoverably` devuelve el id de la copia, `recoverableTrash.ts:34-46`). Un segundo
  borrado no se lleva el «Deshacer» del primero (`1037daba7`). Sigue preguntando con «Nunca» y
  algún fichero sin papelera, porque ese borrado sería definitivo, y siempre al mandar a la
  papelera los rips marcados (`askTrash(…, { alwaysAsk: true })`, `App.tsx:2976`; `useConfirmFlows.ts:286`).
  **Un fichero que usa un programa no va a la papelera** (v1.46.0). «Mover a la papelera» y
  «Limpiar el archivo anterior» le preguntan a main, que mira él mismo las bibliotecas de los
  programas de DJ, sin fiarse del renderer, y a Apple Music una sola vez para toda la selección
  (`holdsOf`, `shellIpc.ts:64`, `shell:trash` en `:94`, `shell:trashHolds` en `:163`). Se
  queda el fichero que lista un programa de DJ, el de una biblioteca que no se puede leer y el que
  Music reproduce; un Music que no responde no lo retiene. El resto de la selección se va, el
  diálogo cuenta solo lo que se va y una línea dice por qué se quedó cada uno, «“nombre” se
  queda. Lo usa un programa de DJ.», «Lo usa Apple Music.» o «Surco no ha podido comprobar tus
  programas de DJ.» (`KEPT_KEY`, `useConfirmFlows.ts:314-318`; test `useConfirmFlows.test.tsx:1352`).
  En la pestaña de Apple Music es distinto desde v1.47.0: «Eliminar» siempre pregunta, saca antes
  la pista de Music y de los programas de DJ y no tiene «Deshacer» (§11, «Eliminar desde la
  pestaña de Apple Music»).
- **Avisos de convertir silenciables** (v1.37.0). Los avisos antes de sobrescribir un
  original o de recodificar en su sitio un fichero con pérdida llevan «No volver a
  preguntar», que guarda `silenceInPlaceWarning` y `silenceLossyWarning` en este equipo
  (`consentTo`, `useConfirmFlows.ts:174-177,273-276`). «Volver a mostrar los avisos», en
  Ajustes › Avanzado, los recupera (`settings/AdvancedTab.tsx:196`).
- **Copias de seguridad** (antes «Originales»). Guarda el fichero que una conversión
  reescribe, el que un cambio de formato deja atrás y el que se borra en un disco sin
  papelera, 7 días y hasta 2 GB por defecto, y deja siempre 5 GB libres en el disco
  (`shared/trash.ts`). **El ajuste «Qué se guarda»** se aplica desde v1.7.1 (hasta v1.7.0
  el arranque instalaba el guardián sin él y los tres niveles guardaban siempre): el
  arranque pone el almacén detrás de `policyKeeper` (`main/index.ts:229`,
  `originalKeeper.ts:85-97`). «Siempre» guarda todo, «Solo si cambia el audio» se salta las
  reescrituras que copian el audio sin tocarlo (solo etiquetas) y «Nunca» no guarda nada al
  convertir, normalizar ni cambiar de formato una vez la autocomprobación da todo por bueno.
  Desde el 31/10/2026, con «Nunca» el original que una conversión sobrescribe (en su sitio o
  al cambiar de formato, no una actualización solo de etiquetas) entra igualmente en Copias
  hasta que llega el veredicto (`untilChecked`, `originalKeeper.ts`): si todo cuadra se
  borra, también cuando un Reintentar lo deja en orden; si algo no cuadra se queda y la línea
  ámbar lo dice (`verify.heldOriginalLine`), y si el veredicto no llega (la app se cierra,
  una biblioteca que nunca responde) también se queda. Mientras espera está fijado
  (`surcoTrash.ts`): no expulsa ninguna otra copia para caber ni lo expulsa nadie. Si no cabe
  en el sitio libre, o la copia falla, se borra como siempre y, si luego algo no cuadra, la
  línea dice que no había sitio (`verify.heldOriginalNoRoomLine`). Reconvertir la misma pista
  antes del veredicto deja la copia anterior como una más. Dos excepciones guardan siempre: las
  correcciones de la revisión de metadatos, cuyo Deshacer depende de la copia
  (`musicFieldWrite.ts:38-42`), y los borrados automáticos de arriba. Los límites de días y
  espacio se aplican igual.
- **Pantalla de inicio** mínima, con el disco, «Suelta tus pistas aquí» y el atajo para
  elegir (⌘O, Ctrl+O fuera de macOS). Toda la pantalla es un botón que abre el selector
  de ficheros y acepta soltar pistas (`App.tsx`). Abrir playlists de Apple Music, revisar
  metadatos y mostrar duplicados siguen en el rail, los menús y la paleta (⌘K).
- **Deshacer y rehacer** de hasta 20 pasos para ediciones de tags (`MAX_META_UNDO`,
  `useMetaUndo.ts:9`), con ⌘Z y ⇧⌘Z (`undo-meta`, `redo-meta`,
  `shortcutDefaults.ts:69-70`) y también desde la paleta. Desde v1.17.0 cubre además
  elegir un lanzamiento, el barrido de auto-emparejado, aceptar una revisión y cambiar la
  carátula a mano; cada paso devuelve solo los campos que cambió, así que una corrección
  posterior sobrevive, en una edición sobre varias pistas cada una recupera su propio
  valor, se saltan los pasos que no cambiaron nada, y un auto-emparejado deshecho no se
  vuelve a aplicar al volver a la pista. Desde v1.43.0 también lo tecleado en un campo. Todo lo
  escrito mientras el campo tiene el foco es un solo paso, con una pista o con varias, así que
  al salir del campo ⌘Z lo deshace antes que lo que hubiera debajo (un lanzamiento aplicado, un
  buscar y reemplazar) y ⇧⌘Z lo vuelve a poner (`typeField`, `fieldEdit`,
  `Editor.tsx:317-321`, `:1320-1323`). Dentro del campo, ⌘Z sigue siendo el deshacer del texto
  del sistema (`suppressWhileTyping`, `shortcutDefaults.ts:69-70`). No cubre operaciones de
  fichero ni conversiones.
  «Borrar metadatos» ofrece además «Deshacer» en el aviso que sale al vaciar
  (`notices.clearedMeta`, `App.tsx:3036`), y el botón está apartado del de rellenar. Desde
  v1.29.0 también lo ofrecen «Buscar y reemplazar…», «Rellenar desde el nombre del archivo,
  toda la lista» y los botones de Tag: el aviso dice «Metadatos actualizados en N pistas» y su
  acción devuelve las etiquetas (`notices.updatedMeta`, `deriveTracksUndoable`,
  `App.tsx:1697`); ⌘Z ya lo hacía. Desde v1.37.0 rellenar desde el nombre del archivo no
  pregunta antes, y quitar filas de la lista (o vaciarla) tampoco: el aviso «N pistas
  quitadas de la lista» lleva «Deshacer», que devuelve esas mismas filas con sus ediciones
  sin convertir, y varias quitadas seguidas se juntan en un solo aviso
  (`removeWithUndo`, `App.tsx:1825-1857`, `notices.removedFromList`). Una fila cuyo fichero
  ya se fue a la papelera no vuelve.
- **Buscar en Ajustes** (v1.17.0). Un campo «Buscar ajustes» sobre las pestañas encuentra
  cualquier ajuste por su etiqueta o por sinónimos por idioma, sin distinguir mayúsculas
  ni tildes, y lleva a él resaltándolo (`searchSettings`, `lib/settingsSearch.ts:28`;
  claves `settings.searchSynonyms`). La pestaña Búsqueda pasó a llamarse **Fuentes**, y la
  carpeta de ajustes, la copia de seguridad, la caché de análisis y el registro de errores
  viven en la pestaña **Avanzado** (`settings/AdvancedTab.tsx`). Desde v1.30.0, al restaurar una
  copia o importar ajustes, la carpeta de salida, la biblioteca de Engine DJ, la colección de
  Traktor y la base de rekordbox de la copia solo se adoptan si existen en este Mac o su carpeta
  existe; si no, se queda la ruta de este Mac (`MACHINE_PATH_KEYS`, `main/settings.ts`). Desde v1.29.0 la barra
  lateral tiene diez filas y no quince: las pestañas que se leen juntas comparten fila y se
  cambian con un selector sobre el panel (Editor con Secciones y Campos, Formato con
  Procesado, Nombres con Destino, Atajos con Estadísticas; `SETTINGS_ENTRY_GROUPS`,
  `lib/settingsTabs.ts:60`).
- **Botón de ayuda** (v1.29.0). La barra de herramientas lleva un botón «Ayuda y preguntas»
  que abre la FAQ, que antes solo salía por la paleta (`header.help`, `Toolbar.tsx:472`).
- **Editar el original avisa en el menú de destino** (v1.29.0). En el menú de destino de
  «Convertir», la opción que sobrescribe lleva debajo «Sobrescribe el archivo»
  (`editor.menuOverwriteNote`, `FormatDestinationMenu.tsx:95`).
- **Cada fuente recuerda su búsqueda** (v1.43.0). Lo escrito en el buscador de la lista se
  guarda por fuente. Al pasar de Tracks a la pestaña de un programa de DJ y volver, cada una
  recupera la suya, así que una búsqueda escrita en rekordbox ya no esconde filas de Tracks
  (`searchBySource`, `App.tsx:1270`, `:1387-1388`).
- **⌘+ agranda la ventana** (v1.43.0). Con el zoom crece también el tamaño mínimo de la
  ventana, y si la ventana queda por debajo se agranda sin salirse del área útil de la pantalla.
  Si ni así cabe, el zoom baja hasta el mayor que cabe, a pasos de medio nivel
  (`zoomFit`, `main/zoomFit.ts:18-22`; `window:zoom-check`, `main/index.ts:1278-1295`). Se
  comprueba al abrir y en cada cambio de la densidad de píxeles, que cambia con el zoom
  (`useZoomFit.ts:3-13`).
- **Lista** (v1.17.0). Se ordena también por BPM, tonalidad, año y calidad
  (`TrackSort`, `triage.ts:475-489`), y la búsqueda encuentra por género y sello además de
  título, artista y álbum (`triage.ts:319-327`). Las filas con ediciones sin escribir en el
  fichero llevan un punto de acento (`TrackList.tsx:405`, `:772`). Una pista saltada dice
  en su fila por qué, y soltar ficheros que no son audio avisa de cuántos se omitieron
  (`skipReason`, `TrackList.tsx:510`; `notices.notAudioSkipped`, `App.tsx:751`).
- **Orden por álbum y por fecha de alta** (v1.40.0). «Álbum» ordena por el álbum y,
  dentro de cada uno, por disco y pista; al invertir el sentido se invierten los álbumes y cada
  uno se sigue leyendo desde su primera pista (`compareRunningOrder`, `triage.ts:512`).
  «Añadida» ordena por la fecha en que el programa de DJ o Music dio de alta la pista, con las
  más nuevas arriba (`sortTracks`, `triage.ts:571`; `addedOf`, `playlistView.ts:27`).
  rekordbox y Traktor solo guardan el día; Engine DJ, Serato y VirtualDJ, también la hora. La
  opción sale desactivada donde la lista no tiene fechas, como la lista de trabajo, y las
  pistas sin álbum o sin fecha van al final en los dos sentidos.
- **Orden por género.** «Género» va detrás de «Artista» en el menú de orden de Lista, igual que en la
  columna del reproductor, y las pistas sin género van al final en los dos sentidos (`sortTracks`,
  `lib/triage.ts`).
- **Orden por reproducciones.** «Reproducciones» va detrás de «Añadida» y ordena por las veces
  que el programa de la playlist cuenta como reproducida cada pista, con las más reproducidas
  arriba (`sortTracks`, `lib/triage.ts`; `playsOf`, `lib/playlistView.ts`). Cada biblioteca enseña las
  suyas, sin sumarlas, y Surco no las cambia al enseñarlas. Salen de `DJPlayCount` en rekordbox
  (`rekordboxPlaylists.ts`), `PLAYCOUNT` en Traktor (`traktorPlaylists.ts`), `utpc` de `database V2`
  en Serato (`seratoDatabase.ts`), `PlayCount` de `Infos` en VirtualDJ (`virtualdjDatabase.ts`) y las
  reproducciones de la pista en Apple Music (`appleMusicPlaylists.ts`). Engine DJ no lleva contador, así que
  Surco suma las veces que la pista sale en el historial de sesiones (`hm.db`), sin las sesiones borradas en
  Engine (`enginePlays.ts`). Lo pinchado en un equipo Denon cuenta cuando Engine sincroniza la unidad con el
  ordenador. Probado solo con historiales sintéticos sobre el esquema de Engine 5.3.0, sin uno real. La opción
  sale desactivada en cualquier lista sin ninguna pista reproducida. Una pista sin
  reproducciones no se enseña como 0 y va al final en los dos sentidos.
- **Reproducciones de uno o varios años, solo Engine DJ** (v1.60.0; varios a la vez desde v1.62.0). Con «Reproducciones» elegido, el menú
  de orden de Lista añade tras una línea «Siempre» y los años con escuchas en la biblioteca de Engine
  DJ, no solo en la playlist abierta, del más reciente al más antiguo (`track-sort-option-plays:<año>`,
  `TrackListHeader.tsx`; `enginePlayYears`, `main/enginePlays.ts`). Se pueden marcar
  varios sin que el menú se cierre, y «Siempre» los quita todos. La cifra de cada fila y el orden
  son la suma de los años marcados, también en Preparación, y una pista que no sonó en ellos
  enseña `0×` y ordena como cero (`playsInYears`, `lib/playsYear.ts`). El botón dice el año, los
  extremos si van seguidos («2023-2025») o cuántos son si no («2 años», `yearSpan`); en la
  ventana mínima enseña solo su icono y los años se leen abriendo el menú. Se recuerdan con el
  orden y dejan de aplicarse al ordenar por otra cosa. El año de una escucha es el año en que empezó
  su sesión, en la hora local del ordenador (`engineSessionYear`). El Reproductor no aplica el año:
  su columna y su orden son siempre los de todo el historial. En una playlist donde nada ha sonado
  nunca, «Reproducciones» sigue atenuada y no se llega a los años. rekordbox, Traktor, Serato,
  VirtualDJ y Apple Music no cambian. La fecha de sesión se lee en segundos, en milisegundos o como
  texto, y no se ha contrastado con un historial real de varios años: en la app compilada solo se ha
  probado con una biblioteca de Engine DJ sintética.
- **Orden por sonoridad** (v1.41.0). «Sonoridad» ordena por la loudness integrada medida
  (LUFS), de la más baja a la más alta o al revés (`loudness`, `triage.ts:556`;
  `TrackListHeader.tsx:376`). Lee la medida guardada en la caché de análisis, sin medir nada
  al ordenar (`audioIpc.ts`, `tracksSnapshot.ts`), así que las pistas sin medir van al final en
  los dos sentidos.
- **El valor del orden en cada fila** (v1.55.0). El hueco de la duración, a la derecha de cada fila
  de Lista, enseña el valor por el que se ordena: duración, BPM, año, estrellas, género, álbum,
  número de pista, sonoridad, fecha de alta o reproducciones, estas como `41×`. El género y el álbum
  se cortan si son largos y el tooltip los dice enteros. Con otro orden (título, artista, tonalidad,
  formato, calidad…) sigue la duración, porque la fila ya dice esos datos (`figureOfSort`,
  `CYCLE`, `lib/rowFigure.ts:6-14`). Un clic en ese valor, en cualquier fila, pasa todas las filas
  al siguiente de la vuelta sin cambiar la selección, y un tooltip dice cuál es (`data-row-figure`,
  `TrackList.tsx:1600-1605`; `nextFigure`, `rowFigure.ts:16`; `3b9c2a0b5`). Lo elegido así dura
  hasta que cambia el orden, y volver a elegir el orden que ya estaba trae su valor
  (`TrackList.tsx:2081-2092`). Una pista sin ese dato lleva «–»; la duración aún sin leer deja el
  hueco vacío, para no parpadear mientras llegan (`figureMissing`, `:1346-1355`). La fecha de alta
  solo entra en la vuelta en las listas que tienen fechas, y las reproducciones, en las que tienen
  alguna. En el modo Reproductor, con sus columnas,
  no aplica.
- **«Guardar este orden» en Lista** (v1.55.0). Sobre una playlist de un programa de DJ, el menú de
  orden de Lista acaba, tras una línea, con «Guardar este orden», que escribe en la playlist del
  programa el orden que se ve, igual que en el modo Reproductor y con los mismos motivos para salir
  atenuado (`RENUMBER`, `TrackListHeader.tsx:164`, `:722-733`; `459a70036`). Hasta v1.54.0 solo
  existía en el Reproductor y se llamaba «Renumerar»; se renombró porque se leía como numerar las
  pistas en los archivos (`trackList.renumber.label`; `8b53d5740`).
- **Año y mes actuales en el nombre de archivo** (v1.40.0). El formato de nombre admite
  `{currentYear}` y `{currentMonth}`, el mes en número con dos cifras, para archivar lo
  convertido por fecha, por ejemplo `{currentYear}/{currentMonth}/{artist} - {title}`
  (`DATE_TOKENS`, `outputName.ts:31`). Están en el menú de fichas de Ajustes. La fecha es la
  del momento en que se genera el nombre, y en el formato de título no hacen nada.
- **Barra de la lista en una fila** (v1.40.0). Filtro, orden y sentido van a la
  izquierda y las acciones a la derecha; en un panel estrecho el filtro y el orden se quedan
  en su icono y, si aun así no cabe, las acciones bajan juntas a una segunda fila
  (`TrackListHeader.tsx`).
- **Números de la playlist** (v1.40.0). Una playlist vista en su propio orden lleva sobre la
  carátula de cada fila el número que la pista ocupa en ella, y con un filtro o una búsqueda
  puestos cada fila conserva el suyo (`playlistPositions`, `playlistView.ts:78`). Desde v1.43.0
  la lista Tracks también se numera, en el orden en que se importaron las pistas, bajo el mismo
  interruptor (`numberedTracks`, `App.tsx:2650-2656`). Con otro orden que el de importación, en
  Matching y en «Para revisar» no salen. «Mostrar números» en el menú de vista y en la paleta
  («Mostrar u ocultar los números») los quita y los pone, y la elección se recuerda
  (`showListPositions`, `shared/types.ts:373`). En el modo Reproductor el número va en la columna
  «#» y sale con cualquier orden (§12, «Modo Reproductor, dos decks y un mixer»).
- **Botón «Añadir»** (v1.40.0). Con una sola pista que se edita en su sitio, sin cambiar de
  formato, con Apple Music como destino y que Music aún no tiene, el botón dice «Añadir» en
  vez de «Actualizar», porque el clic también la da de alta (`addsToMusic`,
  `Editor.tsx:1156`; `exportButtonLabel`, `exportLabel.ts:49`).
- **⌥↑ / ⌥↓** pasan a la pista anterior o siguiente sin salir del campo en el que se
  escribe (`next-in-field`, `prev-in-field`, `shortcutDefaults.ts:43-44`). El BPM y la
  tonalidad detectados en el audio salen como sugerencias que nunca vacían el campo
  (`fields.suggestionDetected`, `SuggestionChips.tsx:64`).
- **Enviar comentarios** (v1.33.0). Un diálogo para escribir sin salir de Surco
  (`FeedbackModal.tsx`), desde el botón de la barra de herramientas (`open-feedback`,
  `Toolbar.tsx:479`), la ayuda (`HelpModal.tsx:83`), el menú de la aplicación
  (`appMenu.ts:147`), la paleta (`commands.ts:1136`), una conversión fallida
  (`ConvertFooter.tsx:415`, con el error incluido) y la pantalla de fallo
  (`ErrorBoundary.tsx:89`). Pide un email para responder, que se recuerda tras un envío
  correcto, y un mensaje (opcional si lleva un error); el informe técnico va marcado por defecto
  y se puede ver antes de enviar. Se manda a una función de la web de Surco
  (`FEEDBACK_ENDPOINT`, `main/feedback.ts:8`; `apps/web/api/feedback.ts`), que lo reenvía por
  Resend. Si falla, deja reintentar o copiar el texto (`feedback-retry`, `feedback-copy`), y el
  diálogo lleva además un enlace para abrir una issue en GitHub (`feedback-github`).
- **Densidad «Compacta»** en Ajustes → General (v1.34.0): filas más bajas en la lista, las
  playlists, los resultados y los campos para que quepan más pistas (`settings.density`,
  `GeneralTab.tsx:82`; `density`, `main/settings.ts:41`).
- **Ocultar la barra lateral, los nombres de las fuentes y las ondas de la lista** (v1.34.0),
  desde el menú View de la aplicación (`appMenu.ts:86`), un clic derecho o ⌃⌘S para la barra en
  macOS y, desde v1.41.0, Ctrl+Shift+B fuera de macOS (Windows y Linux), que hasta entonces no
  tenía atajo (`toggle-sidebar`, `winChord`, `shortcutDefaults.ts:80`, `:136`; se apartó de un
  acorde que en Windows choca con AltGr, `6297cae58`; `showSidebar`,
  `showRailNames`, `showListWaves`, `main/settings.ts:168-170`; `App.tsx:3912-3918`). Con la
  barra oculta, se superpone sobre la lista desde el borde izquierdo.
- **La paleta encuentra playlists** de cualquier fuente y las abre (v1.34.0,
  `filterPlaylistCommands`, `CommandPalette.tsx:48`).
- **La ventana vuelve como se cerró**: tamaño, posición y maximizada
  (`main/windowState.ts`, `main/index.ts:699`).
- **Los menús, con el teclado** (v1.45.0). Todos los menús se recorren con las flechas, que dan
  la vuelta al llegar a un extremo, y con Inicio y Fin, con una sola regla compartida (`menuStep`,
  `lib/menuStep.ts:3-9`): el botón partido de convertir y su menú de formato y destino, el menú
  de la fila y el de las playlists del árbol, los de vista, filtros y fuentes, el de «Más», el
  de fichas, el desplegable de valores distintos de un campo, los de cues y marcas del editor de
  cues y los de los bloques de las reglas de cues (`SplitButton.tsx`, `TrackContextMenu.tsx`,
  `SourceTree.tsx`, `ViewMenu.tsx`, `FilterBar.tsx`, `SourceRail.tsx`, `MetaMoreMenu.tsx`,
  `FieldInsertMenu.tsx`, `Field.tsx`, `CuesSection.tsx`, `CueRuleRow.tsx`, `Select.tsx`,
  `DoneMenu.tsx`, `TrackListHeader.tsx`, `FormatDestinationMenu.tsx`, `settings/CuesTab.tsx`). Al
  abrirse, el foco entra en el menú, en la opción elegida si la hay. Una opción apagada con
  `aria-disabled` es parada, como en macOS, para que se lea por qué está apagada, y elegirla no
  hace nada (`menuItems`, `ignoreDisabledClick`, `:15-27`); un botón apagado de verdad se salta.
  Tab y ⇧Tab cierran el menú y el foco sigue desde el control que lo abrió (por ejemplo
  `SplitButton.tsx:69`, `Select.tsx:152`, `Field.tsx:143`); en los menús de cues que flotan sobre
  la onda Tab cierra como Escape (`CuesSection.tsx:984`).

---

## 13. Lo que NO se puede afirmar

Recopilado de los cinco informes. Cada punto está verificado.

1. **Cue points de Traktor:** se conservan en MP3, AIFF (las dos grafías, `.aif` y
   `.aiff`), FLAC y WAV, en cualquier cruce entre esos cuatro. **No en ALAC/M4A**, que
   no tiene ID3 donde escribirlos. Al convertir, Surco los conserva **sin editarlos**. El
   editor de cues escribe en la colección de rekordbox (`master.db`), en la biblioteca de
   Engine DJ (solo hot cues) y en la colección de Traktor (`collection.nml`, solo hot cues,
   siete botones, en azul), nunca en el fichero de esos programas.
   **Serato** (v1.23.0) es el único cuyos cues se escriben en el fichero, y solo hot cues de la A
   a la H, solo con Serato cerrado y con copia del original antes. Desde v1.24.0 edita crates
   y, con su ajuste encendido, escribe etiquetas y añade pistas a la biblioteca; no escribe
   rejilla y no muestra sus bucles en el editor. Sus pistas se convierten como las demás. El reloj de Serato no
   está medido en AAC de Apple ni en MP3 MPEG-2. Conservar sus cues al convertir y los flujos
   hacia Serato solo están probados en tests, no en un Serato real.
   **Serato sigue a la pista al convertir.** Con «Actualizar» encendido, una conversión que renombra
   o cambia de formato una pista que Serato tiene cambia su ruta en `database V2` y en los crates
   (`queueSeratoRun`, `libraryFlushes.ts:901`), y Serato pierde las estrellas de esa pista
   (medido el 4 de noviembre de 2026 en Serato 5, que guarda la valoración en `master.sqlite`),
   cosa que el botón avisa antes. Sin «Actualizar», Serato se queda con el original, que no se
   retira (`librariesKeepingOriginal`, `libraryFlushes.ts:505`). Al sustituir (v1.43.0) basta
   «Actualizar y añadir». No decir que Serato conserva la valoración al convertir ni al sustituir. Lo que sí escribe en `database V2` desde v1.24.0 (editar
   campos de una pista sin tocar su ruta y añadir pistas al final) se midió en Serato 5 sin esa
   pérdida. Nunca escribe en `master.sqlite`.
   **El USB desde Serato y Traktor** (v1.24.0) no se ha abierto en un CDJ ni en rekordbox.
2. **Apple Music:** solo macOS, nunca FLAC. Clave, sello, catálogo y remixer no
   llegan a la biblioteca, ni los campos propios. Al añadir no se transfiere rating
   ni se crean playlists. Al sustituir sí pasan de la entrada vieja a la nueva (punto 6).
3. **Engine DJ como programa al que se añade al convertir:** no lleva cue points ni beatgrid. Con Engine
   abierto el alta espera en su cola y entra al cerrarse. Los cues solo llegan a Engine desde el editor de cues, desde su pestaña o con un
   flujo marcado en otro programa (v1.13.0), y solo los hot cues.
4. **Exportar a rekordbox/Serato/Traktor/M3U8:** ninguno de los cuatro ficheros
    puente lleva cues, rating ni carátula. Esto es la **exportación**, y no debe
    confundirse con el repunte de la colección real de rekordbox (§11), donde los
    cues y las playlists sí sobreviven precisamente porque no se tocan: se cambia
    la ruta de una entrada que ya existe.
5. **El repunte de rekordbox sale en «No tocar»** (`syncRekordbox: false`): sin él, convertir
    una pista de rekordbox no conserva nada en la colección, que sigue apuntando al fichero
    antiguo. Escribe con rekordbox cerrado; si está abierto, espera en la cola hasta que se
    cierre, sin preguntar desde v1.48.0 y con el aviso «Se aplica al cerrar rekordbox» y su
    «Cerrar ahora» (`createAskToApply`, `djProcesses.ts:185-197`). No decir que se escribe con rekordbox abierto: lo
    que cambia es que no hace falta cerrarlo para convertir. No resuelve las pistas con dos entradas, las declara ambiguas y no elige. No se
    ha probado con la sincronización en la nube de rekordbox.
6. **Sustituir no mueve el fichero en Apple Music:** Music no deja escribir la
    ubicación de una pista, así que por debajo es añadir y borrar. El aviso de
    pérdida de calidad informa, nunca bloquea. Las listas normales, las
    reproducciones, la valoración y el favorito pasan a la entrada nueva, pero la
    pista queda al final de cada lista y no en su posición. Si la copia falla, la
    entrada vieja se queda y hay dos en Music. Las listas inteligentes no se tocan,
    se rellenan solas. Probado el 27/10/2026 contra una biblioteca real (macOS 26,
    una pista en una lista normal): la entrada nueva quedó en la lista con sus
    reproducciones, su valoración y el favorito, y la vieja se borró. Esa prueba
    destapó que Music no copia una propiedad directamente de una pista a otra (-10006).
7. **No hay detección de estéreo falso.**
8. **El hi-res falso** solo se detecta en el muro de 22.05 kHz, no en 48→96. Y de un hi-res
   que pasa la prueba no decir «auténtico», «genuino» ni «verdadero», porque la app solo dice que hay
   contenido real por encima de 22 kHz y que el fichero no viene de calidad CD (v1.41.0, atado
   por `hiResWording.test.ts`). El filtro de la lista es «Posible reescalado», no «Reescalado».
9. **«Ya está en tu biblioteca»** es un indicio puntuado, no una garantía. La sección «En tu
   biblioteca» del editor (v1.43.0) busca igual, por etiquetas y duración. No decir que encuentra
   todas las copias de una pista. Solo sale con una pista de la lista Tracks y solo mira Apple
   Music (en macOS, como destino) y los programas de DJ activos. Lo que hace con la copia desde
   v1.45.0 (rellenar los campos vacíos, el campo Playlists sobre ella, Actualizar y Sustituir) solo
   lo hace con una copia de la misma grabación; con varias pistas seleccionadas el campo Playlists
   toma la copia por título, artista y duración a 1 s, sin comparar el audio. El campo Playlists
   sobre la copia es de los programas de DJ, no de Apple Music.
10. **BPM y tonalidad** son sugerencias; nunca se escriben sin confirmar. Desde v1.41.0
    «Rellenar BPM y tonalidad» los pone en varias pistas a la vez, pero solo cuando el usuario lo
    pide, solo en campos vacíos y solo con lo ya medido. No decir que Surco etiqueta BPM y
    tonalidad solo ni que corrige los que ya tiene la pista.
11. **Los clics enterrados** bajo pasajes densos se pierden parcialmente. El
    recuento sí dejó de tragarse las ráfagas: la ventana que junta clics pegados
    se mide desde el último clic contado, no desde el último cruce, que se
    encadenaba hasta décimas de segundo (`clickDetect.ts`).
12. **Exportar una biblioteca Engine nueva a una carpeta no está expuesto**:
    `buildEngineDatabase` existe y está probado, pero solo lo llaman los tests.
13. **La rejilla al convertir fue eliminada** de la app y se descarta activamente al leer
    sesiones antiguas. La rejilla solo se edita desde el editor de cues: la fila completa con
    la sección maximizada (v1.22.0), arrastrada a mano sobre la onda en esa misma sección
    (v1.47.0), «Ajustar rejilla» en la cabecera plegada y el bloque
    «Rejilla» con varias pistas (v1.33.0), y en Traktor y Engine DJ solo en los formatos medidos
    (ver «Ajustar la rejilla»). Desde v1.53.0 Auto y el lote guardan solos solo el ajuste que
    pasa su juicio, en pistas sin cambios del DJ pendientes, y lo apuntan en «Para revisar» con
    la vuelta atrás. No decir que Surco ajusta toda la colección solo ni que acierta siempre.
14. **En el mismo formato, los ajustes de calidad solo recodifican si cambian el
    audio** (WAV, FLAC, AIFF); si el resultado sería idéntico, solo se actualizan
    las etiquetas. Un MP3 nunca se recodifica a MP3 salvo por un filtro (volumen,
    clics, recorte). Un `.m4a` con AAC nunca pasa a ALAC: se copia, y con un filtro se recodifica
    a AAC al bitrate que traía, con aviso previo; con ALAC dentro sigue la regla de WAV, FLAC y AIFF.
    Desde v1.52.0 los ajustes de profundidad y frecuencia se aplican también a una pista que usa
    un programa de DJ o Apple Music al actualizarla en su formato (§1 «Dos botones»): se
    recodifica solo si la profundidad o la frecuencia cambian de verdad, y el programa puede
    volver a analizarla. No decir que Surco nunca recodifica al actualizar ni que «Actualizar»
    deja siempre el audio intacto.
15. **El limitador no es transparente por encima de 3 dB de overshoot.** Por
    debajo no se oye; por encima la pérdida de pegada es real y la app lo dice.
16. **El muro poco profundo sobre un suelo ruidoso no se acusa**: se reporta el
    corte, sin veredicto de fuente con pérdidas. Desde v1.45.0 sí se acusa cuando cae sobre un
    suelo plano con el muro a 18,5 kHz o menos (§4.1); un muro así por encima de 18,5 kHz, o sobre un
    suelo que sigue bajando, sigue sin acusarse. No decir que detecta todo transcodificado de
    muro suave.
17. **Un MP3 nunca se califica como defectuoso.** Su corte es el formato.
18. **«Los 24 bits son reales» no afirma procedencia**: dice que el byte bajo
    lleva señal, no que la captura fuera de 24 bits — un resampleo de un origen
    de 16 también lo llena.
19. **«Corregido» no recupera calidad**: solo quita el relleno probado de un
    upsample; nunca toca lo genuino ni lo dudoso, y solo actúa al recodificar.
20. **«Reprocesado» no es una certeza.** El badge dice «Posible reprocesado», en
    ámbar: joroba o sierra medidas, no la prueba de un enhancer. El estante plano
    de agudos no acusa de nada: es «no concluyente» (típico de un limitador).
    Rojo solo son «Fuente con pérdidas» y «Mala calidad».
21. **No decir «relleno sintético», «agudos sintéticos» ni «donde un espectro
    natural solo baja»** como veredicto: son interpretaciones que la app retiró.
    Lo que se puede decir es lo medido (dónde cae, cuántas subidas, dónde está el
    valle).
22. **Bits: no decir «cero en todas las muestras» ni «prueba aritmética».** El
    relleno es un uso del byte bajo de hasta el 0,05 % en **el primer minuto**, no
    en todo el fichero. «Bits rellenados» y «reescalado desde 44.1» son neutros,
    no defectos: suenan igual.
23. **«24 bits reales» no es una certeza de captura** (ver 18): la línea dice que
    el byte bajo se usa en el N % del primer minuto, nada más; un fundido o un
    resampleo lo llenan igual.
24. **Un veredicto cerca del umbral no alarma**: dentro del margen de temblor
    medido gana el veredicto que no acusa. No prometer «detecta todos los fakes»:
    un fake que queda dentro del margen sale limpio.
25. **El techo de true peak se verifica en el fichero escrito, pero a cambio la
    pista puede quedar unas décimas por debajo del objetivo.** No prometer que
    llega exacta al LUFS pedido con el techo respetado. Solo en modo loudness, y
    con tres pasadas como máximo.
26. **Auto-emparejar necesita token de Discogs solo si Discogs es fuente.** No
    escribir que auto-emparejar exige token siempre.
27. **Beatport exige cuenta** (gratuita vale) y sale apagado. No venderlo como una
    fuente que funciona sin configurar nada, como Bandcamp o Deezer.
28. **Finder covers y Traktor son excluyentes**: con la sincronización de Traktor
    activa, la carátula de Finder en FLAC no se aplica.
29. **Los duplicados quitados no se deshacen desde Surco.** Deshacer de la revisión
    restaura las grafías de la última tanda, no las copias quitadas: sus ficheros están en
    la Papelera o en Copias de seguridad y sus entradas ya salieron de Music y de las
    bibliotecas DJ (`musicReview.removedNoUndo`, `MusicReview.tsx:226`). Lo mismo con «Eliminar»
    en la pestaña de Apple Music (v1.47.0): no tiene «Deshacer», y la entrada de Music y las de
    Traktor y VirtualDJ no vuelven aunque el fichero se recupere de la papelera.
30. **Una pista de Music cuyo nombre no coincide con el título de su fichero solo se
    encuentra en el barrido de antes de quitar.** Al abrir la revisión de la lista, Music
    se consulta por título, así que esa entrada cuenta como «no está en Music» y sus
    grafías no se corrigen allí (`musicFileEntries`, `applemusic.ts:1170-1180`). Antes de mandar un fichero a la
    papelera se leen todas las ubicaciones de Music, y si la entrada aparece el fichero se
    queda (parámetro `like` de `musicFileEntries`, `applemusic.ts:1172-1173`). En una biblioteca de 2045
    pistas en un NAS ese barrido tardó 47 s.
31. **En Windows, todo borrado va a Copias de seguridad**, nunca a la Papelera de
    reciclaje: `statfs` responde 0 en cualquier unidad y la lista blanca no la reconoce
    (`trashSupport.ts:7-16`). Con «Nunca», el borrado que confirma el usuario se borra del
    todo aunque Windows tenga Papelera de reciclaje. **Los pasos de rekordbox, Engine DJ y Traktor de la revisión
    no se han probado en Windows.**
32. **La revisión de Apple Music es solo de macOS**, la de la lista funciona en todas las
    plataformas. No toca campos vacíos, carátulas ni géneros con varios valores, no busca en
    proveedores y no renombra ficheros. Una errata nunca se aplica sin que el usuario la
    marque, y el detector solo ve una letra de diferencia en nombres de 8 o más.
33. **No decir que «Nunca» no guarda nada en absoluto.** Las correcciones de la revisión
    de metadatos y los borrados automáticos guardan su copia igualmente
    (`musicFieldWrite.ts:38-42`, `recoverableTrash.ts:24`). Y con «Nunca» solo es definitivo
    el borrado que el usuario confirma en un disco sin papelera, tras un aviso que lo dice;
    un duplicado quitado en la revisión va a Copias de seguridad. El original que una
    conversión sobrescribe espera en Copias a la autocomprobación y se queda si algo no
    cuadra.
34. **Auto marcar propone, no decide.** Encuentra en torno al 68 % de los drops y en torno
    al 70 % de sus propuestas aciertan; el usuario acepta o quita cada una. Desde v1.47.0 las
    propuestas llegan solas al abrir a pantalla completa una pista sin cues, pero siguen siendo
    propuestas: nada se coloca ni se guarda sin aceptar y guardar. Desde v1.54.0 pulsar «Auto
    marcar» coloca en el borrador lo que encuentra, seguro y dudoso, como si se aceptara, y un ⌘Z lo
    quita; sigue sin guardarse hasta «Guardar». No decir «pone los cues solo» ni «detecta el drop». El motor abierto necesita las frases del análisis de rekordbox; la build
    oficial predice las frases de las pistas que llegan sin ellas (v1.55.0), y su acierto en
    Traktor, Engine DJ, Serato y VirtualDJ solo está medido en el banco privado, así que no dar ahí
    las cifras de rekordbox. Una propuesta quitada con su ✕ no vuelve en esa pista, pero solo en
    este equipo: no viaja con los ajustes sincronizados. Del ajuste a cada DJ
    (v1.15.0) no prometer una mejora concreta: solo está medido con gustos simulados sobre una
    colección; lo cierto es que nunca se adopta si no acierta más en sus propias pistas.
35. **Las cues sin análisis de rekordbox van sobre una rejilla aproximada.** Cae a 10 ms o
    menos del golpe de rekordbox en el 83 % de las pistas medidas, no en todas, y no sabe dónde
    empieza el compás. El ajuste a la rejilla de rekordbox solo ocurre cuando Surco se abre (o
    está abierto al cerrar rekordbox) después del análisis. No decir que sustituye al análisis
    de rekordbox.
36. **Los cues de rekordbox se escriben solo en su colección** (`master.db`), con rekordbox
    cerrado y copia de seguridad antes; con rekordbox abierto esperan en la cola. Solo en
    pistas abiertas desde una playlist de rekordbox y ya analizadas por rekordbox. Máximo 8
    hot cues (A a H). Los bucles no se tocan.
37. **Surco no desplaza los cues de rekordbox al recortar silencio.** El repunte conserva
    los cues de la colección tal cual, en milisegundos, sin el desplazamiento que sí reciben
    los de Traktor (ningún módulo `rekordbox*.ts` aplica el recorte). No prometer que «los
    cues siguen en su sitio» tras recortar una pista de rekordbox.
38. **Las reglas de las listas inteligentes de rekordbox no se editan** (v1.35.0). Se ven, se abren,
    se exportan a USB y, desde v1.37.0, se renombran y se borran, pero no se crean ni se cambian sus
    reglas ni sus pistas desde Surco. Una pista sin fecha de
    lanzamiento no cumple ninguna regla de fecha, sin comprobar en rekordbox.
39. **Exportar a USB sale de playlists de rekordbox, crates de Serato y playlists de Traktor**
    (estas dos desde v1.24.0, sin probar en un CDJ, punto 1), en macOS y Windows (no en Linux).
    Desde rekordbox exige rekordbox cerrado. Lo escrito coincide con un export de rekordbox 7.2.19, pero en
    reproductores reales solo consta una prueba en CDJ-3000X y XDJ-AZ
    (`docs/export-usb-medidas.md` §9). Un USB en exFAT no lo lee el CDJ-2000. No prometer
    compatibilidad con todos los CDJ.
40. **Las teclas del editor de cues no son rebindables.** Viven en la sección (`lib/cueKeys.ts`),
    fuera de la tabla de atajos de Ajustes.
41. **El nombre de archivo de una pista de rekordbox solo se protege del renombrado
    automático por plantilla** (`outputName.ts:22-27`). Un cambio de formato sí cambia el
    fichero, y entonces es el repunte (si está activo) el que mueve la entrada.
42. **Un flujo no deja las mismas cues en todos los programas.** Se vuelve a ejecutar en cada
    uno con su rejilla y sus cues, así que cada programa puede quedarse con algo distinto. Solo
    viaja lo que se marca con un flujo, no las cues puestas a mano ni los puntos que se quitan.
    Medido de rekordbox a Engine DJ con AIFF; con Traktor y con MP3 no se ha medido.
43. **Mover playlists y carpetas tiene límites por programa.** No mueve listas inteligentes
    en rekordbox ni en Traktor, ni en Traktor Preparation, HISTORY, _LOOPS y _RECORDINGS; no mete
    nada dentro de una playlist ni de sí mismo. Engine DJ mueve desde v1.54.0 playlists, carpetas y
    listas inteligentes, donde Engine las pondría. En Serato los crates no tienen orden,
    así que se pueden mover bajo otro crate o a la raíz pero no colocar entre dos: no decir
    «reordena tus crates», y mover uno cambia el nombre de su archivo y los de sus subcrates.
    No decir que el programa lo ve al instante: el árbol de Surco se pinta antes, pero el
    programa lo recibe cuando se escribe, y con el programa abierto el cambio espera en la cola.
44. **Engine DJ no crea carpetas ni edita las reglas de sus listas inteligentes** (v1.54.0). Desde
    v1.54.0 crea, renombra, mueve y borra playlists, renombra, mueve y borra listas inteligentes, y
    quita y reordena pistas, probado en Engine DJ 5.3 real con una biblioteca de prueba y solo con
    el esquema medido (en uno más antiguo se rechaza). Una carpeta nueva no existe porque Engine no
    tiene esa operación: es una playlist que contiene otras. Hasta v1.53 solo creaba, añadía y
    borraba. «Pegar tracklist…» sí encuentra sus pistas desde v1.41.0, solo probado en tests. No
    decir «organiza Engine DJ igual que rekordbox» sin esos límites. Escribir
    con Engine DJ abierto no existe: el cambio espera en la cola hasta que se cierra. Solo
    probado en tests, no en un Engine DJ real. Desde v1.49.0 tampoco admite la misma pista dos
    veces ni separadores; «Guardar este orden», antes «Renumerar», sí desde v1.54.0.
45. **La sesión automática ya no explica cada pista ni deja fijarlas** (v1.33.0). No hay
    línea de motivos, candados ni «Cambiar»; «Rehacer» redibuja la sesión entera y solo
    conserva la pista de arranque. La fila muestra la tonalidad, no el tempo. Con el programa
    abierto la sesión no se escribe al momento: espera en la cola y se abre al escribirse.
46. **El Matching de Traktor, Engine DJ, Serato y VirtualDJ solo existe en Surco** (v1.35.0).
    Esos programas no lo ven. Las parejas viven en este Mac y no viajan con los ajustes
    sincronizados. No consta que rekordbox muestre en su panel una pareja escrita por Surco:
    la fila es idéntica a la suya, pero no se ha mirado en rekordbox.
47. **Que rekordbox conserve el recuento de frases al cambiar un My Tag** (v1.42.0). «Guardar N
    comentarios» pone el recuento delante del comentario (o lo deja solo, con «Sustituir el
    comentario») y deja el bloque `/* My Tags */` detrás. Según el foro de Pioneer, rekordbox
    conserva el comentario y solo rehace ese bloque, pero no se ha probado en un rekordbox real.
    Con «Solo en rekordbox» el recuento no sobrevive a un Convertir posterior, porque la conversión manda
    a rekordbox el comentario del archivo, que no lo lleva. Con «Archivo y rekordbox» (por defecto
    desde v1.43.0) el archivo sí lo lleva, así que un Convertir lo mantiene. El botón solo guarda
    pistas de rekordbox. No decir que escribe el recuento en las bibliotecas de Traktor, Serato,
    Engine DJ ni VirtualDJ. «Poner en el comentario al guardar los cues» (v1.47.0, apagado por
    defecto) solo cambia el comentario del formulario: no escribe nada en el programa ni en el
    archivo hasta que se guarda el formulario o se convierte.
48. **Sustituir una pista no garantiza que sus cues sigan en su sitio.** Surco los mueve solo si
    mide el mismo audio en el principio y en el final de las dos copias, y solo en pistas de unos
    190 s o más. Si la medida es dudosa, o el fichero nuevo es otro master o tiene otro edit, los
    cues se quedan como estaban y la pista queda «sin mover» para que el DJ la mire. No decir
    «ajusta los cues solo», «siempre» ni «sin revisar»; un audio en bucle (una intro que se repite)
    se rechaza a propósito. La medida está calibrada con 234 pares reales, no con todas las pistas.
49. **«Para revisar» no dice que los cues estén bien, dice que nadie ha mirado la pista.** La
    pista sale solo al guardar sus cues en el editor de una sola pista o al pulsar «Revisada»;
    nunca por abrirla, escucharla ni con el tiempo, y un guardado en lote no cuenta. La lista es de
    Surco y de este Mac: el programa no la ve, no es una playlist suya y no sigue lo que el DJ
    revise dentro del programa. No decir que Surco avisa de los cues mal puestos. Desde v1.45.0
    entra también una conversión junto a una copia que ya tenía un programa de DJ; esa copia se
    busca por la ruta o por título y artista, así que una copia con otras etiquetas no la mete en
    la lista. Desde v1.49.0 esa conversión se mide y dice si el fichero nuevo cuadra o
    cuántos ms antes o después empieza, pero solo cuando todos los programas tenían el propio
    fichero convertido; si alguno tenía otra copia, no se mide y dice que no pudo comparar. La
    medida nunca mueve cues: con un desfase, los cues se quedan donde estaban y el DJ los escucha.
    «Cuadra» habla del audio, no de que los cues estén bien puestos. No decir que Surco corrige
    los cues de una conversión normal. La lista se puede ocultar sin perder nada.
50. **Traktor y Serato siguen al fichero nuevo solo al sustituir.** Al convertir con otro
    nombre o formato, Traktor sigue solo en la misma carpeta y Serato sigue solo con «Actualizar» (punto 1). Desde
    v1.46.0 una pista que usa un programa se convertía en su propia carpeta, con su nombre, así que
    Traktor la seguía; desde v1.55.1 eso solo ocurre con «Sustituir en la biblioteca», y por defecto
    se copia y ningún programa la sigue (§1 «Dos botones»); el fichero anterior que algún programa siga usando (Serato, o uno con la
    sincronización apagada) se queda y «Limpiar el archivo anterior» lo ofrece (§1 «Dos botones»). Al
    sustituir, Serato exige su «Actualizar» o «Actualizar y añadir», Serato cerrado (la cola
    espera si está abierto, y mientras tanto el fichero viejo se queda) y pierde las estrellas de
    la pista. Si los cues no se pueden llevar, Serato se queda en el fichero viejo. Probado el
    23/11/2026 en un Mac con un Traktor real, sobre su colección real, y con un Serato real, donde
    la sustitución llevó los cues y los crates; no en Windows.
51. **Reanalizar al sustituir es de rekordbox, Engine DJ y VirtualDJ.** Cuando no hay una medida
    que respalde el mismo audio, esos tres vacían onda y rejilla de la pista para que el programa
    la calcule otra vez y conservan los cues; Traktor y Serato no reanalizan. No decir que Surco
    conserva la rejilla de una pista sustituida en los tres: solo cuando la medida es fiable.
52. **Convertir conserva las etiquetas ajenas, salvo las cifras de sonoridad de otro audio**
    (v1.43.0). Lo que Surco no gestiona llega a la salida con todos sus valores, pero Sound Check,
    iTunSMPB, ReplayGain, R128 y MP3Gain se quedan fuera cuando la salida no lleva las mismas
    muestras que el origen, y con «Borrar metadatos» no llega nada. No decir que conserva
    «absolutamente todo».
53. **Un análisis nuevo de la calidad no cambia el veredicto de lo ya analizado** (v1.45.0). El
    muro poco profundo sobre un suelo plano (§4.1) solo se aplica a lo que se analiza después: no
    se subió el namespace de la caché del espectro, así que una pista analizada antes conserva su
    «Buena calidad» hasta que se vuelve a analizar. No decir que Surco revisa sola la biblioteca ya
    analizada ni que los FLAC transcodificados ya medidos pasan a rojo al actualizar.
54. **Actualizar la copia de la biblioteca solo reescribe etiquetas y carátula** (v1.45.0), de una
    pista a la vez y en el formato de la copia. No normaliza, no quita clics ni recorta, y si algo
    de eso fuera a cambiar el audio se niega. Desde v1.52.0 sí aplica la profundidad y la
    frecuencia de Ajustes cuando cambian de verdad. No da de alta la pista en
    Engine DJ. No decir que mejora el audio de la copia: eso es Sustituir.
55. **Los cues de Traktor ya corridos por guardar no se recolocan** (v1.45.0). Desde v1.45.0 el
    ajuste de cues de Ajustes no se suma al guardar una pista sobre sí misma o renombrada, pero los
    cues que se movieron en guardados anteriores se quedan donde están. No decir que Surco arregla
    los cues que ya se corrieron.
56. **«Eliminar» en la pestaña de Apple Music no borra la pista de todos los programas**
    (v1.47.0). Solo macOS. Traktor y VirtualDJ pierden la entrada; rekordbox y Engine DJ solo la
    sacan de sus playlists y conservan la entrada con sus cues, así que sigue en su colección; Serato
    no se toca, y si lo lista el fichero se queda. Los programas con la sincronización apagada no se
    tocan. No decir «la borra de todas tus bibliotecas» ni que se puede deshacer.
57. **«Suenan parecido» solo compara con la colección del DJ** (v1.48.0). Ordena por parecido de
    sonido las pistas de la colección de la pestaña abierta, nunca un catálogo, así que no
    descubre ni recomienda música que el DJ no tenga. Usa YAMNet, un modelo general de sonido de
    Google, no uno entrenado en música de baile ni en géneros. Solo entran las pistas que Surco
    ya ha escuchado, y no en Tracks. El tono se marca pero no ordena, así que una pista
    de la lista puede no mezclar. Una pista de más de unos 26 minutos no se escucha, porque su
    descodificación supera el límite de 96 MB (`decodeMono16k`, `main/ffmpeg.ts:4674-4676`). Lo
    medido está en la especificación y no se ha repetido en la app. Sobre 260 pistas de una sola
    colección, la vecina más parecida era del mismo grupo en el 84 % de las cantadas y el 91 % de
    las bases, con un azar del 38 %, y escuchar una pista costaba de 1 a 1,6 s más su lectura
    (`docs/superpowers/specs/2026-12-03-suenan-parecido.md:13-14`). No está medido el tiempo de
    escuchar una colección grande, ni en un NAS, ni si los DJ dan por parecidas las que salen. No
    decir «recomendaciones», «encuentra con qué mezclar» ni «entiende tu estilo»; no decir que no
    descarga nada (descarga unos 31 MB de GitHub al activarlo) ni que escucha con un programa de
    DJ abierto y Surco detrás. Apagarlo borra todas las huellas, y encenderlo otra vez vuelve a
    escuchar la colección entera. Lo de poner primero bases o cantados (v1.49.0) solo
    reordena las más cercanas por sonido, como mucho 50, y no cambia nada en una colección de
    menos de 100 pistas escuchadas; la sonda que distingue voz acierta el 98 % en 200 pistas separadas a
    mano y el 85 % frente a títulos, y falla sobre todo con dubs que conservan el gancho vocal. No
    decir que Surco detecta voces ni que separa siempre cantadas de instrumentales.
58. **«Marcar las pistas nuevas con mi flujo» solo marca lo que entra por Surco** (v1.48.0). Solo
    las pistas que una conversión de Surco da de alta en un programa, no las que el DJ añade en el
    programa, y nunca una pista que ya tiene cues suyos. No decir que marca toda la colección ni
    que sustituye al análisis del programa.
59. **El modo Reproductor es para probar una mezcla, no para pinchar** (v1.49.0). Una sola salida
    de audio para la sala, con preescucha por auriculares desde v1.53.0 (ver «Preescucha por
    auriculares», con «Canales 3 y 4» y «Dividido en un solo cable» sin probar en una interfaz
    real), sin controladora ni MIDI y sin
    grabar la mezcla, y
    solo sobre la pestaña de un programa de DJ, nunca sobre Tracks ni Apple Music. Una pista de más
    de 660 s a 44,1 kHz (menos a frecuencias más altas) suena desde el fichero y sin Key lock. En
    Engine DJ y Serato una pista sin analizar no tiene rejilla en el deck; la rejilla de Surco solo
    está en rekordbox, Traktor y VirtualDJ, y es la aproximada del punto 35. No decir «sustituye a
    tu programa de DJ», «para pinchar en directo» ni que lleva Key lock en cualquier pista.
60. **«Encaje» ordena por un juicio, no por una medida** (v1.49.0). Los pesos (tipo 45 %, tempo
    25 %, tono 20 %, sonido 10 %) se fijaron a mano el 07/12 mirando las parejas del DJ; nadie ha
    medido que la lista ordenada así dé mejores mezclas. El tipo y el sonido salen de «Suenan
    parecido» (punto 57). Sin ese ajuste, o con pistas sin escuchar, cuentan como neutros, así que
    «si suena una base suben las cantadas» solo vale con él encendido y la colección escuchada. Solo
    ordena la playlist abierta. No decir que «sabe qué mezcla bien» ni que recomienda música.
61. **«Guardar este orden» no existe en las listas inteligentes** (v1.49.0 como «Renumerar»; en
    Engine DJ existe desde v1.54.0), y no corre con una búsqueda puesta ni si alguna pista de la
    playlist no se ve en la lista. Desde v1.55.0 está en el modo Reproductor y en el menú de orden de
    Lista sobre una playlist. Con el programa abierto espera en su cola.
62. **La réplica de la cola es solo de rekordbox y solo en Surco** (v1.49.0). Lo que espera se ve
    en Surco al momento, pero rekordbox no lo tiene hasta que se cierra y la cola se escribe, como
    siempre (punto 5). No decir que Surco escribe en rekordbox abierto.
63. **Pistas repetidas y separadores dependen del programa** (v1.49.0). La misma pista dos veces
    en una playlist, en rekordbox, Traktor y VirtualDJ; Engine DJ y Serato no la admiten. Los
    separadores entre bloques de Matching van en rekordbox, Traktor y VirtualDJ; el + entre filas,
    solo en rekordbox y Traktor; Serato y Engine DJ no llevan separadores. No decir «en todos tus
    programas».
64. **Surco no analiza pistas para rekordbox.** Hay un análisis propio de la rejilla para las
    pistas que rekordbox no ha analizado, construido pero oculto. Su ajuste
    `rekordboxOwnAnalysis` no lo enseña ningún control y no se puede encender ni desde la ventana
    ni restaurando unos ajustes (`INTERNAL_ONLY_KEYS`, `main/settings.ts:590-598`), y la regla que
    decide cuándo una rejilla es segura devuelve siempre que no, a falta de medir sus umbrales, así
    que no escribe ningún análisis (`gridIsSure`, `shared/gridSure.ts:17-24`). La pastilla
    «Esperan a rekordbox» solo recuerda que falta abrir rekordbox. No decir que Surco analiza,
    pone la rejilla o la onda en rekordbox por su cuenta. La única onda que Surco escribe en un
    análisis de rekordbox es la del fichero actual al guardar una pista recolocada con «Recolocar»
    (v1.54.0, «Análisis hecho sobre otro audio» en §11), y solo cuando el DJ lo pulsa y guarda.
65. **«Llevar a» no sincroniza** (v1.54.0). Lleva lo que hay en ese momento; un cue cambiado
    después en cualquiera de los dos programas no viaja solo. No lleva etiquetas, estrellas, color
    de pista, listas inteligentes ni historial, Serato y VirtualDJ no reciben rejilla, y una pista
    en un formato cuyo reloj no está medido en el destino viaja sin cues. En Windows Serato no es
    destino. Probado de verdad una vez, con 54 pistas de un NAS de rekordbox a los otros cuatro
    programas; de Traktor, Engine DJ, Serato o VirtualDJ hacia rekordbox solo hay tests. No decir
    «pasa tu biblioteca entera tal cual» ni «en cualquier formato».
66. **Recolocar y el aviso de otro audio son solo de rekordbox** (v1.54.0). En los otros programas
    Surco no compara el análisis con el fichero. Recolocar solo se ofrece cuando la medida es segura;
    con una diferencia grande pide reanalizar en rekordbox y no edita nada.
67. **Las listas inteligentes de Surco no dan de alta pistas** (v1.55.0). Cada programa recibe
    solo las pistas que ya están en su colección y la pista que la colección tiene dos veces se queda
    fuera, así que la misma lista puede tener cifras distintas en cada programa. Leen las etiquetas
    del fichero, no la base del programa: un BPM o unas estrellas cambiados solo dentro de rekordbox
    no cuentan. Solo en los programas con «Actualizar» encendido, nunca en Apple Music; un cambio de
    etiquetas hecho por otro programa con Surco abierto se lee en el siguiente arranque, y con el
    programa abierto la playlist espera en su cola. No son las listas inteligentes nativas de
    rekordbox o Engine DJ ni se convierten en ellas. Probadas de extremo a extremo solo sobre
    colecciones de prueba de rekordbox y Traktor. No decir «sincroniza con tus listas inteligentes de
    rekordbox» ni «en tiempo real».
68. **La Agrupación desde Music es solo de Mac, solo con Music abierto y escribe en los ficheros**
    (v1.55.0). Corre sola, sin preguntar y sin aviso en pantalla, si Music está en la barra lateral
    o es el destino; no abre Music, solo rellena una Agrupación vacía, nunca sobrescribe una escrita
    y no guarda copia del fichero en Copias. No hay ajuste propio para apagarla. En Windows y Linux no
    existe. Solo hay tests. No decir «sincroniza con Music» ni que copia otros campos: es la
    Agrupación y en un solo sentido, de Music al fichero.
69. **La revisión de una en una no cuadra lo que «Cuadrar» no cuadraría** (v1.55.0). Solo tiene propuesta
    para las pistas partidas en tramos, las de «Cuádrala en el editor» y las que el programa no
    guardó, y solo si el juicio de «Cuadrar» la da por cuadrada; las bloqueadas en rekordbox, las de
    otro tempo, las de «un cue se movería» y el resto solo se pueden dejar. No decir que «revisa y
    arregla todas las apartadas» ni que decide por el DJ: cada pista es una A o una D.
70. **El motor de rejilla y la predicción de frases son solo de la build oficial** (v1.55.0). Una
    build del código abierto no cuadra a casi medio golpe ni propone cues fuera de rekordbox. Lo que
    sí cruza medio golpe lo hace solo con el DJ delante («Cuadrar» en el editor y la revisión); el lote
    y Auto marcar nunca. No dar cifras del motor: viven en el banco privado.
71. **Compartir un flujo comparte sus reglas, no pistas ni cues** (v1.55.0). El enlace
    `getsurco.app/marcar` y el archivo `.surcoflow` llevan el nombre, el punto y las reglas, nada más.
    «Abrir en Surco» y el doble clic en el archivo solo funcionan con la app instalada desde el DMG
    de macOS o el instalador de Windows; en Linux y en la versión de la Microsoft Store hay que usar
    «Importar archivo…» o soltarlo en la ventana. La galería de «Maneras de marcar» trae los flujos
    de serie; los que mandan los usuarios se añaden a mano. No decir «comunidad» ni que se publican
    solos.
