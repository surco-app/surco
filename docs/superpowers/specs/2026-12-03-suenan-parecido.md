# Suenan parecido

Decidido con Vicent el 03/12/2026. Boceto aprobado: https://claude.ai/artifact/8rAmHchWMXvPjfghgvjvma (variante A en la ficha, vista C, activación D1 + D2). Prueba de modelos: https://claude.ai/artifact/JxjKyFdDaG7d6TKXGokVCb

## Qué es

Surco escucha las pistas de la colección del usuario y, para una pista, encuentra las de su propia colección que suenan parecido. Nada de catálogos externos. Inspirado en lo que pedían usuarios al ver digdeeper.fm.

## Motor

- Modelo YAMNet de Google (Apache 2.0, carpeta `/research` de tensorflow/models), convertido a ONNX con tf2onnx opset 17, preprocesado incluido. Entrada `waveform` float32 mono 16 kHz; salida `output_1` = embeddings `[frames, 1024]`.
- Huella de una pista = media de los embeddings de 32 trozos de 2 s repartidos de principio a fin (`start_i = round(i * (len - 32000) / 31)`), concatenados en un solo `waveform`.
- Se ejecuta con onnxruntime-web (WebAssembly, un hilo) en un worker del proceso main. Medido: huella idéntica a TensorFlow (coseno 1,00000), 1 a 1,6 s por pista más la lectura del fichero.
- Parecido = coseno entre huellas centradas (restando la media del conjunto candidato). Medido en 260 pistas de Vicent: la vecina más parecida es del mismo grupo en el 84 % de cantados y el 91 % de bases (azar 38 %).

## Descarga, fuera del instalador

- El instalador no lleva ni el modelo ni el .wasm. Al activar se descargan unos 30 MB: `yamnet.onnx` (16 MB) y `ort-wasm-simd-threaded.wasm` (14,8 MB, de la misma versión exacta de onnxruntime-web que lleva la app).
- Alojados en la rama `similar-assets` del repo público `surco-app/surco-releases`, servidos desde raw.githubusercontent.com (una release la recogería el actualizador de los usuarios beta) con la URL del commit `771433eb017812af468b8794ceb91cfb78556224`, no de la rama, para que reemplazar un fichero en la rama no rompa las versiones instaladas. URL y SHA-256 fijados en el código; un fichero cuyo hash no coincide se borra y la activación falla.
- Desactivar borra los ficheros descargados y todas las huellas.

## Dónde se activa (D1 + D2)

- Ajustes › Opciones: casilla «Buscar pistas que suenan parecido», con la pista «Descarga 30 MB y escucha tu música en segundo plano.» Debajo de «Analizar al importar».
- Primer uso: mientras está apagado y no se ha cerrado, la sección Matching de la ficha muestra en el sitio del grupo una tarjeta discontinua con icono de onda, «Suenan parecido», «30 MB», botón «Activar» y × para cerrarla para siempre. «Activar» y el clic derecho «Buscar parecidas» con la función apagada abren el diálogo «¿Activar «Suenan parecido»?» / «Surco descarga 30 MB y escucha tu música en segundo plano para encontrar las pistas que suenan parecido. Todo se queda en tu ordenador.» / «Ahora no» / «Descargar».

## Cálculo en segundo plano

- Con la función activa y el motor descargado, Surco calcula las huellas que falten de la colección de la pestaña abierta, una pista cada vez, prioridad baja, en pausa como el resto del análisis cuando la ventana no tiene el foco y hay un programa DJ abierto.
- El progreso sale en la pastilla de tareas de la barra superior, como Analizar, con icono de onda.
- Las huellas viven en su propio almacén (no en la caché de análisis, para que su presupuesto no las borre y se recalculen horas de trabajo). Nada sube un namespace de caché existente.

## En la ficha (variante A)

- Grupo «Suenan parecido» debajo de «Las pinchas con este tema», mismo estilo de tarjeta discontinua.
- Las 5 más parecidas, sin las que ya son pareja. Sin porcentaje.
- Cada tarjeta: título, artista, tono (en color de acento cuando casa con el de la pista elegida: distancia Camelot ≤ 1), BPM redondeado (atenuado si se aleja más de un 6 %), botón icono ◎◎ «Hacer matching».
- Las tarjetas de «Las pinchas con este tema» pasan también al botón icono ◎◎.
- «Mostrar más» abre la vista «Parecidas a…».
- Sin huella de la pista elegida, el grupo no sale. Sin texto de «analizando».

## Vista «Parecidas a…» (C)

- Se abre con «Mostrar más» o clic derecho «Buscar parecidas» (una sola pista seleccionada).
- La lista muestra la pista de partida arriba y seleccionada, y debajo las 100 más parecidas de la colección de la pestaña, por parecido.
- Una pastilla de filtro activo (como las de QualityFilterBar) con icono de onda y el título de la pista de partida; su × o Esc vuelven a la lista anterior. El buscador filtra dentro de las parecidas. «Orden» puede reordenar.
- Filas normales; el tono casa en color de acento.
- Pestañas: rekordbox, Traktor, Engine DJ, Serato, VirtualDJ y Music. No en Pistas.
