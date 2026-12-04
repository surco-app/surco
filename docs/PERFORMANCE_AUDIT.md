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

## Zona 3: pipeline de audio y barrido de calidad

### Arquitectura (leída del código)

- `analysisLimiter.ts:80`: como máximo la mitad de los núcleos lógicos en análisis (mínimo 2); 7 en el Mac de pruebas, de 14 núcleos.
- `ffmpeg.ts:180`: en el carril de fondo, ffmpeg con `-threads 1` y prioridad baja (`niceDecode`); la cancelación espera a que el proceso hijo termine de verdad.
- `worker.ts:53`: hilos worker dentro del proceso principal (núcleos / 4), por eso el main aparece con más del 100% de CPU durante el barrido.
- `useQualityAnalysis.ts`: tres trabajadores en el renderer encadenan espectro, onda, loudness, clics, BPM, tonalidad y propiedades por pista.

### Medido (20.000 pistas, análisis automático encendido, tramos de 15 s, `prof-sweep.mjs`)

Régimen estable, de 45 a 120 s:

| | Antes | Solo el límite de 500 ms | Límite + snapshot publicado |
|---|---|---|---|
| CPU del renderer | ~60% | ~42% | ~17% |
| RSS del renderer | 0,9-1 GB | ~1 GB | 0,6-0,7 GB |
| Tareas largas del renderer / 15 s | 2 | 0 | 0 |
| Entradas de caché nuevas / 15 s (ritmo del análisis) | ~470 | ~470 | ~540 (+15%) |
| Proceso principal con sus workers | ~290% | ~290% | ~325% |
| Peor retraso del bucle del main | 18 ms | 12 ms | 8 ms |

### P1. La lista entera se recalculaba con cada resultado del barrido (ALTA, ARREGLADO)

Perfil del renderer durante el barrido: el 51% del tiempo ocupado en la cadena de la lista de App, es decir `playlistView`, filtrar, buscar, ordenar y los contadores (`qualityCounts`, `formatBuckets`, `facetCounts`), todos lineales sobre las 20.000 pistas. Dos causas:

1. `useTracksView` avisaba a React en cada fotograma en que llegaba un resultado.
2. Al limitar solo el aviso, cualquier otro render de App (el contador de progreso del barrido cambia con cada pista) recogía igualmente el snapshot ya parcheado. Una sonda temporal contó 89 recálculos de la vista en 10 s con el límite ya puesto.

Arreglo (52275d35d, decisión de Vicent: 500 ms): el primer resultado tras un rato en calma se pinta en el siguiente fotograma, y los que llegan justo después esperan juntos a la siguiente tanda (`LIST_REFRESH_MS`). Los eventos parchean un snapshot de trabajo, y los renders leen uno publicado que solo avanza al pintar. El editor no cambia, porque lee sus propias consultas.

Tests: uno nuevo fija el primer pintado inmediato, la tanda y que un render ajeno no adelante los resultados. Otros dos (clipping que llega tras la onda, loudness de la sesión) ahora esperan al siguiente fotograma en lugar de forzar un render; lo que afirman no cambia. Suite entera verde en la segunda pasada. En la primera falló un test que no llegué a identificar, porque la salida se recortó; en este Mac hay fallos intermitentes conocidos (watcher y FSEvents).

### Pendiente

- R2 (zona 1) y lo que queda de P1: cada repintado sigue costando lo mismo (O(n)); ahora ocurre como mucho dos veces por segundo. Hacer `playlistView` y los contadores incrementales lo bajaría más, con más riesgo.
- Sin medir: conversión en lote (lo medido es el barrido) y el coste por pista con audio real, porque los tonos sintéticos no representan el decode de un FLAC de 6 minutos.

## Zona 4: IPC

### Medido (20.000 pistas, análisis automático encendido, `prof-ipc.mjs` y `prof-mainthread.mjs`)

Cada `ipcMain.handle` envuelto para contar llamadas, tiempo hasta la respuesta y tamaño aproximado de lo que entra y sale; `webContents.send` también. El hilo del main se perfila desde dentro con `inspector.Session`. Para la respuesta que nota el usuario, el renderer lanza cada 100 ms una llamada barata (`trash:list`) y mide la ida y vuelta.

| Tramo | Llamadas | Las que más |
|---|---|---|
| Arranque y reposo, 8 s | 3,5/s | `dj:available`, `dj:cueQueue` (sondeos baratos) |
| Abrir la lista, primeros 10 s | ~5.000/s | 20.000 `files:expanded`, `cues:trackCues` y `cues:queued` (una por pista), `audio:metaLight` |
| Barrido, 30 s | ~1.000/s | `audio:metaLight` 441/s, `cues:trackCues` 285/s; ondas 13 MB y espectros 2 MB por 30 s |

Coste para el usuario: la ida y vuelta de una llamada barata tiene una mediana de 0,1 a 0,3 ms y un p95 de 1 a 4 ms, también mientras se abren las 20.000 pistas. El máximo da saltos sueltos de 5 a 115 ms en las dos versiones, así que es ruido. En el renderer, `invoke` suma 69 ms de 8 s. El volumen de llamadas es alto, pero el IPC no es un cuello de botella.

### I1. Cada lectura de cues de Traktor leía el disco de forma síncrona (MEDIA, ARREGLADO)

La columna de cues pide `cues:trackCues` para cada fila. Cada llamada resolvía la ruta del NML con `detectTraktorNmlPaths`, que hace un `readdirSync` de la carpeta de Native Instruments aunque Ajustes ya tenga una colección válida, y con `bootVolumeName`, que hace un `readdirSync` de `/Volumes` y un `readlink`. Todo en el hilo del main.

- cc8db3e4d: `nmlPath` recibe la detección como función y solo la ejecuta si la colección de Ajustes no existe.
- 3801ed6e9: sin colección en Ajustes, que es lo que hay por defecto, la detección se guarda mientras la carpeta de Native Instruments mantenga su fecha. Instalar, borrar o renombrar una versión de Traktor cambia esa fecha. Cada fila cuesta un `statSync`, el mismo criterio que la caché de Ajustes. Cubierto por tests y sin medir en la app, porque la biblioteca sintética no está en la carpeta estándar.
- 8c0eac434 y b19ca830a: el disco de arranque se lee una vez por cada carga de la colección, junto al índice de bloques que ya se guardaba. Una respuesta vacía no se guarda. Si se renombra el disco con Surco abierto, el nombre nuevo se recoge cuando Traktor o Surco reescriben la colección.

Las cifras de abajo son con una colección configurada en Ajustes.

| Tres muestras por lado | Antes | Después |
|---|---|---|
| `trackCues` en el hilo del main, primeros 8 s | 701-705 ms | 188-203 ms |
| Hilo del main ocupado, primeros 8 s | 3,68-3,73 s | 3,21-3,25 s |
| Ida y vuelta IPC, mediana | 0,1-0,2 ms | 0,1 ms |

### Medido y sin cambios

- `files:expanded`: al abrir una lista con rutas ya conocidas se manda un mensaje por archivo (20.000). Todo el handler tarda 53 ms y `addPaths` no aparece en el perfil del renderer, así que no compensa agruparlos.
- `dj:playlist` se pide dos veces al abrir una playlist de Traktor: la playlist y la colección entera, cada una de 7 MB y unos 240 ms en el main. La segunda la necesita Matching (`programCollection`), una vez por pestaña.
- `audio:waveform` lleva la onda completa al renderer en cada pista del barrido (~128 KB). Sale con `gcTime: 0` y no se retiene; quitarla obligaría a rehacer cómo la lista obtiene silencios y clipping.
- El mayor coste que queda en el hilo del main al abrir es lanzar ffprobe (`spawn`, ~1,5 s de cada 8 s en `readMetaUncached`). Moverlo a un worker sería un cambio de arquitectura y no se propone, porque el IPC sigue respondiendo en menos de 4 ms en el p95.
- IPC síncrono: solo `app:version` al arrancar y `session:set-sync` al cerrar la ventana.

## Zona 5: disco, cachés e integraciones

### Tamaños reales (Mac del desarrollador, solo lectura)

`analysis-cache` tiene 27.728 entradas y 2,9 GB; `cover-thumbs`, 1.630. JSON más grandes: `discogs-lookup-cache.json` 4,3 MB, `bandcamp-lookup-cache.json` 1,5 MB, `session.json` 0,7 MB, `file-dates.json` 0,4 MB. Cada pista analizada deja unas diez entradas en la caché (onda, espectro, loudness, BPM, tonalidad, verdictos…), así que una biblioteca de 15.000 a 20.000 pistas analizada entera llega a unas 150.000.

### D1. La poda de la caché bloqueaba el arranque (ALTA, ARREGLADO)

`pruneAnalysisCache` se ejecuta al arrancar y cada 30 minutos. Lanzaba a la vez un `stat` por entrada (`Promise.all` sobre todo el directorio). `analysisCacheStats`, el tamaño que se ve en Ajustes, hacía lo mismo. Medido con cachés sintéticas en un perfil desechable (`prof-cache.mjs`, tres arranques por caso):

| Entradas | UI usable antes | Después | Peor bloqueo del main antes | Después | RSS del main antes | Después |
|---|---|---|---|---|---|---|
| 0 | 384-482 ms | 382-521 ms | 13-25 ms | 9-29 ms | 239 MB | 239 MB |
| 30.000 | 528-554 ms | 376-408 ms | 12-24 ms | 9-25 ms | 328 MB | 272 MB |
| 150.000 | 1.020-1.054 ms | 357-457 ms | 517-546 ms | 11-30 ms | 615-624 MB | 353-358 MB |

Arreglo (4d694e2ab): las dos recorren la caché en tramos de 256 (`inSlices`), y los borrados también. Un test cuenta los `stat` en marcha a la vez; antes eran 3.000 de 3.000. La fila de 150.000 incluye también el arreglo siguiente.

Con el recorrido por tramos, podar 150.000 entradas dura segundos, y aparecieron dos fallos que ya existían (89549b1fb):

- Si una entrada desaparecía durante el recorrido (un reanálisis o el botón de vaciar de Ajustes), su `stat` fallaba y se cancelaba toda la poda: la caché seguía por encima del presupuesto. Ahora esa entrada se salta.
- Una entrada leída después de tomar su fecha se borraba con la fecha vieja, y la lista tenía que volver a medir lo que acababa de enseñar. Ahora se vuelve a mirar la fecha justo antes de borrar.

### Medido y sin cambios

- `cover-thumbs` se poda con el mismo patrón, pero tiene una entrada por carátula (1.630 aquí), del orden de ms.
- Las cachés de búsquedas (Discogs, Bandcamp…) están acotadas a 300 búsquedas y 300 lanzamientos y se guardan como mucho cada 3 s. `file-dates.json` solo se escribe si cambió, cada 5 s; en el perfil del barrido las escrituras suman 9 ms de cada 8 s.
- Traktor: abrir la pestaña y la playlist de 20.000 pistas deja el bucle del main con un peor retraso de 47-58 ms y 19-23 ms (dos pasadas).
- Sin medir aquí, porque no hay bibliotecas sintéticas grandes y la de rekordbox no se toca: las lecturas de Engine, Serato y VirtualDJ en el main y la escritura en lote de rekordbox (6,7 s con 13.280 pistas, ya conocida). Siguen como pendientes que decide Vicent.

## Zona 6: build y dependencias

### Medido

- App instalada 1.47.0 (arm64): 347 MB. 246 MB son el framework de Electron, 22 MB `app.asar` y 66 MB los binarios que van fuera del asar (ffmpeg 44 MB, ffprobe 17 MB, el addon de SQLite 4,6 MB). `electron-builder.yml` ya deja fuera los source maps, las fuentes de TypeScript, las variantes de sql.js que no se cargan y casi todo onnxruntime-web.
- Renderer: entrada de 1,36 MB minificada, con source maps ocultos y el Editor, Ajustes y cada idioma en trozos aparte. Por fuentes, sobre todo es código propio (lib, componentes, hooks y App, unos 2,2 MB antes de minificar) más react-dom (620 KB), TanStack Query y Virtual, i18next y los iconos de lucide, que solo incluyen los que se usan. No hay ninguna librería desproporcionada.
- Carga del renderer al arrancar (tres arranques): DOMContentLoaded a los 60-72 ms de empezar la navegación y primer pintado a los ~130 ms. El resto, hasta los ~400 ms en que la UI es usable, es lanzar Electron, el proceso principal y la ventana.
- Main: 1,45 MB sin minificar, que se mantiene legible para las trazas de los logs. Al arrancar carga en caliente `node-taglib-sharp` (~23 ms), `electron-updater` (~19 ms), `electron-log` (~6 ms) y el resto en menos de 5 ms (tres medidas cada uno).
- Las nueve dependencias de producción se usan todas en el código.

### Conclusión

No se cambia nada. Cargar `electron-updater` más tarde ahorraría unos 20 ms de los ~400, pero obligaría a mover cuándo se configura el actualizador. `node-taglib-sharp` hace falta en la primera lectura de etiquetas, justo al arrancar. Sin medir: el arranque en frío tras reiniciar el Mac (hace falta vaciar la caché de disco del sistema) y el tamaño de los instaladores de Windows y Linux.
