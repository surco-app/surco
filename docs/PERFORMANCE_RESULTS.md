# Resultados de rendimiento

Antes y después de cada cambio, medidos en el Mac Apple Silicon del desarrollador con el build de producción y un perfil desechable. Método, scripts y tablas completas en `PERFORMANCE_AUDIT.md`. Las cifras sirven para comparar en la misma máquina, no como valores absolutos.

## Resumen

| Situación | Antes | Después | Cambio |
|---|---|---|---|
| Ventana en reposo sin pista elegida (GPU / renderer) | 3,5% / 1,3% | 0,0% / 0,0% | R1, ef4714267 |
| Barrido de 20.000 pistas, CPU del renderer | ~60% | ~17-19% | P1, 52275d35d y e0b9914ca |
| Barrido, memoria del renderer | 0,9-1 GB | 0,6-0,7 GB | P1 |
| Barrido, ritmo de análisis (entradas nuevas por 15 s) | ~470 | ~540 (+15%) | P1 |
| Abrir 20.000 pistas de Traktor, lecturas de cues en el main (8 s) | 701-705 ms | 188-203 ms | I1, cc8db3e4d y 8c0eac434 |
| Abrir 20.000 pistas, main ocupado (8 s) | 3,68-3,73 s | 3,21-3,25 s | I1 |
| Arranque con 150.000 entradas en caché, UI usable | 1.020-1.054 ms | 357-457 ms | D1, 4d694e2ab |
| Mismo arranque, peor bloqueo del main | 517-546 ms | 11-30 ms | D1 |
| Mismo arranque, memoria del main | 615-624 MB | 353-358 MB | D1 |
| Arranque con 30.000 entradas, UI usable | 528-554 ms | 376-408 ms | D1 |

## Sin cambios porque ya estaba bien

- Arranque: la UI es usable en 400-650 ms y el renderer pinta a los ~130 ms.
- Bucle de eventos del main: peor retraso de 45-56 ms con 20.000 pistas abriéndose.
- IPC: ida y vuelta con una mediana de 0,1-0,3 ms y un p95 por debajo de 4 ms, también con la lista abriéndose.
- Scroll con 20.000 pistas: 55 fps.
- Build: app de 347 MB, de los que 246 son Electron; las nueve dependencias de producción se usan.

## Validación

- Cada arreglo tiene un test que falló antes del cambio. Los que protegen límites (stats en marcha a la vez, lecturas de carpetas por fila) se comprobaron también rompiendo la implementación a propósito.
- Cada tanda pasó por `/code-review`, que encontró trece puntos en total; todos están arreglados o recogidos en el informe.
- Pasos de la CI sobre cada merge: lint de escritorio y web, `tsc --build` y build web. Suite entera en verde en cada tanda (la última, 25.733 tests).
- Un test que se volvió inestable con P1 (1 de cada 4 bajo carga) era un fallo del propio test: su rekordbox falso listaba un archivo convertido antes de convertirlo. Arreglado en 601b84c7d; 14 de 14 bajo carga.
- Ningún cambio se ha probado en la app empaquetada ni con la biblioteca real de un usuario: todo se midió con el build de producción, sin empaquetar, y bibliotecas sintéticas.

## Pendiente

Ver `PERFORMANCE_PLAN.md`. Lo principal: la escritura en lote de rekordbox (6,7 s de bloqueo, conocida) y medir Engine, Serato y VirtualDJ con bibliotecas grandes.
