# Separar una cara en pistas y asignarle su disco

Boceto: https://claude.ai/artifact/6TNbaz9LxTCKm54tYzuED6
Petición: https://github.com/surco-app/surco/issues/60

## Por qué

Quien digitaliza vinilo graba la cara entera y la corta a mano en otro programa antes de llegar a Surco. Es el único paso que Surco no cubre. Vicent pide además unirlo a la búsqueda: cortar, elegir el disco y que cada canción reciba su pista, como ya se hace con varias pistas seleccionadas.

## Objetivos

- De una grabación larga salen sus pistas, cortadas y etiquetadas, sin pasar por otro programa.
- El disco elegido ayuda a cortar: dice cuántas pistas hay y cuánto dura cada una.
- Los cortes se ven, se oyen y se mueven antes de escribir nada.
- La grabación original no se toca nunca.

## Fuera

- Grabar desde la app.
- Separar sesiones mezcladas o hacer varias caras a la vez.
- Reparar, igualar o recortar aquí. Cada pista pasa después por las secciones de siempre.

## Alternativas

- **Ventana propia. Elegida por Vicent el 26/12.** Cabe la cara entera con su lista y el editor sigue siendo de una sola pista.
- **Dentro de Recorte.** No añade ventana, pero queda estrecho y mezcla recortar una pista con crear varias.
- **Pistas sin archivo hasta convertir.** Ahorra disco, pero toda la app da por hecho que cada pista es un archivo.

Para asignar el disco:

- **En la ventana, antes de separar. Propuesta.** El disco corrige los cortes y las pistas nacen etiquetadas.
- **Solo después**, con las pistas nuevas seleccionadas y la columna de búsqueda de hoy. Casi no hay que construir nada, pero el disco ya no ayuda a cortar. Queda como camino para quien separa sin elegir disco.

## Diseño

1. **Entrada.** «Separar en pistas…» en el menú de la pista y en Recorte, con una sola pista WAV, FLAC o AIFF.
2. **Cortes propuestos.** Se buscan los huecos de la grabación y se ordenan de más a menos claros. «Pistas» dice cuántas se quieren y usa los mejores. No hay ajuste de sensibilidad.
3. **Onda** de la cara entera con los cortes, y debajo el corte elegido de cerca. Se arrastran con el ratón o con las flechas, y se oyen. Un doble clic en la onda añade un corte, Supr quita el elegido y el + nunca se apaga por falta de huecos.
4. **Buscar el disco…** cambia la lista por la búsqueda, en el mismo hueco. Usa los mismos catálogos y filtros que la columna de búsqueda.
5. **Al elegir el disco** se toman las pistas de la cara que mejor encaja con las duraciones. «Pistas» se pone en ese número y cada corte va al hueco más cercano a lo que dicen las duraciones. Si no hay hueco cerca, el corte va donde toca por duración y la fila lo avisa. Los cortes movidos a mano se respetan.
6. **Asignación.** La misma regla que con varias pistas (`assignTracks`), con el mismo desplegable para corregir una fila.
7. **«Separar N pistas»** escribe los archivos en una carpeta junto a la grabación, con su mismo formato y resolución y sin el silencio de los bordes. Con disco se llaman por posición y título. Sus etiquetas y carátula se ponen en Surco igual que con «Aplicar» en varias pistas, así que llegan al archivo al convertir y se pueden deshacer. Sin disco se llaman A1, A2…
8. **Después**, las pistas entran en la lista y quedan todas seleccionadas. Sin disco, la columna de búsqueda ya está lista para asignarlo.

### Casos

- **Disco sin duraciones:** solo fija el número de pistas y los títulos por orden.
- **Pista que falta o sobra** respecto al disco: la fila sin pareja queda sin asignar. Nunca se fuerza.
- **Fallo o cancelación al escribir:** se borran solo los archivos creados en ese intento y se dice qué pasó.
- **La carpeta ya existe:** se crea otra con número. No se sobrescribe nada.

## Decisiones propias, por revisar

- Las pistas nuevas quedan todas seleccionadas, aunque al añadir archivos hoy se selecciona solo la primera. Aquí son un disco y el paso siguiente es de todas.
- La grabación sigue en la lista. Quitarla o borrarla es cosa del usuario.
- El silencio de los bordes se quita con el mismo umbral que Recorte.

## Orden de trabajo

1. La detección de cortes, sola y medida. Si no acierta lo suficiente, se para y se decide antes de construir la ventana.
2. Escribir los archivos.
3. La ventana.
4. El disco: búsqueda, ajuste de cortes y asignación.

## Comprobación

- Detección con caras montadas a partir de pistas de corte conocido, con ruido de vinilo, huecos cortos y pistas enlazadas, y con caras grabadas de verdad en cuanto haya alguna. Sin caras reales no se da por fiable.
- Cada pista escrita coincide muestra a muestra con su trozo de la grabación, salvo los fundidos de 20 ms del borde.
- La grabación conserva su contenido y su fecha.
- En la app compilada, con ratón real, en claro y oscuro y en los ocho idiomas.
