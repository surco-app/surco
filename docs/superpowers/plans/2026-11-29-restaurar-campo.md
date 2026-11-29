# Restaurar un campo tras aplicar un lanzamiento

Spec: boceto aprobado por Vicent el 29/11 (https://claude.ai/artifact/Fk837UwMKLHqYPhCNFe5pg, versión 5). Origen: djotas aplica un lanzamiento de Bandcamp cuyo título es el corte «Demo» y quiere recuperar solo su título. La línea «~~antes~~ · Restaurar» bajo cada campo se quitó el 22/11 (8c19daf96) por simplicidad; «Más › Restaurar las etiquetas de antes» devuelve todos los campos a la vez y no le sirve.

## Global Constraints

- Trabajo en el worktree `/Users/vicent/code/surco-restaurar-campo`, rama `restaurar-campo`. Nunca en main.
- TDD: test rojo primero, visto fallar por la razón correcta, luego verde.
- Tests con `data-testid`, nunca con clases CSS. Los tests explican POR QUÉ importa el comportamiento (en el nombre o un comentario corto del porqué).
- Comentarios en el código solo para explicar por qué (norma del proyecto, CLAUDE.md de surco); ninguno que repita lo que hace el código.
- Commits: título descriptivo en inglés en una línea, sin cuerpo, sin prefijos feat:/fix:. Una funcionalidad por commit. Autor ya configurado en el repo (no tocar git config).
- No invertir ni borrar aserciones de tests existentes. Si hiciera falta, PARAR y reportarlo (DONE_WITH_CONCERNS) explicando qué deja de hacer la app.
- Ejecutar vitest desde `apps/desktop`: `cd apps/desktop && node ../../node_modules/vitest/vitest.mjs run <ruta>` (el worktree tiene su propio node_modules). Nunca desde la raíz.
- Typecheck con los tres proyectos desde `apps/desktop`: `npx tsc -p tsconfig.web.json --noEmit`, `npx tsc -p tsconfig.node.json --noEmit`, `npx tsc -p tsconfig.scenarios.json --noEmit`. Lint: `npm run lint -w apps/desktop` desde la raíz del worktree (todo src, no por fichero).
- Textos nuevos en los 8 idiomas: ca, de, en, es, fr, it, ja, pt-BR. Tuteo. Sin guion largo ni dos puntos de explicación.

## Comportamiento acordado

1. Con UNA pista en el editor y un lanzamiento aplicado (`item.appliedRelease = { before, wrote }`), un campo es **restaurable** si: `before[key]` no está vacío, `before[key] !== wrote[key]` y el valor actual `item.meta[key] === wrote[key]`. Es decir, el lanzamiento **sustituyó** un valor que había y nadie lo ha tocado después. Un campo que el lanzamiento rellenó desde vacío NO lleva flecha (evita una flecha en cada campo rellenado). Los sellos `discogsReleaseId` y `discogsUrl` nunca llevan flecha.
   - Esto difiere a propósito de `restorableRelease` (Editor.tsx ~1503), que también devuelve campos rellenados desde vacío porque promete «las etiquetas de antes» enteras. No cambiar `restorableRelease` ni sus tests.
2. Cada campo restaurable muestra, dentro del input, un botón con el icono `Undo2` de lucide-react (el mismo que usa «Restaurar las etiquetas de antes» en Más).
   - `data-testid="field-restore-<name>"`.
   - Siempre visible (no solo al pasar el ratón), en `text-fg-faint`, con hover `text-fg` y `bg-[var(--color-hover)]`, como los demás botones del campo.
   - `aria-label` y `Tooltip` (componente `./Tooltip` ya usado en Field.tsx) con el texto `t('editor.restoreField')` + ` · ` + valor anterior. Ej. «Restaurar · Supercool (Original Mix)».
   - Al pulsar: `onRecordUndo?.([item.id])` una vez y luego `setField(key, before)`. Un solo paso de Deshacer. Sin aviso.
3. Si el campo tiene menú «…» (`FieldInsertMenu`, solo en `INSERT_TARGET_FIELDS` con una pista), el menú muestra arriba del todo una fila «Restaurar» con el valor anterior a la derecha (mismo marcado que las filas de transformación), `data-testid="field-insert-option-restore"`, seguida de un separador si hay más filas. Pulsarla hace exactamente lo mismo que la flecha (mismo callback, con su paso de Deshacer) y cierra el menú.
   - `hasMenu` en Field.tsx debe contar también la presencia de restauración (un campo restaurable vacío porque el lanzamiento lo vació tiene que ofrecer el menú igual).
4. Huecos dentro del input, de derecha a izquierda: «…» o la flecha de valores mezclados (nunca coinciden: el menú solo existe con una pista, la flecha de valores solo con varias), luego las llaves del formato, luego la flecha de restaurar. Los botones existentes no cambian de sitio cuando aparece la flecha de restaurar.
   - Posiciones: primer hueco `right-1.5` (la flecha de valores mezclados se queda en su `right-1` actual), segundo `right-7`, tercero `right-12.5` (50px).
   - El padding derecho del input crece con el número de botones presentes: 1 → `pr-8`, 2 → `pr-14`, 3 → `pr-20`. El ancho del campo no cambia nunca.
   - Hoy, con varias pistas y un título con valores mezclados, la flecha de valores (`right-1`) y las llaves (`right-1.5` porque `hasMenu` es falso) probablemente se pisan y el padding solo reserva `pr-8`. Con la regla de huecos de arriba, las llaves pasan a `right-7` cuando está la flecha de valores, y el padding a `pr-14`. Incluir este arreglo en el mismo cambio de huecos.
5. Con varias pistas no hay flecha de restaurar ni fila de restaurar.
6. La flecha y la fila desaparecen en cuanto el campo deja de ser restaurable (tras restaurar, o si el usuario lo edita).

## Task 1: Flecha y fila de restaurar por campo

**Files:**
- `apps/desktop/src/renderer/src/lib/fieldSpecs.ts`: nuevo `export interface FieldRestore { value: string; onRestore: () => void }`; `FieldSpec.restore?: FieldRestore`; `BuildFieldSpecsParams.restoreNotes?: Partial<Record<string, FieldRestore>>`; en `buildFieldSpecs` asignar `restore: restoreNotes?.[def.key]` junto a `cleaned`. (Es la forma que tenía `FieldPreviousNote` antes de 8c19daf96; `git show 8c19daf96` enseña cómo estaba cableado.)
- `apps/desktop/src/renderer/src/components/Editor.tsx`: un `useMemo` `restoreNotes` junto a `restorableRelease` (~línea 1503) con la regla del punto 1; pasarlo a `buildFieldSpecs` en los dos sitios donde se pasan `cleanedNotes`/parámetros (objeto y lista de dependencias).
- `apps/desktop/src/renderer/src/components/MetadataForm.tsx`: pasar `restore={f.restore}` a `<Field>`.
- `apps/desktop/src/renderer/src/components/Field.tsx`: prop `restore?: FieldRestore`; botón del punto 2; huecos y padding del punto 4; `hasMenu` del punto 3; pasar `restore` a `FieldInsertMenu`.
- `apps/desktop/src/renderer/src/components/FieldInsertMenu.tsx`: prop `restore?: FieldRestore`; fila del punto 3; el `return null` temprano tiene que tener en cuenta `restore`.
- Locales (`apps/desktop/src/renderer/src/i18n/locales/*.json`), clave `editor.restoreField`, junto a `editor.restoreRelease`. Valores (los que tenía `editor.previous.restore` antes de 8c19daf96): ca «Restaurar», de «Wiederherstellen», en «Restore», es «Restaurar», fr «Restaurer», it «Ripristina», ja «元に戻す», pt-BR «Restaurar».
- Tests: `Field.test.tsx`, `FieldInsertMenu` (si tiene test propio; si no, en Field.test.tsx) y `Editor.test.tsx` (nuevo `describe` junto a 'Restoring the tags a release replaced', ~línea 696, reutilizando `renderEditor` y el patrón de `applied`).

**Tests mínimos (rojos primero):**
- Editor: con `before: { title: 'My Title', album: '' }`, `wrote: { title: 'Release Title', album: 'Release Album' }` y meta igual a `wrote`: existe `field-restore-title`; NO existe `field-restore-album` (rellenado desde vacío).
- Editor: pulsar `field-restore-title` llama a `onRecordUndo` una vez con `['a']` y `onChange` una vez con `meta.title === 'My Title'` y `meta.album === 'Release Album'` (solo ese campo).
- Editor: título editado por el usuario (`meta.title = 'My Own Edit'`) → sin `field-restore-title`.
- Editor: sin `appliedRelease` → sin flecha. Con varias pistas seleccionadas → sin flecha (usar el patrón multi que ya exista en Editor.test.tsx).
- Editor: `discogsReleaseId` sustituido (before no vacío) nunca lleva flecha aunque sea visible.
- Editor o Field: el menú «…» del título lista `field-insert-option-restore` como PRIMER menuitem, y pulsarlo hace lo mismo que la flecha (onRecordUndo una vez, title restaurado).
- Field: el `aria-label` de la flecha contiene el valor anterior (para que el DJ sepa qué devuelve antes de pulsar).
- Field: sin `restore`, no hay `field-restore-*`.

**Verificación al acabar:** suite entera de `apps/desktop` en verde y código de salida 0 (`cd apps/desktop && node ../../node_modules/vitest/vitest.mjs run src; echo EXIT=$?`; mirar también «Errors»/«Unhandled»), los tres tsc y el lint de escritorio.

**Commits sugeridos:** uno para la flecha y la fila de restaurar (con locales y tests). Si el arreglo del solape de huecos con varias pistas se puede separar limpiamente, va en un commit propio antes.

## Task 2: Documentar en funcionalidades

**Files:** `docs/funcionalidades.md`.

- En la entrada «**«Restaurar las etiquetas de antes»**» (~línea 1429) añadir, en el mismo estilo, que cada campo que el lanzamiento sustituyó lleva además una flecha dentro del campo que devuelve solo ese campo, también como primera fila de su menú «…», con su propio paso de Deshacer; los campos que rellenó desde vacío no la llevan; solo con una pista. Referencias `editor.restoreField`, `Field.tsx`.
- No tocar la línea «Última revisión» (la actualiza la release).
- Commit propio.
