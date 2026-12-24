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
- Fecha de la última vez, filtros y reglas de lista inteligente.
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

## Sin comprobar

- **Engine, enlace de pistas.** `hm.db` tiene su propia tabla `Track`. Se supone que casa con la biblioteca por `originDatabaseUuid` y `originTrackId`. El `hm.db` de este Mac está vacío; se decide con la prueba antes de escribir esa parte.
- **Engine, qué cuenta.** Si repetir una pista en la misma sesión crea una entrada o dos, y si las sesiones borradas (`isDeleted`) deben contar.
- **Equipos Denon.** No hay ninguno para probar si su historial llega al ordenador. No se promete al usuario.
- **Serato y VirtualDJ.** Ninguna pista de este Mac tiene reproducciones. Hay que reproducir una en cada programa y comparar.

## Pruebas

- Lectura de cada programa con valor, con cero y sin el campo.
- Engine: `hm.db` ausente, ilegible y cambiada con `m.db` intacta.
- Orden en los dos sentidos, con las pistas sin dato al final.
- App compilada: recortes de Lista y del Reproductor, en claro y oscuro y en el idioma más largo.
- Tiempo de abrir una playlist grande de Music antes y después.
