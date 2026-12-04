# Auditoría de rendimiento

Se audita por zonas, una cada vez. Cada hallazgo lleva la medición que lo respalda o se marca como hipótesis. Lo ya medido y arreglado antes (auditoría del 24/09, mediciones del 30/09, «Surco instantáneo» del 17/11, virtualización de la lista, retención en el renderer) no se repite.

## Método

- Build de producción (`electron-vite build`) lanzado con Playwright, perfil de usuario desechable y ventana tratada como enfocada (`getFocusedWindow` y `getSystemIdleTime` pisados).
- Biblioteca sintética de Traktor con 20.000 pistas: 40 tonos MP3 generados con ffmpeg y clonados en APFS, con un NML generado. No lee nada de las bibliotecas reales. Generador y scripts en el scratchpad de la sesión: `synth-traktor.mjs`, `prof-list.mjs`, `prof-storm.mjs`, `prof-idle.mjs`.
- CPU por proceso con `app.getAppMetrics()` (`cumulativeCPUUsage`) en ventanas de 15 a 20 s; tareas largas con `PerformanceObserver('longtask')`; perfil de CPU del renderer por CDP con muestreo de 200 µs.
- Mac Apple Silicon del desarrollador, con otras apps abiertas. Las cifras sirven para comparar antes y después en la misma máquina, no como valores absolutos.

## Zona 1: renderer

### Medido (build de main 4f407aa39, 20.000 pistas, análisis automático apagado)

| Situación | Resultado |
|---|---|
| Scroll de la lista durante 4 s | 55 fps, 27 filas y 1.248 nodos en el DOM, 7 tareas largas (máx. 74 ms) |
| Abrir la lista, de 0 a 15 s | 16 tareas largas (929 ms en total, máx. 96 ms); main al 85% de CPU, renderer al 18% |
| De 15 a 30 s | 7 tareas largas (436 ms, máx. 64 ms); main al 30%, renderer al 9% |
| De 30 a 180 s (reposo) | 0 tareas largas; main al 0%, renderer al 1%, GPU al 3-4% |
| Reposo con las animaciones pausadas | 0,0% en todos los procesos |
| Reposo minimizada | GPU al 3,3%, renderer al 1,2% |

### R1. Animación infinita en la pantalla vacía (ALTA, ARREGLADO)

`EmptyDisc.tsx` e `index.css` (`.empty-disc-ping`): tres anillos con `animation: … infinite`. Mientras no hay pista seleccionada, que es un estado muy habitual, la app gasta 3,5% de GPU y 1,3% de renderer de forma continua, también minimizada. Con las animaciones pausadas baja a 0,0%.

Decisión de Vicent (04/12): tres pasadas y paran. Arreglado en ef4714267 con `3 both`; `forwards` mantiene el último fotograma, ya invisible, para que no quede un anillo fijo en el borde. Medido después en la app compilada: 0,0% de GPU y renderer, visible y minimizada. Captura revisada: el disco queda limpio.

### R2. Cada tanda de lecturas recalcula la vista entera (MEDIA, pendiente)

Al abrir una lista grande se leen las etiquetas de todas las pistas (`loadTrackMeta` y `readMetaLight`, TagLib en el main). Cada tanda que llega cambia `tracks` y App vuelve a calcular, de forma lineal, toda la vista. Las tareas largas del renderer, de 60 a 96 ms, durante los primeros ~30 s de una lista de 20.000 pistas salen de aquí. Tiempo total del perfil de reposo (5 s, en plena carga):

- `playlistView` (lib/playlistView.ts:110), 53 ms: reconstruye el mapa `byPath` de las 20.000 pistas, con tres pasadas de `composed()`, cada vez que cambia `tracksView`, aunque el conjunto de rutas sea el mismo.
- `useDuplicateRanks` (hooks/useDuplicateRanks.ts:60), 50 ms: la firma es un `join` de 20.000 cadenas en cada cambio de `tracks`.
- `qualityCounts` (lib/triage.ts:612), 31 ms; `formatBuckets` (lib/triage.ts:878), 15 ms.
- `parseFileName` y `smartDeriveTags`, 47 y 29 ms: son trabajo por pista leída, esperable.

Cuánto molesta: unos 1,4 s de congelaciones cortas, repartidos en los 30 s posteriores a abrir 20.000 pistas. Con 2.000 pistas sería del orden de una décima parte; está sin medir. Arreglo candidato: que `playlistView` reutilice su índice cuando cambian los objetos pero no las rutas, como ya hace `useTracksView` con su snapshot, y agrupar las tandas de `landRead` por frame. Riesgo medio: `playlistView` decide qué filas se ven.

### Descartado

- El scroll a ~20 fps con 20.000 pistas que se vio en octubre ya no se reproduce: ahora va a 55 fps.
- En reposo real el main y el renderer no hacen nada (0% y 1%, que pasa a 0% sin la animación de R1).

## Zona 2: arranque y proceso principal

### Medido (build de la rama, 20.000 pistas, script `prof-main.mjs`)

Tiempos desde que se lanza el proceso, contando la sobrecarga de Playwright. «Perfil nuevo» es un userData vacío, no un arranque en frío del sistema: la caché de disco de macOS ya estaba caliente.

| Arranque | Ventana | UI usable (barra de fuentes) | Primeras filas tras abrir la lista |
|---|---|---|---|
| Perfil nuevo | 478 ms | 653 ms | 963 ms |
| Perfil reutilizado | 445 ms | 570 ms | 970 ms |

Retraso del bucle de eventos del main, con un temporizador de 20 ms durante 40 s tras abrir las 20.000 pistas:

| Arranque | Retrasos >50 ms | >100 ms | Peor |
|---|---|---|---|
| Perfil nuevo | 1 | 0 | 56 ms |
| Perfil reutilizado | 0 | 0 | 45 ms |

En reposo el main está al 0% de CPU (zona 1). Hay pocos temporizadores: `index.ts:548` (firmas, 5 s), `index.ts:2902` (vigilancia de caídas, 30 s), `index.ts:2937` (poda, 30 min) y `updateRecheck.ts`; todos baratos y casi todos con `unref`.

### Conclusión

No hay nada que arreglar con lo medido. El 85% de CPU del main al abrir una lista grande es orquestación asíncrona de los ffprobe y de la caché, y no bloquea el bucle: el peor retraso es de 56 ms. El arranque cumple los objetivos del encargo (menos de 1 s hasta la UI usable).

Siguen abiertos los pendientes ya conocidos y que decide Vicent: la escritura de rekordbox en lote bloquea el main unos 6,7 s con 13.280 pistas (transacción síncrona), y las lecturas `FILE_USE`/`TRACK_OF`/`libraryGenresOf` de Engine, Serato y VirtualDJ siguen en el main. No se han vuelto a medir aquí.
