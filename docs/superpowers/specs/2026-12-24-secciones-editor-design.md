# Secciones del editor: el resultado a la vista y nada se mueve

Continúa [Igualar volumen](2026-12-23-volumen-onda-fija-design.md). Boceto aprobado: https://claude.ai/artifact/VdTHzS5C35LyU9tNngZrBv. Metadatos: forma B de https://claude.ai/artifact/GVRo5GZkx9gJYGtih4jmT5, elegida el 24/12.

## Por qué

El DJ decide mirando la onda. Hoy en Reparación de vinilo hay casi 300 px de controles antes de ella, en Recorte dos filas de botones encima de cada onda, y en Calidad seis cifras iguales.

## Medido en la biblioteca de Vicent (caché de análisis, 24/12)

- Dinámica por debajo de 12 dB: 62 % de 10.853 pistas. Un aviso que salta en más de la mitad no avisa.
- Clics: 5.574 de 10.808 pistas tienen alguno y 1.263 pasan de 50. El número y el reparto no distinguen polvo de música, así que Surco dice dónde están y ofrece oírlos. No aconseja reparar ni afirma qué son.

## Reglas comunes

- Al cambiar de opción, la onda no cambia de sitio ni la sección de alto. El alto se reserva.
- No se quita ninguna función: zoom, maximizar, segundo exacto, mover fino, oír, quitar cada corte.
- Textos en los 8 idiomas, tuteo, sin guion largo ni dos puntos de explicación.
- Ajustes conserva sus controles y explicaciones.

## Reparación de vinilo

1. Hallazgo: «Unos 19 clics, todos cerca de 4:20.» si todos caen en un tramo de 30 s; «Unos 46 clics repartidos por la pista.» si no; «No se han encontrado clics.». Con clics, la acción **Oír los clics** lleva al primero y lo reproduce.
2. Onda con las marcas. Con un modo de clics puesto, las marcas pasan de línea entera ámbar a muescas verdes arriba y abajo.
3. Fila de escucha de alto fijo: reproducir, siguiente clic, original o reparada, zoom. El progreso del render ocupa esa misma fila.
4. Clics y Ruido de fondo, una fila cada uno con la etiqueta al lado. La explicación de cada modo pasa a la ayuda.

## Calidad de audio

Volumen y pico en grande; rango, dinámica, balance y DC en una fila pequeña. Sin punto cuando no hay nada que mirar. La dinámica solo avisa por debajo de 8 dB. El pico que pasa de 0 lo dice con palabras. La tarjeta del plan de frecuencia pasa a una línea.

## Recorte de silencio

Una línea: «Quita 3,6 s del final. 7:08 → 7:04» con **Quitar el corte**, o «Hay 3,6 s de silencio al final.» con **Recortar 3,6 s**. Las ondas debajo y los controles de cada lado bajo su onda. Desaparece la tarjeta «Tras el corte». El aviso de cues solo sale en ALAC, en un hueco reservado.

## Matching, Nombre de salida, Propiedades e Igualar volumen

- Matching: el buscador arriba y sus resultados flotan sobre la lista.
- Nombre de salida: «Restablecer» y «Cambiar patrón» con palabras en lugar de iconos.
- Propiedades: el códec PCM se escribe «PCM», no «pcm_s16le».
- Igualar volumen: con «No», una sola cifra en vez de «-9,7 → -9,7», sin mover las demás.

## Metadatos

- Ficha: carátula a la izquierda y, a su lado, Título en grande y Artista debajo, siempre ahí aunque en Ajustes no sean los primeros. Un campo oculto no aparece. Estrellas bajo la carátula.
- El título baja a dos líneas antes de cortarse y ese alto está reservado, así que cambiar de pista no mueve nada.
- El resto de campos, en el orden exacto de Ajustes, en filas de etiqueta, valor y línea fina, sin caja. La caja aparece al pasar el ratón y al escribir. Vacíos, Título y Artista enseñan su nombre en gris.
- Los campos cortos seguidos comparten fila, como hoy.
- Las playlists de cada programa van en su grupo, debajo.
- Siguen igual: restaurar, menú «…», sugerencias de género, varios valores, numerar pistas, campos propios, densidad compacta y teclado.

## Distinguir las secciones

Forma C de https://claude.ai/artifact/2icKB7xwywUAGjQcu7JkmJ, elegida el 24/12.

- El título de cada sección va en una cinta de tono más claro, de lado a lado del editor, sin línea ni esquinas. Desaparece la línea entre secciones.
- La cinta se queda arriba mientras se recorre su sección, opaca, y la siguiente la empuja.
- Plegadas, las cintas se apilan con un hilo de fondo entre ellas.
- «Audio» y «Salida» pasan a rótulo pequeño, sin línea, por debajo de los títulos en peso.
- La onda de Cues no cambia: rekordbox estira cada onda a su pico (2.447 de 2.447 análisis llegan al tope), así que el volumen no la altera.
