# Cuadrar y Auto marcar: flujos nuevos e interfaz

Diseño aprobado por el dueño el 17/12 sobre un boceto dibujado (`2026-12-17-auto-ui-flujos/boceto.html`, la referencia visual de todo lo que sigue) y con cada decisión preguntada una a una.

## Para qué

La rejilla automática y Auto marcar son lo que distingue a Surco. El dueño tuvo que preguntar qué significaba el punto verde del botón y qué hacía un botón azul con una ruedita casi invisible. Los tres flujos de serie hacen lo mismo con distinta distancia y ninguno pone cue de inicio ni de salida. Quien usa Surco marca de formas distintas, así que conviene ofrecer más ejemplos de flujo.

## Objetivos

- Que el resultado de cuadrar se entienda sin tooltip.
- Que ningún control cambie de tamaño entre estados.
- Que quitar una propuesta de cue sea lo más fácil, porque se quita más de lo que se añade.
- Más flujos de serie, dibujados para que se vea qué pone cada uno.

## Lo que no se hace

- Detección nueva (salida por energía, voz, bucles). El motor de reglas solo gana las piezas opcionales que piden los flujos nuevos, ningún cue después del último golpe que suena, una racha de frases iguales contada una vez y un cue de inicio que deja como está el que ya tiene la pista. Surco no mide dónde acaba la música.
- Cambiar lo que miden o deciden la rejilla y el lote. Solo cambia cómo se enseña, salvo la regla del lote de cues de abajo.
- Cambiar el flujo activo de quien ya tiene Surco instalado.

## Lo que sería un fracaso

- Un control que crece, encoge o empuja la onda al cambiar de estado.
- Un estado que solo se entiende con el tooltip.
- Un verde que no esté comprobado.

## Decisiones del dueño

1. **Nombre.** El botón de rejilla se llama «Cuadrar» en el editor plegado y a pantalla completa. El lote, «Cuadrar N pistas».
2. **Resultado de cuadrar, las dos formas juntas.** Un hueco de ancho fijo junto al botón con icono y dos o tres palabras (opción A del boceto, que sustituye a la fila de avisos de rejilla) y además el antes y el después dibujado sobre la onda ampliada (opción B).
3. **Flujos de serie.** Se añaden los cinco del boceto: «Solo drops», «Frases de rekordbox», «Después del drop», «Entrada y drop» y «Entrada y salida». Se quedan «Mix in 64», «Mix in 32» y «Mix in 64 ×3». Orden de menos a más marcas.
4. **Flujo de una instalación nueva.** «Entrada y drop».
5. **Varias pistas.** Un solo bloque para rejilla y cues con todas las filas siempre presentes, las vacías atenuadas, y un botón «Cuadrar y marcar» de ancho fijo.
6. **Lote de cues.** Sin mirar cada pista se marcan solo las propuestas seguras. Las dudosas quedan como propuestas en el editor.

## Decisiones mías, corregibles

- «Frases de rekordbox» pone también el CALL de cada drop.
- En «Frases de rekordbox» la marca del outro es un hot cue, el rojo de la salida, y no un CALL.
- En «Entrada y salida» el cue anterior al drop es el de 16 compases.
- La salida de «Entrada y salida» es el hot cue rojo donde empieza el outro de rekordbox, con la misma regla que «Frases de rekordbox». Sin frases de rekordbox, o en otro programa, no hay salida y nada lo avisa.
- Auto marcar: botón de ancho fijo que pasa a «N · aceptar · quitar» en el mismo sitio, propuestas en contorno y cues propios rellenos, quitar primero y más grande, un motivo por propuesta, dudosa con línea discontinua y la hora entre «¿?».
- Los textos nuevos van en los ocho idiomas, con tuteo.

## Enfoques considerados

- Solo palabras junto al botón (A), solo dibujo en la onda (B) o las dos. El dueño eligió las dos.
- Bloque de lote con menos filas o con dos botones. El dueño eligió el bloque entero con un botón.

## Qué queda al que lo construya

Medidas exactas, iconos y textos salen del boceto. Donde el boceto y los componentes reales no coincidan en un token, mandan los tokens de la app. Cada pieza se mira en la app compilada con recorte ampliado antes de darla por hecha, en los idiomas largos.
