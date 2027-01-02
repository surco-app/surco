# Grabadora

Estado: boceto aprobado por Vicent el 01/01/2027, con «vamos a implementarlo». Boceto: https://claude.ai/artifact/3MWkmSXU3DYbZ9cmHFYLvA

## Qué es y por qué

Surco ya separa una grabación en pistas, busca su disco, pone los metadatos e imprime la etiqueta, pero la grabación hay que hacerla con otro programa. La grabadora cierra ese camino, desde que se pone el vinilo hasta que es digital. Sirve también para grabar una sesión de la mesa. A Vicent le parece que DJM-REC graba mal y que Session Deck cuesta de configurar.

## Lo que decidió Vicent

- Son tres entradas en Herramientas, una por lo que se quiere hacer (pedido por Vicent el 02/01/2027). «Grabar…» solo graba y no habla de etiquetas. «Etiqueta de vinilo…» solo cuenta y no ofrece grabar. «Grabar y contar…» hace las dos cosas a la vez. Por dentro son dos ventanas, porque la tercera es la de la etiqueta con la grabación en el pie.
- Mientras se cuenta un vinilo para su etiqueta se aprovecha para grabarlo, si se quiere.
- Más adelante, algo multiplataforma, con el móvil.

## Objetivos

- Lo que entra por la mesa queda en el archivo muestra por muestra, a 24 bits y a la frecuencia del aparato.
- Se elige la entrada viendo cuál se mueve, sin entender rutas.
- Una grabación no se pierde porque se cierre una ventana, falle la interfaz o se corte la luz.

## Fuera

- La app móvil. Será otro proyecto.
- Ganancia automática, limitador y efectos. Se graba lo que entra.
- Escuchar la entrada por los altavoces del ordenador.
- Linux, de momento, igual que la exportación a USB.

Sería un fallo que una grabación tuviera huecos y Surco no lo dijera, o que dijera 24 bits cuando llegan 16.

## Formas de capturar

1. **Un programa nativo pequeño en Rust con `cpal`, empaquetado como `baken` (elegida).** Da todos los canales del aparato en coma flotante de 32 bits, donde 24 caben exactos. Obliga a compilarlo en cada plataforma, y la CI ya lo hace con `baken`.
2. **El audio del navegador de Electron.** Sin piezas nuevas, pero en Windows su código admite 2 canales, u 8 en modo directo, y una Xone:96 tiene 12. En Mac no se pudo comprobar.
3. **El ffmpeg que ya va dentro.** Captura en Mac con `avfoundation`. Queda descartado porque no da niveles de cada canal sin abrir otra captura y en Windows va por DirectShow.

## El capturador, `surco-rec`

- `surco-rec list` escribe los aparatos con sus canales y su frecuencia. No abre ninguno, así que no pide permiso.
- `surco-rec listen --device <id>` abre el aparato una sola vez y escribe el nivel de todos sus canales 20 veces por segundo, una línea JSON cada vez. Por la entrada estándar recibe `{"cmd":"record","path":…,"pair":n}`, `pause`, `resume` y `stop`. Empezar a grabar no reabre el aparato.
- Si se cierra su entrada estándar, porque Surco ha muerto, cierra el archivo y sale.
- Escribe WAV de 24 bits. Cada segundo deja la cabecera al día, así que lo grabado hasta un corte se puede abrir. A partir de 4 GB pasa a RF64, con el sitio reservado desde el principio.
- El hilo del audio solo copia. Si el disco no da abasto, cuenta las muestras perdidas y lo dice. En el archivo van en silencio, para que no cambie la duración.
- Al parar dice cuántos bits traían de verdad las muestras, el pico y las veces que ha saturado.

Probado el 01/01/2027 con la DJM-V10 de Vicent y un vinilo sonando: 12 canales a 44,1 kHz, 24 bits reales y ninguna muestra perdida en un minuto.

## Comportamiento

- **Abrirla.** Herramientas y ⌘K, «Grabar…». Funciona con la lista vacía.
- **Entrada.** El menú enseña cada par con su nivel. Se recuerda la última por la identidad del aparato, porque dos pueden llamarse igual. Si no está, se elige el aparato con más canales, y en él, el primer par con señal. En la DJM-V10 de Vicent los pares 1/2, 3/4 y 11/12 traen lo mismo, muestra por muestra, así que vale el primero. Con uno de un canal se graba mono a los dos lados.
- **Permiso.** En Mac se pide al abrir la ventana por primera vez, no al arrancar Surco. Sin él, la ventana lo dice donde va el nivel, con un botón que abre Ajustes del Sistema.
- **Grabando.** La entrada se apaga. La pausa no escribe nada, y al seguir el archivo continúa. Una saturación deja «Satura» hasta que se pulsa o se para. El ordenador no se duerme.
- **Al parar.** Nombre editable, oír, «Separar en pistas…», «Añadir entera» y «Descartar». Descartar pregunta, porque no tiene vuelta atrás. Cerrar la ventana en ese punto la añade entera, para que nunca quede un archivo olvidado.
- **Salir de la ventana.** La grabación vive en el proceso principal. Con las dos ventanas cerradas sale una pastilla en la barra con el tiempo, que abre la grabadora.
- **Cerrar Surco** mientras graba pregunta, como con una conversión. Si se acepta, cierra el archivo antes de salir.
- **Aparato desconectado.** La grabación se para, se queda con lo grabado y lo dice.
- **Dónde.** `Música/Surco Recordings`, en el disco del ordenador y nunca en la carpeta de salida, que puede ser un NAS.
- **Recuperar.** Si al arrancar hay una grabación que no llegó a cerrarse, se añade a la lista.

## Opciones avanzadas

Pedidas y aprobadas por Vicent el 01/01/2027, con la condición de que la ventana siga siendo sencilla. Viven en un icono junto a la entrada, que se queda en el color de acento si algo no está como viene de fábrica. Se recuerdan en cada ordenador y valen también al grabar desde la etiqueta. Mientras se graba están apagadas.

- **Empezar.** «Al pulsar» o «Al sonar». Al sonar, Grabar deja la grabadora esperando, con el punto hueco y «Esperando a que suene», y el archivo empieza un segundo antes de que suene. Parar mientras espera no deja archivo.
- **Parar** (aparte, cuando se haya medido el final de un surco; las otras tres salen antes). «Al pulsar», o tras 10 s, 30 s o 1 min de silencio. El final del surco cruje, así que el umbral se decide midiendo un vinilo de verdad y no a ojo. Nunca para antes de que haya sonado algo.
- **Frecuencia.** Solo las que admite el aparato. Cambiarla cambia el aparato para todo el ordenador, así que de fábrica se respeta la que tenga.
- **Guardar en.** Otra carpeta. Si no está al grabar, se usa la de siempre y se dice.

Grabar varios canales a la vez en archivos separados queda fuera de esta versión.

## Con la etiqueta de vinilo

«Grabar y contar…» abre la ventana de la etiqueta con el pie de grabación listo para pulsar Grabar. «Etiqueta de vinilo…» la abre sin él, salvo que ya haya una grabación en marcha, que entonces se ve en el pie. Abrir cualquiera de las tres nunca corta lo que se está grabando. Manda sobre lo que digan debajo las líneas escritas antes de este cambio.

La grabación no va en el pie, que ya es de las copias, Copiar e Imprimir, sino en una franja propia justo encima, de lado a lado. Está desde que se abre la ventana, para que nada se mueva al empezar a grabar.

- El pie enseña la misma grabación, o «Grabar» con su entrada si no hay ninguna. Sin aparatos de entrada no sale nada y la ventana queda como hoy.
- «Contar otro disco» pasa a «Contar otra canción» solo mientras se graba.
- Mientras se graba, cada cuenta guarda en qué segundo empezó. No se enseña. Al separar, la etiqueta va a la canción donde cae ese segundo.
- En Separar en pistas, la fila de una canción contada lleva el icono de su etiqueta, que la imprime. El hueco está siempre reservado.

## Orden

1. El capturador, con la prueba en la mesa de Vicent. Si los 24 bits no llegan, se para aquí y se cambia esta parte.
2. El proceso principal: permiso, estado, archivo, cierre y recuperación.
3. La ventana Grabar, su entrada en Herramientas y ⌘K, y la pastilla.
4. Las opciones avanzadas.
5. Al parar: separar, añadir o descartar.
6. La etiqueta: el pie, las cuentas por canción y el icono al separar.
7. Empaquetado, firma y CI en Mac y Windows.

Cada parte lleva sus tests. El rojo del punto de grabar entra en la guía de diseño con la parte 3.
