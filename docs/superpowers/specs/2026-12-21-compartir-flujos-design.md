# Compartir flujos de marcado

## Por qué

Vicent quiere que los DJs se pasen entre ellos su manera de marcar. Hoy cada uno se configura sus flujos en Ajustes › Cues y no hay forma de sacarlos de su Surco. La web servirá de escaparate con una sección de maneras de marcar.

## Qué se comparte

Solo el flujo: nombre, `markPoint`, `rules` y `foreign` (reglas de un Surco más nuevo que este no entiende; viajan para no perderlas).

No viajan «Tu forma de marcar» (árboles entrenados con las marcas de cada DJ, personales), ni los ajustes de la máquina (`cueFlowTo*`, `cueQuantize`, `cueJumpBars`, `activeCueFlow`…), ni el `id`.

## Enfoques

- A. Fichero `.surcoflow` y galería curada en la web. Sin servidor. Un fichero suelto en un chat no dice nada hasta abrirlo.
- B. Galería abierta: publicar desde Surco a la web. Necesita almacenamiento, moderación y decidir qué datos del DJ se publican. Descartada por ahora.
- C. Enlace `getsurco.app/marcar#…` con el flujo dentro del propio enlace; la web lo dibuja y ofrece «Abrir en Surco». Sin servidor, se entiende sin tener Surco abierto.

Vicent eligió A y C juntas. Son el mismo paquete con dos envoltorios.

Boceto aprobado: https://claude.ai/artifact/4RFqKo7h9pNqQrbvUs1w5c

## Formato

Un único paquete JSON con versión:

```json
{ "surcoflow": 1, "flow": { "name": "…", "markPoint": true, "rules": [ … ], "foreign": [ … ] } }
```

- El fichero `.surcoflow` es ese JSON tal cual, en UTF-8.
- En el enlace va en el hash (`#`) como base64url del JSON. El hash nunca llega al servidor, así que Vercel no ve el flujo.
- Al leer se pasa por la misma normalización que los ajustes (`normalizeCueFlows` o una parte suya): una regla que no se entiende acaba en `foreign`, un campo raro se descarta. Un paquete que no es JSON, no tiene `flow.rules` o trae `surcoflow` mayor que el que este Surco conoce se rechaza con un aviso, sin tocar nada. Con versión mayor el aviso pide actualizar Surco.
- El paquete no lleva descripción. Si las reglas coinciden con un flujo de serie, Surco y la web enseñan la descripción de serie traducida; si no, no hay línea de descripción y las filas de reglas lo dicen todo. (Decisión mía.)
- Un flujo de serie sin tocar se exporta con su nombre traducido al idioma del que exporta, para que el que lo recibe no vea un nombre vacío.

## En Surco

Ajustes › Cues, como en el boceto:

- Menú … del flujo: «Copiar enlace» y «Exportar archivo…» entre «Cambiar nombre» y «Restablecer»/«Borrar flujo», separados por líneas.
- Copiar enlace cierra el menú y muestra el tooltip «Enlace copiado» sobre … un momento.
- Exportar abre el diálogo de guardar con `<nombre del flujo>.surcoflow`.
- Menú +: «Importar archivo…» al final, tras una línea. El + pasa a ser siempre menú.

Tres caminos de entrada, mismo resultado:

1. «Importar archivo…».
2. Soltar un `.surcoflow` sobre la ventana, o abrirlo con doble clic (asociación de fichero en macOS y Windows, por la misma tubería `open-file`/argv que ya usan los audios).
3. Enlace `surcoapp://flow/<base64url>`, registrado como protocolo en macOS y Windows (`open-url` en macOS; argv y `second-instance` en Windows). Esquema propio y distinto de `surco://`, que ya es el esquema interno de medios (`MEDIA_SCHEME`); así una web no puede mandar `surco://media/…` a la app. El manejador solo acepta el host `flow` y descarta el resto. (Decisión mía.)

Resultado: el flujo se añade al final de la lista con un `id` nuevo, Surco abre Ajustes › Cues con él elegido en el selector y la vista previa lo dibuja. No pasa a ser el flujo por defecto, no pisa ninguno y no pide confirmación. Si ya existe uno con el mismo nombre, el nuevo se llama «<nombre> 2» (o el siguiente número libre). Si ya existe uno con las mismas reglas, se elige ese y no se duplica.

Ajustes se guarda solo y no tiene ⌘Z. Para quitar un flujo importado está «Borrar flujo». (Corrige lo que se dijo en la conversación; importar no destruye nada, así que encaja con confirmar solo lo irreversible.)

## En la web

Primera entrega aparte, después de Surco.

- Página del enlace (`/marcar`, localizada como el resto de páginas): lee el hash, dibuja el flujo sobre la pista de ejemplo de Surco con las cues en su color, la descripción en una línea y las reglas en filas. Botones «Abrir en Surco» (lanza `surcoapp://flow/…` con el mismo paquete) y «Descargar archivo» (genera el `.surcoflow` en el navegador). Debajo, siempre visible, «¿No se abre? Descarga Surco».
- Hash inválido o versión desconocida: la página lo dice y enlaza a la galería.
- Sección «Maneras de marcar»: lista curada por Vicent. Arranca con los flujos de serie; cada fila con nombre (enlace a su página), descripción, onda pequeña y «Abrir en Surco». Las entradas viven en el código de la web como paquetes; añadir una es un commit.
- El dibujo y las frases de las reglas deben salir del mismo código que usa Surco (`cueExample`, `flowOutcome`, textos de reglas), no de una copia, para que la web nunca enseñe algo distinto de lo que Surco marcará.

## Enlace y orden de publicación

- «Copiar enlace» copia `https://getsurco.app/marcar#<base64url>`, una ruta neutra; la web la muestra en el idioma del visitante como hace con el resto. (Decisión mía.)
- Las dos entregas se construyen por orden, pero la versión de Surco que trae «Copiar enlace» no se publica hasta que la página `/marcar` esté desplegada. (Decisión mía; el tag lo sigue decidiendo Vicent.)

## Plataformas

- macOS, Windows NSIS y Microsoft Store (`appx-manifest.xml` declara también el protocolo y el tipo de fichero): las tres con fichero, doble clic y enlace.
- Linux AppImage: solo «Importar archivo…» y soltar sobre la ventana; sin protocolo ni asociación. (Decisión mía.)
- Solo se prueba en macOS; Windows y Linux sin probar se dice.

## No objetivos

- Galería abierta, cuentas, votos o publicar desde Surco (B).
- Compartir «Tu forma de marcar» o ajustes.
- Previsualizar un enlace en redes (Open Graph con imagen del flujo): el hash no llega al servidor.

## Riesgos

- `surcoapp://` no hace nada si Surco no está instalado y el navegador no avisa: por eso el «¿No se abre?» fijo.
- Enlaces largos: un flujo con muchas reglas puede dar un enlace de cientos de caracteres. Aceptable; si pasa de ~2000, comprimir es decisión del implementador.
- Abrir el enlace con un Surco viejo sin la función: el sistema no tiene el protocolo registrado y no pasa nada. Lo cubre el mismo «¿No se abre?».

## Para el implementador

- Dos entregas en la misma rama o dos ramas: primero Surco (formato, exportar, importar por los tres caminos), luego la web.
- Textos nuevos en los ocho idiomas, con tuteo; nada de guion largo ni dos puntos de explicación.
- Cómo comparte código la web con `apps/desktop/src/shared` lo decide el implementador; hoy solo los tests de la web importan de desktop.
- Recortes 3× de la app compilada en en y es, prueba con gesto real de soltar el fichero y de abrir el enlace desde el navegador en macOS; Windows sin probar se dice.
- Puertas: suite entera, lint escritorio y web, tsc de los tres tsconfig y `--build`, build web, /code-review low, merge local sin push.
