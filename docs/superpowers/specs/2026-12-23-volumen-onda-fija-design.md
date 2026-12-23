# Igualar volumen con la onda fija

Boceto aprobado (variante B): https://claude.ai/artifact/VYoipWNHKLtLXb93yTnyo1

## Por qué

El DJ decide mirando la onda. Hoy está debajo de los controles, y cada modo saca más o menos opciones y textos, así que salta y hay que hacer scroll para ver el efecto. Tampoco queda claro qué hace cada opción ni qué necesita la pista.

## Objetivos

- Cambiar de opción no mueve la onda ni un píxel, y la onda y los botones se ven a la vez.
- El efecto de cada opción se ve en la propia onda.
- La sección dice qué ha medido en la pista y propone una acción.

## Fuera

- El motor de conversión, las mediciones y sus cachés. No se reanaliza nada.
- Ajustes, que sigue con sus controles de hoy.
- Aplicar la sugerencia sola o en lote.

## Alternativas

- **A. Los controles de hoy debajo de la onda.** No esconde nada, pero mantiene dos niveles de botones. Era la recomendada.
- **B. Una sola fila de resultados.** Un clic, un resultado. A cambio, Broadcast −23 y −0,1 dejan de tener botón propio. **Elegida por Vicent el 23/12.**

## Diseño

De arriba abajo:

1. **Hallazgo y sugerencia.** «Hay margen para subir 4,5 dB sin limitador» y la acción «Subir 4,5 dB», que pone Pico a −1. Se ofrece con 1 dB de margen o más. Con menos, «No queda margen para subirla sin limitador», sin acción. Una vez aplicada dice «Aplicado» con el mismo ancho. Sin medición, el hueco queda reservado.
2. **Onda**, con el alto de hoy. El resultado en azul, el original como línea clara y en rojo solo la punta que frena el limitador. Al cambiar de opción la ganancia se anima en 240 ms, sin animación si el sistema pide menos movimiento o con el zoom por encima de ×8.
3. **Cifras** en una línea fija: volumen, pico y ganancia, antes y después.
4. **Una frase** con lo que hará. Sustituye a la tarjeta del plan y a las explicaciones de modo, preset y techo. Se oculta con el ajuste de explicaciones; las cifras no.
5. **Fila de opciones:** No, Pico −1, Streaming −14, Club −9, Personalizado.
6. **Fila de detalle**, siempre presente: Sonoridad o Pico, sus números, Canales por separado (solo Pico) y Quitar DC.

### Casos

- **Convertida:** el antes y el después ocupan el mismo hueco de la onda. Al tocar una opción vuelve la previsión, sin cambiar de alto.
- **Varias pistas:** las mismas dos filas y el aviso de que se aplica a todas. Sin onda, cifras ni sugerencia, que serían de una sola pista.
- **Configuración guardada con otros valores** (−23, −0,1 u otro techo): se respeta y enciende Personalizado.

## Decisiones propias, por revisar

- La fila de detalle solo se atenúa con «No». En el boceto también lo hacía con los presets, pero así se perdería combinar Streaming con Quitar DC, que hoy se puede. Cambiar un número enciende Personalizado.
- El aviso de que un MP3 o una pista limitada puede quedar algo por debajo del objetivo pasa a la ayuda (ⓘ) de la sección.
- La sugerencia nunca propone algo que use el limitador ni bajar una pista.
- La cifra del botón, la previsión y la frase salen del mismo pico. Es el de muestra (dBFS), el que usa la conversión. El pico real (dBTP) puede quedar por encima de −1 y la previsión lo dice.

## Comprobación

- Con gesto real en la app compilada: la posición de la onda es idéntica en todas las opciones, y las dos filas caben al ancho del editor en los 8 idiomas.
- La ganancia anunciada coincide con la medida en el archivo convertido.
- Los tests de la tarjeta del plan, el scroll automático y los textos de ayuda del editor cambian porque desaparece lo que comprueban; se listan antes del commit.

## Cambios al construirlo

- La sugerencia y Pico usan el pico de muestra, el mismo con el que la conversión calcula la ganancia. Con el pico real se anunciaban 3,5 dB y salían 4,3. La frase del hallazgo ya no da el pico, para no enseñar dos distintos.
- La frase del limitador no dice «en rojo»: lo explica la leyenda de la onda, que solo sale si hay algo marcado.
- Con recorte, el pico es el de la parte que se conserva. Con reparación de clics o un desplazamiento DC real no hay sugerencia.
- La sugerencia desmarca «Canales por separado».
- Un clic en una opción solo cambia la pista. En Ajustes se guarda lo que se afina a mano.
- Volver a la opción con la que se convirtió recupera el antes y el después.
- Con varias pistas se mantiene el aviso de cues en ALAC.
