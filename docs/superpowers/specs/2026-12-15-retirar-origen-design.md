# Retirar el fichero de origen

Aprobado por Vicent el 15/12/2026.

## Por qué

Jacob (correo del 14/12) baja AIFF de Bandcamp a una carpeta de entrada, los etiqueta en Surco y los manda a su carpeta ordenada. El origen se queda en la carpeta de entrada y tiene que vaciarla a mano. Pide que tras la conversión el origen se borre o se mueva.

## Cómo funciona hoy

- Una pista suelta con destino «Carpeta de salida» acaba en esa carpeta, convierta o no de formato (`copiesToFolder` en `planDestination`, main/processTrack.ts). El origen no se toca.
- Con «Editar el original» y cambio de formato, el fichero viejo va a Originales cuando la comprobación da ok (`removeRenamedOriginal` en main/inplace.ts, `keepOriginal` con `untilChecked`, `settleHeldOriginal`).

## Objetivos

1. Un interruptor en Ajustes > Destino, bajo «Dónde van las pistas convertidas», apagado por defecto.
2. Encendido, una pista suelta que llega a la carpeta de salida deja de existir en su carpeta de origen, convierta o copie en el mismo formato.
3. El origen se retira solo cuando la comprobación del fichero nuevo da ok. Si no, se queda donde estaba.
4. El origen va a Originales, o a la papelera del sistema si no hay sitio, con la retención de siempre. Con Originales en «Nunca» se borra del todo, igual que hoy al cambiar de formato.

```
Dónde van las pistas convertidas
  (•) Carpeta de salida   ( ) Apple Music   ( ) Junto al original   ( ) Editar el original

  [ ] Retirar el fichero de origen
      Va a Originales cuando la copia está comprobada.
```

## Fuera de alcance

- Pistas de biblioteca (las usa rekordbox, Traktor, Engine, Serato, VirtualDJ o Music). No cambian.
- Un fichero que ya está dentro de la carpeta de salida. Se edita donde está y no hay origen que retirar.
- Elegir una carpeta donde dejar los orígenes. Originales hace ese papel.

## Lo que no debe pasar

- Que un origen desaparezca sin que el fichero nuevo esté comprobado.
- Que se retire un fichero que algún programa o Music usa.
- Que el interruptor desaparezca según el destino elegido.

## Enfoques

1. **Interruptor que retira a Originales (elegido).** Reutiliza el camino del cambio de formato en sitio. Cubre «borrar» y «mover» sin ruta nueva en Ajustes.
2. Interruptor más carpeta elegible para los orígenes. Un selector y una ruta más para algo que Originales ya da.
3. No construir nada y explicar la copia. Deja a Jacob vaciando la carpeta a mano.

## Decisiones mías, corregibles

- **Apple Music queda fuera.** Con ese destino Music puede apuntar al fichero según cómo tenga la carpeta multimedia, y retirar el origen abre un caso de pérdida.
- **Solo en Ajustes.** No entra en el menú de destino del botón del editor.
- **Con otro destino** el interruptor se queda visible y atenuado.
- **Si la pista pasa a ser de biblioteca durante la comprobación** (un programa la lista), no se retira.

## Para quien lo construya

- El nombre del ajuste, el motivo con que entra en Originales (uno existente o uno nuevo en `TrashReason`) y cómo se enseña esa entrada en el panel de Originales.
- La fila sale de la lista o apunta al fichero nuevo tras el retiro, como ya hace el cambio de formato en sitio.
- Textos en todos los idiomas, con tuteo.
- Escenario en la matriz y prueba en la app empaquetada con una carpeta de entrada temporal.
