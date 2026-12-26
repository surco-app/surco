# Reproducciones por pista

Boceto aprobado por Vicent el 24/12: https://claude.ai/artifact/EjKyc8NyaaK32DVzDNnaZD

## Por qué

Un usuario italiano de Engine DJ pidió ver cuántas veces ha reproducido cada pista. Vicent lo quiere para todos los programas. Surco ya lee el dato de rekordbox y Traktor, pero no lo enseña.

## Objetivos

- Ver y ordenar por reproducciones en las playlists de rekordbox, Traktor, Engine DJ, Serato, VirtualDJ y Apple Music.
- Que el número coincida con el que enseña el programa o, en Engine, con su historial.

## Fuera

- Escribir reproducciones en ningún programa.
- Sumar las de varios programas: cada biblioteca enseña las suyas.
- Fecha de la última vez y filtros. Las reglas de lista inteligente entraron el 26/12: cada programa
  evalúa la regla con sus propias reproducciones, y sin ellas la playlist se queda como está.
- Las playlists de un USB y la vista Pistas, que no vienen de una biblioteca.

## Alternativas

- **A. La cifra de la fila y una columna, como «Añadida».** Sin controles nuevos. **Elegida por Vicent el 24/12.**
- **B. Una marca fija en cada fila.** Siempre a la vista, pero añade ruido a quien no la usa.
- **C. Una línea en el editor.** No deja comparar ni ordenar.

## Diseño

### Pantalla

- **Lista:** «Reproducciones» en el menú de orden, detrás de «Añadida». Al elegirlo, la cifra de la fila enseña `41×`, y entra también en el ciclo al pulsar la cifra. Sin reproducciones, el guion de siempre.
- **Reproductor:** columna «Reprod.», apagada por defecto, en el grupo de «Añadida». En el menú de columnas se llama «Reproducciones». Cifra a la derecha, celda vacía sin reproducciones.
- **Orden:** las más reproducidas primero. Las que no tienen van al final en los dos sentidos, como los demás valores que faltan.
- Si ninguna pista de la playlist tiene reproducciones, la opción sale atenuada, la cifra no entra en el ciclo y un orden guardado se lee como el de la playlist. Es lo que ya hace «Añadida».
- Textos en los 8 idiomas, medidos al ancho real de la columna.

### Datos

Todos rellenan `meta.playCount`, que ya existe, y solo con un valor mayor que 0. La vista lo recoge en un mapa por pista, junto a `addedOf`.

| Programa | Origen | Cambio |
|---|---|---|
| rekordbox | `DJPlayCount` | Ninguno |
| Traktor | `PLAYCOUNT` | Ninguno |
| Serato | `utpc` de `database V2`, entero de 32 bits | Leerlo como número, no como texto |
| VirtualDJ | `PlayCount` de `Infos` | Leerlo |
| Apple Music | `played count` | Pedirlo en bloque con el resto de la playlist y medir lo que añade |
| Engine DJ | entradas de `HistorylistEntity` en `hm.db` | Abrirla solo para lectura y contar por pista |

En Engine, además:

- La copia en memoria se renueva según la fecha de `m.db`. Tiene que mirar también `hm.db`, o el número se quedaría viejo.
- Si `hm.db` falta o no se puede leer, la playlist se abre igual, sin reproducciones, y queda en el registro.

### Efecto en la sesión automática

Ya usa `playCount` para el gusto y, cuando faltan fechas, para saber qué es nuevo. Con este cambio también contará en Engine, Serato y VirtualDJ, como hoy en rekordbox y Traktor. Es coherente, pero cambia las sesiones que propone en esos tres.

## Estado el 24/12

Hecho en rekordbox, Traktor, Serato, VirtualDJ y Apple Music. Serato y VirtualDJ se leen bien en las bibliotecas reales de sus tests, con una pista reproducida en cada una. La columna `playCount` de 2.419 pistas de Music tarda 1 ms por la vía de la base de datos; la vía que pregunta a Music no se ha medido.

**Engine DJ.** Andrea, que lo pidió, confirma que el historial del equipo pasa al ordenador al sincronizar el SSD. Se suman las filas de `HistorylistEntity` de `hm.db`, sin las sesiones con `isDeleted`. La pista casa con la de la biblioteca por `originDatabaseUuid` y `originTrackId`, el par con el que Engine une sus propias tablas. La que no casa se queda sin cifra, nunca con la de otra.

Sin comprobar en un historial real:

- Que las filas llegadas de un SSD lleven el origen de la biblioteca del ordenador.
- Que repetir una pista en la misma sesión añada otra fila. La tabla lo permite.

## Pruebas

- Lectura de cada programa con valor, con cero y sin el campo.
- Engine: `hm.db` ausente, ilegible y cambiada con `m.db` intacta.
- Orden en los dos sentidos, con las pistas sin dato al final.
- App compilada: recortes de Lista y del Reproductor, en claro y oscuro y en el idioma más largo.
- Tiempo de abrir una playlist grande de Music antes y después.
