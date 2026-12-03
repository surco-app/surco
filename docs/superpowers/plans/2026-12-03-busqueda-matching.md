# Búsqueda y Matching de Surco · plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aplicar a la zona 6 de la ronda de mejora (panel de resultados de búsqueda y sección Matching) los 29 arreglos claros de la auditoría del 03/12 y las 5 decisiones que contestó Vicent.

**Architecture:** Cambios quirúrgicos en `DiscogsPanel`, `SearchInput`, `AlbumMatchRows`, `MatchingSection`, `MatchingSuggestions` y su cableado en `App.tsx`/`Editor.tsx`. Una sola pieza compartida cambia de comportamiento, `foldText` (Tarea 1). Primero los datos, luego el teclado y el foco, luego las decisiones y al final el pulido.

**Tech Stack:** Electron, React 19, TypeScript, Tailwind v4, Vitest + Testing Library (jsdom).

**Spec:** las dos auditorías del scratchpad (`/private/tmp/claude-501/-Users-vicent-code-surco/37f048c0-4a51-4bea-8e19-2128686c5cbf/scratchpad/audit-matching.md`, hallazgos 1-14 y decisiones A-F, y `audit-busqueda.md`, C1-C15 y D1-D5) más las respuestas de Vicent, copiadas abajo. El scratchpad es volátil: cada tarea repite lo que necesita.

Rutas de código relativas a `apps/desktop/src/renderer/src/` salvo `main/` y `shared/` (relativas a `apps/desktop/src/`).

## Respuestas de Vicent (03/12)

- **A, Matching con varias pistas:** la sección se ve igual que con una. Su acción empareja las seleccionadas entre sí, con las mismas reglas que el menú contextual (`matchPairOf`/`matchBlockOf` en App.tsx), y lista las parejas que comparten todas.
- **B, clic en una pareja que no está en la playlist actual:** abre Todas las pistas del mismo programa con ella seleccionada.
- **D, pares en cola con rekordbox abierto:** salen en la lista de parejas atenuados, con un icono de reloj, `aria-label` y Tooltip «Se guarda al cerrar rekordbox», y su sugerencia desaparece.
- **D1, botones de «más»:** «Ver más» sin número en las dos pastillas (`discogs-held` y `discogs-show-rest`), con un mismo estilo, y el número y los catálogos en el Tooltip y el `aria-label`. «Aplicar a 12» de emparejar álbum conserva el número.
- **D5, emparejar álbum con varias pistas:** se mantiene la cuadrícula; solo se quita la banda de texto «Emparejar álbum».

## Resoluciones del planificador (por norma, sin preguntar)

- **C, contador del resumen plegado de Matching:** se quita (norma de contadores).
- **D2, botón de formatos:** visible, `disabled` y atenuado cuando no aplica, con el Tooltip diciendo por qué (norma «deshabilitar, no ocultar»).
- **D3, «sigue buscando»:** solo el spinner; los nombres de catálogo van al Tooltip y al `aria-label` (norma de estados como icono).
- **D4, escalonado de llegada de resultados:** se queda. Marca la llegada asíncrona segundos después, no responde a la tecla.
- **E, sugerencias de la lista que empujan las pistas:** en la playlist Matching se mantiene el esqueleto de la lista hasta que la consulta de sugerencias termina (norma «nada cambia de tamaño al cargar»).
- **F, Tab en Matching:** el campo de búsqueda es la única parada. Parejas, sugeridas y resultados se recorren con ↑/↓ desde él.
- **Texto de A:** el botón dice «Emparejar entre sí», sin número; el número va en el `aria-label`.

## Global Constraints

- Worktree `/Users/vicent/code/surco/.claude/worktrees/busqueda-arreglos`, rama `worktree-busqueda-arreglos`. Nunca en main.
- TDD estricto: se ve el test en rojo, por la razón correcta, antes de escribir el código. Los tests van por `data-testid` o rol, nunca por clases CSS. Un estado elegido por lógica se expone con un `data-*` puesto desde la misma condición; un estilo fijo sin lógica no lleva test.
- Comentarios solo para explicar el porqué, nunca para repetir el código.
- Toda clave i18n nueva va en los 8 catálogos (ca, de, en, es, fr, it, ja, pt-BR) de `i18n/locales/`, con tuteo. Sin guion largo ni dos puntos de explicación en textos de UI. Las claves que dejan de usarse se borran de los 8.
- Nada cambia de tamaño al cargar, y se reserva el espacio.
- UI minimalista estilo Apple, con el menor texto posible. Los estados se muestran con icono o color y aria-label. Sin contadores salvo los de pistas de playlist (y «Aplicar a N», decidido).
- Lo que tiene Deshacer no pide confirmación. Lo deshacible se ofrece con `toastReporter.reportUndo` como el resto de la app.
- Con una pista o con varias, los mismos controles.
- No se animan las acciones de teclado (`lastInputWasKeyboard()` de `lib/inputModality.ts`, `useKeyedChange`).
- En el editor, Tab salta solo entre campos; lo de dentro se recorre con flechas.
- Un commit por cambio, solo con título (inglés, descriptivo, sin `feat:`), sin cuerpo y sin co-autor.
- Si un test existente cambia lo que comprueba, hay que decirlo en el informe de la tarea (qué deja de hacer la app) antes del commit.
- Antes de cada commit: la suite entera desde `apps/desktop` con código 0 (`cd apps/desktop && node ../../node_modules/vitest/vitest.mjs run src; echo EXIT=$?`, mirar también «Errors» y «Unhandled»), los tres tsc (`npx tsc -p tsconfig.web.json --noEmit`, `npx tsc -p tsconfig.node.json --noEmit`, `npx tsc -p tsconfig.scenarios.json --noEmit`, desde `apps/desktop`), `npx biome check src` (desde `apps/desktop`) y `npm run lint -w apps/desktop` (desde la raíz del worktree).
- Vitest siempre desde `apps/desktop`, nunca filtrando desde la raíz del repo.
- Los tests nunca tocan el home real (`~/Library`, `~/Library/Pioneer`, `~/rekordbox-recuperacion`).
- Código que deja de usarse por la tarea se borra en esa misma tarea.

## Review Focus

1. Un título solo en japonés, árabe o cirílico debe encontrarse en Matching y no contar como duplicado de otro título no latino distinto. Lo fija la Tarea 1.
2. Ctrl+↓/↑ (paso de pista editando) debe seguir funcionando con el foco en la caja de resultados o en un resultado. Lo fija la Tarea 9.
3. Tras elegir, quitar, emparejar o descartar en Matching, el foco nunca cae en `body`. Lo fija la Tarea 3.
4. Una búsqueda nueva con el puntero encima de la lista no deja desplegado el disco de la anterior. Lo fija la Tarea 10.
5. Con varias pistas sin parejas comunes, Matching muestra solo el botón y la búsqueda, sin hueco ni texto «ninguna». Lo fija la Tarea 7.

---

## Task 1: `foldText` con letras de cualquier alfabeto (M1)

`lib/normalizeText.ts:13` `.replace(/[^a-z0-9]+/g, ' ')` borra todo lo no latino: «坂本龍一» o «Кино» se pliegan a `''`. En Matching (`components/MatchingSection.tsx:19-28`) la búsqueda devuelve `[]` y esas pistas no se encuentran nunca. Dos títulos no latinos distintos se pliegan iguales en duplicados, autoMatch y triage.

**Files:** Modify `lib/normalizeText.ts`. Test `lib/normalizeText.test.ts` (o el que ya cubra `foldText`) y `components/MatchingSection.test.tsx`.

- [ ] Test: `foldText('坂本龍一')` es `'坂本龍一'`; `foldText('Кино — Группа крови')` es `'кино группа крови'`; `foldText('Âme · Rej')` sigue siendo `'ame rej'`; dos títulos no latinos distintos no pliegan igual.
- [ ] Test en MatchingSection: con una colección que tiene «夜明けのダンスフロア», escribir «夜明け» la muestra en `matching-result`.
- [ ] Rojo. Implementar con `.replace(/[^\p{L}\p{N}]+/gu, ' ')` después de quitar las marcas (`\p{M}`) como ya se hace.
- [ ] Pasar la suite entera: `foldText` lo usan FilterBar, duplicates, autoMatch, triage, tracklistMatch, release, labelPage, trashView y appleMusicLibrary. Cualquier test que cambie de expectativa se avisa en el informe.
- [ ] Commit.

## Task 2: Datos de Matching correctos (M2, M3, M12, M13, M14)

- **M2:** en rekordbox, una pista sin título sale en blanco y no se puede buscar. `lib/matchingPartners.ts:31` `title: e.preview.title` no cae al nombre de archivo, mientras `lib/matchingPaths.ts:30-31` (`titleOf`) y `App.tsx` (~3841, `e.preview?.title || (e.path.split(/[\\/]/).pop() ?? e.path)`) sí. Arreglo: exportar `titleOf` y usarlo en `partnersOf`; en App, mapear `rekordboxCollection` con el nombre de archivo de alternativa antes de pasarlo como `collection` y como pistas de sugerencias, como ya se hace con `programCollection`.
- **M3:** el campo dice «Buscar en rekordbox» con Traktor, Engine, Serato o VirtualDJ (`MatchingSection.tsx:148-149`, clave `editor.matchingSearch`). Arreglo: prop `program` (nombre visible del programa activo) y clave `"Buscar en {{program}}"` en los 8 locales.
- **M12:** la tonalidad de la pareja sale en bruto (`MatchingSection.tsx:95-101`, «Am» con Camelot elegido). Arreglo: `keyIn(p.key, keyNotation)` y la misma píldora que la lista (`TrackList.tsx` ~1177, `ring-1 ring-[var(--color-line-strong)] ring-inset ${PILL_TEXT}`).
- **M13:** los botones de cada sugerencia de la lista (`MatchingSuggestions.tsx:118,128`) se llaman igual en todas las filas. Arreglo: `aria-label` con los dos títulos, `` `${tr(…)} · ${a.title} · ${b.title}` ``; el Tooltip visible se queda corto.
- **M14:** `hooks/useMatchingEdit.ts:102` repite `['matching-pairs']`; usar `MATCHING_PAIRS_QUERY`. Quitar el `export` de `MATCHING_QUERY` en `hooks/useRekordboxMatching.ts:3` si nadie lo importa.

Tests: pareja rekordbox sin título muestra el nombre de archivo y se encuentra al buscarlo; con `program="Traktor"` el campo tiene `aria-label` «Buscar en Traktor»; con notación Camelot `matching-partner-key` dice «8A» para «Am»; dos sugerencias tienen `aria-label` distintos. Un commit por punto.

## Task 3: Teclado y foco de Matching (M4, M5, M6, M7, M11, F)

Modelo, igual que `Field.tsx` (`role="option"`, `menuItems`/`menuStep`, botones auxiliares `tabIndex={-1}`, ~183-199, 287-296, 378, 485):

- El campo `matching-search` es la única parada de Tab de la sección. Parejas, botones de quitar, sugeridas y resultados llevan `tabIndex={-1}`.
- Los resultados son `role="listbox"` con `role="option"`; el input lleva `aria-controls` y `aria-expanded`. ↓ desde el input entra en la lista (resultados si hay consulta; si no, parejas y luego sugeridas), ↑/↓ se mueven con `menuStep`, ↑ desde el primero vuelve al input, Escape vuelve al input. Enter en el input con resultados elige el primero; Enter en un resultado lo elige; Enter en una pareja hace lo que su clic; Supr o Retroceso en una pareja la quita; Enter en una sugerida la empareja.
- **M5:** después de elegir un resultado, el foco vuelve al input. Después de quitar una pareja, va a la siguiente pareja, o a la anterior, o al input. En `MatchingSuggestions`, emparejar o descartar lleva el foco a la siguiente fila, o al botón «Mostrar más», o a la lista de pistas si no queda nada.
- **M6:** `onBlur` del input (`MatchingSection.tsx:158-160`) no borra la consulta si `!document.hasFocus()` (⌘Tab a otra app).
- **M7:** «Quitar» pasa a icono `X` de 12 px en caja h-6 w-6, como en `MatchingSuggestions`, con `aria-label` `` `${tr('editor.matchingRemove')} · ${p.title}` `` y Tooltip. Sigue apareciendo con hover o con la fila activa.
- **M11:** las filas de parejas y resultados pintan el foco por dentro (`focus-visible:shadow-[inset_0_0_0_2px_var(--color-accent)]`) porque `overflow-hidden` recorta el anillo exterior.

Tests (por testid y rol): Tab desde el campo anterior cae en `matching-search` y el siguiente Tab sale de la sección; ↓↓ Enter añade el segundo resultado y deja el foco en el input; Enter en el input añade el primero; Supr en una pareja la quita y el foco pasa a la siguiente; quitar la última deja el foco en el input; blur con `document.hasFocus()` falso conserva la consulta; en MatchingSuggestions, emparejar la única fila no deja el foco en `body`.

## Task 4: Sugeridas del editor como las de la lista, y Deshacer (M8, M9, M10, C)

- **M8:** las sugeridas del editor (`MatchingSection.tsx:118-139`) usan texto «Se ha pinchado con», «3 veces» y un botón de texto, y no se pueden descartar. Se cambian por la fila de `MatchingSuggestions` (o una pieza común `SuggestionActions`): `3×` con `sr-only`, icono `MatchingIcon` para emparejar, `X` para descartar (cablear `dismissSuggestion` de App en `editorMatching`) y sin « · » cuando no hay artista. Borrar `editor.matchingTimesShort_*` y `editor.matchingPlayedWith` de los 8 locales si quedan sin uso.
- **M9:** descartar una sugerencia (`App.tsx` ~4122, `saveSettings({ matchingDismissed: [...] })`) no tiene vuelta atrás. Se ofrece con `toastReporter.reportUndo`, que restaura la lista anterior, con ⌘Z.
- **M10:** quitar una pareja (`removeMatchingPartner`, ~3876) ofrece Deshacer, que relanza `editMatching('add', …)` con el mismo par.
- **C:** se quita `summary` del resumen plegado (`MatchingSection.tsx:74`).

Tests: la sugerida del editor tiene `matching-suggestion-times` con «3×» y un `matching-suggestion-dismiss`; descartar llama a `reportUndo` y deshacer devuelve la sugerencia; quitar una pareja ofrece deshacer y deshacer la vuelve a añadir; la sección plegada no muestra número.

## Task 5: Clic en una pareja fuera de la playlist (B)

`App.tsx` ~4050 `pickMatchingPartner` busca en `scopeTracks` y, si no la encuentra, no hace nada. Ahora: si no está, se abre Todas las pistas del mismo programa (rekordbox u otro) y se selecciona la pareja, con el mismo efecto que elegirla en la lista (editor, scroll a la fila). Si tampoco está en la colección cargada, no se hace nada.

Tests: con la playlist «Warm up» abierta, clic en una pareja que solo está en la colección cambia la vista a Todas las pistas y la deja seleccionada; con la pareja en la playlist actual, se queda en la playlist.

## Task 6: Parejas en cola con rekordbox abierto (D)

`hooks/useMatchingEdit.ts:119` cuenta `queued` como aceptado: el par se guarda en Surco y la operación de rekordbox queda en cola, pero en rekordbox las parejas salen solo de la db (`App.tsx` ~3812, `partnersOf(matchingPairs, …)`), así que el par no aparece y su sugerencia sigue.

Ahora: los pares en cola para rekordbox se leen en el renderer (la cola ya existe en main; exponerla por el canal que ya use la app para la cola de rekordbox, o guardarla en `useMatchingEdit` al recibir `queued`) y se suman a las parejas con `queued: true`. La fila lleva `data-queued`, va atenuada, con un icono de reloj, `aria-label` y Tooltip «Se guarda al cerrar rekordbox» (clave nueva en los 8 locales). La sugerencia de ese par desaparece de la lista y del editor. Cuando la cola se aplica, la pareja pasa a normal sin saltos. Quitar una pareja en cola la saca de la cola.

Tests: con `editMatching` devolviendo `queued`, la pareja aparece con `data-queued` y el aria-label; la sugerencia de ese par ya no está; al vaciarse la cola, `data-queued` desaparece.

## Task 7: Matching con varias pistas (A)

`components/Editor.tsx` ~2368-2378 monta `MatchingSection` solo si `!isMulti`. Ahora, con varias pistas, la sección se ve con su cabecera y:

- un botón `matching-pair-selection` «Emparejar entre sí» (clave nueva; el número va en el `aria-label`, «Emparejar las 4 entre sí»), que hace lo mismo que el menú contextual con esa selección (`matchPairOf` con 2, `matchBlockOf` con 3 o más), con su Deshacer si el menú lo tiene;
- la lista de parejas comunes a todas las seleccionadas, con quitar, que quita esa pareja de todas;
- la búsqueda, que añade la pareja elegida a todas las seleccionadas.

Sin parejas comunes no hay hueco ni texto. Con todas ya emparejadas entre sí, el botón queda `disabled` con Tooltip. Mismo modelo de teclado que la Tarea 3.

Tests: con 3 pistas seleccionadas, `matching-section` está y `matching-pair-selection` llama a la acción de bloque con las 3; una pareja que comparten las 3 sale y una que solo tiene una no; elegir un resultado lo añade a las 3; sin comunes no hay `matching-partner`.

## Task 8: Las sugerencias de la lista no empujan las pistas (E)

`MatchingSuggestions.tsx:77` devuelve null hasta que resuelve `playedTogether` (`hooks/useMatchingSuggestions.ts:59-64`) y entonces el bloque entra encima de la lista ya pintada. Ahora, en la playlist Matching, la lista sigue en su esqueleto (el mismo fundido de `useSkeletonHandoff` que usa la lista) hasta que la consulta de sugerencias termina, con o sin resultados, y pistas y sugerencias entran a la vez. Si la consulta falla, la lista entra sin sugerencias.

Tests: con la consulta pendiente, en la playlist Matching no hay `track-row` y sí esqueleto; al resolver, salen a la vez `matching-suggestions` y las filas; en otra playlist, las filas no esperan.

## Task 9: Teclado y foco del panel de resultados (C1, C2, C4, C5, C6, C12)

- **C2:** `DiscogsPanel.tsx` ~635-641 (`onResultsKeyDown`) y ~687-690 (↓ en la caja) no miran modificadores y hacen `preventDefault`, así que Ctrl+↓/↑ (paso de pista editando, `hooks/useKeyboardShortcuts.ts:46,62`) deja de funcionar con el foco ahí. Arreglo: `if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return` antes de mapear, como `TrackListHeader.tsx` (`bare`).
- **C12:** Escape en la caja de resultados con texto lo limpia (con `stopPropagation`) y sin texto hace `blur()`, igual que `TrackListHeader.tsx` ~337-345.
- **C4:** la X de limpiar de `SearchInput.tsx` ~52-61 se desmonta con el foco dentro. Tras `onClear()`, el foco vuelve al input (ref interno combinado con `inputRef`). Vale para las dos columnas.
- **C5:** `results-fold` (`DiscogsPanel.tsx` ~797) y `results-unfold` (`Editor.tsx` ~2147) desmontan su propia columna. Al plegar, foco a `results-unfold`; al desplegar con `results-unfold`, foco a `results-fold`.
- **C6:** `discogs-held`, `discogs-show-rest`, `discogs-retry`, `discogs-retry-failed` y `discogs-wait` desaparecen al pulsarlos. Tras mostrar filas, el foco va a la primera fila recién mostrada; tras reintentar o esperar, a `discogs-query`.
- **C1:** el botón de pista aplicada o sugerida (~549-556) usa `focus-visible:bg-[var(--color-accent-soft)]`, que con `.is-applied` (texto blanco, `index.css` ~1053) da blanco sobre azul pálido en tema claro. Usar el mismo cursor que la tarjeta: `is-cursor focus-visible:bg-[var(--color-row-selected)]`. Estilo fijo: se comprueba en la app con captura, sin test de clase.

Tests: Ctrl+↓ con el foco en `discogs-query` y en un `discogs-result` no hace `preventDefault` (llega al atajo de paso de pista); ⇧↓ en la caja no mueve el foco a la lista; Escape con texto lo vacía y conserva el foco, sin texto lo quita; clic en la X deja el foco en el input; plegar deja el foco en `results-unfold` y desplegar en `results-fold`; `discogs-show-rest` con Enter deja el foco en una fila `discogs-result`.

## Task 10: La vista congelada no arrastra el disco de la búsqueda anterior (C3)

`DiscogsPanel.tsx` ~177-186: con el puntero en la lista se congela todo `view.current` (incluidos `openKey`, `suggestedKey`, `choosingBest`), no solo el orden. Con una búsqueda nueva y el ratón encima, el disco anterior queda desplegado con el esqueleto de pistas para siempre y con «Sugerida» vieja. Arreglo: congelar solo el orden cuando la lista es la misma: `const held = holdOrder(view.current.results, liveResults, resultKeyOf); view.current = held === liveResults ? liveView : { ...view.current, results: held }` (`holdOrder` devuelve `fresh` tal cual cuando no puede mantener el orden, `lib/triage.ts` ~417-425). Si `holdOrder` sí conserva el orden pero la búsqueda es otra (cambió la consulta), también se toma `liveView`.

Tests: con el puntero dentro (`pointerenter`), lanzar otra búsqueda que trae el mismo disco no lo deja con `aria-expanded="true"` ni con `result-suggested`.

## Task 11: Que nada empuje la lista, y textos de la columna (C7, C8, C10, C11, C13)

- **C7:** `discogs-failed-sources` y `discogs-token-tip` (`DiscogsPanel.tsx` ~839-868) aparecen en la cabecera después de mostrar la lista y la empujan. Van al pie, en el mismo hueco que `discogs-pending` y `DiscogsWait`. El `role="alert"` del fallo total se queda arriba.
- **C8:** los esqueletos (`SkeletonRows`, ~1043-1061) miden 43 px con separador; la tarjeta real mide ~55 px sin separador, así que `best-match-slot` (~908-912) crece al resolverse. Maquetar `SkeletonRows` como la tarjeta: envoltorio `px-1.5 pt-0.5`, interior `rounded-lg px-2.5 py-2 compact:py-1`, sin `border-b`, título `leading-snug` y línea de datos de 16 px. Comprobar en la app midiendo `skeleton-row` y `discogs-result` (misma altura) antes y después.
- **C10:** el título del disco (~427-432) es `truncate` sin Tooltip. Añadir `<Tooltip label={r.title} />` como en la pista (~569) y corregir el comentario de ~399-403 («two lines» ya no es cierto).
- **C11:** `editor.chooseAlbumHint` (~904-905) sale justo cuando no hay nada que elegir (fallo total, sin catálogos, caja vacía). No pintar nada en esa rama y borrar la clave de los 8 locales.
- **C13:** `spellCheck={false}` en `SearchInput.tsx`, `DiscogsTokenField.tsx` y la caja de palabras ignoradas de `settings/SearchTab.tsx` (~153-160).

Tests: con resultados mostrados, un fallo tardío de una fuente pone `discogs-failed-sources` después de la última `discogs-result` en el DOM; el título del disco tiene tooltip con el título completo; con la búsqueda fallida no hay texto de «Elige un álbum»; los tres inputs tienen `spellcheck="false"`.

## Task 12: Sin animación cuando actúa el teclado (C9)

- Chevron del disco (~496-503, `transition-transform`): sin transición cuando el despliegue viene de teclado.
- FLIP al plegar el resto (~305-333): se salta `card.animate` si `lastInputWasKeyboard()`.
- Filas reveladas con Enter en `discogs-show-rest` o `discogs-held` (~419, `result-in` con escalonado): sin `result-in` si el último input fue de teclado. La llegada de una búsqueda nueva conserva su escalonado (D4).

Usar `useKeyedChange` o `lastInputWasKeyboard()` como `CollapsibleTracks`. Exponer el estado con `data-bare` (o el atributo que ya use la app para esto) desde la misma condición y testear eso.

Tests: Enter en un `discogs-result` deja el chevron con `data-bare="true"`; clic con ratón no; Enter en `discogs-show-rest` deja las filas nuevas con `data-entering="false"`; una búsqueda nueva sigue entrando con `data-entering="true"`.

## Task 13: Decisiones de la columna y pulido (D1, D2, D3, D5, C14, C15)

- **D1:** `discogs-held` («3 más de Discogs · Mostrar», ~376-381) y `discogs-show-rest` («Ver 12 resultados más», ~920-922) pasan a «Ver más» sin número, con el mismo estilo (el de `discogs-show-rest`, o una clase común) y con el número y los catálogos en `aria-label` y Tooltip. «Aplicar a 12» de `AlbumMatchRows.tsx:236` se queda.
- **D2:** `discogs-format-filter` (~741) se oculta cuando no hay catálogos con formato. Ahora queda visible, `disabled` y atenuado, con Tooltip que diga por qué (clave nueva en los 8 locales).
- **D3:** «sigue buscando» (~938-951) deja solo el spinner; los nombres de catálogo van al Tooltip y al `aria-label`.
- **D5:** quitar la banda de texto «Emparejar álbum» (~510-514) y su clave si queda sin uso.
- **C14:** `AlbumMatchRows.tsx` ~198-215 marca la sugerencia con un `Check` verde. Cambiar a `Sparkles h-3 w-3`, `text-[var(--color-accent)]` para `high` y `text-warn` para revisar, con `group/dot` y `scope="dot"` en el Tooltip, como el panel (~451-454, ~580-586).
- **C15:** mover los comentarios de `SkeletonRows` y `ResultThumb` (~964-969) encima de su función; usar `resultKeyOf(r)` en ~229-231; quitar los `Fragment` de un solo hijo (~397, ~632) y poner la `key` en el div; quitar los dos puntos de los `aria-label` (`${tr('editor.searchScope')}: ${catalogsNamed}` y `editor.formatFilter` «Mostrando solo: …»), que pasan a ser el mismo texto que el Tooltip, y borrar las claves sin uso.

Tests: `discogs-held` y `discogs-show-rest` tienen el texto «Ver más» y el número en el `aria-label`; con Discogs y MusicBrainz apagados, `discogs-format-filter` está y está `disabled`; `discogs-pending` no tiene texto visible y su `aria-label` nombra los catálogos; la sugerencia de AlbumMatchRows tiene `data-tier` y no es un check (por testid del icono nuevo); no hay banda «Emparejar álbum».
