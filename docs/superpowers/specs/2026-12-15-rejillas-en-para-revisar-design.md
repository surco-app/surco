# Rejillas ajustadas en «Para revisar»

Boceto aprobado en lo esencial: https://claude.ai/artifact/5NJzjM4My6qWdh5pp4ACUb

## Por qué

Vicent pulsa «Ajustar N pistas», Surco escribe rejillas en su rekordbox y a los segundos el bloque solo dice «1 ajustada y guardada». No sabe qué pistas tocó, ni cuánto, ni puede comprobarlas. Son rejillas con las que va a pinchar: «tenemos que dar la máxima confianza».

## Qué quiere (dicho por él)

- Que las pistas ajustadas se puedan revisar, usando la lista «Para revisar» que ya existe.
- Como mínimo, revisar las que Surco no tiene claras.
- Al abrir una de ellas, no perder el resto.
- Poder deshacer todo o una a una, o reajustar a mano.
- Sigue en pie lo decidido antes: un clic ajusta y guarda, sin preguntar.

## Objetivos

1. Toda rejilla que el lote guarda sola deja una entrada en «Para revisar» con lo medido antes y después.
2. Las que el lote aparta (no las toca) entran también, con su motivo.
3. Desde la lista se revisa de una en una sin salir de ella, y se deshace una, varias o todas.
4. El bloque de Rejilla, al terminar, dice cuántas ajustó y cuántas apartó, y lleva a la lista.
5. El veredicto del bloque y el del lote coinciden siempre.

## Fuera de alcance

- Auto en una sola pista no entra en la lista (decisión mía: la tiene delante y ⌘Z la deshace). Sus fallos de deshacer sí se arreglan.
- Playlist «Rejilla a revisar» dentro de rekordbox y filtro de reanalizadas: siguen pendientes de su respuesta.
- No se cambia el detector ni ningún namespace de caché.

## Lo que haría de esto un fracaso

- Que una rejilla guardada por Surco no aparezca en la lista.
- Que «Volver a la anterior» o «Deshacer» pisen algo que él cambió después.
- Que una cifra mostrada no sea la que Surco midió de verdad.
- Más texto del necesario (norma de UI minimalista).

## Caminos considerados

1. **Entran en «Para revisar»** (elegido por Vicent). Rastro que dura entre sesiones y reutiliza una lista que ya conoce.
2. Resumen dentro del bloque. Se pierde al cambiar de selección o cerrar Surco.
3. Preguntar antes de guardar. Vuelve a los dos pasos que pidió quitar.

## Diseño

### Entradas nuevas en el almacén de «Para revisar»

`shared/toReview.ts` gana una tercera clase junto a `ReplacedEntry` y `MarkedEntry`:

```ts
interface GridEntry {
  newPath: string
  formerPaths?: string[]
  replacedAt: number
  pending: DjProgram[]          // solo el programa de la pista
  grid:
    | { adjusted: { beforeMs: number; afterMs: number; zones: number }
        was: { grid: EditableGrid; cues: {ms; kind; color}[]; flowId: string }
        left: { grid: EditableGrid; cues: {ms; kind}[] } }
    | { aside: GridReview | { kind: 'gate'; key: GridGateKey } }
}
```

- `beforeMs`/`afterMs` son el `worstMsOf` que ya calcula `judgeFitted` (el mayor de mediana y sostenido). `adjustGrid` los devuelve también en el resultado `adjusted`.
- `was` es lo que había; `left` es lo que Surco guardó. Volver atrás solo procede si la pista se lee hoy igual que `left` (rejilla y cues); si no, no escribe y lo dice.
- `replacedStore` valida, normaliza y sigue rutas de estas entradas como las demás. Una entrada de rejilla no sustituye a una de conversión de la misma pista: conviven, y la fila enseña las dos marcas.
- Canal nuevo `replaced:gridAdjusted` (renderer → main) que añade las entradas del lote de una vez, tras el guardado correcto. Las apartadas se añaden al terminar el lote.
- Programas con rejilla fija (`fixedGrid`) nunca generan entradas.

### El bloque de Rejilla (selección múltiple)

Al terminar el lote:

```
✓ Ajustadas y guardadas          12  ›
● Sin tocar, para revisar a mano   2  ›
● Ya iban con los golpes          25
○ Sin golpes que medir             1
Las 14 están en Para revisar   Verlas          Deshacer el ajuste
```

- Las filas suman la selección. Tras un lote no vuelven «Fuera de los golpes» ni el botón: una pista apartada cuenta en «Sin tocar» mientras tenga su entrada.
- La sublista de dudosas con «Abrir» desaparece del bloque: vive en la lista. Con ella se va «Volver a N pistas» si nada más lo usa (comprobar antes de borrar).
- Las dos primeras filas y «Verlas» abren «Para revisar» en el programa.
- «Deshacer el ajuste» devuelve todas las del lote y quita sus entradas.
- El estado de ejecución del lote pasa a nivel de módulo (hoy es `useState` del bloque y se pierde al remontar).

### La lista «Para revisar»

- Con «Para revisar» oculta en Ajustes las entradas se guardan igual (ya lo promete el texto del ajuste) y el bloque no ofrece enlaces ni la línea «Verlas» (mi decisión: el ajuste se cumple).
- Cada fila enseña una pastilla como `ReplacedPill`: verde «38 → 3 ms» para ajustada, ámbar para apartada (cifra medida, o «tempo»).
- Orden: apartadas primero, luego ajustadas de mayor a menor cambio, luego lo que ya había.
- Al seleccionar una fila el editor se abre a la derecha y la lista sigue ahí: no se pierde el resto. La fila revisada o guardada se queda en su sitio hasta que él elige otra, como ya hace `keepOpenRows` (decisión suya anterior). Sin avance automático.
- La lista real es de una línea con una columna para la marca: en la fila va solo la pastilla. El motivo y los tramos se leen en el aviso de la pista abierta (el boceto pintaba dos líneas; no van).
- Con varias seleccionadas, el bloque de Rejilla ofrece las mismas dos acciones que una sola (norma «single y multi homogéneos»): «Volver a la anterior» y «Revisadas».

### La pista abierta

Aviso encima del editor, con la forma de `ReplacedNotice`:

- Ajustada: pastilla + «Surco ajustó esta rejilla» + fecha, y las acciones «Volver a la anterior» y «Revisada».
- Apartada: pastilla ámbar + motivo, y «Revisada».
- Reajustar a mano es el editor de siempre. Guardar la pista la da por revisada (ya pasa con `savedReviews`).
- «Volver a la anterior» guarda `was` y quita la entrada. Si rekordbox está abierto, se encola como cualquier guardado.

### Deshacer, corregido (hallazgos de /code-review del 15/12)

Un solo camino de vuelta para lote, lista y Auto suelto, con estas reglas:

1. Solo vuelve una pista que se lee igual que `left`, sin borrador pendiente del DJ. Las demás se saltan y se cuentan.
2. Nunca descarta una operación en cola salvo que sea exactamente la que Surco encoló; si no, encola la vuelta.
3. Devuelve qué pistas volvieron y cuáles no; solo olvida las que volvieron y el aviso dice cuántas no.
4. Un fallo al guardar no deja borradores ni apaga el deshacer.
5. Repetir «Ajustar» no reevalúa pistas ya ajustadas y guardadas.
6. `resetCueSession` olvida también el deshacer del Auto suelto.
7. Un guardado que solo ajusta rejilla sin intervención del DJ no marca la pista como «auto marcado respondido».
8. «N sin guardar» cuenta solo borradores que siguen siendo los del lote.

### Primero: por qué volvió «Fuera de los golpes»

En su captura, la fila reapareció segundos después de ajustar. Antes de construir: reproducirlo sobre una copia de `master.db` y dar con la causa (lote con calidad `high` y bombos de la rejilla vieja frente al barrido de la lista con `read.kicks` nuevos). El arreglo va con test. Sin esto las cifras de la lista no son fiables.

## Restricciones

- Castellano y 8 idiomas, tuteo, sin guion largo ni dos puntos explicativos.
- Plano como djay: un botón con caja por vista, acciones secundarias como palabra en acento.
- Nada cambia de tamaño al cargar. Iconos de 12 px junto a texto de 11/12.
- TDD, test de mutación en lo nuevo, comentarios solo de porqué.
- Pruebas en copia de `master.db`, apps de prueba en silencio, una tarea pesada a la vez.
- Rama aparte hasta pasar suite entera, lints, `tsc`, build web y /code-review de la rama.

## Queda al constructor

- Nombres de claves i18n y testids.
- Cómo se cuenta «tramos» (`zones`) a partir de la rejilla guardada.
- Dónde vive el estado de ejecución del lote.
- Qué se enseña en la pastilla ámbar de cada motivo.

## Decisiones mías tras la lectura del constructor

- **Una pista, dos entradas.** El almacén deja de tener una entrada por ruta: la clave pasa a ser ruta + clase (conversión o rejilla). «Revisada» y un guardado del editor cierran las dos, porque él ha mirado la pista. Una conversión posterior retira la entrada de rejilla: el fichero ya es otro y la entrada de conversión manda.
- **La entrada es la verdad, no la sesión.** Las filas «Ajustadas» y «Sin tocar» cuentan entradas, así que sobreviven al reinicio. «Deshacer el ajuste» del bloque trabaja sobre las entradas de la selección y por tanto también funciona tras reiniciar. Los ajustes de sesión (`gridAdjusts`) quedan solo para el progreso y lo pendiente de guardar.
- **Repetir el lote.** Una pista con entrada de ajuste que se sigue leyendo como `left` no se reevalúa. Si ya no se lee así, la entrada se retira y la pista se trata como nueva.
- **Ajustada sin guardar.** Quinta fila, solo cuando hay alguna: «Ajustadas sin guardar N» con la acción «Guardar» en acento. Cubre la pista que ya tenía cambios suyos, Traktor cerrado al guardado y el guardado fallido. No genera entrada hasta que se guarda.
- **Entrada que ya no es cierta.** Se comprueba al abrir la pista, con la lectura que el editor ya tiene: si no se lee como `left`, la entrada se retira sin aviso (o la cambió él, o el guardado nunca llegó). No se lee nada al abrir la lista.
- **Veredictos.** Sin invalidar caché: el veredicto de calidad alta sustituye al del barrido pista a pista, como ya hace `onGridHeard`.
- **Estado del árbol.** `cueSession.ts` tiene sin commitear `left` en `GridBefore`, `onQueue`, `pendingGridAdjusts` y `onCueSessionReset`; no compila aún. El plan parte de ahí.

## Rejilla dada por buena (decidido por Vicent)

«Revisada» en una pista apartada que no se ha tocado significa «la acepto así». Surco guarda la huella de esa rejilla (la misma clave por pista y golpes que usa el barrido) en el almacén de «Para revisar», como rejilla aceptada. Mientras la rejilla leída sea esa:

- no cuenta como «Fuera de los golpes» en el bloque, cuenta en «Ya iban con los golpes»;
- el lote no la aparta ni la ajusta;
- el filtro «Rejilla mal» de la lista no la saca.

Si la rejilla cambia, la huella deja de casar y la pista vuelve a juzgarse. Lo mismo vale para una ajustada que él da por revisada: no hace falta guardar nada, ya mide bien.

## Reparto con el hilo de selección múltiple (15/12)

Ese hilo lleva `CuesBatchSection` (Marcas, Flujo, Aceptar, Descartadas) y lo de fuera. Este lleva `GridBatchBlock`, `cueGridBatch`, `autoSavedGrid`, `useGridChecks`, `toReview` y `replacedStore`.

- En su rama `seleccion-multiple` crea `components/batchRows.ts` (`ROW`, `LINED`, `ACTION`), `components/BatchProgress.tsx` (`{done, total, text, track, testid}`; con `testid="grid-batch-progress"` los tests de este bloque siguen igual) y más adelante `components/BatchDoneLine.tsx` (línea «✓ texto · Deshacer»). `BatchRun` es el botón de Convertir, no un progreso. Cuando existan en main, este bloque las importa y borra sus constantes locales. No duplicar.
- No usa `onOpen` ni «Volver a N pistas»: se pueden borrar si el bloque deja de abrir pistas.
- `cueSession.ts` lo evita; si necesita algo ahí avisa antes.
