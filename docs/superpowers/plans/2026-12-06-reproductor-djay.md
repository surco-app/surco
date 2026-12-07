# Reproductor con la colocación de djay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Recolocar los decks y la lista del Reproductor como djay, sin perder ninguna función.

**Architecture:** Solo cambia la colocación en `MixDecks.tsx` (decks y centro), la lista en modo
Reproductor (`TrackList.tsx`, `QualityFilterBar.tsx`, `App.tsx`) y la cabecera del árbol en el
Reproductor (`SidebarPanel.tsx`). La lógica de decks (`useDeckView`, `deckActions`, `useMixKeys`) y
las reglas de la lista no cambian.

**Tech Stack:** Electron + React 19 + TS + Tailwind v4, Vitest (jsdom), Biome, i18n en 8 idiomas.

**Spec:** `docs/superpowers/specs/2026-12-06-match-reproductor-design.md`, sección «Colocación de
djay». Boceto: tablero «Propuesta 06/12: layout de djay» en
https://claude.ai/artifact/VrUpzHcyjiaK8K9SgJHya6 (fuente local en
`/private/tmp/claude-501/s/616167982659/scratchpad/rp3/gen.py` y `prev.png`).

## Global Constraints

- Todo lo de `.superpowers/sdd/2026-12-06-match-reproductor/constraints.md` sigue vigente.
- Ninguna función se pierde: pads A a H (fijar, saltar, borrar), Call ‹ ›, salto con tamaño, bucle
  con tamaño y toggle, nudge, Sync, Master, rango ±10, candado de tono, fader de tempo, Trim/Hi/Mid/
  Low, faders de canal, vúmetros, crossfader, compás, Cuantizar, Guardar pareja, píldora de drops,
  lápiz, velo de soltar, teclas.
- Los `data-testid` existentes se conservan cuando el control sigue existiendo (`mix-pad-X`,
  `mix-play`, `mix-cue`, `mix-sync`, `mix-key-lock`, `mix-nudge-*`, `mix-tempo`, `mix-save-pair`…).
  Cada aserción que cambie se anota en el informe con lo que la app deja de hacer.
- Estilo plano de Surco, tokens `--color-*`, sin colores nuevos, sin mayúsculas de controlador.
- B es el espejo de A.
- Sin saltos de tamaño al cargar o vaciar un deck.
- Textos nuevos en 8 idiomas con tuteo, sin «—» ni «:» explicativo.
- Medir en la app a 1440×900, 1280×720 y 1080×620, vacío y cargado, en es, en y fr.

## Review Focus

1. Deck vacío: la fila de cues, la onda grande y el transporte reservan su sitio, atenuados.
2. Ventana baja (menos de 800 px): las ondas de arriba se ocultan y nada se corta ni solapa.
3. Títulos largos y francés: la cabecera trunca el título, nunca el tiempo ni el tono.
4. Lista en el Reproductor con 10 000 filas: la virtualización y la selección siguen igual.
5. Arrastrar una fila de la lista compacta a un deck sigue cargándola, con el velo.

---

### Task 1: Decks como djay

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/MixDecks.tsx`
- Test: `apps/desktop/src/renderer/src/components/MixDecks.test.tsx`
- Locales si hacen falta etiquetas nuevas (Call, Bucle, Salto bajo el transporte).

Orden de cada deck, de arriba abajo, y por fuera del mezclador:

1. Cabecera: carátula con la letra, título y artista, lápiz junto al título, tiempo restante con
   la duración debajo, tono grande con ‹ › y la pastilla del candado (`mix-key-lock`) debajo.
2. Onda completa con posición y marcas de cue.
3. Fila de cues: ocho celdas iguales `mix-pad-A`…`mix-pad-H` (letra y hora), mismas acciones que
   los pads de hoy. Vacía = atenuada, en su sitio.
4. Onda grande del deck (reutiliza `Lane`), con el cabezal en el centro. 84 px, 64 px por debajo
   de 980 px.
5. Transporte: Play, Cue con Call ‹ › en su desplegable, bucle ‹ tamaño › con su toggle, salto
   «» con el tamaño en desplegable. Etiquetas pequeñas debajo.

Columna de tempo entre el deck y el mezclador: Sync, BPM, pitch con rango ±10 en desplegable,
Master, fader de tempo, − + (nudge). El plato se borra. Centro: Guardar pareja, compás con
Cuantizar, canales. Crossfader en una fila propia a todo el ancho debajo. Las dos ondas de arriba
se quedan como hoy (ocultas por debajo de 800 px).

- [ ] **Step 1: Tests en rojo**, con testids:
  - `mix-deck-order`: dentro de cada deck, `mix-head`, `mix-overview`, `mix-cues`, `mix-lane`,
    `mix-transport` en ese orden en el DOM.
  - La columna `mix-tempo-column` de A queda después del deck y antes de `mix-center`; la de B,
    después de `mix-center` y antes del deck.
  - `mix-key-lock` está dentro de `mix-head`.
  - No existe `mix-platter`.
  - `mix-crossfader` no está dentro de `mix-center`.
  - Call ‹ › sigue llamando al cue anterior y siguiente desde el desplegable de Cue.
- [ ] **Step 2: Ver el rojo.** `node ../../node_modules/vitest/vitest.mjs run src/renderer/src/components/MixDecks.test.tsx`
- [ ] **Step 3: Recolocar** en `DeckPanel`, `MixDecks` y `PlayerDecks`, borrar `Platter` y lo que
  quede sin uso.
- [ ] **Step 4: Verde**, más los tests de App que tocan decks.
- [ ] **Step 5: Medir en la app** (driver run-desktop, dentro de `lockf /tmp/surco-heavy.lock`)
  los tamaños de la Global Constraints; capturas en
  `/private/tmp/claude-501/s/616167982659/scratchpad/djay-decks/`.
- [ ] **Step 6: Commit.**

### Task 2: Lista compacta en el Reproductor

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/TrackList.tsx`,
  `QualityFilterBar.tsx`, `App.tsx` (lo que pase el modo Reproductor), y sus tests.

- Una fila de cabecera en el Reproductor: playlist y número de pistas a la izquierda, Todas, Orden y
  filtros, y la búsqueda pequeña al final (⌘F la enfoca). La búsqueda de ancho completo no sale en
  el Reproductor; en Lista no cambia nada.
- Filas de una línea en columnas: carátula, Título, Artista, Género, Tiempo, BPM, Tono, vs A,
  Formato y la marca del deck, con cabecera de columnas.

- [ ] **Step 1: Tests en rojo:** en el Reproductor `track-row` tiene una sola línea con
  `row-col-title`, `row-col-artist`, `row-col-genre`, `row-col-time`, `row-col-bpm`, `row-col-key`,
  `row-col-vs-a`, `row-col-format`; `list-columns` existe; `list-head-title` dice el nombre y el
  número de pistas; fuera del Reproductor nada de eso existe y las filas siguen como hoy; ⌘F enfoca
  la búsqueda compacta.
- [ ] **Step 2: Ver el rojo.**
- [ ] **Step 3: Implementar.** Misma virtualización (altura fija por modo), misma selección,
  arrastre y menús.
- [ ] **Step 4: Verde** y los tests de TrackList, QualityFilterBar y App.
- [ ] **Step 5: Medir en la app** con 1 y con muchas filas; capturas en
  `/private/tmp/claude-501/s/616167982659/scratchpad/djay-list/`.
- [ ] **Step 6: Commit.**

### Task 3: Buscar playlists como lupa en el Reproductor

**Files:** `apps/desktop/src/renderer/src/components/SidebarPanel.tsx` (y donde viva el campo del
árbol) y sus tests.

- [ ] **Step 1: Test en rojo:** en el Reproductor la cabecera del árbol muestra una lupa
  (`tree-search-toggle`) y no el campo; pulsarla muestra el campo enfocado; Esc con el campo vacío
  lo cierra. En Lista el campo sigue como hoy.
- [ ] **Step 2–4:** rojo, implementar, verde.
- [ ] **Step 5: Commit.**
