# Plan de optimización

Se construye a partir de lo medido en `PERFORMANCE_AUDIT.md`. Lo hecho y sus cifras están en `PERFORMANCE_RESULTS.md`. Se ordena por el impacto medido y el riesgo de cambiarlo; todo lo que figura como hecho se midió antes y después en la misma máquina.

## Criterios

- No se quita ninguna función, no se reduce la calidad del audio ni la precisión del análisis y no se toca la seguridad de Electron (aislamiento de contexto y sandbox).
- No se fuerza a reanalizar: ningún cambio sube un namespace de la caché.
- No se añaden dependencias.
- Cada cambio lleva su test, que primero falla, y pasa por `/code-review`, por los pasos de la CI y por la suite entera antes de entrar en `main`.
- Los cambios de arquitectura los decide Vicent antes de empezar.

## Hecho

| # | Zona | Problema | Cambio | Riesgo |
|---|---|---|---|---|
| R1 | Renderer | Animación infinita en la pantalla vacía, con GPU y renderer siempre ocupados | Tres pasadas y paran (decisión de Vicent) | Bajo |
| P1 | Análisis | La lista entera se recalculaba con cada resultado del barrido | Repintado en tandas de 500 ms con un snapshot publicado (decisión de Vicent) | Medio: cambia cuándo aparecen los veredictos |
| I1 | IPC | Cada lectura de cues de Traktor leía carpetas del disco de forma síncrona en el main | Detección perezosa y guardada por fecha; disco de arranque por cada carga de la colección | Bajo |
| D1 | Disco | La poda de la caché lanzaba un `stat` por entrada a la vez y bloqueaba el arranque | Recorrido en tramos de 256; la poda sobrevive a entradas que desaparecen o se usan durante el recorrido | Bajo |

## Pendiente, por orden de impacto

1. **Escritura en lote de rekordbox** (conocida antes de esta auditoría): bloquea el main unos 6,7 s con 13.280 pistas, porque la transacción es síncrona. Sacarla a un worker es un cambio de arquitectura; lo decide Vicent.
2. **Lecturas de Engine, Serato y VirtualDJ en el main** (`FILE_USE`, `TRACK_OF`, `libraryGenresOf`). Sin medir en esta auditoría por falta de bibliotecas sintéticas grandes. El primer paso sería generarlas y medirlas, como se hizo con Traktor.
3. **R2: cada repintado de la lista es O(n)** (`playlistView`, contadores y duplicados). Después de P1 ocurre como mucho dos veces por segundo. Hacerlo incremental lo bajaría más, con riesgo medio, porque `playlistView` decide qué filas se ven.
4. **`spawn` de ffprobe en el main**: unos 1,5 s de cada 8 s al abrir una lista grande. El IPC sigue respondiendo en menos de 4 ms en el p95, así que no se propone moverlo.
5. **Sin medir**: conversión en lote, coste por pista con audio real largo (FLAC de 6 minutos), arranque en frío tras reiniciar y tamaño de los instaladores de Windows y Linux.

## Descartado tras medir

- Agrupar los 20.000 `files:expanded` al abrir una lista (53 ms en total).
- No leer la colección entera de Traktor para Matching (la necesita, una vez por pestaña).
- No mandar la onda al renderer en el barrido (no se retiene y quitarla obligaría a rehacer silencios y clipping).
- Cargar `electron-updater` más tarde (unos 20 ms de ~400).
- Minificar el main (pierde trazas legibles en los logs a cambio de nada medible).
