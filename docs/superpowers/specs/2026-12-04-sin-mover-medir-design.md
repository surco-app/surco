# Medir las conversiones normales para «Para revisar»

## Por qué

Enrique (04/12) tiene 35 pistas en «Para revisar». En todas sale la pastilla ámbar «sin mover» con «Surco no pudo alinear el fichero nuevo con el viejo». Como no sabía qué era, las ha dejado sin tocar. Son conversiones normales: la copia que rekordbox ya tenía se queda como `reviewAgainst`, sin Sustituir. En ese caso Surco nunca mide, y `recordReplacement` (main/replacedStore.ts) pone `{ unmoved: 'noMatch' }` por defecto. El texto describe un intento de medir que no hubo y no le dice qué hacer.

## Qué

1. **Medir.** En una conversión con `reviewAgainst` y sin `replacesPath`, Surco mide `reviewAgainst` contra el temporal terminado con `measureReplaceShift` (main/ffmpeg.ts), antes del rename y con la misma cancelación que Sustituir. Al resultado se le quita el recorte de inicio que la conversión ya aplicó a los cues, para que solo quede el desfase que nadie ha corregido.
2. **Dos variantes nuevas de `ReplaceShift`** (shared/replaceShift.ts). Solo sirven para informar y nunca llegan a la escritura de cues de ningún programa:
   - `{ lined: true }` cuando el desfase residual es de `REPLACE_TOLERANCE_MS` (2 ms) o menos. Pastilla verde «cuadran».
   - `{ offBy: number }` (ms, con signo) cuando es mayor. Pastilla ámbar con los ms y el motivo «El audio nuevo empieza {{ms}} ms antes/después que el viejo. Surco no ha movido los cues. Escúchalos y pulsa Revisada.»
   - Si la medida da `unmoved` (noMatch, drift o unreadable), se guarda tal cual.
3. **Textos ciertos para `unmoved`, en los 8 idiomas:**
   - noMatch: «Surco no pudo comparar el fichero nuevo con el viejo. Escucha los cues y pulsa Revisada.»
   - drift: «El principio y el final se movieron distinto. Escucha los cues y pulsa Revisada.»
   - unreadable: «No se pudo leer el fichero viejo. Escucha los cues y pulsa Revisada.»
   Las entradas que ya existen, como las 35 de Enrique, cogen estos textos sin migrar nada.
4. La pista sigue en «Para revisar» aunque cuadre, por la norma del 26/11 (todo cambio de formato se revisa).

## Fuera

Mover cues en las conversiones normales (lo descartó Vicent: «Solo avisar»). Sustituir no cambia. No se sube ningún namespace de caché, y los campos nuevos de `replaced-tracks.json` son opcionales.

## Enfoques

- Solo cambiar el texto: descartado, porque Vicent eligió medir.
- Medir y corregir como Sustituir: descartado por Vicent. Tocaría la escritura de cues de todas las conversiones en los 5 programas.
- **Elegido:** medir y solo avisar, con textos ciertos cuando no se puede medir.

## Riesgos

- Cada conversión de una pista que ya está en un programa decodifica cuatro ventanas más en el worker, igual que Sustituir.
- La medida nunca puede romper una conversión: si falla, el resultado es `{ unmoved: 'unreadable' }` con un log, como en Sustituir.
