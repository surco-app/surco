# Análisis de rekordbox hecho sobre otro audio

17/12/2026. Rama `salto-medio-golpe`. Boceto aprobado por Vicent: https://claude.ai/artifact/QJs4nuQc7RGeQTH4uP6e7J

## Por qué

Music After Death (Kiu's Dance Club, Di Carlo) se descuadra a mitad. El fichero AIFF se cambió fuera de Surco el 11/12 y rekordbox sigue con el análisis del 19/07, hecho sobre otro audio. Correlando la onda PWV5 de rekordbox con el fichero de hoy: hasta ~2:39 el fichero suena 75 ms antes que el análisis, desde ~2:44 suena 70 ms después (el fichero nuevo tiene 146 ms más de pausa antes del Chorus). La onda del deck, la rejilla y los cues están medidos sobre el audio viejo. Ninguna pulsación de Auto lo arregla, porque Auto ajusta la rejilla pero no los cues ni la onda.

Vicent: «hay pistas que son difíciles, y posiblemente se solucionan manualmente, pero si Surco puede hacer algo, sería perfecto».

## Lo que decidió Vicent (17/12)

1. **Avisar y recolocar.** Surco mide tramo a tramo cuánto se movió el audio, mueve cues y rejilla a su sitio en el fichero de hoy. Si la medida no es segura no toca nada y solo avisa. Toda pista así entra en «Para revisar».
2. **Con un clic en el aviso.** Nada se mueve solo. El aviso muestra lo medido («−75 ms · +70 ms desde 2:39») y la palabra Recolocar. Se deshace con ⌘Z.
3. **La onda la escribe Surco.** Al recolocar, Surco escribe en los ficheros de análisis de rekordbox la onda del audio de hoy (como ya hace el análisis propio, que rekordbox acepta sin reanalizar, medido el 08/12). La rejilla bloqueada sigue bloqueada, solo desplazada.
4. **Boceto aprobado** (cuatro estados): ámbar con medida y Recolocar; verde «Recolocada en el audio de hoy» con Revisada; ámbar sin Recolocar cuando la medida no es segura (con Revisada); fila de «Para revisar» con el punto ámbar o verde.

## Objetivos

- Detectar en las pistas de rekordbox que el análisis es de otro audio, sin falsas alarmas.
- Medir el desplazamiento por tramos y decir si la medida es segura.
- En el editor de cues, el aviso del boceto; Recolocar mueve cues y rejilla y, al guardar, escribe la onda nueva.
- La pista entra en «Para revisar» y sale con Revisada o al guardar, como las sustituidas.
- El lote (Auto, Auto marcar) no guarda nada en estas pistas: las aparta con este motivo.

## No objetivos

- Traktor, Engine, Serato y VirtualDJ. Solo rekordbox en esta versión.
- Pistas sustituidas por una conversión de Surco: ya tienen su flujo (`ReplacedNotice`, `masterShiftOf`).
- Tonalidad, BPM nuevo, secciones PSSI regeneradas, 3EX.
- Recolocar en lote o en segundo plano (decisión 2).

## Antiobjetivos

- Mover un cue o la rejilla cuando la medida no es segura.
- Avisar por el desfase normal de códec de un MP3 o un M4A.
- Tocar la biblioteca real en pruebas (solo copias de master.db, ver memoria).
- Dejar una onda escrita que no case con la rejilla y los cues guardados.

## Datos medidos (16/12, 2.393 pistas de su colección, duración ffprobe − tramo PWV5)

| formato | normal | fuera |
|---|---|---|
| WAV | −6,5 … 0 ms | ninguna |
| AIFF | −6,6 … 0 ms | 8, de +87 ms a +22 s y una de −4,3 s; una es Music After Death (+132) |
| MP3 | −90 … +18 ms (mediana −64) | 2 (−287, −223) |
| M4A | −54 … 0 ms | ninguna |

## Enfoques considerados

- **A. Correlar la onda de rekordbox con el audio de hoy (elegido).** El fichero viejo ya no existe; lo único que queda del audio analizado es la onda PWV5 (150 columnas/s, graves/medios/agudos/altura). Surco ya produce exactamente esas palabras desde el audio (`cueWaveWords`, 150/s, mismo formato, con caché). Correlar ventana a ventana da el desplazamiento por tramos. Coste: una decodificación que la caché ya suele tener.
- **B. Solo la diferencia de duración.** Barata, pero da un número total, no dónde está el salto, y no sirve para recolocar.
- **C. Pedir a rekordbox que reanalice.** Rechazado por Vicent (rejilla de un tempo mal en una mitad, cues siguen mal).

## Diseño

### 1. Detección (barata)

Para una pista de rekordbox con análisis: diferencia = duración real del fichero (`probeDuration`, ffprobe) − tramo de la PWV5 (`colorWaveSpanMs`). Sospechosa si queda fuera de la banda normal de su formato: sin pérdida (WAV, AIFF, FLAC, ALAC) fuera de −20 … +20 ms; MP3 fuera de −120 … +40 ms; M4A/AAC fuera de −90 … +20 ms. Solo una sospechosa pasa a medirse. Bandas con margen sobre lo medido; el constructor las fija en constantes con su porqué.

Cuándo: al abrir la pista en el editor (siempre) y en un barrido de fondo en reposo que pasa por todas las pistas de rekordbox con análisis, una a una (el NAS), y solo una vez por huella para llenar «Para revisar» (como el barrido `renew` de la rejilla: solo en idle, nunca bloquea el main). Resultado cacheado por pista con huella (tamaño y mtime del fichero, mtime/tamaño del EXT), para no repetirlo. Campo nuevo opcional: no fuerza reanálisis (norma).

### 2. Medida por tramos

Palabras de hoy: `cueWaveWords` del fichero, en la línea de tiempo de rekordbox (aplicando `rekordboxShiftOfFile` como hace el resto). Palabras de entonces: `colorWaveWords` de la EXT.

- Señal: la altura (o la suma de bandas) de cada palabra, en ventanas de 10 s con paso de 5 s; correlación normalizada de cada ventana contra el audio de hoy con alcance ±1,5 s; afinado sub-columna por parábola (resolución ~1 ms).
- Una ventana vale si su pico supera 0,9 y destaca del segundo pico (como `REPLACE_PEAK_MARGIN`). Las ventanas sin música (silencio) no votan.
- Tramos: se agrupan ventanas seguidas con el mismo desplazamiento (±3 ms). Un cambio de tramo es un salto.
- **Segura** si: al menos el 80 % de las ventanas con música valen; como mucho 4 tramos; cada tramo dura ≥ 20 s; cada salto cae donde la onda de hoy está en silencio o casi (una pausa, como en Music After Death; umbral de nivel y longitud mínima los fija el constructor con esa pista, cuya pausa ronda los 150 ms). Si no, **no segura**. (Decisión mía: no se exige que la suma de saltos cuadre con la diferencia de duración, porque la cola también cambia; en Music After Death los saltos suman 145 ms y la duración 132.)
- Resultado: `{ pieces: [{ fromMs, shiftMs }], sure: boolean }` en la línea de tiempo vieja (la de los cues guardados). `shiftMs` = dónde suena hoy menos dónde estaba (Music After Death: −75 y luego +70). El `fromMs` de un tramo es la mitad de la pausa donde se midió el salto (decisión mía).

### 3. Aviso en el editor (boceto)

En la franja de avisos del editor (la de `ReplacedNotice`), un aviso nuevo con los mismos estilos:

- Medida segura y sin recolocar: punto ámbar, la medida con tabulares («−75 ms · +70 ms desde 2:39»: el desplazamiento de cada tramo y el instante de cada salto), texto «rekordbox analizó otro audio», acción Recolocar.
- Recolocada (en el borrador o ya guardada): punto verde, «Recolocada en el audio de hoy», acción Revisada.
- No segura: punto ámbar, «rekordbox analizó otro audio», acción Revisada.
- Textos en todos los idiomas, con tuteo, sin guion largo ni dos puntos explicativos.

### 4. Recolocar

Una acción del borrador (`reduceDraft`), como `fit-grid`, para que ⌘Z la deshaga igual que cualquier edición:

- Cada cue: `ms + shift(ms)` según el tramo donde cae. Un bucle mueve su inicio y su fin cada uno con su tramo (decisión mía).
- Recolocar parte de la rejilla que tiene rekordbox, no de la del borrador: si antes se pasó Auto o se tocó la rejilla en el borrador, Recolocar la sustituye (⌘Z la devuelve). Así nunca se desplaza dos veces (decisión mía).
- Rejilla: cada golpe se desplaza con su tramo. En cada salto la rejilla queda partida en un tramo nuevo (zona) que empieza en el primer golpe después del salto, con el tempo de antes. El candado del DJ se conserva.
- El borrador queda marcado como recolocado (para el aviso verde y para que el guardado escriba la onda).

Al guardar (camino normal `send` → cola de rekordbox con rekordbox cerrado):

- cues y rejilla como siempre (`writeGridFiles` y lo demás);
- y, si el borrador está recolocado, las ondas del audio de hoy en los ficheros de análisis que ya tiene la pista: `monoWaves` → PWAV, PWV2, PWV3; `colourWaves` → PWV4, PWV5, PWV6, PWV7, PWVC; cada sección con `replaceSection` sobre DAT, EXT y 2EX, con las copias de seguridad y la restauración si la transacción falla del patrón de `writeGridFiles`. Una sección que la pista no tenga no se añade.
- Tras escribir, la detección de esa pista ya no salta (el tramo de la PWV5 casa con el fichero).

Una ventaja: guardar con la rejilla en tramos en una pista de un solo tempo es una decisión que aquí toma el DJ al pulsar Recolocar y guardar; el lote nunca lo hace.

### 5. «Para revisar»

Entrada nueva con motivo «análisis de otro audio», guardada en main (store propio como `gridReviewStore`, o tipo nuevo en el de sustituidas; elige el constructor el que menos toque). Lleva la medida y si se recolocó. Sale con Revisada (con su deshacer, como `ReviewedButton`) o al guardar cues de la pista. Fila con el punto ámbar o verde del boceto.

**Tras Revisada (decidido por Vicent 17/12):** Surco recuerda que se revisó para esa huella (fichero y análisis). No vuelve el aviso, no vuelve a «Para revisar» y el lote vuelve a trabajar en ella. Si el fichero o el análisis cambian, se vuelve a mirar. Guardar cues tras recolocar cuenta igual (y además la onda escrita ya casa con el fichero).

### 6. Lote

Auto y Auto marcar en lote, en una pista con la detección activa (sospechosa), devuelven revisión con este motivo y no guardan. Auto en el editor sí funciona, pero el aviso sigue visible.

## Restricciones

- rekordbox: pruebas solo sobre copias de master.db y de share fuera de ~/Library; nunca mover ni clonar su carpeta; tests nunca borran rutas de homedir.
- La escritura va por la cola de rekordbox, que exige rekordbox cerrado.
- Campos nuevos opcionales, ningún namespace de caché subido.
- Nada de trabajo pesado en el main fuera de reposo (Surco instantáneo).
- Tareas pesadas bajo `lockf /tmp/surco-heavy.lock`.

## Lo que queda al constructor

- Bandas exactas por formato y umbrales de la medida, fijados con tests y con las 8 AIFF de la colección medidas sobre la copia (sin títulos en lo que se publique).
- Dónde vive la entrada de «Para revisar».
- Comprobar que escribir las secciones de onda de otra longitud que la vieja deja ficheros que rekordbox acepta (cabeceras y longitudes, como hace `buildAnlzFiles`); la prueba final en rekordbox la hace Vicent sobre una pista suya.
- Cómo se dibuja la onda en el editor tras Recolocar y antes de guardar (la del borrador puede seguir siendo la de Surco, que ya es del audio de hoy).
