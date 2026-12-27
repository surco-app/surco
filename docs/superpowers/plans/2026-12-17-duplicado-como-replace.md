# Quitar un duplicado como un Replace: plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** When a removed duplicate is the only copy a DJ library holds, the row moves to the kept file the way a Replace does: the shift between both audios is measured, cues move by it, the program analyses the kept file again, and the track lands in To review.

**Architecture:** `replaceDuplicates` (`src/main/duplicateReplace.ts`) measures each active pair once with the injected `measureReplaceShift` while the removed file is still on disk, and hands every library step the pair with its measure. Each step's "only the removed copy is there" branch goes through the writer Replace already uses for that library. The branch where both copies are in the library stays as it is.

**Tech Stack:** Electron main (TypeScript), vitest.

**Spec:** decision of the owner on 17/12: keep the kept copy, have the program analyse it again, and check whether cues and CALL fit. Investigation: scratchpad `repunte-investigacion.md` (sections 2 to 4 list the functions and the tests that pin today's behaviour).

## Global Constraints

- Auto never makes things worse: a pair whose measure is `unmoved` still moves to the kept file, with the analysis cleared and no cue moved, and is flagged in To review exactly as Replace flags it.
- A pair measured as the same audio with no shift keeps its analysis, as Replace does.
- The removed file is only trashed after the library steps, as today.
- No existing assertion is inverted or deleted without listing it in the report first (what the app stops doing), before the commit.
- No real track titles or paths in the repo. Tests never touch the home folder. `apps/desktop/brain` is read-only and never described.
- Heavy runs (whole suite, build) only under `lockf -t 3600 /tmp/surco-heavy.lock caffeinate -dims …`. Never `git stash`. `git add` by exact path, commit title only.
- Comments explain why, in the project's style.

## Review Focus

- A pair whose audio cannot be decoded (missing, cloud placeholder): measured as `unmoved: 'unreadable'`, still moved, flagged.
- Two removed copies onto one kept file: the second still fails `kept-taken`.
- Measuring many pairs: one decode at a time, never the analysis limiter starved.
- MP3 against AIFF of the same master: the timeline offset of each format is honoured, as in Replace.
- The To review entry of a duplicate leaves the list the same ways a Replace entry does.

---

### Task 1: Measure the pair and move the rekordbox row like a Replace

**Files:** `src/main/duplicateReplace.ts`, `src/main/rekordboxDuplicates.ts`, `src/main/libraryFlushes.ts`, `src/main/index.ts` (wiring), the To review store Replace uses, and their tests.

**Interfaces:**
- Produces: the pair each library step receives, `DuplicatePair & { shift?: ReplaceShift }` plus whatever the Replace writer of that library needs (name it once in `duplicateReplace.ts`; Tasks 2 and 3 consume it).

- [ ] Failing test: `replaceDuplicates` measures each active pair once before any step and passes the measure on.
- [ ] Failing tests in `rekordboxDuplicates.test.ts`: with only the removed copy in the collection, (1) a `moved` measure shifts the cues by it and clears the analysis so rekordbox analyses again, with `Length` of the kept file; (2) an exact same-audio measure keeps the analysis; (3) `unmoved` moves the row, clears the analysis, moves no cue; (4) each of 1 and 3 leaves a To review entry as a Replace does.
- [ ] Implement through the Replace repoint of rekordbox (`rekordboxRepointFor` with `replaces`), not a second copy of it.
- [ ] Run the touched test files, the three tsc projects and biome on the touched files. Commit per behaviour.

### Task 2: Engine DJ and VirtualDJ

Same contract through the shift and `reanalyse` their Replace writers already take. Tests mirror Task 1's four cases per library.

### Task 3: Traktor, and Serato's limit

Traktor: the `relocates` + `cueShift` patch Replace uses instead of `replaceDuplicateInNml` for the only-removed-copy branch. Serato keeps today's behaviour (its cues live in the removed file; copying them means writing the DJ's kept file): add the To review entry with the measure so the DJ is told, nothing else. Document that limit in `docs/funcionalidades.md` where duplicates are described.
