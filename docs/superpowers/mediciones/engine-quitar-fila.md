# Medición en Engine DJ, quitar la fila de una pista

Hoy, al borrar una pista desde el tab de Music, Surco la saca de todas las listas de Engine DJ y deja su fila en `Track`. Por eso el fichero se queda en disco. Queremos saber si se puede borrar la fila sin romper nada.

## Qué queremos saber

1. Si Engine DJ abre bien cuando falta la fila de `Track` de una pista.
2. Qué hacen los disparadores y las claves foráneas de Engine al borrarla. El script los imprime y cuenta las filas que tocan.
3. Si el historial y las listas siguen intactos y no aparece ningún error.

## Antes de empezar

- Usa tu biblioteca de Engine de pruebas, nunca la de trabajo.
- Elige una pista que no te importe perder. Que no esté en ninguna lista (el script se niega si lo está).
- Cierra Engine DJ del todo.
- Ten a mano la carpeta de la biblioteca (la que contiene `Database2`) y la ruta exacta del fichero.
- La copia de seguridad se guarda junto a la base de datos, en la misma carpeta que `m.db`, con `.antes-de-medir-` y la fecha en el nombre. No la borres hasta haber restaurado.
- Entre la prueba y la restauración no hagas nada en Engine DJ, ni importar, ni editar, ni crear listas. La restauración devuelve la base de datos tal como estaba antes de la prueba y descarta todo lo que hayas hecho entretanto.

## Pasos

1. Desde la raíz del repositorio lanza el script.

   ```sh
   node docs/superpowers/mediciones/engine-quitar-fila.mjs "<carpeta de la biblioteca>" "<ruta del fichero>"
   ```

2. El script se niega si Engine DJ está abierto, guarda una copia con fecha junto a `m.db`, borra la fila y dice qué tocaron los disparadores. Copia todo lo que imprime.
3. Abre Engine DJ y comprueba.
   - Abre sin errores ni avisos de base de datos.
   - La pista no sale en la colección y buscarla no la encuentra.
   - El historial y las listas se ven completos.
4. Cierra Engine DJ y ejecuta las líneas de restauración que imprimió el script.
5. Abre Engine DJ otra vez y comprueba que la pista ha vuelto.

## Qué anotar

Versión de Engine DJ, lo que imprimió el script y lo que viste en cada punto del paso 3. Con eso decidimos si Surco puede borrar la fila.
