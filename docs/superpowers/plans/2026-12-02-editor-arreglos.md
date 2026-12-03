# Arreglos del editor de Surco · plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aplicar al editor los 30 arreglos claros y las 14 decisiones contestadas (B8 se queda como está) de la auditoría del 02/12, sin perder datos y sin animar nada que llegue del teclado.

**Architecture:** Cambios quirúrgicos en los componentes del editor (`Field`, `Editor`, `CoverPicker`, `SectionHeader`…), dos piezas compartidas nuevas pequeñas (`bpmText` en `shared/metadata.ts` y el hook `useKeyedChange`) y dos ampliaciones de contrato (`revert(group)` en `useMetaUndo`, `onRemoveCoverAll` y `opts` en `onApplyCoverAll`). Primero los datos, luego teclado, luego decisiones visuales y al final el pulido.

**Tech Stack:** Electron, React 19, TypeScript, Tailwind v4, Vitest + Testing Library (jsdom), node-taglib-sharp en main.

**Spec:** `/private/tmp/claude-501/-Users-vicent-code-surco/37f048c0-4a51-4bea-8e19-2128686c5cbf/scratchpad/editor-consolidado.md` (sección A = arreglos 1 a 30, sección B = decisiones, sección C = respuestas de Vicent). Capturas en `scratchpad/editor-shots/`. El scratchpad es volátil: cada tarea repite lo que necesita de él.

Rutas de código relativas a `apps/desktop/src/renderer/src/` salvo `main/` y `shared/` (relativas a `apps/desktop/src/`).

## Global Constraints

- Worktree `/Users/vicent/code/surco/.claude/worktrees/editor-arreglos-claros`, rama `worktree-editor-arreglos-claros`. Nunca en main.
- TDD estricto: se ve el test en rojo, por la razón correcta, antes de escribir el código. Los tests van por `data-testid` o rol, nunca por clases CSS. Un estado elegido por lógica se expone con un `data-*` puesto desde la misma condición; un estilo fijo sin lógica no lleva test (norma «tests sin clases CSS» del 23/11) y se comprueba en la app con captura antes y después.
- Comentarios solo para explicar el porqué (offsets, reglas), nunca para repetir el código.
- Toda clave i18n nueva va en los 8 catálogos (ca, de, en, es, fr, it, ja, pt-BR) de `i18n/locales/`, con tuteo. Sin guion largo ni dos puntos de explicación en textos de UI.
- Nada cambia de tamaño al cargar, y se reserva el espacio.
- UI minimalista estilo Apple, con el menor texto posible. Los estados se muestran con icono o color y aria-label.
- Lo que tiene Deshacer no pide confirmación.
- Con una pista o con varias, los mismos controles.
- No se animan las acciones de teclado.
- En Ajustes se deshabilita, nunca se oculta.
- Un commit por tarea, solo con título (inglés, descriptivo, sin `feat:`), sin cuerpo y sin co-autor.
- Si un test existente cambia lo que comprueba, hay que decirlo en el informe de la tarea (qué deja de hacer la app) antes del commit. Cada tarea lista los que ya se sabe que cambian.
- Antes de cada commit: la suite entera desde `apps/desktop` con código 0 (`cd apps/desktop && node ../../node_modules/vitest/vitest.mjs run src; echo EXIT=$?`, mirar también «Errors» y «Unhandled»), los tres tsc (`npx tsc -p tsconfig.web.json --noEmit`, `npx tsc -p tsconfig.node.json --noEmit`, `npx tsc -p tsconfig.scenarios.json --noEmit`, desde `apps/desktop`), `npx biome lint src` (desde `apps/desktop`) y `npm run lint -w apps/desktop` (desde la raíz del worktree).
- Vitest siempre desde `apps/desktop`, nunca filtrando desde la raíz del repo.
- Los tests nunca tocan el home real (`~/Library`). Lo que escribe etiquetas usa ficheros temporales (`mkdtempSync(join(tmpdir(), …))`, como `main/tags.test.ts`).
- Código que deja de usarse por la tarea se borra en esa misma tarea.

## Review Focus

1. Un BPM con coma que no entra por el campo (pegar metadatos con ⌘⇧V, Rellenar, un valor leído de otro programa) debe acabar en el fichero con punto y no como 0. Lo fijan los tests de main de la Tarea 1.
2. Un usuario de japonés (IME) que pulsa Retorno o Escape para cerrar la composición no debe mover el foco, buscar en Discogs ni perder la selección. Lo fijan los tests de la Tarea 5.
3. ⌥↓ en un campo sin «…» ni lista de valores (o en Comentario, que es multilínea) no debe hacer nada propio: el gesto nativo sigue. Lo fija un test de la Tarea 7.
4. Deshacer un campo mezclado vaciado no debe tocar otro paso: si el paso de arriba ya no es el de ese foco (porque hubo ⌘Z o se escribió en otro campo), `revert` no hace nada. Lo fija un test de la Tarea 2.
5. Al cerrar una sección maximizada cuya cabecera ya no existe (se cambió a varias pistas o a una pista sin esa sección), cerrar no lanza error y el foco no se pierde en un botón inexistente. Lo fija un test de la Tarea 9.

## Resoluciones del planificador

Donde la respuesta del dueño choca con el código, se aplica la lectura más simple que la respeta:

- **B3:** la caja de Género o Agrupación en multi añade al pulsar Retorno o al salir del campo, no en cada pausa como la de una pista. Confirmar en cada pausa añadiría etiquetas a medias («Te», «Tech»).
- **B4:** las flechas dejan de escribir solo en el estado mezclado; con una valoración común (una pista o varias iguales) siguen como hoy. En mezclado, pulsar la estrella más alta la pone en todas en vez de borrarla.
- **B5:** «Quitar siempre» se lee como «siempre que alguna pista de la selección tenga carátula». Sin ninguna no hay nada que quitar y el botón no sale.
- **B7:** Otras etiquetas y Matching siguen sin cabecera con varias pistas (Otras etiquetas tampoco sale con una pista sin etiquetas ajenas). Solo cambia la presentación de Calidad, Propiedades y Cues.
- **B13:** con la ↺ siempre fuera del Tab, en los campos sin «…» (Año, BPM, Género…) la restauración de un campo queda para el ratón y para «Más › Restaurar las etiquetas de antes». ⌥↓ abre el control del borde del campo, sea el «…» o la lista de valores mezclados, que también sale del Tab.
- **B6:** si un campo tiene a la vez ↺ de lanzamiento y de limpieza, manda la del lanzamiento.
- **A-6 (maximizado):** la capa maximizada lleva también `data-shortcut-scope="editor"`, porque ahora el foco entra en ella y sin el ámbito ⌘[ y ⌘] dejarían de responder.
- **A-7 (patrón):** `ModalShell` quita la animación cambiando la clase; los menús del editor la quitan con `data-bare="true"` y una regla CSS, porque su clase vive en constantes compartidas (`SPLIT_MENU`, `MENU`). Se elige la regla CSS y se deja `ModalShell` como está.

---

## Task 1: BPM con coma decimal (A-1, grave)

Con «128,5» el fichero se queda sin BPM: `Number('128,5')` es NaN, `toNumber` da 0, el TBPM de texto se escribe «128,5» y el NML no lo recibe.

**Files:**
- Modify: `shared/metadata.ts` (nueva función exportada)
- Modify: `renderer/src/components/Editor.tsx:1127-1132` (`setField`)
- Modify: `main/tags.ts:1700`, `:1840-1843`
- Modify: `main/ffmpeg.ts:1071-1103` (`metadataArgs`), `:2290`
- Test: `shared/metadata.test.ts`, `main/tags.test.ts` (junto a `writes a fractional BPM verbatim into TBPM`, ~l. 942), `main/ffmpeg.test.ts` (junto a `TBPM=128`, ~l. 206), `renderer/src/components/Editor.test.tsx`

**Interfaces:**
- Produces: `bpmText(value: string): string` en `shared/metadata.ts`: recorta y cambia la primera `,` por `.`. No valida.

- [ ] **Step 1: Tests en rojo**
  - `shared/metadata.test.ts`: `bpmText('128,5') === '128.5'`, `bpmText(' 128.5 ') === '128.5'`, `bpmText('') === ''`, `bpmText('abc') === 'abc'`.
  - `main/tags.test.ts`: `writeTags(file, { ...meta, bpm: '128,5' })` sobre un mp3 temporal deja el frame TBPM con texto `'128.5'` (mismo patrón que el test de `150.55`).
  - `main/ffmpeg.test.ts`: `convertArgs(..., { ...meta, bpm: '128,5' })` contiene `'TBPM=128.5'`.
  - `Editor.test.tsx`: con `visibleFields: ['bpm']`, escribir «128,5» en `field-bpm` y salir del campo llama a `onChange` con `meta.bpm === '128.5'`. El porqué en el nombre: el DJ con teclado europeo escribe coma y el fichero se quedaba sin BPM.
- [ ] **Step 2:** correr los cuatro ficheros y ver el rojo (TBPM `128,5`, `bpm: '128,5'`).
- [ ] **Step 3:** implementar `bpmText`. En `setField`, si `key === 'bpm'`, pasar `bpmText(value)`. En `tags.ts` calcular `const bpm = bpmText(meta.bpm)` una vez y usarlo en `beatsPerMinute`, en el `Number.isInteger` y en `tbpm.text`. En `ffmpeg.ts`, `parsedBpm = Number(bpmText(meta.bpm))` y en `metadataArgs` el valor del campo `bpm` pasa por `bpmText` antes de `argValue`.
- [ ] **Step 4:** los cuatro ficheros en verde.
- [ ] **Step 5:** puertas globales y commit `Write a comma-decimal BPM with a point so the file keeps its tempo`.

## Task 2: Un campo mezclado que vuelve a vacío no cambia nada (B2 + A-27)

Hoy, con 3 artistas distintos, escribir «x», esperar, borrarla y salir deja las 3 pistas vacías. Además, un campo que se escribe y vuelve a su valor graba un paso y vacía Rehacer.

**Files:**
- Modify: `renderer/src/components/Field.tsx:91-119` (props), `:190-195` (`commit`), `:336-360` (`boxProps`, añadir `onFocus`)
- Modify: `renderer/src/hooks/useMetaUndo.ts:137-292` (nuevo `revert`)
- Modify: `renderer/src/App.tsx:1769-1792` (exponer el revert), `:5591-5595` (prop nueva del Editor)
- Modify: `renderer/src/components/Editor.tsx` (prop nueva, mapa `bulkOnRevert`, junto a `bulkOnChange` ~l. 1521)
- Modify: `renderer/src/lib/fieldSpecs.ts` (`FieldSpec.onRevert`, `bulkSpec` y `customSpec`), `renderer/src/components/MetadataForm.tsx:85-115`
- Test: `Field.test.tsx`, `hooks/useMetaUndo.test.tsx`, `Editor.test.tsx`

**Interfaces:**
- Produces: `MetaUndo.revert(group: string): void` en `useMetaUndo`: si el paso de arriba es de `group`, lo saca y devuelve las pistas a su `before`, sin pasarlo a Rehacer; si no, no hace nada.
- Produces: prop `onRevert?: () => void` en `Field` y en `FieldSpec`.
- Produces: prop `onRevertMetaStep?: (group: string) => void` en `Editor`.

- [ ] **Step 1: Tests en rojo**
  - `Field.test.tsx` (A-27): escribir «Alphax» sobre «Alpha», volver a «Alpha» y esperar la pausa no llama a `onChange`.
  - `Field.test.tsx` (B2): `mixed`, valor `''`; foco, escribir «x», avanzar el temporizador 200 ms (llama `onChange('x')`), luego el padre pasa `value="x"` y `mixed={false}`; borrar a «» y salir llama a `onRevert` una vez y no llama a `onChange('')`.
  - `Field.test.tsx`: un campo no mezclado que se vacía a mano sigue llamando a `onChange('')` (vaciar a propósito sigue funcionando).
  - `useMetaUndo.test.tsx`: `record([a,b], {group:'g'})`, cambiar sus artistas, `revert('g')` devuelve los artistas de antes y `canUndo()` y `canRedo()` quedan como antes del `record`.
  - `useMetaUndo.test.tsx` (Review Focus 4): con el paso de arriba de otro grupo, `revert('g')` no cambia pistas ni pilas.
  - `Editor.test.tsx` con `renderMulti`: escribir en `field-artist` mezclado, pausa, borrar y salir llama a `onRevertMetaStep` con el mismo grupo que recibió `onChangeAllMeta` en su segundo argumento.
- [ ] **Step 2:** ver el rojo.
- [ ] **Step 3:** implementar.
  - `commit(next)`: si `next === value`, limpiar `dirty` y el temporizador, `setDraft(next)` y salir sin `onChange`. Si el foco empezó en un campo mezclado (`mixedAtFocus` ref puesto en `onFocus` con `!!mixed`) y `next === ''`, limpiar igual y llamar a `onRevert?.()`.
  - `revert` en `useMetaUndo` reutiliza `restore(entry, throwaway, flip)` con una ref descartable como destino, y pone `topGroup.current = undefined`.
  - App: `onRevertMetaStep={metaUndo.revert}` (o vía `useStableCallback`).
  - Editor: mapa estable `bulkOnRevert` (claves de `BULK_FIELDS` y `custom.${key}`) con `() => onRevertMetaStep?.(fieldEdit(fieldFocus.current, key).group)`; `buildFieldSpecs` lo recibe y lo pone en `onRevert` de `bulkSpec` y `customSpec`; `MetadataForm` lo pasa a `Field`.
- [ ] **Step 4:** verde.
- [ ] **Step 5:** puertas y commit `Leave a mixed field as it was when its draft goes back to empty`.

## Task 3: El match automático no pisa lo escrito durante la lectura completa (A-5)

`selectTrack` espera `readFullTrack` en filas parciales (rekordbox, Traktor, Serato, VirtualDJ). La decisión de aplicar y la de mover el foco se toman antes de esperar.

**Files:**
- Modify: `renderer/src/components/Editor.tsx:1037-1082` (`selectTrack`), `:1107` (llamada del efecto)
- Test: `Editor.test.tsx`, junto a `leaves the focus in the search box when a confident match applies itself` (~l. 5481)

**Interfaces:** sin cambios de firma; `selectTrack(track, moveFocus = true, byHand = true)` se queda.

- [ ] **Step 1: Tests en rojo** (con `withDiscogs()`, `loadTracklist({ autoOpens: true })`, `autoMatch: true`, `metaPartial: true` y un `readFullTrack` que devuelve una promesa que el test resuelve a mano):
  - mientras la lectura espera, el test enfoca `field-comment` y escribe; al resolver con la pista completa, `onChange` no recibe `matched: true` y `field-comment` sigue con el foco.
  - la lectura vuelve con `handEdited: true` (otra vía ya la editó): no se aplica nada.
  - control: sin foco en ningún campo, al resolver sí se aplica y el foco va a `field-title`.
- [ ] **Step 2:** ver el rojo.
- [ ] **Step 3:** tras el `await` y la comprobación de `mounted`, si `!byHand` y (`current.handEdited` o el foco está en un `[data-testid^="field-"]`), salir. El foco a Título se decide en ese momento: `byHand ? moveFocus : !ownsKeystroke(document.activeElement)`.
- [ ] **Step 4:** verde.
- [ ] **Step 5:** puertas y commit `Recheck the editor after the full read before an automatic match applies`.

## Task 4: Huecos de ⌘Z y avisos repetidos (A-3, A-4, A-26 conmutador)

- Las estrellas de una pista no registran deshacer (A-3).
- Cada pausa en un campo propio con varias pistas lanza un aviso «Metadatos actualizados en N pistas · Deshacer», y cada clic de chip por pista también (A-4).
- El conmutador de etiquetas ajenas no registra ⌘Z (A-26, segunda mitad; la primera va en la Tarea 13).

**Files:**
- Modify: `renderer/src/components/Editor.tsx:2238-2240` (`onRate`), `:2278-2285` (`onToggleRemove`)
- Modify: `renderer/src/App.tsx:2313-2326` (nuevo callback junto a `deriveTracksUndoable`), `:5595`
- Test: `Editor.test.tsx`, `App.test.tsx`

**Interfaces:**
- Produces: en App, `onChangeTracksMeta(patches: { id: string; meta: Partial<TrackMetadata> }[], opts?: { group?: string }): void` que hace `recordMetaUndo(ids, opts)`, `markHandEdited(patches)` y `deriveTracks(patches)`, sin aviso. `deriveTracksUndoable` se queda para Rellenar, Buscar y reemplazar y `onDeriveTags`.

- [ ] **Step 1: Tests en rojo**
  - `Editor.test.tsx`: una pista, clic en `star-4` llama a `onRecordUndo(['a'])` antes que a `onChange` con `rating: '4'` (orden por `invocationCallOrder`).
  - `Editor.test.tsx`: pista con `foreignTags`, clic en `foreign-tag-remove` llama a `onRecordUndo(['a'])` antes que a `onChange` con `foreignRemoved`.
  - `App.test.tsx` (patrón de `addTwoTracks` y `settings({ customFields: [...] })`): dos pistas seleccionadas, escribir en el campo propio (`field-<key>`) con dos pausas: no aparece `app-notice-message`; tras salir del campo, ⌘Z devuelve los dos valores anteriores en un paso.
- [ ] **Step 2:** ver el rojo.
- [ ] **Step 3:** `onRate` de una pista llama a `onRecordUndo?.([item.id])` y luego `setField('rating', v)`. `onToggleRemove` llama a `onRecordUndo?.([item.id])` antes de `onChange`. App pasa el nuevo `onChangeTracksMeta` en `:5595`.
- [ ] **Step 4:** verde.
- [ ] **Step 5:** puertas y commit `Record every editor tag step for undo without a notice per pause`.

## Task 5: Escape e IME (A-2, B12, A-24, A-25)

- Escape en la lista de valores mezclados llega al `onEscape` de App y deselecciona todo (A-2, visto).
- B12: Escape dentro del editor nunca toca la selección; los campos siguen igual.
- Retorno sin `isComposing` en la búsqueda de Discogs y en «Añadir campo» (A-24).
- Los atajos globales y el Escape del maximizado no miran `isComposing` (A-25).

**Files:**
- Modify: `renderer/src/components/Field.tsx:163-167`
- Modify: `renderer/src/App.tsx:4849-4886` (`onEscape`)
- Modify: `renderer/src/hooks/useKeyboardShortcuts.ts:36-41`
- Modify: `renderer/src/components/Editor.tsx:597-604`
- Modify: `renderer/src/components/DiscogsPanel.tsx:670-674`, `renderer/src/components/FieldsEditor.tsx:543-545`, `:565-567`
- Test: `Field.test.tsx`, `hooks/useKeyboardShortcuts.test.tsx`, `App.test.tsx`, `DiscogsPanel.test.tsx`, `FieldsEditor.test.tsx`

- [ ] **Step 1: Tests en rojo**
  - `Field.test.tsx`: lista de valores abierta, `Escape` sobre la primera opción cierra la lista y un `keydown` escuchado en `window` no lo recibe.
  - `useKeyboardShortcuts.test.tsx`: `press({ key: 'Escape', isComposing: true })` no llama a `onEscape`; `press({ key: ' ', isComposing: true })` no lanza `play`.
  - `App.test.tsx`: una pista seleccionada, foco en `star-1` (fuera de un campo pero dentro del editor), Escape: la pista sigue seleccionada y el editor sigue montado. Control existente: Escape con el foco en la lista sigue deseleccionando.
  - `DiscogsPanel.test.tsx`: Enter con `isComposing: true` en `discogs-query` no busca.
  - `FieldsEditor.test.tsx`: Enter con `isComposing: true` en `custom-field-name` no añade el campo.
- [ ] **Step 2:** ver el rojo.
- [ ] **Step 3:**
  - Field: en Escape, `e.preventDefault(); e.stopPropagation()` antes de `setValuesOpen(false)`. Tab igual que hoy.
  - App `onEscape`: tras la comprobación de `maximized`, `if (columnOf(document.activeElement) === 'editor') return` (`columnOf` de `lib/keymap.ts`).
  - `useKeyboardShortcuts`: `if (e.isComposing) return` al principio de `onKey`. Editor `:598`: igual en el listener del maximizado.
  - Discogs y FieldsEditor: `if (e.nativeEvent.isComposing) return` antes de actuar con Enter.
- [ ] **Step 4:** verde.
- [ ] **Step 5:** puertas y commit `Keep the selection and IME composition safe from Escape and Enter in the editor`.

**Tests que pueden cambiar:** si algún test de `App.test.tsx` espera que Escape con el foco en un botón del editor deseleccione, cambia a propósito (B12); decirlo en el informe.

## Task 6: ⌘← y ⌘→ saltan de columna solo desde el borde del campo (B1)

En Mac ⌘← dentro de Título salta a la búsqueda de Discogs; en Windows Ctrl+← (saltar palabra) hace lo mismo. Respuesta: saltar solo si el cursor ya está en el borde, el mismo atajo en Mac y Windows.

**Files:**
- Modify: `renderer/src/lib/keymap.ts` (nueva función)
- Modify: `renderer/src/hooks/useKeyboardShortcuts.ts:65-80`
- Modify: `shared/shortcutDefaults.ts:84-89` (el comentario del precio deja de ser cierto; reescribirlo con la regla nueva)
- Test: `lib/keymap.test.ts`, `hooks/useKeyboardShortcuts.test.tsx`

**Interfaces:**
- Produces: `caretAtEdge(el: Element | null, side: 'start' | 'end'): boolean` en `lib/keymap.ts`. `true` para todo lo que no es `input` de texto ni `textarea`; en esos, `true` solo con la selección colapsada y en 0 (`start`) o en `value.length` (`end`).

- [ ] **Step 1: Tests en rojo**
  - `keymap.test.ts`: input «abc» con cursor en 0 → `start` true, `end` false; cursor en 3 → al revés; cursor en 1 → los dos false; «ab» seleccionado → los dos false; un `button` → true.
  - `useKeyboardShortcuts.test.tsx` (comando `focus-column-prev` añadido al `setup`): input enfocado con cursor en 1, `press({ key: 'ArrowLeft', metaKey: true, cancelable: true })` no ejecuta el comando y el evento no queda `defaultPrevented`; con cursor en 0 sí lo ejecuta.
- [ ] **Step 2:** ver el rojo.
- [ ] **Step 3:** en `useKeyboardShortcuts`, tras resolver `id` y antes de `preventDefault`: si `id` es `focus-column-prev` o `focus-column-next` y `!caretAtEdge(document.activeElement, prev ? 'start' : 'end')`, `return`.
- [ ] **Step 4:** verde.
- [ ] **Step 5:** puertas y commit `Jump columns with Cmd-arrow only from the edge of a field`.

## Task 7: Tab solo entre campos y Retorno sin cortes (A-13, B13, A-29)

- Retorno en Álbum lleva a la casilla Recopilatorio y ahí se corta (A-13).
- B13: Tab solo entre campos; «…» con ⌥↓ desde el campo; la ↺ y las llaves con `tabIndex -1`.
- Las llaves `{ }` usan `disabled` y pierden el tooltip con el motivo (A-29).

**Files:**
- Modify: `renderer/src/components/Field.tsx:39-46` (`focusFieldBeside`), `:204-235` (`onKeyDown`, y quitar `towardRestore` con su `useLayoutEffect`), `:296-325` (↺), `:351-359` (`onBlur`), `:393-406` (chevron de valores), `:456-470` (llaves)
- Modify: `renderer/src/components/FieldInsertMenu.tsx:186-210` (disparador)
- Modify: `renderer/src/lib/fieldSpecs.ts:138-141` (`FieldFormatAction.disabledReason`), `renderer/src/components/Editor.tsx:1176-1185`
- Modify: `i18n/locales/*.json` (clave nueva)
- Test: `Field.test.tsx`, `Editor.test.tsx`

**Interfaces:**
- Produces: `export function focusFieldBeside(from: HTMLElement, step: 1 | -1): void` desde `Field.tsx` (la usa la Tarea 10).
- Produces: `FieldInsertMenu` acepta `triggerRef: React.RefObject<HTMLButtonElement | null>` del padre en lugar de crear el suyo.
- Produces: `FieldFormatAction = { onApply: () => void; disabled: boolean; disabledReason?: string }`.
- Clave nueva `editor.applyTitleFormatUnchanged`: el texto del paréntesis de `notices.titleFormattedPartial_one` de cada catálogo, sin paréntesis y con mayúscula inicial (en inglés «Empty field or already formatted»; copiar el de cada idioma).

- [ ] **Step 1: Tests en rojo**
  - Retorno en `field-album` con una casilla `field-compilation` y un `field-year` detrás lleva el foco a `field-year`.
  - `field-insert-title`, `field-format-title`, `field-restore-<name>` y `field-values-<name>` tienen `tabindex="-1"`.
  - ⌥↓ (`altKey`, `ArrowDown`) en `field-title` con `insertSources` abre `field-insert-menu` con el foco en su primer `menuitem`; en un campo mezclado abre `field-values-<name>-listbox`.
  - Review Focus 3: ⌥↓ en un campo sin menú ni valores no queda `defaultPrevented`.
  - Llaves con `formatAction.disabled` y `disabledReason`: `aria-disabled="true"`, sin atributo `disabled`, el clic no llama a `onApply` y su descripción accesible o tooltip es el motivo.
- [ ] **Step 2:** ver el rojo.
- [ ] **Step 3:**
  - selector de `focusFieldBeside`: `input[data-testid^="field-"]:not([type="checkbox"]), textarea[data-testid^="field-"]`.
  - `tabIndex={-1}` en ↺ (siempre), llaves, chevron de valores y disparador «…».
  - `onKeyDown`: ⌥↓ sin otros modificadores ni composición, si `hasMenu` hace `insertTriggerRef.current?.click()` y si `listsValues` abre la lista; en los dos casos `preventDefault`.
  - Quitar `towardRestore`, `restoreRef` y su `useLayoutEffect` (ya no hay Tab hacia la ↺) y la parte del `onBlur` que los usa.
  - Llaves como `CoverActionButton`: `aria-disabled`, `onClick` vacío cuando está deshabilitado, tooltip con el motivo. Editor pasa `disabledReason: tr('editor.applyTitleFormatUnchanged')`.
- [ ] **Step 4:** verde.
- [ ] **Step 5:** puertas y commit `Keep Tab on the fields and open a field's menu with Option-Down`.

**Tests que cambian (avisar):** `takes a Tab stop on a field without a menu` (Field.test ~l. 417) se invierte: la ↺ de Año, Género o BPM deja de ser alcanzable con Tab. `carries the focus on past an arrow %s that the typed text took away` (~l. 435) se borra con el código que cubría.

## Task 8: No animar lo que abre el teclado (A-7, A-8, A-12)

Cubre los menús y popovers, el plegado de secciones, el maximizado, el acordeón de resultados, la sacudida del Convertir bloqueado y el rebote de la estrella.

**Files:**
- Create: `renderer/src/hooks/useKeyedChange.ts`
- Modify: `renderer/src/index.css:603` (regla nueva tras `.animate-pop-flat`)
- Modify: `renderer/src/components/SplitButton.tsx:38-89` (`useSplitMenu` devuelve `keyed`), `MetaMoreMenu.tsx:42-50`, `FormatDestinationMenu.tsx` (prop `bare`), `ExportButton.tsx:381`, `:583` (pasa `bare`), `FieldInsertMenu.tsx:225`, `Field.tsx:408-416`, `PlaylistsField.tsx:85-94`
- Modify: `renderer/src/components/SectionBody.tsx:46`, `SectionHeader.tsx:184-187`
- Modify: `renderer/src/hooks/useMaximizeMotion.ts:28-41`
- Modify: `renderer/src/components/DiscogsPanel.tsx:1051-1095` (`CollapsibleTracks`)
- Modify: `renderer/src/components/ExportButton.tsx:411`, `:427-430`; `StarRating.tsx:70-75`
- Test: `hooks/useKeyedChange.test.tsx`, `MetaMoreMenu` (en `Editor.test.tsx` o test propio), `FieldInsertMenu.test.tsx`, `Field.test.tsx`, `PlaylistsField.test.tsx`, `ExportButton.test.tsx`, `SectionBody.test.tsx`, `hooks/useMaximizeMotion.test.tsx` (nuevo), `DiscogsPanel.test.tsx`, `StarRating.test.tsx`, `index.css.test.ts`

**Interfaces:**
- Produces: `useKeyedChange<T>(value: T): boolean`: `true` si el último cambio de `value` llegó justo tras una tecla (`lastInputWasKeyboard()` leído en el render del cambio, con el patrón de ajuste de estado en render). Valor inicial `false`.
- Produces: `useSplitMenu()` añade `keyed: boolean` (de `useKeyedChange(open)`).
- Produces: `data-bare` en cada superficie (menú, lista, popover, `section-body`, `discogs-tracks-collapse`) y `data-shaking` en la envoltura del Convertir.

- [ ] **Step 1: Tests en rojo** (abrir «con teclado» = `fireEvent.keyDown(window, { key: 'Enter' })` antes del gesto; «con ratón» = `fireEvent.pointerDown(window)` antes; mismo patrón que `ModalShell.test.tsx:116-131`):
  - `useKeyedChange`: tras keydown y cambio devuelve `true`; tras pointerdown y cambio, `false`; sin cambio no varía aunque haya teclas después.
  - menú «…» de Metadatos, menú de formato del Convertir, menú «…» del campo, lista de valores y popover de playlists: `data-bare="true"` abiertos con teclado y `"false"` con ratón.
  - `section-body`: plegar con teclado desmonta el contenido al momento (como con movimiento reducido) y lleva `data-bare="true"`.
  - `useMaximizeMotion`: con `HTMLElement.prototype.animate` simulado (patrón de `ExportButton.test.tsx:620`) y un elemento que `sectionRect` encuentre, maximizar tras una tecla no llama a `animate` y `leaving` queda `null` al cerrar; tras un pointerdown, sí anima.
  - `discogs-tracks-collapse`: desplegar un resultado con teclado deja `data-bare="true"`.
  - Convertir bloqueado: `fireEvent.click(btn, { detail: 0 })` no pone `data-shaking="true"` pero sí llama a `onBlockedPress`; con `detail: 1` sí.
  - Estrella: `fireEvent.click(star3, { detail: 0 })` pone la valoración y deja `data-punched="false"`.
  - `index.css.test.ts`: existe la regla `.animate-pop-flat[data-bare='true']` con `animation: none`.
- [ ] **Step 2:** ver el rojo.
- [ ] **Step 3:**
  - CSS: `.animate-pop-flat[data-bare='true'] { animation: none; }` (su especificidad gana también al bloque de movimiento reducido de `:1098`).
  - Menús en padres que no se desmontan (`MetaMoreMenu`, Convertir, «…» del campo, lista de valores): `data-bare={keyed}` con `useKeyedChange(open)` o el `keyed` de `useSplitMenu`. El popover de playlists se monta al abrir: `const [keyed] = useState(lastInputWasKeyboard)`, como `ModalShell`.
  - `SectionBody`: `const keyed = useKeyedChange(open)`; `reduce = prefersReducedMotion() || keyed`; `data-bare={keyed}`. `SectionHeader`: el chevron sin `transition-transform` cuando `useKeyedChange(open)`.
  - `useMaximizeMotion`: tratar `lastInputWasKeyboard()` como `prefersReducedMotion()` en el ajuste de `leaving` y en el `useLayoutEffect`.
  - `CollapsibleTracks`: con `useKeyedChange(open)`, `transition-none` en las dos capas y `data-bare`.
  - Convertir: `(e) => { if (e.detail !== 0) setShaking(true); onBlockedPress?.() }` y `data-shaking={shaking}`. Estrella: `setPunched(cleared || e.detail === 0 ? 0 : n)`.
- [ ] **Step 4:** verde.
- [ ] **Step 5:** puertas y commit `Open, fold and press editor controls without motion from the keyboard`.

## Task 9: La sección maximizada es un diálogo (A-6)

Hoy la capa es un `div` en un portal: el foco se queda en BODY y Tab sale a los controles tapados.

**Files:**
- Modify: `renderer/src/components/Editor.tsx:593-607` (listener de Escape), `:2136` (columna del editor), `:2596-2607` (capa)
- Modify: `renderer/src/components/SectionHeader.tsx:160-200` (id del título cuando está maximizada), `:233-246` (`data-maximize-for`)
- Modify: `renderer/src/components/useFocusTrap.ts:11-12`, `:50-63` (exportar la constante y el envoltorio de Tab)
- Test: `Editor.test.tsx` o `CuesSection.maximized.test.tsx` (el que ya maximice una sección), `SectionHeader.test.tsx`

**Interfaces:**
- Produces: `export const MAXIMIZED_TITLE_ID = 'maximized-section-title'` en `SectionHeader.tsx`; el `span` `section-title` lleva ese `id` cuando `isMaximized`.
- Produces: `data-maximize-for={sectionId}` en `section-maximize`.
- Produces: `export const FOCUSABLE` y `export function wrapTab(node: HTMLElement, e: KeyboardEvent | React.KeyboardEvent): void` en `useFocusTrap.ts`; `useFocusTrap` los usa (sin cambio de comportamiento).

- [ ] **Step 1: Tests en rojo**
  - Maximizar (clic en `section-maximize` de Recorte o Cues): `section-maximized-overlay` tiene rol `dialog`, `aria-modal="true"` y nombre accesible igual al título de la sección.
  - El foco pasa al primer control de la capa al abrir.
  - Tab desde el último control vuelve al primero; Shift+Tab desde el primero va al último.
  - La columna del editor (`[data-shortcut-scope="editor"]` del Editor) está `inert` mientras la capa está abierta.
  - `activeScope(document.activeElement)` incluye `'editor'` con el foco dentro de la capa.
  - Escape con el foco dentro de la capa la cierra, y el foco vuelve a `[data-maximize-for="<id>"]`.
  - Escape con Ajustes abierto encima sigue cerrando solo Ajustes (el test existente `closes only Settings when Escape is pressed…`, App.test ~l. 7817, tiene que seguir en verde).
  - Review Focus 5: cerrar cuando ya no existe `[data-maximize-for]` no lanza error.
- [ ] **Step 2:** ver el rojo.
- [ ] **Step 3:**
  - Capa: `role="dialog"`, `aria-modal="true"`, `aria-labelledby={MAXIMIZED_TITLE_ID}`, `data-shortcut-scope="editor"`, `onKeyDown` con `wrapTab`.
  - El listener de Escape del Editor ignora la propia capa: `'[aria-modal="true"]:not([data-testid="section-maximized-overlay"])'` en las dos comprobaciones.
  - Efecto sobre `maximized`: al abrir, foco al primer `FOCUSABLE` de la capa; al cerrar, recordar el id y, cuando `maximized` y `maximizeMotion.leaving` son `null`, enfocar `[data-maximize-for="<id>"]` si existe.
  - `inert={maximized !== null || undefined}` en la columna del editor.
  - Comprobar que `MusicReview.tsx:1189` (otra consulta de `[aria-modal="true"]`) no puede coincidir con una sección maximizada; anotarlo en el informe.
- [ ] **Step 4:** verde.
- [ ] **Step 5:** puertas y commit `Make the maximized section a dialog that holds and returns the focus`.

## Task 10: Género y Agrupación se pueden escribir con varias pistas (B3)

Con varias pistas, Género y Agrupación solo tienen chips y «Por pista». Respuesta: la misma caja de texto encima de los chips; confirmar añade la etiqueta a todas.

**Files:**
- Modify: `renderer/src/lib/bulkEdit.ts` (función nueva junto a `toggleTagListAll`, ~l. 96)
- Modify: `renderer/src/components/TagListBulkField.tsx:93-130`
- Test: `lib/bulkEdit.test.ts`, `TagListBulkField.test.tsx`

**Interfaces:**
- Consumes: `focusFieldBeside` (Tarea 7).
- Produces: `addTagListAll(tracks: TrackItem[], list: TagList, typed: string): { id: string; meta: Partial<TrackMetadata> }[]`: separa `typed` con `splitCsv(typed, list.whole, list.separator)` y añade a cada pista las etiquetas que no lleve (`csvHas` / `toggleCsv`); solo devuelve las pistas que cambian.

- [ ] **Step 1: Tests en rojo**
  - `bulkEdit.test.ts`: pistas con «House» y «» y `typed = 'Techno'` → «House, Techno» y «Techno»; una pista que ya tiene «techno» no sale en los parches; `typed = 'Folk, World, & Country'` con `GENRE_TAGS` añade una sola etiqueta; `typed = '  '` → `[]`.
  - `TagListBulkField.test.tsx`: existe `field-genre` (input) encima de los chips; escribir «Techno» y Retorno llama una vez a `onChangeTracks` con los parches de `addTagListAll`, vacía la caja y mueve el foco al siguiente `field-*`; salir con texto también añade; las pausas al escribir no llaman a `onChangeTracks`; Escape no añade.
- [ ] **Step 2:** ver el rojo.
- [ ] **Step 3:** input con `data-testid={`field-${list.key}`}`, `aria-labelledby` del label existente, las mismas clases de caja que `Field` (`boxClass` sin botones), `dir="auto"`. Estado local del borrador; Retorno (sin modificadores ni composición) añade y llama a `focusFieldBeside(e.currentTarget, 1)`; `onBlur` añade si hay texto. Sin clave i18n nueva (no lleva placeholder, igual que la caja de una pista sin valor).
- [ ] **Step 4:** verde.
- [ ] **Step 5:** puertas y commit `Type a genre or grouping for a whole selection, added to every track`.

## Task 11: Estrellas mezcladas y rebote más corto (B4 + B10)

Con valoraciones distintas las 5 estrellas se ven vacías y una flecha escribe al momento en todas. El rebote dura 320 ms.

**Files:**
- Modify: `renderer/src/components/StarRating.tsx` (prop `mixed`)
- Modify: `renderer/src/components/MetadataForm.tsx:187-195`
- Modify: `renderer/src/index.css:1195-1218` (`star-punch` y su comentario, que dice que valorar es raro y ya no es cierto)
- Test: `StarRating.test.tsx`, `MetadataForm.test.tsx` o `Editor.test.tsx` (`renderMulti`), `index.css.test.ts`

**Interfaces:**
- Produces: `StarRating({ value, onChange, labelledBy, mixed?: boolean })`. Con `mixed`, `value` es la valoración más alta de la selección.

- [ ] **Step 1: Tests en rojo**
  - `StarRating`: con `mixed`, el grupo tiene descripción accesible «Multiple values» (`editor.multipleValues`) y `data-mixed="true"`; `ArrowRight` mueve el foco a la siguiente estrella sin llamar a `onChange`; Espacio o clic sobre la estrella enfocada llama a `onChange` con ese número; clic en la estrella igual a `value` llama a `onChange(String(n))`, no a `''`.
  - `StarRating` sin `mixed`: los tests de flechas existentes siguen igual.
  - multi: pistas con 3 y 0 estrellas → `star-3` con `aria-checked="true"` y grupo `data-mixed="true"`; con 2 y 2, sin `data-mixed`.
  - `index.css.test.ts`: la duración de `.star-punch` es como mucho 240 ms.
- [ ] **Step 2:** ver el rojo.
- [ ] **Step 3:** en `StarRating`, con `mixed` las estrellas llenas se pintan atenuadas (opacidad de las rellenas, sin cambiar tamaño), `aria-describedby` a un `sr-only` con `editor.multipleValues`, `step` solo mueve el foco, y `cleared = !mixed && n === stars`. `MetadataForm` calcula `mixed = commonValue(...) === undefined` y el valor más alto con `Math.max` sobre `Number(rating) || 0`. CSS: `star-punch 0.2s`, mismo `cubic-bezier`; reescribir el comentario de rareza.
- [ ] **Step 4:** verde.
- [ ] **Step 5:** puertas y commit `Show mixed ratings dimmed and keep arrows from writing them`.

## Task 12: La carátula con varias pistas (B5, B15, A-30)

- B5: en multi, Quitar siempre (sin confirmar, ⌘Z); Copiar y Exportar solo si todas comparten carátula.
- B15: ⌘C y ⌘V con el puntero encima siguen, salvo que haya texto seleccionado.
- A-30: recorrer carátulas con ‹ › en multi deja un paso de deshacer por pulsación.

**Files:**
- Modify: `renderer/src/components/CoverPicker.tsx:76-88` (props), `:215-218` (`onCoverCopy`), `:232-250` (atajos), `:262-314` (barra), `:370-383` (`pickCoverImage`), `:385-391` (`onCoverExport`)
- Modify: `renderer/src/hooks/useMetadataClipboard.ts:34`, `:103-106`, `:118`
- Modify: `renderer/src/components/MetadataForm.tsx`, `Editor.tsx:220` (props), `App.tsx:3218`, `:5593`
- Test: `CoverPicker.test.tsx` (`describe('CoverPicker multi-select')` ~l. 566 y `copy/paste` ~l. 63), `hooks/useMetadataClipboard.test.tsx`

**Interfaces:**
- Produces: `onApplyCoverAll(coverUrl: string, coverPath?: string, opts?: { group?: string }): void`; reenvía `opts` a `recordMetaUndo(selectedIds, { cover: true, ...opts })`.
- Produces: `onRemoveCoverAll(): void` en `useMetadataClipboard`: `recordMetaUndo(selectedIds, { cover: true })` y `patchTracks(selectedIds, { coverUrl: undefined, coverPath: undefined, coverRemoved: true })`. Prop del mismo nombre en `CoverPicker`, `MetadataForm` y `Editor`.

- [ ] **Step 1: Tests en rojo**
  - multi con carátula común: `cover-copy`, `cover-export` y `cover-remove` visibles; clic en `cover-remove` llama a `onRemoveCoverAll` sin diálogo.
  - multi con carátulas distintas: `cover-remove` visible, `cover-copy` y `cover-export` no.
  - multi sin ninguna carátula: sin `cover-remove` (Resolución B5).
  - multi con imágenes de un lanzamiento: dos clics en `cover-next` llaman a `onApplyCoverAll` con el mismo `{ group }` las dos veces.
  - `useMetadataClipboard`: `onApplyCoverAll(url, path, { group: 'g' })` pasa el grupo a `recordMetaUndo`; `onRemoveCoverAll` registra con `cover: true` y marca `coverRemoved`.
  - ⌘C con el puntero sobre `cover-dropzone` y un rango de texto seleccionado en el documento (`document.createRange` + `getSelection().addRange`) no llama a `copyCoverImage` ni hace `preventDefault`; sin selección sí copia.
- [ ] **Step 2:** ver el rojo.
- [ ] **Step 3:** `ownCover` pasa a `Boolean(displayCover)` para Copiar y Exportar (en multi `displayCover` ya es la carátula común); Quitar sale con `isMulti ? carried.length > 0 : Boolean(displayCover)` y en multi llama a `onRemoveCoverAll`. `onCoverCopy` deja de salir en multi. En los atajos, `if (!window.getSelection()?.isCollapsed) return` tras la comprobación de hover o foco. `pickCoverImage` en multi pasa `{ group: `cover-step-${item.id}-${stepSession}` }`.
- [ ] **Step 4:** verde.
- [ ] **Step 5:** puertas y commit `Give a multi-track cover the same actions as a single one`.

## Task 13: Una sola forma de volver al valor anterior (B6 + A-26 limpieza)

Tras una limpieza el campo muestra la línea «motivos · Deshacer»; tras un lanzamiento, la ↺. Respuesta: solo la ↺, con los motivos en su tooltip; se quita la línea. El «Deshacer» de la limpieza tampoco registraba ⌘Z.

**Files:**
- Modify: `renderer/src/lib/fieldSpecs.ts:113`, `:128-136`, `:206`, `:280`, `:440` (quitar `FieldCleanedNote` y `cleanedNotes`; `FieldRestore.reasons?`)
- Modify: `renderer/src/components/Editor.tsx:1532-1551` (quitar `cleanedNotes`), `:1580-1601` (`restoreNotes` incluye las limpiezas), `:1665`, `:1698`
- Modify: `renderer/src/components/Field.tsx:13`, `:81`, `:115`, `:296-325`, `:485-509` (quitar la línea y `CleanSpark` de Field)
- Modify: `renderer/src/components/MetadataForm.tsx:100`
- Modify: `i18n/locales/*.json`: borrar `editor.cleaned.label` y `editor.cleaned.undo` si ya nada los usa (comprobar con grep); las de motivos (`editor.cleaned.<reason>`) se quedan.
- Test: `Field.test.tsx`, `Editor.test.tsx`, `App.test.tsx` (~l. 17700-17810)

**Interfaces:**
- Produces: `FieldRestore = { value: string; onRestore: () => void; reasons?: string }`.

- [ ] **Step 1: Tests en rojo**
  - `Field.test.tsx`: con `restore.reasons`, la ↺ tiene como descripción accesible los motivos y no existe `field-cleaned-<name>`.
  - `Editor.test.tsx`: pista con `cleaned.title` deshacible → `field-restore-title`; clic llama a `onRecordUndo(['a'])` antes que a `onChange` con el parche de `undoCleanup`.
  - `Editor.test.tsx`: con lanzamiento y limpieza en `title`, la ↺ restaura el valor de antes del lanzamiento (Resolución B6).
- [ ] **Step 2:** ver el rojo.
- [ ] **Step 3:** `restoreNotes` añade, para cada campo de `activeCleanups` con parche y `record.before !== record.to` sin ↺ de lanzamiento, `{ value: record.before, reasons, onRestore }`, donde `onRestore` llama a `onRecordUndo?.([item.id])` y luego a `onChange(patch)`; mantener la identidad estable con `restoresKept` como hoy. En `Field`, la ↺ pasa `hint={restore.reasons}` al `Tooltip` y un `sr-only` con `id` en `aria-describedby`.
- [ ] **Step 4:** verde.
- [ ] **Step 5:** puertas y commit `Undo a cleanup with the field's restore arrow instead of a line of text`.

**Tests que cambian (avisar):** `lets the spark speak for «Cleaned» and keeps the reason and its undo` (Field.test ~l. 347) se reescribe para la ↺. Los tests de App.test.tsx que usan `field-cleaned-title` y `field-cleaned-undo-title` (~l. 17704-17808) pasan a `field-restore-title`; la app deja de mostrar la línea de motivos bajo el campo.

## Task 14: Cabeceras de sección (B7, B14, A-20)

- B7: «Solo con una pista» sale tres veces seguidas como texto. Respuesta: solo la cabecera atenuada, con tooltip y aria.
- B14: la ayuda de una sección solo se ve al pasar el ratón. Respuesta: `aria-describedby` del botón hacia la ayuda.
- A-20: el título cambia de color sin transición.

**Files:**
- Modify: `renderer/src/components/SectionHeader.tsx:8-50` (prop nueva), `:156-200` (botón), `:217-229` (ayuda con `id`)
- Modify: `renderer/src/components/Editor.tsx:1189-1210` (`singleTrackOnly`)
- Test: `SectionHeader.test.tsx`, `Editor.test.tsx`

**Interfaces:**
- Produces: prop `disabledReason?: string` en `SectionHeader`. Con ella el botón usa `aria-disabled="true"` en vez de `disabled`, sigue enfocable, el clic no llama a `onToggle`, el tooltip muestra el motivo y la descripción accesible lo incluye.

- [ ] **Step 1: Tests en rojo**
  - `SectionHeader`: con `help="Explains the section"`, el botón tiene esa descripción accesible (junto al `status` si lo hay).
  - `SectionHeader`: con `disabledReason`, el botón tiene `aria-disabled="true"`, descripción accesible igual al motivo y el clic no llama a `onToggle`.
  - `Editor` multi: la cabecera de Calidad (`quality-single-only`) tiene descripción «Only with one track» y no hay resumen visible (sin `summaryTestId` ni texto fuera del `sr-only`).
- [ ] **Step 2:** ver el rojo.
- [ ] **Step 3:** `aria-describedby` junta `statusId`, `helpId` y `reasonId` presentes. `singleTrackOnly` deja de pasar `summary` y `summaryMuted` y pasa `disabledReason={tr('editor.singleTrackOnly')}`. Atenuado también con `aria-disabled:opacity-40`. `transition-colors` en el botón del título.
- [ ] **Step 4:** verde.
- [ ] **Step 5:** puertas y commit `Say why a section is off and what it is for without extra text`.

**Tests que pueden cambiar:** cualquier test de Editor que lea el texto visible «Only with one track» en las cabeceras pasa a leer la descripción accesible; avisar.

## Task 15: Nada cambia de tamaño al cargar (A-9, A-10, B9, A-22)

- A-9: la fila «W × H px» llega tras cargar y empuja las estrellas 23 px.
- A-10: el lightbox pasa de 376 a 650 px en plena entrada, y `dims` no se borra al cambiar de imagen.
- B9: reservar siempre la línea de sugerencia de BPM y Tono.
- A-22: la carátula sin fondo mientras carga.

**Files:**
- Modify: `renderer/src/components/CoverPicker.tsx:443-461` (fondo de la `img`), `:594-614` (fila de resolución)
- Modify: `renderer/src/components/CoverLightbox.tsx:29-30`, `:57-74`
- Modify: `renderer/src/components/Field.tsx:525-562` (hueco de sugerencia)
- Test: `CoverPicker.test.tsx` (`resolution readout` ~l. 253), `CoverLightbox.test.tsx`, `Field.test.tsx` (`suggestion loading chip` ~l. 163)

- [ ] **Step 1: Tests en rojo**
  - `CoverPicker`: con carátula y `coverDims = null`, `cover-resolution` ya existe y no tiene `cover-quality-dot`; con medidas, muestra punto y tamaño.
  - `CoverLightbox`: tras `load` con 650×650 se ve «650 × 650 px»; al pasar a otro `src`, `cover-lightbox-resolution` sigue en el documento y vacío hasta el nuevo `load`.
  - `Field`: `audioDerived` sin `suggesting` ni `suggestions` pinta `suggestion-slot-<name>`; con `suggesting`, el esqueleto; con sugerencias, los chips; nunca dos a la vez.
- [ ] **Step 2:** ver el rojo.
- [ ] **Step 3:** la fila de resolución se pinta con `displayCover` y altura reservada (la de una línea `text-label`); punto y texto solo con medidas. En el lightbox, la `img` en caja fija `size-[min(82vh,90vw)] object-contain`, `dims` a `null` cuando cambia `src` (ajuste en render con el `src` visto) y la línea inferior siempre presente con la altura de una línea. En `Field`, un `span` `aria-hidden` con la misma caja que el esqueleto (`mt-1.5 h-[18px]`) como hueco. `bg-[var(--color-field)]` en la `img` de la carátula.
- [ ] **Step 4:** verde. Captura en la app de la carátula nueva pegada (comparar con `editor-shots/cover-normal-D3-*.png`) y del lightbox (`cover-normal-D4-lightbox.png`).
- [ ] **Step 5:** puertas y commit `Reserve the space of cover sizes and audio suggestions before they load`.

**Tests que pueden cambiar:** si un test de `CoverPicker` espera que `cover-resolution` no exista antes de las medidas, cambia; avisar.

## Task 16: Pulido menor (A-11, A-14, A-15 a A-19, A-21, A-23, A-28, B11)

Estilos fijos sin lógica (sin test unitario por la norma de clases; se comprueban con captura en la app, antes y después) y tres cambios con lógica que sí llevan test.

**Files y cambios:**
- `components/Field.tsx:336-368` (A-14): `spellCheck={false}` si hay `width` o el campo es `catalogNumber` o `isrc`. (A-19) sin `hover:bg` con `readOnly` y sin `hover:border` en ningún caso.
- `components/FieldInsertMenu.tsx:207` (A-15): el disparador usa `press rounded p-1 hover:bg-[var(--color-hover)] hover:text-fg`, como ↺ y `{}`. `:261`, `:277` (A-28): `role="separator"` en los dos divisores.
- `components/MetaMoreMenu.tsx:51` (A-28): `role="separator"` en el `hr`.
- `components/PlaylistsField.tsx:179` (A-16): `compact:h-[30px] px-2.5 transition-colors hover:bg-[var(--color-hover)]/50`.
- `components/EditorBulkPanels.tsx:27-31`, `:58-62` (A-17): las clases de contenedor y título de `SectionHeader` (`mt-6 … pt-6 compact:mt-3 compact:pt-3`, título `text-section font-semibold text-fg-muted`).
- `components/CoverPicker.tsx:441` (A-18): `rounded-xl` en `cover-zoom`. `:56-58`, `:278` (A-11): `compact:@[26rem]:p-1` en `CoverActionButton`, `compact:@[26rem]:px-1 compact:@[26rem]:gap-0` en la barra, y en estrecho iconos `h-3.5 w-3.5` o `px-0.5` hasta que Quitar quepa.
- `index.css:908`, `:1132` (A-21): `.press:active:not(:disabled):not([aria-disabled='true'])`.
- `components/DiscogsPanel.tsx:1083`, `:1090` (A-23): `duration-[var(--duration-panel)]` en las dos capas de `CollapsibleTracks` (la Tarea 8 ya tocó su transición).
- `components/DiscogsPanel.tsx:417` (B11): quitar `press` de `discogs-result`; se queda el cambio de fondo.

- [ ] **Step 1: Tests en rojo**
  - `Field.test.tsx`: un campo con `width="short"` y otro `catalogNumber` sin ancho tienen `spellcheck="false"`; `title` no lleva el atributo.
  - `FieldInsertMenu.test.tsx`: con restauración, fuentes y transformaciones, el menú tiene dos `separator`. Con `MetaMoreMenu` y un `separatorBefore`, un `separator`.
  - `index.css.test.ts`: la regla `.press:active` excluye `[aria-disabled='true']`.
- [ ] **Step 2:** ver el rojo.
- [ ] **Step 3:** aplicar los cambios de la lista.
- [ ] **Step 4:** verde. Capturas en la app (normal y compacto, ancho estrecho) de la barra de la carátula (comparar con `editor-shots/cover-compact-D5-*.png`), del «…» de un campo, de Playlists, de los paneles en bloque con varias pistas y de un resultado de Discogs pulsado.
- [ ] **Step 5:** puertas y commit `Polish editor controls so they match their neighbours`.
