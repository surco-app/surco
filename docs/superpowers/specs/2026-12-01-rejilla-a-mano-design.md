# Rejilla a mano

Boceto aprobado: https://claude.ai/artifact/XC4NKKvGhKfcmepKfYiYJd (versión 2). Vicent lo probó y dijo «me encanta, adelante».

## Por qué

Vicent ajusta la rejilla a ojo. La da por buena cuando el bombo cae sobre una línea vertical, normalmente el primer golpe de una frase, que se ve claro en la onda. Hoy solo tiene los botones de ±5 ms y ⌥←/⌥→, y tres cosas le estorban.

- Mantener pulsado un botón no repite. Hay que hacer un clic por paso.
- La onda parpadea al pulsar rápido.
- No se puede arrastrar la rejilla, que a veces sería más rápido que los botones.

Además pide que esta parte tenga cosas que rekordbox no tiene.

## Qué se construye

Todo vive en el editor de cues a pantalla completa, sobre la onda de detalle (`CueWaveDetail`) y los controles de rejilla (`CueGridControls`). Todo queda desactivado cuando la rejilla no se puede editar (`gridOff`), igual que los botones de hoy.

### 1. Parpadeo, arreglo

Cada cambio de rejilla cambia `ctx.beats`, eso lanza una auditoría nueva (`gridAuditQuery`), y mientras dura `useCueWaveFine` se deshabilita y devuelve `null`, así que la onda fina se cambia por la de rekordbox y vuelve al terminar (`CuesSection.tsx:673`, `useTrackCues.ts:141`).

La onda fina ya cargada no se suelta nunca mientras se audita o se ajusta. Lo de no pedirla a la vez que la medición sigue valiendo solo para la primera carga. Antes de arreglar se reproduce en la app y se escribe el test que falla.

### 2. Botones que repiten

Los botones de atrasar y adelantar actúan al bajar el ratón. El primer paso es inmediato, a los 380 ms empieza a repetir cada 70 ms, y a partir de 1,8 s cada 32 ms. ⇧ sigue siendo 1 ms. Soltar, salir o cancelar el puntero para la repetición. Con teclado (Enter, espacio) dan un paso, como hoy.

Una pulsación entera, por larga que sea, es un solo paso de ⌘Z. Lo mismo para una ráfaga de ⌥←/⌥→ con la tecla mantenida.

### 3. Arrastrar la rejilla

Tres entradas al mismo gesto, las tres a la vez.

- ⌥ + arrastrar en cualquier punto de la onda. ⌥ ya es la tecla de la rejilla.
- Botón de modo nuevo en el grupo de mover, junto a los de ±5 ms. Con él activo, arrastrar mueve la rejilla. Esc o volver a pulsarlo lo apaga.
- Agarrar una línea directamente, con 6 px de margen a cada lado. El cursor pasa a ↔ al acercarse.

Sin nada de eso, arrastrar la onda mueve el cabezal como hoy.

El arrastre es 1:1 con el ratón y respeta el punto donde se agarró. Mueve la zona de tempo en la que está la línea agarrada (con rejilla de varias zonas, la de la línea, no la del cabezal). Los cues viajan con la rejilla como en `set-grid` hoy. Un arrastre entero es un solo ⌘Z. Esc durante el arrastre lo cancela y deja la rejilla como estaba.

Mientras se arrastra, las líneas normales pasan al color de acento y la agarrada se dibuja más gruesa. **La línea del tiempo 1 de cada compás sigue en rojo siempre**, también agarrada, encajada o bajo el cursor.

Una etiqueta junto al ratón dice lo movido desde el inicio del gesto («+12 ms»). Está posicionada en absoluto y no mueve nada.

### 4. Imán al golpe

A este zoom un píxel son entre 3 y 5 ms, así que a pulso no se acierta el ataque. Cuando la línea agarrada queda a 7 px o menos de un golpe detectado, se clava en él. Las líneas normales y la etiqueta pasan a verde. Al alejarse más de 7 px se suelta.

- Los golpes son los que Surco ya detecta para Auto y la chincheta (`gridFit`, `detectedBeatNear`). Sin `gridFit` no hay imán y su botón queda atenuado.
- Botón de imán nuevo junto al de modo, encendido por defecto. El estado se guarda como ajuste opcional.
- ⇧ durante el arrastre suelta el imán y hace el arrastre cuatro veces más fino.

### 5. Lupa

Mientras se arrastra, una caja flotante sobre la línea agarrada enseña ±45 ms de onda fina alrededor del golpe más cercano, con la línea en su sitio y en su color (rojo si es tiempo 1, verde si está clavada). Aparece al empezar el arrastre y se va al soltar. No cambia el zoom. Si no hay onda fina no sale.

### 6. Doble clic en un golpe

Doble clic sobre la onda. La línea más cercana al golpe detectado más cercano al clic salta a él, con un muelle sin rebote de unos 0,3 s que se interrumpe con cualquier gesto nuevo. Un solo ⌘Z. Con `prefers-reduced-motion` salta sin animación.

### 7. Los ms de arriba en vivo

Los desvíos que se ven encima de cada línea salen de la auditoría. Durante un arrastre o una repetición no se audita en cada paso. Los desvíos se recalculan sumando lo movido al último resultado, y se ponen verdes con la tolerancia de siempre. Al terminar el gesto se lanza una auditoría real.

## Qué no

- Estirar el tempo arrastrando (eso ya lo hace la chincheta con dos puntos).
- Metrónomo o clic sonoro. Vicent juzga a ojo.
- El gesto en la vista plegada o en la tira de la pista entera.
- Forzar reanálisis o tocar namespaces de caché.

## Sería un fracaso si

- Mover la onda como hoy se vuelve incómodo porque se agarran líneas sin querer. Se prueba con ratón real, y si pasa, agarrar la línea se quita y quedan ⌥ y el botón.
- Algún control cambia de ancho, o el arrastre va a tirones.
- Una pulsación larga deja decenas de pasos de ⌘Z.

## Enfoques

- **A. ⌥ + botón de modo.** Sin ambigüedad con mover la onda, descubrible por el botón. Cuesta un control más.
- **B. Agarrar la línea.** El más directo, sin modo. Las líneas son finas y pueden agarrarse sin querer.
- **C. Carril propio encima de la onda.** Sin conflicto, pero lejos del bombo que se mira.

Elegido: A y B juntos, como en el boceto con «Los dos». C descartado.

## Decisiones mías, no de Vicent

- El arrastre mueve la zona de la línea agarrada, no la del cabezal.
- El imán se recuerda como ajuste.
- Esc cancela un arrastre en curso.
- Los ms de arriba se calculan por suma durante el gesto y se auditan al soltar.
- Tiempos de repetición 380, 70 y 32 ms, radio del imán 7 px, margen de agarre 6 px, lupa de ±45 ms. Se afinan en la app.

## Queda para quien lo construya

- Cómo agrupar varios `set-grid` en un solo paso de deshacer en `cueDraft`.
- Iconos de los dos botones, con `aria-label` y tooltip en los 8 idiomas, con tuteo y sin dos puntos ni guion largo.
- Tests con TDD y `data-testid`. Prueba final en la app con ratón real y Traktor o una copia de rekordbox.
