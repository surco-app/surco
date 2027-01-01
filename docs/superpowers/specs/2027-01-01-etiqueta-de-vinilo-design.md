# Etiqueta de vinilo

Estado: pendiente del visto bueno de Vicent.

## Qué es y por qué

Vicent pega en cada vinilo una etiqueta con la estructura del tema: cuántos bloques dura cada parte y qué parte es. Hoy pone el disco, cuenta de oído con palotes en un papel y luego lo teclea en la app de Niimbot del iPhone para imprimirlo. Surco quita las dos cosas: cuenta por él mientras suena el disco e imprime la etiqueta.

No hay archivo de audio. El disco está en el plato y Surco no lo oye.

## Lo que decidió Vicent

- Un bloque son 16 golpes. Lo que sobra va en superíndice, en compases: 5⁺¹ son 5 bloques y 4 golpes.
- Sus partes son Base (tecla B), Rollo (R) y Baja (flecha abajo).
- Cada DJ cuenta de forma distinta.
- El boceto (https://claude.ai/artifact/D5mvgPY958PsnYgqbfBSr8) le encanta. Es la referencia de la ventana.
- Impresora Niimbot B1, etiqueta de 50×30 mm en vertical, HarmonyOS Sans normal a 12 puntos, con el interlineado y los márgenes de la última prueba impresa, que dio por perfecta.

## Objetivos

- Contar un disco entero sin papel y con la misma cuenta que los palotes.
- Imprimir en la B1 desde Surco, sin la app de Niimbot.
- Guardar las etiquetas para corregirlas o volver a imprimirlas.
- Que otro DJ pueda contar a su manera.

## Fuera

- Escuchar o grabar el plato.
- Proponer partes a partir de rekordbox o de un archivo.
- Otras impresoras, otros tamaños y selector de fuente.
- Destacar partes al imprimir. Vicent marca las BAJA con fluorescente él mismo, después.
- Cambiar el conteo de frases de 32 golpes que va al comentario (`shared/phraseCount.ts`).

Sería un fallo que contar con Surco fuera más incómodo que los palotes, o que una etiqueta guardada cambiara sola al tocar las preferencias.

## Formas de hacerlo

Contar:

1. **Marcar los cambios con teclas (elegida).** No necesita audio. Depende de que el ritmo marcado sea bueno y de no tocar el pitch.
2. **Surco escucha el plato.** Más cómodo, pero pide conectar el plato al Mac, y la detección de partes fallaría a menudo.
3. **Solo escribir e imprimir.** Lo más barato, pero deja los palotes.

Imprimir:

1. **Web Bluetooth de Electron con `@mmote/niimbluelib` (propuesta mía).** Sin módulos nativos que compilar ni firmar.
2. **La librería de Node con `noble`.** Es la que se usó en la prueba. Añade un módulo nativo a cada plataforma.
3. **Exportar una tabla para la app de Niimbot.** Queda descartada porque la impresión directa funciona.

## Comportamiento

### Abrirla

⌘K › «Etiqueta de vinilo…» y Archivo › «Etiqueta de vinilo…». Sin menú Herramientas ni botón en la barra. Funciona con la lista vacía.

### Contar

- La tecla de una parte marca su primer golpe y cierra la anterior. Repetir la misma parte abre otra fila.
- Espacio marca el ritmo. Con 8 golpes sale un BPM y a partir de 16 se da por bueno. Es un ajuste por mínimos cuadrados de toda la tanda. Una pausa de más de 1,5 s empieza otra tanda y vale la que tenga más golpes. El BPM también se puede escribir.
- El ritmo se puede marcar en cualquier momento de la cuenta. Se guardan los instantes y la cuenta se calcula con el BPM, así que al afinarlo se recalcula todo. Sin BPM, las filas enseñan el tiempo.
- Cada parte se redondea al compás (4 golpes), con un mínimo de uno. Si el cambio cae a más de 1,2 golpes del compás, la fila lleva `TriangleAlert`, con su hueco siempre reservado.
- ⌫ quita el último cambio y devuelve su tiempo a la parte anterior. Intro termina.
- Se usa el instante del evento de teclado, no el momento en que se atiende.
- Terminada la cuenta, cada fila permite cambiar la parte, sumar o restar un compás y quitarla.
- Las teclas no actúan mientras se escribe en un campo. Mientras la ventana está abierta, no llegan al reproductor ni a la lista.

### Forma de contar

- Golpes por bloque: 4, 16 o 32. Con 16 lo que sobra va como ⁺¹, ⁺² o ⁺³. Con 32 se escribe como ya lo hace `phraseCount`, «3 (-12)». Con 4 no sobra nada.
- Hasta seis partes, cada una con nombre y tecla. Dos partes no comparten tecla. Vale una letra, una cifra o una flecha.

### Guardar

- Una etiqueta guarda nombre del disco, fecha, golpes por bloque, BPM y filas. Cada fila lleva el **nombre** de la parte, su tiempo y, si se corrigió a mano, sus golpes. Cambiar las partes o los golpes por bloque en la ventana no toca las ya guardadas, que se reimprimen igual que la que está pegada en el disco.
- Una cuenta terminada sin BPM se guarda con sus tiempos. Al escribir el BPM después salen los golpes. Hasta entonces no se puede imprimir.
- Se guarda sola al terminar y con cada corrección. El nombre se escribe en la ventana y puede quedar vacío. Cerrar a mitad de cuenta la termina y la guarda.
- La palabra «Guardadas», en la cabecera, cambia el contenido de la ventana por la lista, con búsqueda por nombre. La cuenta no pierde sitio. Hace falta un boceto antes de programarla. Abrir una permite corregirla e imprimirla. Quitarla se hace sin preguntar y tiene Deshacer.

### Imprimir

- La vista previa y la impresión salen del mismo dibujo.
- Imagen de 384×240 puntos, con el texto en vertical girado. Letra de 34 puntos, paso de línea de 34, margen de 5 arriba y 12 a la izquierda. El superíndice son los signos normales a 22 puntos, subidos 11. Mayúsculas, sin suavizado (umbral 128). Densidad 3, tarea `B1`, dirección `top`. El texto va girado 90° a la izquierda: la primera línea queda en el borde izquierdo de la imagen y se lee de abajo arriba. La página con la que se hizo la prueba está al final.
- Caben 11 líneas. Con más, o con una línea demasiado ancha, baja la letra hasta que quepa.
- Imprimir busca la B1 por su nombre (`B1-…`) hasta 12 s. Primero la última usada.
- Si no aparece, lo dice junto al botón, en un hueco reservado: que esté encendida y desconectada del móvil. Mientras el iPhone la tiene cogida, no se ve desde el Mac.
- Los fallos que informa la impresora, como la tapa abierta o sin papel, se dicen en el mismo sitio.
- «Copiar texto» está siempre, para quien tenga otra impresora.

## Encaje en Surco

- Ventana con `ModalShell`, `ModalHeader` y `ModalCloseButton`, y las piezas de `docs/guia-diseno.md`. Si nace una pieza nueva, entra en la guía en el mismo commit.
- La cuenta (ritmo, redondeo, escritura) es código puro en `shared/`, con tests.
- Preferencias y etiquetas en un JSON propio en `userData`, como `smart-lists.json`.
- `main/webPermissions.ts` niega hoy los permisos web. Se abre Bluetooth para la página de Surco, y el proceso principal solo acepta un aparato `B1-…` y solo mientras hay una impresión pedida (`select-bluetooth-device`).
- macOS pide `NSBluetoothAlwaysUsageDescription` en `electron-builder.yml`. Hay que comprobar en la app firmada si hace falta además un permiso de Bluetooth en `entitlements.mac.plist`.
- HarmonyOS Sans Regular va dentro de la app, sin modificar y sin recortar caracteres, con su licencia al lado. La licencia pide decir de forma visible que se usa: va en los créditos de «Acerca de».
- Textos en los ocho idiomas, con tuteo. Las partes de serie se traducen (Beat, Roll y Breakdown en inglés) con las mismas teclas, B, R y ↓, y son del DJ en cuanto las cambia. Un carácter que HarmonyOS Sans no tenga, como los japoneses, sale con la letra del sistema.

## Orden

1. Prueba de Web Bluetooth dentro de Electron con la B1. Si falla, se vuelve a Vicent con la opción de `noble` antes de seguir.
2. La cuenta, con sus tests.
3. La ventana y las etiquetas guardadas.
4. La impresión.

## Comprobado y sin comprobar

- Comprobado el 01/01/2027: la B1 imprime por Bluetooth desde este Mac con `niimblue-cli` 1.4.1 y Vicent da el resultado por perfecto. En 20 cuentas simuladas a 128 BPM, con pulsaciones desviadas hasta 30 ms, la cuenta salió siempre bien.
- Sin comprobar: contar un vinilo real, imprimir desde Electron, Windows y Linux. Donde no haya Bluetooth, Imprimir se queda atenuado y Copiar texto funciona.

## Decisiones mías, a corregir si no encajan

Guardado automático, cerrar termina la cuenta, guardar el nombre de la parte en cada fila, la letra que baja si no cabe, el tope de seis partes y Web Bluetooth.

## La página de la prueba impresa

Capturada a 384×240 e impresa con `niimblue-cli print -t ble -a B1-… -p B1 -o top`.

```html
<!DOCTYPE html><meta charset=utf-8><style>@font-face{font-family:H;src:url(HarmonyOS_Sans_Regular.ttf)}body{margin:0;width:384px;height:240px;background:#fff;overflow:hidden}div{position:absolute;left:0;top:240px;width:240px;height:384px;box-sizing:border-box;padding:5px 0 0 12px;transform:rotate(-90deg);transform-origin:0 0;font:400 34px/34px H;color:#000;white-space:pre}sup{font-size:22px;line-height:0;vertical-align:11px}</style><div>12. BASE
4. BAJA
8. ROLLO
8. ROLLO
8. BAJA
8. ROLLO
12. BASE
5<sup>+1</sup>. BAJA
4. ROLLO</div>
```
