# Etiqueta de vinilo

Estado: pendiente del visto bueno de Vicent.

## Qué es y por qué

Vicent pega en cada vinilo una etiqueta con la estructura del tema: cuántos bloques dura cada parte y qué parte es. Hoy pone el disco, cuenta de oído con palotes en un papel y luego lo teclea en la app de Niimbot del iPhone para imprimirlo. Surco es ese papel: lleva los palotes mientras suena el disco e imprime la etiqueta.

No hay archivo de audio. El disco está en el plato y Surco no lo oye.

## Lo que decidió Vicent

- Un bloque son 16 golpes. Lo que sobra va en superíndice, en compases: 5⁺¹ son 5 bloques y 4 golpes.
- Sus partes son Base (tecla B), Rollo (R) y Baja (flecha abajo).
- Cada DJ cuenta de forma distinta.
- Contar es como escribir en el folio: cada pulsación es una rayita, un bloque. Probó la primera versión, que medía tiempo entre cambios y sacaba los golpes del BPM, y no se entendía.
- El boceto (https://claude.ai/artifact/D5mvgPY958PsnYgqbfBSr8) le encanta. Su forma de contar por tiempo quedó descartada al probarla.
- Impresora Niimbot B1, etiqueta de 50×30 mm en vertical, HarmonyOS Sans normal a 12 puntos, con el interlineado y los márgenes de la última prueba impresa, que dio por perfecta.

## Objetivos

- Contar un disco entero sin papel y con la misma cuenta que los palotes.
- Imprimir en la B1 desde Surco, sin la app de Niimbot.
- Guardar las etiquetas para corregirlas o volver a imprimirlas.
- Que otro DJ pueda contar a su manera.

## Fuera

- Escuchar o grabar el plato.
- Proponer partes a partir de rekordbox o de un archivo.
- Selector de fuente.
- Destacar partes al imprimir. Vicent marca las BAJA con fluorescente él mismo, después.
- Cambiar el conteo de frases de 32 golpes que va al comentario (`shared/phraseCount.ts`).

Sería un fallo que contar con Surco fuera más incómodo que los palotes, o que una etiqueta guardada cambiara sola al tocar las preferencias.

## Formas de hacerlo

Contar:

1. **Una pulsación por bloque, como los palotes (elegida).** No necesita audio, ni tempo, ni ritmo constante.
2. **Surco escucha el plato.** Más cómodo, pero pide conectar el plato al Mac, y la detección de partes fallaría a menudo.
3. **Solo escribir e imprimir.** Lo más barato, pero deja los palotes.
4. **Marcar los cambios y calcular los bloques con el BPM.** Se programó primero. Obliga a marcar el ritmo y enseña tiempos hasta que hay BPM. Descartada por Vicent.

Imprimir:

1. **Web Bluetooth de Electron con `@mmote/niimbluelib` (propuesta mía).** Sin módulos nativos que compilar ni firmar.
2. **La librería de Node con `noble`.** Es la que se usó en la prueba. Añade un módulo nativo a cada plataforma.
3. **Exportar una tabla para la app de Niimbot.** Queda descartada porque la impresión directa funciona.

## Comportamiento

### Abrirla

⌘K › «Etiqueta de vinilo…» y Herramientas › «Etiqueta de vinilo…», un menú propio porque el disco está en el plato y no es cosa de un archivo ni de una pista. Sin botón en la barra. Funciona con la lista vacía. En Herramientas le siguen Separar en pistas, Sesión automática, Exportar a USB y Duplicados en Apple Music, en gris cuando no se pueden usar.

### Contar

- La tecla de una parte pone una rayita, un bloque, en la última línea si es de esa parte, y si no abre otra.
- Intro salta de línea, para dos partes iguales seguidas. `+` suma un compás suelto. ⌫ deshace lo último, sea lo que sea, también «Contar otro disco».
- Cada línea enseña el número, la parte y sus rayitas de cinco en cinco, con una corta por compás suelto. Siempre se puede cambiar la parte, sumar o restar un compás y quitarla.
- No hay que terminar: la etiqueta se escribe mientras se cuenta y se puede imprimir en cualquier momento.
- Las teclas no actúan mientras se escribe en un campo. Mientras la ventana está abierta, no llegan al reproductor ni a la lista.

### Forma de contar

- Golpes por bloque: 4, 16 o 32. Con 16 lo que sobra va como ⁺¹, ⁺² o ⁺³. Con 32, de ⁺¹ a ⁺⁷. Con 4 no sobra nada.
- Hasta seis partes, cada una con nombre y tecla. Dos partes no comparten tecla. Vale una letra, una cifra o una flecha.

### Guardar

- Una etiqueta guarda nombre del disco, fecha, golpes por bloque y filas. Cada fila lleva el **nombre** de la parte y sus golpes. Cambiar las partes o los golpes por bloque en la ventana no toca las ya guardadas, que se reimprimen igual que la que está pegada en el disco.
- Se guarda sola al terminar y con cada corrección. El nombre se escribe en la ventana y puede quedar vacío. Cerrar a mitad de cuenta la termina y la guarda.
- La palabra «Guardadas», en la cabecera, cambia el contenido de la ventana por la lista, con búsqueda por nombre. La cuenta no pierde sitio. Hace falta un boceto antes de programarla. Abrir una permite corregirla e imprimirla. Quitarla se hace sin preguntar y tiene Deshacer.

### Imprimir

- La vista previa y la impresión salen del mismo dibujo.
- Imagen de 384×240 puntos, con el texto en vertical girado. Letra de 34 puntos, paso de línea de 34, margen de 5 arriba y 12 a la izquierda. El superíndice son los signos normales a 22 puntos, subidos 11. Mayúsculas, sin suavizado (umbral 128). Densidad 3, tarea `B1`, dirección `top`. El texto va girado 90° a la izquierda: la primera línea queda en el borde izquierdo de la imagen y se lee de abajo arriba. La página con la que se hizo la prueba está al final.
- Caben 11 líneas. Con más, o con una línea demasiado ancha, baja la letra hasta que quepa.
- Imprimir busca la B1 por su nombre (`B1-…`) hasta 12 s. Primero la última usada.
- Si no aparece, lo dice junto al botón, en un hueco reservado: que esté encendida y desconectada del móvil. Mientras el iPhone la tiene cogida, no se ve desde el Mac.
- Los fallos que informa la impresora, como la tapa abierta o sin papel, se dicen en el mismo sitio.
- «Copiar texto» está siempre.

### Formato de la etiqueta

Cada DJ la escribe a su manera. Vicent aprobó el boceto https://claude.ai/artifact/EqKqjqzwYrFh6FD7BuhAna el 01/01/2027.

- La ventana tiene dos pestañas, Contar y Ajustes. En la segunda va lo que se configura una vez: formato, golpes por bloque, partes, impresora y medida de la etiqueta. Lo que se cambia mirando la pegatina, que son la letra y las copias, va debajo de ella, solo en Contar. Ajustes son cuatro filas, con su título a la izquierda y una línea entre ellas, como los Ajustes de Surco.
- Tres formatos hechos, `12. BASE` en líneas (el de Vicent y el de serie), `12B-4S-8R` seguido y `BASE 12`, y «A mi manera», donde se elige viendo el resultado: cómo se escribe cada parte, qué va entre número y parte, y qué va entre partes. Lo que no está entre las opciones se escribe en la última casilla.
- Lo seguido se parte entre partes, nunca dentro de una. La letra baja solo lo que haga falta.
- Cambiar el nombre de una parte cambia también sus líneas en la cuenta abierta.

### Cuando no cabe

- La letra se queda al tamaño elegido, 12 de inicio. Lo que no cabe sigue en otra pegatina, y cada una se llena antes de empezar la siguiente. En la de 50 × 30 caben 11 líneas a 12 y 13 a 10. Bajar la letra para ahorrar una pegatina lo decide el DJ, y entonces se reajusta. Solo encoge un nombre que no cabe a lo ancho.
- Un botón bajo la etiqueta, en la línea de «‹ 1/2 ›», ajusta la letra a una pegatina: la más grande con la que cabe todo, sea menor o mayor que la elegida. Vale solo para ese disco y se rehace con cada línea. Otra pulsación vuelve al tamaño de siempre, y − o + siguen a mano desde el que se ve. Si no cabe ni a 8 sale en gris y quedan las dos pegatinas. Se descartó guardar ese tamaño para todos los discos, porque habría que acordarse de subirlo, y dejarlo siempre puesto, porque cada vinilo llevaría una letra distinta. Aprobado por Vicent el 01/01.
- La vista previa enseña una pegatina, a su tamaño de siempre, con las flechas de las carátulas debajo para pasar de una a otra. Va sola a la que cambia, que al contar es la que se está escribiendo.
- Las copias, de 1 a 10, se recuerdan y salen por juegos completos.
- Una línea se parte en dos por la mitad y el cursor queda en la primera: al escribir su número, la segunda se queda con el resto. También se añade una línea debajo de otra, de un bloque y con su misma parte.
- Tras contar, dos líneas se juntan con un botón en la fila, que suma a la de arriba, o escribiendo encima del número.

### La letra y su sitio

- Debajo de la pegatina se eligen el tipo de letra, el grosor, el tamaño y el interlineado. De inicio son los de la etiqueta que Vicent dio por buena en papel, con HarmonyOS Sans, normal, 12 y −0,7.
- El tipo de letra puede ser cualquiera del ordenador. Si no está, como al pasar los ajustes a otro ordenador, se imprime con HarmonyOS Sans.
- Al pulsar la etiqueta sale un recuadro alrededor del texto, que se arrastra o se mueve con las flechas, medio milímetro cada vez. Doble clic lo devuelve a la esquina.
- El sitio se guarda en cada impresora y vale para todas las pegatinas de la cuenta. Nunca corta ni encoge el texto, así que una cuenta más larga se acerca sola a la esquina.
- Las partes se ordenan con el asa de su fila, arrastrando o con las flechas.

### Comparar con una pista

En una barra fija al pie de la hoja, junto a «Contar otro disco», para que una cuenta larga no las esconda. Se elige una pista de la lista, la seleccionada primero, o un archivo. Surco la escucha y dice una de estas cosas:

- **Coincide.**
- **N líneas distintas**, con «Poner 7» en la fila que no cuadra.
- **No es la misma versión**, sin proponer cambios.
- **No lo puedo comprobar**, cuando la música no marca los cambios.

Nunca cambia la cuenta por su cuenta, porque el vinilo puede llevar otra versión. Comprueba los golpes y no los nombres, que son criterio del DJ. La respuesta se rehace con cada cambio de la cuenta.

La regla mira dónde cambia la música y coloca encima las líneas contadas. Está medida con una sola etiqueta real, la de «So Right», y con etiquetas sacadas de los cambios de otras 37 pistas. Si dos líneas seguidas no tienen un cambio claro entre ellas, puede señalar las dos.

### Otras impresoras

- Cada impresora guarda su modelo, su resolución, el ancho de su cabezal y la medida del rollo, que ninguna dice.
- «Buscar impresoras…» encuentra una Niimbot que Surco no conozca, le pregunta qué es y la recuerda. Solo se conecta para eso y para imprimir, para que el móvil pueda usarla.
- La librería conoce 78 modelos y sabe imprimir en unos 20, más los del protocolo 4. En los demás Surco dice que aún no sabe. En papel solo está probada la B1.
- Las otras marcas van por la ventana de imprimir del sistema, con la hoja a la medida de la etiqueta y 2 mm de borde. También es lo que hay en Linux, que no tiene Web Bluetooth.
- La etiqueta se lee en el sentido en que la letra sale más grande, y de pie si da igual.

## Encaje en Surco

- Ventana con `ModalShell`, `ModalHeader` y `ModalCloseButton`, y las piezas de `docs/guia-diseno.md`. Si nace una pieza nueva, entra en la guía en el mismo commit.
- La cuenta (rayitas, compases, escritura) es código puro en `shared/`, con tests.
- Preferencias y etiquetas en un JSON propio en `userData`, como `smart-lists.json`.
- `main/webPermissions.ts` niega hoy los permisos web. Se abre Bluetooth para la página de Surco, y el proceso principal solo acepta un aparato `B1-…` y solo mientras hay una impresión pedida (`select-bluetooth-device`).
- macOS pide `NSBluetoothAlwaysUsageDescription` en `electron-builder.yml`. Hay que comprobar en la app firmada si hace falta además un permiso de Bluetooth en `entitlements.mac.plist`.
- HarmonyOS Sans Regular va dentro de la app, sin modificar y sin recortar caracteres, con su licencia al lado. La licencia pide decir de forma visible que se usa: va en los créditos de «Acerca de».
- Textos en los ocho idiomas, con tuteo. Las partes de serie se traducen (Beat, Roll y Break en inglés), siempre en seis letras como mucho para no encoger la etiqueta, con las mismas teclas, B, R y ↓, y son del DJ en cuanto las cambia. Un carácter que HarmonyOS Sans no tenga, como los japoneses, sale con la letra del sistema.

## Orden

1. Prueba de Web Bluetooth dentro de Electron con la B1. Si falla, se vuelve a Vicent con la opción de `noble` antes de seguir.
2. La cuenta, con sus tests.
3. La ventana y las etiquetas guardadas.
4. La impresión.

## Comprobado y sin comprobar

- Comprobado el 01/01/2027: la B1 imprime por Bluetooth desde este Mac con `niimblue-cli` 1.4.1 y Vicent da el resultado por perfecto.
- Sin comprobar: contar un vinilo real, imprimir desde Electron, Windows y Linux. Donde no haya Bluetooth se imprime con la ventana del sistema.

## Decisiones mías, a corregir si no encajan

Guardado automático, cerrar termina la cuenta, guardar el nombre de la parte en cada fila, la letra que baja si no cabe, el tope de seis partes y Web Bluetooth.

## La página de la prueba impresa

Capturada a 384×240 e impresa con `niimblue-cli print -t ble -a B1-… -p B1 -o top`.

```html
<!DOCTYPE html><meta charset=utf-8><style>@font-face{font-family:H;src:url(HarmonyOS_Sans_Regular.ttf)}body{margin:0;width:384px;height:240px;background:#fff;overflow:hidden}div{position:absolute;left:0;top:240px;width:240px;height:384px;box-sizing:border-box;padding:5px 0 0 12px;transform:rotate(-90deg);transform-origin:0 0;font:400 34px/34px H;color:#000;white-space:pre}sup{font-size:22px;line-height:0;vertical-align:11px}</style><div>12. BASE
4. BAJA
8. ROLLO
8. ROLLO
8. BAJA
8. ROLLO
12. BASE
5<sup>+1</sup>. BAJA
4. ROLLO</div>
```
- Un compás o más de música antes de la primera línea, que empieza en un cambio, es una línea que la cuenta se saltó y no una primera línea más larga. Surco propone añadirla delante con el nombre de las líneas que suenan como ella, y la onda la pinta aparte. Salió con «Vámonos!» el 01/01: Vicent suele saltarse ese ⁺¹ de baja y la propuesta decía 4⁺¹.
- A 32 lo que sobra se escribe como a 16, en compases y en superíndice: ⁺¹ son siempre 4 golpes, y «1⁺⁴. BASE» es un bloque y medio. Vicent probó el 01/01 los paréntesis del comentario de una pista, «1 (16)», y los golpes, «1⁺¹⁶», y volvió a los compases para que el ⁺¹ signifique lo mismo cuente como cuente. Las fracciones las descartó: el DJ no tiene que calcular al ver la pegatina. Una línea de menos de un bloque va sin cero delante.
- La negrita es una B junto al desplegable de la letra, como en un editor de texto, y no dos palabras en una fila. El ajuste a una etiqueta va bajo la pegatina, donde se ve que no cabe: junto a «Tamaño» a Vicent no le gustaba y su icono parecía el de abrir un enlace (01/01).
- La letra bajo la etiqueta es una barra de formato sin nombres (02/01, boceto A elegido por Vicent entre tres): el desplegable y, debajo, la B, el tamaño y el ajuste a una etiqueta; después el interlineado con su icono. Las copias van al pie junto a Imprimir, en las dos vistas, porque son de la impresión. El ajuste suelto bajo la pegatina se leía perdido.
- «Comparar con una pista…» busca en la lista en pantalla y en la colección entera de los programas del rail, leída al abrir el menú.
- Corregido el mismo día tras verlo Vicent: la B y el ajuste van en la fila del desplegable, y el tamaño y el interlineado son dos tiras iguales, cada una tras su icono. Con tres cosas en una fila y dos en la otra quedaba un hueco que le chirriaba.
- Y visto en la app: junto al desplegable el nombre «HarmonyOS Sans» se cortaba. Queda el desplegable entero, debajo la B y el ajuste a medias de la barra, y después las dos tiras.
- Tras verla en la app Vicent descarta la barra sin nombres y pasa a la opción B del boceto: cada cosa en su fila con el nombre a la izquierda (Negrita, Tamaño, Interlineado, Una etiqueta · Auto) y los controles del mismo ancho. Las copias siguen al pie.
- La hoja vacía usa el estado vacío de la lista de Surco (el disco con sus ondas, título y una línea), centrado, y la línea vale para cualquier tecla o botón, no solo la primera (02/01, pedido de Vicent).
