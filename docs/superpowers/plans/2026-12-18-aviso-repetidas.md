# Aviso de pista repetida al añadir a una playlist

Feedback de Jesús 17/12: al volver a soltar en una playlist pistas que ya tiene, Surco las mete otra vez sin avisar (desde 08/12, `repeats: true` en los gestos a mano). rekordbox enseña un aviso; Surco hará lo mismo con su propio diálogo.

Decidido por Vicent 18/12:
- Diálogo de Surco (`ConfirmDialog`), no el nativo.
- Botones «Añadir igualmente» (secundario, a la izquierda) y «Saltar repetidas» (principal, a la derecha, Enter). Esc o el fondo cierran sin añadir nada.
- Solo en los gestos a mano que añaden a una playlist que ya existe: «Añadir a» (App.tsx `addToRekordbox`), soltar en el árbol (`dropOnRekordbox`) y pegar un tracklist sobre una playlist existente (`addPastedTracklist`, rama `add`). Crear una playlist nueva nunca pregunta. Las pistas que el propio set pegado repite no cuentan: solo cuenta lo que la playlist ya tenía.
- Solo en programas con `SOURCE_PROGRAMS[p].repeats` (rekordbox, Traktor, VirtualDJ). Engine y Serato siguen igual (saltan la repetida sin más).
- Si ninguna pista estaba ya, no hay diálogo: se añade como hoy, con `repeats: true`.

### Task 1: Qué pistas ya están (lógica pura)

`renderer/src/lib/playlistEdits.ts`: función `alreadyIn(entries: SourcePlaylistEntry[], tracks: PlaylistTrackRef[]): number` que cuenta las pistas de `tracks` que la playlist ya tiene. Una pista está si su `contentId` coincide con el `contentId` de una entrada, o si alguno de sus `paths` coincide (normalizado NFC) con el `path` de una entrada. Separadores y entradas sin ruta no cuentan. Una pista repetida dentro de `tracks` que la playlist no tiene no cuenta.

Tests en `playlistEdits.test.ts` (TDD, rojo primero): por contentId, por ruta (también la convertida, segunda ruta), NFC frente a NFD, separadores ignorados, repetidas del propio set no cuentan.

### Task 2: Botón secundario en ConfirmDialog

`ConfirmDialog` y `ConfirmModal` (useOverlays.ts) aceptan un `onCancel?: () => void` que solo corre al pulsar el botón de cancelar (no con Esc ni el fondo), y luego cierra. Sin `onCancel` nada cambia. Pasarlo por `Overlays.tsx`.

Tests en el test de ConfirmDialog: el botón llama a `onCancel` y cierra; Esc cierra sin llamarlo; Enter llama a `onConfirm`.

### Task 3: Preguntar antes de añadir

En App.tsx, una función común para los tres gestos (`addByHand(node, tracks, send)` o similar, siguiendo el estilo del fichero) que:
1. Si el programa no admite repeticiones, envía como hoy.
2. Lee la playlist destino con `window.api.dj.playlist(editProgram, node.id)` (si falla, envía como hoy con repeats: mejor no bloquear el gesto).
3. Con `alreadyIn` = 0 envía con `repeats: true`.
4. Si no, `openConfirm` con título «N pistas ya están en «Playlist»» (plural/singular con i18next), mensaje corto, `confirmLabel` «Saltar repetidas» → envía sin `repeats`; `cancelLabel` «Añadir igualmente» + `onCancel` → envía con `repeats: true`.

Textos nuevos en los 8 idiomas de `renderer/src/i18n/locales/` con tuteo (tú/du/você/tu), sin guion largo ni dos puntos. Mirar si hay test de paridad de claves y cumplirlo.

Tests (App o escenarios, como los que ya cubren `repeats`, buscar con `grep -rn "repeats: true" src --include=*.test.tsx`): soltar una pista que ya está abre el diálogo y Enter envía el add sin repeats; «Añadir igualmente» lo envía con repeats; Esc no envía nada; una pista nueva no abre diálogo y va con repeats; en Engine no hay diálogo; crear con tracklist pegado no pregunta.

## Cierre

Suite entera, lint escritorio y web, `tsc` de los tres tsconfig, build web, tests de apps/web. Probar el gesto real en la app compilada con una copia de master.db (rekordboxDbPath del perfil apuntando a la copia). /code-review low antes del merge a main local.
