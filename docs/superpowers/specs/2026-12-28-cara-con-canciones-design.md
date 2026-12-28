# Una cara de vinilo con sus canciones dentro

Boceto: https://claude.ai/artifact/FDsS5iukNyhekcL2U9ccU5
Parte de: `2026-12-26-separar-pistas-design.md` (publicado en la v1.58.0)

## Por qué

Vicent, 28/12: «una vez separadas, deberían pasar por el resto de secciones del flujo de Surco». Hoy ya se puede, pero nada lo indica. La ventana se cierra, las canciones quedan sueltas en la lista y no se ve qué falta por hacer. Su idea es que la grabación sea la fila padre y las canciones, sus hijas.

## Objetivos

- Después de separar se ve qué está hecho y qué falta, en un solo sitio.
- Clics, ruido y volumen se eligen una vez para toda la cara.
- Una canción puede llevar un ajuste distinto, y se nota cuál.
- Los cortes se pueden corregir después de separar.
- La grabación no se modifica nunca.

## Fuera

- Agrupar cualquier otra cosa en la lista (álbumes, carpetas) o anidar más de un nivel.
- Agrupar dentro de las bibliotecas de los programas de DJ. Las caras solo existen en Pistas.
- Juntar la cara A y la cara B en un disco.
- Medir la calidad de la cara. Cada canción tiene la suya.

## Alternativas

Para dónde se decide el acabado:

- **A. En la ventana de separar.** Todo en un sitio, pero la ventana crece y después no queda rastro de la cara. Descartada por Vicent.
- **B. La cara como fila padre en la lista. Elegida por Vicent el 28/12.** Se vuelve a ella cuando haga falta y no repite controles. Cuesta más: la lista hoy es plana.

Para cuándo existen los archivos:

- **Al separar, como hoy. Elegida por Vicent el 28/12.** Cada canción es un archivo y toda la app funciona con ella sin cambios. Deja archivos intermedios.
- **Solo al convertir.** Sin intermedios, pero onda, calidad, reproductor y análisis tendrían que leer un trozo de otro archivo. Más trabajo y más riesgo.

## Diseño

### La lista

1. Al separar, la grabación pasa a ser la fila de la cara, con flecha para plegar y «N pistas» debajo del nombre. Sus canciones van dentro, sangradas y en el orden del disco. Queda seleccionada la cara, desplegada.
2. Al ordenar, la cara se coloca por sus propios datos y las canciones viajan con ella, siempre en el orden del disco.
3. Al buscar o filtrar, si coincide una canción se ve también su cara, atenuada si ella no coincide. Si coincide la cara, se ven todas sus canciones. Una cara plegada se abre mientras dure la búsqueda.
4. La cara no cuenta como pista: ni en los totales, ni en los filtros de calidad, ni en «Convertir todo». Cuentan sus canciones.
5. Flecha derecha despliega y flecha izquierda pliega. En una canción, la izquierda va a su cara.
6. Quitar la cara de la lista quita también sus canciones, con un solo Deshacer. Quitar una canción deja las demás. Sin canciones, la grabación vuelve a ser una pista normal.

### El editor con la cara elegida

Una sección, «Cara», y el botón «Convertir N pistas». Las filas:

- **Cortes.** «N pistas» y «Cambiar los cortes».
- **Etiquetas.** De qué catálogo vienen, o «Buscar el disco…» si se separó sin disco.
- **Clics** y **Ruido de fondo.** Los mismos controles que Reparación de vinilo.
- **Volumen.** «No», «Cada pista» y «Toda la cara».

No se muestran secciones de una sola pista.

### Herencia

- La cara nace con lo que tuviera la grabación en clics, ruido y volumen, o con lo de Ajustes si no se había tocado.
- Una canción sin ajuste propio usa siempre el de su cara. Al cambiar la cara cambian todas las que no tienen uno propio.
- Cambiar un ajuste en una canción lo hace propio. La fila lleva un punto y el control, «Como la cara», que lo devuelve. Elegir el mismo valor que la cara también lo devuelve.
- El orden queda así: ajuste de la canción, ajuste de su cara, Ajustes.
- El recorte es siempre de cada canción.

### Volumen de toda la cara

- Se mide el pico de cada canción ya reparada y recortada. La ganancia lleva el más alto de la cara a −1 dBFS y se aplica igual a todas.
- Entran todas las canciones que usan «Toda la cara», aunque se convierta solo una, para que el resultado no dependa del orden.
- Las canciones ya convertidas conservan la ganancia con la que salieron. Si después cambia la de la cara, aparecen como pendientes de actualizar, igual que hoy con cualquier ajuste cambiado.
- «Cada pista» usa el objetivo elegido en Ajustes, o pico a −1 dBFS si en Ajustes no hay ninguno.

### Cambiar los cortes

- Abre la ventana con los cortes, el disco y la asignación como quedaron. El botón dice «Actualizar N pistas».
- Las canciones cuyo principio y final no cambian se quedan como están, con sus archivos.
- Las que cambian se escriben de nuevo. Conservan etiquetas y ajustes propios. Su recorte, sus cues sin guardar y sus análisis se descartan, porque son de otro audio.
- Primero se escriben todas las nuevas y solo entonces se retiran las viejas a Copias. Si algo falla, la cara queda como estaba.
- Una canción ya convertida no se toca en su destino. La nueva entra como pendiente.
- Es una operación con Deshacer.

### Convertir

- La cara no se convierte nunca. Su botón y su menú actúan sobre las canciones.
- Con «Vaciar al convertir», la cara se va cuando se ha ido la última canción.

### Al cerrar y volver a abrir

- La sesión guarda qué canciones son de cada cara, los cortes, el disco, los ajustes de la cara y si estaba plegada.
- Si una canción cambia de archivo al convertir, sigue en su cara.
- Si falta la grabación, sus canciones se abren sueltas. Si falta una canción, la cara se abre con las demás.
- Una sesión de una versión anterior se abre como hasta ahora.

## Decisiones propias, por revisar

- El orden dentro de una cara es siempre el del disco, aunque la lista esté ordenada por otra cosa.
- Lo separado antes de esta versión no se agrupa solo.
- «Toda la cara» solo existe por pico. Por sonoridad se queda «Cada pista».
- El valor de partida del volumen es el de Ajustes. «Toda la cara» no se activa sola.

## Lo que queda a quien lo construya

- Cómo se guarda la relación en memoria y en la sesión, y cómo se calculan las filas sin pagar más por lista en colecciones grandes.
- Las piezas: `SectionHeader`, `SegmentedControl`, `DeclickControls`, `SECONDARY_BUTTON_SMALL`. La fila con hijas es nueva y entra en `docs/guia-diseno.md` en el mismo commit.

## Orden de trabajo

Todo en la rama `cara-con-canciones`, sin unir a main hasta que esté completo.

1. La relación entre cara y canciones, y la sesión.
2. La lista: filas, orden, filtros, teclado y quitar.
3. El editor de la cara y la herencia.
4. El volumen de toda la cara.
5. Cambiar los cortes.
6. Textos en los ocho idiomas, Guía y capturas.

## Comprobación

- Una lista sin caras se ordena, filtra y selecciona exactamente igual que antes, y tarda lo mismo con 13.000 filas.
- Con «Toda la cara», la diferencia de nivel entre dos canciones es la misma antes y después de convertir.
- La grabación conserva su contenido y su fecha tras separar, cambiar los cortes y convertir.
- Un fallo a mitad de «Cambiar los cortes» deja los archivos y la lista como estaban.
- En la app compilada, con ratón y teclado, en claro y oscuro, en ventana mínima y en los ocho idiomas.
