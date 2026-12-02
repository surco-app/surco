# Medición en rekordbox, quitar la fila de una pista

Hoy, al borrar una pista desde el tab de Music, Surco la saca de todas las listas de rekordbox y deja su fila en `djmdContent`. Por eso el fichero se queda en disco. Queremos saber si se puede quitar la fila sin romper nada.

## Qué queremos saber

1. Variante `--mark`. Si rekordbox 6/7 oculta una fila con `rb_local_deleted = 1` en la colección, la búsqueda y el historial.
2. Variante `--delete`. Si rekordbox abre bien cuando la fila desaparece junto con sus filas de `djmdCue`.
3. En las dos, si rekordbox muestra algún error, pide resincronizar o vuelve a meter la pista.

## Antes de empezar

- Elige una pista tuya que no te importe perder en rekordbox. Que no esté en ninguna lista (el script se niega si lo está).
- Cierra rekordbox del todo.
- Ten a mano la ruta de `master.db` y la ruta exacta del fichero de la pista.
- La copia de seguridad se guarda junto a la base de datos, en la misma carpeta que `master.db`, con `.antes-de-medir-` y la fecha en el nombre. No la borres hasta haber restaurado.
- Entre la prueba y la restauración no hagas nada en rekordbox, ni importar, ni editar, ni crear listas. La restauración devuelve la base de datos tal como estaba antes de la prueba y descarta todo lo que hayas hecho entretanto.

## Pasos

1. Desde la raíz del repositorio lanza una variante, solo una cada vez.

   ```sh
   node docs/superpowers/mediciones/rekordbox-quitar-fila.mjs "<ruta de master.db>" "<ruta del fichero>" --mark
   ```

   Para la otra variante cambia `--mark` por `--delete`.
2. El script se niega si rekordbox está abierto, guarda una copia con fecha junto a `master.db` y escribe la variante. Copia las líneas que imprime para volver atrás y las tablas que nombran la pista.
3. Abre rekordbox y comprueba.
   - La pista no sale en la colección.
   - Buscar su título no la encuentra.
   - El historial donde estaba se ve bien, sin huecos raros ni errores.
   - No aparece ningún aviso de error ni de resincronización.
4. Cierra rekordbox y ejecuta las líneas de restauración que imprimió el script.
5. Abre rekordbox otra vez y comprueba que la pista ha vuelto.

## Qué anotar

Versión de rekordbox, variante, lo que viste en cada punto del paso 3 y las tablas que imprimió el script. Con eso decidimos si Surco puede quitar la fila.
