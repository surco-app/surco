# Duplicados confirmados por el audio, plan

**Spec:** `docs/superpowers/specs/2026-12-29-duplicados-por-audio-design.md`

- [x] `duplicates.ts`: `audioCandidates` y `duplicateGroups` con parejas confirmadas.
- [x] `ffmpeg.ts`: `sameAudioThroughout`, principio y final. Canal `audio:sameAudio` con caché de los dos ficheros.
- [x] `useSameAudioPairs`: pregunta de una en una y devuelve las confirmadas. Lista, marcas y filtro.
- [x] Revisión: grupos unidos sin copia elegida, entradas de Music consultadas para las candidatas, ámbito de una playlist de Music.
- [ ] `docs/funcionalidades.md`, comprobación en la app compilada, `/code-review`, merge en main local.
