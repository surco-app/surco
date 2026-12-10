# Rejilla propia: medición sobre una colección real

De aquí salen las cifras de `ownBeatGrid` (`apps/desktop/src/main/beatGrid.ts`) y la razón de que `gridIsSure` (`apps/desktop/src/shared/gridSure.ts`) siga cerrada. Todo se midió el 09/12 y el 10/12 en modo solo lectura, sobre una copia de `master.db` de rekordbox 7 y sus ficheros de análisis.

## Referencia

Se usaron las 981 pistas con la rejilla bloqueada a mano por el DJ (columna `Analysed` con valor 233) y un solo tempo en toda la pista. Las pistas se repartieron en dos mitades por la paridad de su ID. Cada regla se eligió en una mitad y se comprobó en la otra.

La rejilla bloqueada no siempre es la verdad. En tres pistas revisadas a mano, la línea de rekordbox caía de 10 a 18 ms después del arranque del bombo durante toda la pista, y Surco lo tenía bien. El DJ las corrigió y quedaron a 0,2, 1,2 y 3,6 ms de Surco. Por eso cuenta como acierto que Surco quede a un desfase constante de la rejilla bloqueada cuando ese desfase es el que la auditoría ve entre la rejilla de rekordbox y el bombo (menos de 10 ms de dispersión y menos de 3 ms de diferencia).

## Golpe o contratiempo

En el 9 % de las pistas, la subida más fuerte de toda la banda es un bajo a contratiempo, más fuerte que el bombo. Con dos medidas se separa el uno del otro.

- Graves (por debajo de 120 Hz) en el primer cuarto de golpe después de cada candidato. El bombo suena ahí, pero un bajo grave puede tener más.
- Ataque de toda la banda: el nivel del octavo de golpe posterior a cada candidato menos el del octavo anterior, en logaritmo. El bombo sube de golpe; un bajo sostenido apenas cambia.

Cada medida se divide por su desviación típica entre la fase del ajuste y la opuesta en las 971 pistas con la fase clara (graves 0,5258, ataque 0,4837) y se suman.

La tabla y las escalas se midieron comparando la fase del ajuste con la opuesta, antes de corregir la deriva. En el código, la mitad se elige después de corregirla, porque en una pista larga con el tempo un pelo desviado el bombo se desliza entre las dos mitades comparadas. Con ese orden, sobre las mismas 981 pistas, la rejilla acierta el 93,7 % (antes del cambio, 93,4 %) y el 1 el 88,5 %.

| Señal | Acierta la fase |
|---|---|
| Subida más fuerte de toda la banda (antes) | 91,1 % |
| Solo graves | 94,1 % |
| Solo ataque de toda la banda | 93,6 % |
| Graves y ataque | 98,2 % |
| Ataque solo de graves | 86,7–92,2 % |
| Ataque de agudos | 34,3 % (los platillos van a contratiempo) |

## Deriva

Una recta por mínimos cuadrados sobre los desfases de la auditoría frente al tiempo, en dos pasadas. La segunda quita las ventanas a más de tres desviaciones medianas de la primera. Con eso, las pistas con todos los golpes a menos de 10 ms de la referencia pasan del 85,6 al 89,3 % en una mitad y del 86,9 al 90,3 % en la otra. Usar solo el desfase mediano o sumar 1 o 2 ms ganó menos.

Se probó también a desplegar los desfases que la auditoría pliega a un cuarto de golpe, para seguir derivas más largas. Bajó la colección del 93,4 al 89,2 %, porque una sola ventana rara cerca del pliegue arrastraba la recta medio golpe. Una deriva más allá de un cuarto de golpe no se sigue, y la dispersión que deja la ve la puerta.

## Puerta de golpes

Con la rejilla final, esta regla no tiene ningún fallo en ninguna de las dos mitades y cubre el 38 % y el 32 % de las pistas:

- fase (`phaseScore`) de 1,6 o más
- pendiente de la deriva de 4 ms/min o menos
- dispersión de la auditoría con mediana de 1 ms o menos, percentil 90 de 5 ms o menos y máximo de 10 ms o menos

Una regla más amplia (fase de 2 o más, al menos 15 ventanas, mediana de 2,5 ms o menos) cubre el 63–66 %, con dos fallos en la mitad de comprobación que parecen rejillas bloqueadas mal puestas. Están pendientes de revisión a mano.

## El 1

Surco pone el 1 en el primer bombo sostenido, y acierta el 87,5 % de las veces. La señal nueva cuenta dónde vuelve el bombo tras cuatro golpes o más sin él (`kickReturns`), por posición del compás. Sola acierta el 87 %. Cuando su máximo coincide con el 1 de Surco, que pasa en el 81 % de las pistas, aciertan el 96,4 %. Dentro de la puerta de golpes, y pidiendo que ese máximo saque 8 o más vueltas a la segunda posición, una mitad no tiene fallos y la otra tiene dos: dos copias de la misma pista, donde el bombo vuelve un golpe después del 1 de la rejilla bloqueada. Hasta revisarlas, la puerta sigue cerrada.

Dividir la energía en compases y buscar dónde cambia (novedad) acertó solo el 59 % con toda la banda y el 79 % con graves, menos que el primer bombo.

## Pista sin bombo

Todas las señales menos `kickReturns` se miden contra el golpe típico de la propia pista, así que una pista solo con platillos parece una rejilla perfecta. Quien abra la puerta tiene que pedir también que el bombo vuelva.
