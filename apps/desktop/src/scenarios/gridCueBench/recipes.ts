import { MY_FLOW_ID } from '../../shared/cueFlows'
import type { Recipe, RecipeExpectation, Section, TempoChange } from './recipe'

const LEFT_ALONE: RecipeExpectation = { before: 'fine', outcome: 'untouched' }
const FIXED: Pick<RecipeExpectation, 'outcome'> = { outcome: 'saved' }
// The batch never cuts into stretches a grid the program had at one tempo (adjustGrid,
// src/renderer/src/lib/gridAdjust.ts): it leaves the track in To review, and the DJ takes the
// split in the editor, where Auto still lays it.
const SPLIT_ASIDE: Pick<RecipeExpectation, 'outcome' | 'review'> = {
  outcome: 'review',
  review: 'split',
}
const MARKED_RIGHT = { ...LEFT_ALONE, cues: { perfect: true, inSilence: 0 } }
const CLEAN: Section[] = [
  { kind: 'kicks', bars: 16 },
  { kind: 'drop', bars: 32 },
  { kind: 'outro', bars: 16 },
]
// A dance track as a DJ marks it: an intro to mix in on, two breaks each ending in a drop.
const TEXTBOOK: Section[] = [
  { kind: 'kicks', bars: 16 },
  { kind: 'break', bars: 8 },
  { kind: 'drop', bars: 32 },
  { kind: 'break', bars: 8 },
  { kind: 'drop', bars: 16 },
  { kind: 'outro', bars: 8 },
]
// A real track whose music enters at 20 s, then a break with no kick from 23 s to 53 s.
const LONG_BREAK: Section[] = [
  { kind: 'kicks', bars: 12 },
  { kind: 'drop', bars: 4 },
  { kind: 'break', bars: 20 },
  { kind: 'drop', bars: 32 },
  { kind: 'break', bars: 8 },
  { kind: 'drop', bars: 16 },
  { kind: 'outro', bars: 8 },
]
const LONG_BREAK_PHRASES: Recipe['phrases'] = [
  { bar: 0, kind: 'intro' },
  { bar: 12, kind: 'chorus' },
  { bar: 16, kind: 'down' },
  { bar: 36, kind: 'chorus' },
  { bar: 68, kind: 'down' },
  { bar: 76, kind: 'chorus' },
  { bar: 92, kind: 'outro' },
]

const clean = (id: string, bpm: number, firstBeatMs: number, sections = CLEAN): Recipe => ({
  id,
  bpm,
  firstBeatMs,
  sections,
  programGrid: { kind: 'exact' },
  expect: LEFT_ALONE,
})

const GRID_RECIPES: Recipe[] = [
  // A grid already on every kick must be read as right and left exactly where it is.
  clean('clean-80', 80, 410, [
    { kind: 'kicks', bars: 8 },
    { kind: 'drop', bars: 24 },
    { kind: 'outro', bars: 8 },
  ]),
  clean('clean-128', 128, 250),
  clean('clean-140', 140, 320),
  clean('clean-180', 180, 137),
  // Drum and bass at 170, where the coarse sweep of detectBpm hears half the tempo (85): the
  // program's grid at 170 is right and must be left alone.
  clean('clean-170', 170, 300, [
    { kind: 'kicks', bars: 8 },
    { kind: 'drop', bars: 16 },
    { kind: 'outro', bars: 8 },
  ]),
  // A program grid 15 ms late everywhere, past the default 10 ms tolerance: Auto must bring it
  // onto the kick.
  {
    ...clean('shifted-15', 128, 250),
    programGrid: { kind: 'shifted', ms: 15 },
    expect: { before: 'shifted', ...FIXED },
  },
  // Every line on the offbeat: the grid is half a beat off and Auto must move it back.
  {
    ...clean('half-beat', 128, 250),
    programGrid: { kind: 'halfBeat' },
    expect: { before: 'shifted', ...FIXED },
    knownGap: {
      grid:
        'The audit folds every kick phase past a quarter beat back by half a beat ' +
        '(src/main/beatGrid.ts:456), so lines on the offbeat read 1.7 ms from the kick, the ' +
        'check says fine and Auto leaves the grid half a beat off.',
    },
  },
  // A line on every other kick: the grid's BPM does not fit the audio, and Auto must lay the
  // missing lines at the true tempo.
  {
    ...clean('half-tempo', 128, 250),
    programGrid: { kind: 'tempoTimes', factor: 0.5 },
    expect: { before: 'tempo', ...FIXED },
    knownGap: {
      grid:
        "With the tempo heard at double the grid's, Auto keeps the zone's own tempo and only " +
        'moves its phase (src/shared/gridEdit.ts:544, reached through :769-772), so the saved ' +
        'grid still has a line on every other kick only.',
    },
  },
  // Three real tracks where a bass a sixteenth after the kick rises more than the kick, and
  // Auto moved 24 good rekordbox grids a quarter beat (70-110 ms) onto the bass (beatGrid.ts,
  // CLICK_EDGE_HZ). The grid is right and must be left alone.
  {
    ...clean('late-bass-louder', 138, 320, [
      { kind: 'kicks', bars: 16 },
      { kind: 'drop', bars: 48 },
      { kind: 'outro', bars: 16 },
    ]),
    percussion: { lateBassLouder: true },
  },
  // Six tracks of the MDT-2 playlist with a clear kick came out unmeasured: busy percussion
  // between the kicks hid them from the audit. Their rekordbox grids were right; a correct app
  // measures them and leaves them alone.
  {
    ...clean('dense-percussion', 135, 280, [
      { kind: 'kicks', bars: 16 },
      { kind: 'drop', bars: 48 },
      { kind: 'outro', bars: 16 },
    ]),
    percussion: { denseOffKick: true },
    knownGap: {
      grid:
        'The off-kick hits a quarter beat either side leave the steepest rise of 30 of the 38 ' +
        'audit windows under FINE_SURE_RATIO times the next at most of the offsets the audit ' +
        'reads (src/main/beatGrid.ts:402) and they are dropped as ambiguous (:453), and with ' +
        'eight left, under a quarter of the windows, and ' +
        'the fit hearing six beats a minute the check reads unmeasured ' +
        '(src/shared/gridAudit.ts:72, :128-129).',
    },
  },
  // The same busy percussion with sixteenth hats over it: the audit locks onto the sixteenth
  // and calls a right grid 110 ms off, which may be a failure apart from MDT-2's. The grid is
  // right and must be left alone.
  {
    ...clean('dense-sixteenth-hats', 135, 280, [
      { kind: 'kicks', bars: 16 },
      { kind: 'drop', bars: 48 },
      { kind: 'outro', bars: 16 },
    ]),
    percussion: { denseOffKick: true, sixteenthHats: true },
    knownGap: {
      grid:
        'The off-kick hits and the sixteenths leave the steepest rise of 31 of the 38 audit ' +
        'windows under FINE_SURE_RATIO times the next and they are dropped as ambiguous ' +
        '(src/main/beatGrid.ts:453); the seven left, under a quarter of the windows, would ' +
        'read a right grid 110 ms shifted because the rise they pick is the hit a sixteenth ' +
        'after the kick (src/main/beatGrid.ts:111), and with the fit hearing no beat the check ' +
        'reads unmeasured (src/shared/gridAudit.ts:42, :90-91).',
    },
  },
  // A real track with a right grid at 142.06 with a 30 s break without a kick, where the
  // detector reads its noise as 50 ms off. The break says nothing of the grid: left alone. On
  // that right grid its hot cue A and a memory cue still sat on beat 3, two beats before the bar
  // where the music enters (the owner's notes; whether by hand or by Auto mark is unknown), so
  // the cues must land on the 1 of each drop.
  {
    ...clean('long-break', 142.06, 180, LONG_BREAK),
    phrases: LONG_BREAK_PHRASES,
    expect: MARKED_RIGHT,
  },
  // A real track whose tempo climbs for some ten seconds across the end of the last break
  // and into the outro, readings still on the climb after the break, then holds, so the outro,
  // where the DJ mixes out, sits ~22 ms ahead of a grid right for the rest of the track
  // (gridEdit.test.ts). The audit dropped those forty seconds as another instrument (gridAudit.ts,
  // KEPT_SHARE), and zones fitted each on their own jumped 12-16 ms where the audio bends. A
  // correct app calls the grid partly off; following the bend takes stretches, so the batch
  // leaves the grid of one tempo for the DJ, and the editor bends it into the outro.
  {
    id: 'splice-in-gap-and-late-outro',
    bpm: 140,
    firstBeatMs: 300,
    sections: [
      { kind: 'kicks', bars: 16 },
      { kind: 'drop', bars: 32 },
      { kind: 'break', bars: 8 },
      { kind: 'drop', bars: 32 },
      { kind: 'break', bars: 16 },
      { kind: 'outro', bars: 24 },
    ],
    tempo: [
      { kind: 'ramp', fromBar: 100, toBar: 108, toBpm: 140.45 },
      { kind: 'zone', fromBar: 108, bpm: 140 },
    ],
    programGrid: { kind: 'nominalTempo' },
    // The same bound the app's own tests of that track hold a bend to (gridEdit.test.ts), judged
    // only on a saved grid.
    expect: { before: 'partial', ...SPLIT_ASIDE, jumpAfterMaxMs: 2 },
  },
  // A real track whose master was spliced in a 23 s break, so the kicks after it sit 13 ms
  // later and stay there. To a DJ a grid off over more than half the track, here the 55 % after the
  // splice, is a displaced grid, so a correct app calls it shifted (the verdict follows the
  // median, gridVerdictOf, gridAudit.ts:201-202). Stepping it at the splice takes a second stretch,
  // so the batch leaves it for the DJ; in the editor Auto steps it there, since bending through
  // the break would leave the minute after it off the kick (gridEdit.test.ts).
  {
    id: 'splice-in-gap',
    bpm: 140,
    firstBeatMs: 230,
    sections: [
      { kind: 'kicks', bars: 8 },
      { kind: 'drop', bars: 24 },
      { kind: 'break', bars: 14 },
      { kind: 'drop', bars: 32 },
      { kind: 'outro', bars: 8 },
    ],
    tempo: [{ kind: 'splice', atBar: 39, ms: 13 }],
    programGrid: { kind: 'nominalTempo' },
    expect: { before: 'shifted', ...SPLIT_ASIDE },
  },
  // A track of one tempo whose music sits a fraction of a beat later after its break, as a
  // master cut there would leave it: the grid fits one side and the 60 ms after it is a step,
  // not a drift. Following both sides takes a second stretch, which the batch never lays on a
  // grid of one tempo, so it leaves the track as it is for the DJ.
  {
    id: 'fixed-tempo-phase-jump',
    bpm: 140,
    firstBeatMs: 230,
    sections: [
      { kind: 'kicks', bars: 8 },
      { kind: 'drop', bars: 24 },
      { kind: 'break', bars: 14 },
      { kind: 'drop', bars: 32 },
      { kind: 'outro', bars: 8 },
    ],
    tempo: [{ kind: 'splice', atBar: 39, ms: 60 }],
    programGrid: { kind: 'nominalTempo' },
    expect: { before: 'shifted', ...SPLIT_ASIDE },
    knownGap: {
      grid:
        'With the tempo heard right the kicks after the break sit 60 ms off the line before ' +
        'it, past the eighth of a beat, 54 ms at 140, within which followed takes a reading ' +
        'with none before it to carry from (src/shared/gridEdit.ts:344-358), the same cause ' +
        'as mid-drop-phase-jump. Auto drops them and lays one tempo on the side before the ' +
        'break, the judgement finds it no better, and both the batch and the editor leave the ' +
        'grid and offer no split. Nothing is saved.',
    },
  },
  // The same step of 60 ms in the middle of a drop, with no break to hide it: the side before
  // it is shorter, and the batch should leave the grid for the DJ as above.
  {
    id: 'mid-drop-phase-jump',
    bpm: 140,
    firstBeatMs: 230,
    sections: [
      { kind: 'kicks', bars: 8 },
      { kind: 'drop', bars: 48 },
      { kind: 'outro', bars: 8 },
    ],
    tempo: [{ kind: 'splice', atBar: 16, ms: 60 }],
    programGrid: { kind: 'nominalTempo' },
    expect: { before: 'shifted', ...SPLIT_ASIDE },
    knownGap: {
      grid:
        'The fit takes its phase from the longer side after the step (fitBeatGrid, ' +
        'src/main/beatGrid.ts:227), so the readings before the step sit 59.2 ms off it. ' +
        'followed keeps a reading with none before it to carry from only within an eighth ' +
        'of a beat of that phase, 53.6 ms at 140 (src/shared/gridEdit.ts:356, and :333 on ' +
        'one tempo), so it drops them all; a step under an eighth passes there and is ' +
        'dropped by withoutExcursions instead, as a part of 27 s, under MAX_EXCURSION_MS ' +
        '(:374, :393, :425). Auto lays one tempo on the side after the step, 59 ms off over ' +
        'the first 27 s where the program grid was on, so the judgement sets it aside as no ' +
        'better (putsOffWhatWasOn, src/shared/gridAudit.ts:179; ' +
        'src/renderer/src/lib/gridAdjust.ts:207): nothing is saved and no split is offered.',
    },
  },
  // A real track (Music After Death, Di Carlo Roller Mix, 151 BPM) whose music comes back 175 ms
  // later after a pause before its chorus: 0.44 of a beat, so the off-beat hats after the pause
  // land 24 ms from where the kicks were before it. Read as an off-beat, the step puts the
  // grid after the pause on the hats, half a beat off the kicks. The batch leaves the grid
  // of one tempo for the DJ, and the split the editor lays has to follow the kicks.
  {
    id: 'near-half-beat-phase-jump',
    bpm: 151,
    firstBeatMs: 75,
    sections: [
      { kind: 'kicks', bars: 8 },
      { kind: 'drop', bars: 24 },
      { kind: 'break', bars: 14 },
      { kind: 'drop', bars: 32 },
      { kind: 'outro', bars: 8 },
    ],
    tempo: [{ kind: 'splice', atBar: 39, ms: 175 }],
    programGrid: { kind: 'nominalTempo' },
    expect: { before: 'shifted', ...SPLIT_ASIDE },
    knownGap: {
      grid:
        'Every reading past a quarter beat is folded half a beat: the fit readings in ' +
        'measuredSteady (src/shared/gridEdit.ts:328), the audit windows in kickedWindows ' +
        '(src/main/beatGrid.ts:455) and the check in heardWindows (src/shared/gridAudit.ts:78). ' +
        'The 175 ms step reads as -24 ms, so the split the editor lays puts the kicks after the ' +
        'pause half a beat off, and on one tempo the audit cannot see that the fit it saves is ' +
        'worse.',
    },
  },
  // A real track with an analog master that wanders some 10 ms either side of
  // the tempo on the record, back and forth, and speeds up to ~142.17 in its outro, read by
  // rekordbox at one tempo and 24 ms off in parts. Ramps up and down a quarter BPM every twelve
  // bars make the wander; it starts at the fast end so the wander is centred on the printed
  // tempo, as a ripple and not a drift. The printed tempo is right on the whole and off where
  // the audio wanders: the grid is partly off, and following the audio takes zones, which the
  // batch leaves to the DJ on a grid of one tempo.
  {
    id: 'analog-drift',
    bpm: 142,
    firstBeatMs: 210,
    sections: [
      { kind: 'kicks', bars: 16 },
      { kind: 'drop', bars: 32 },
      { kind: 'break', bars: 8 },
      { kind: 'drop', bars: 32 },
      { kind: 'outro', bars: 16 },
    ],
    tempo: [
      { kind: 'zone', fromBar: 0, bpm: 142.25 },
      ...[12, 24, 36, 48, 60, 72, 84].map(
        (toBar, i): TempoChange => ({
          kind: 'ramp',
          fromBar: toBar - 12,
          toBar,
          toBpm: i % 2 === 0 ? 141.75 : 142.25,
        }),
      ),
      { kind: 'ramp', fromBar: 84, toBar: 88, toBpm: 142 },
      { kind: 'ramp', fromBar: 88, toBar: 92, toBpm: 142.17 },
    ],
    programGrid: { kind: 'nominalTempo' },
    expect: { before: 'partial', ...SPLIT_ASIDE },
    knownGap: {
      grid:
        'The audit hears the wander peak at 9.5 ms over four windows on whole milliseconds ' +
        '(9.8 on the decimals), which gridVerdictOf rounds to no more than the 10 ms tolerance ' +
        '(src/shared/gridAudit.ts:203-204), and the outro running ahead passes 10 ms only in ' +
        'the last three windows, fewer than SUSTAINED_WINDOWS (:46, :131-137), so the grid reads ' +
        'fine and stays 22 ms off at the end.',
    },
  },
  // A real track at 138.93 with a minute and a half at ~138.65, so its
  // kicks fall 2 ms a second behind a one-tempo grid, some 200 ms by the end of it, and stay
  // there. Auto dropped every reading past an eighth of a beat and left that minute 13-30 ms off
  // (gridEdit.ts, followed). To a DJ a grid off over more than half the track, here from bar 40
  // on, 69 % of it, is a displaced grid, so a correct app calls it shifted (the verdict follows
  // the median, gridVerdictOf, gridAudit.ts:201-202). Following the stretch takes zones, which the
  // batch leaves to the DJ on a grid of one tempo.
  {
    id: 'long-stretch-other-tempo',
    bpm: 138.93,
    firstBeatMs: 260,
    sections: [
      { kind: 'kicks', bars: 8 },
      { kind: 'drop', bars: 32 },
      { kind: 'kicks', bars: 55 },
      { kind: 'drop', bars: 24 },
      { kind: 'outro', bars: 8 },
    ],
    tempo: [
      { kind: 'zone', fromBar: 40, bpm: 138.65 },
      { kind: 'zone', fromBar: 95, bpm: 138.93 },
    ],
    programGrid: { kind: 'nominalTempo' },
    expect: { before: 'shifted', ...SPLIT_ASIDE },
    knownGap: {
      grid:
        'The stretch drifts 6.2-7.7 ms from one audit window to the next, within JUMP_MS ' +
        '(src/shared/gridAudit.ts:105-106), so the check follows it as one run out to 173 ms, ' +
        'and the step of 8.5 ms where it ends opens a run held 26 ms off that is kept as the ' +
        'outro (:111-113, :119). With 21 windows on the grid before the stretch the median reads ' +
        '-0.7 ms (:138), and the far end of the run makes the grid that is off for 69 % of ' +
        'the track partial at 146 ms (152 on the decimals), not shifted (:131-137, :201-204). ' +
        'The one tempo the editor lays at the playhead at mid-track reads closer, 79.2 ms off ' +
        'at p90 where the grid was 191.87, but puts the three readings of the intro some ' +
        '100 ms off, past an eighth of a beat, where the program grid was on, so it is set ' +
        'aside as no better and nothing is saved (putsOffWhatWasOn, ' +
        'src/shared/gridAudit.ts:179, :213-214).',
    },
  },
  // A real track with two minutes without a kick, the tempo ramping on both sides of it, so
  // the kicks after the gap miss a line carried through it by some 170 ms, where a steady
  // track's reading noise misses by 26 ms (gridEdit.ts, LONG_GAP_MS). The grid holds the tempo
  // before the gap; stepping or bending to the kicks after it takes stretches, so the batch
  // leaves it to the DJ, who sees in the editor the split Auto lays there.
  {
    id: 'long-gap-with-noise',
    bpm: 140,
    firstBeatMs: 340,
    sections: [
      { kind: 'kicks', bars: 16 },
      { kind: 'drop', bars: 16 },
      { kind: 'break', bars: 70 },
      { kind: 'drop', bars: 24 },
    ],
    tempo: [{ kind: 'ramp', fromBar: 28, toBar: 108, toBpm: 140.25 }],
    programGrid: { kind: 'nominalTempo' },
    expect: { before: 'partial', ...SPLIT_ASIDE },
    knownGap: {
      grid:
        'The kicks after the gap sit 112 to 166 ms off the line carried through it at the ' +
        'tempo heard before it, 139.998, past the eighth of a beat within which followed takes ' +
        'a reading with none before it to carry from (src/shared/gridEdit.ts:344-358). Auto ' +
        'drops them and lays one tempo through the gap that misses them, the judgement finds ' +
        'it no better, and both the batch and the editor leave the grid and offer no split.',
    },
  },
  // The two ends of the tempos a DJ plays, where the detector may fold to double or half.
  clean('tempo-70', 70, 400, [
    { kind: 'kicks', bars: 8 },
    { kind: 'drop', bars: 16 },
    { kind: 'outro', bars: 8 },
  ]),
  clean('tempo-190', 190, 90),
  // Three beats to the bar. Every grid in the app counts four, so the 1 drifts a beat each bar;
  // the lines themselves are right and must be left where they are.
  {
    ...clean('three-four', 128, 250, [
      { kind: 'kicks', bars: 24 },
      { kind: 'drop', bars: 48 },
      { kind: 'outro', bars: 24 },
    ]),
    meter: '3/4',
  },
  // Nothing in the track says where a beat is: a correct app says it cannot measure, never that
  // the grid is perfect. Every window of the pad is ambiguous at most of the audit's offsets,
  // on rekordbox's whole-millisecond beats and on the decimals of the single-tempo variants
  // alike; the kick test that lets a kickless track through is judged by kickless-claps.
  {
    ...clean('no-kick', 128, 250, [
      { kind: 'pads', bars: 32 },
      { kind: 'break', bars: 32 },
    ]),
    expect: { before: 'unmeasured', outcome: 'unmeasured' },
  },
  // A track with no kick whose hats and claps still mark every beat: a hat on each beat and a
  // clap on 2 and 4. There is no kick to measure a grid against, so a correct app
  // says it cannot measure, as for a track with no beat at all.
  {
    ...clean('kickless-claps', 124, 300, [
      { kind: 'kicks', bars: 16 },
      { kind: 'kicks', bars: 24 },
      { kind: 'outro', bars: 16 },
    ]),
    percussion: { kickless: true },
    expect: { before: 'unmeasured', outcome: 'unmeasured' },
    knownGap: {
      grid:
        "The kick test keeps every window whose low rise reaches half the track's own median " +
        '(src/main/beatGrid.ts:472-473), so in a track with no kick at all the windows of hats ' +
        'and claps pass as kicked, and they are enough for the check to measure ' +
        '(src/shared/gridAudit.ts:72): the grid reads fine and is left as if a kick vouched for it.',
    },
  },
]

// The public engine only reads rekordbox phrases, so each cue recipe carries the ones rekordbox
// would put on it: a chorus where a drop enters.
const CUE_RECIPES: Recipe[] = [
  {
    ...clean('textbook', 128, 250, TEXTBOOK),
    phrases: [
      { bar: 0, kind: 'intro' },
      { bar: 16, kind: 'down' },
      { bar: 24, kind: 'chorus' },
      { bar: 56, kind: 'down' },
      { bar: 64, kind: 'chorus' },
      { bar: 80, kind: 'outro' },
    ],
    // Drops at bars 24 and 64.
    handCues: {
      // Mix in 64: a hot cue 16 bars before each drop, stopping at the previous mark, and a CALL
      // on the drop.
      'mix-in': [
        { bar: 8, place: 'hot' },
        { bar: 24, place: 'call' },
        { bar: 48, place: 'hot' },
        { bar: 64, place: 'call' },
      ],
      // Mix in 32: the same, 8 bars before each drop.
      'mix-in-32': [
        { bar: 16, place: 'hot' },
        { bar: 24, place: 'call' },
        { bar: 56, place: 'hot' },
        { bar: 64, place: 'call' },
      ],
      // Mix in 64 x3: a hot cue and a CALL 16, 32 and 48 bars before each drop, stopping at the
      // previous mark and the start of the track; the first drop has room for one, the second
      // stops at the first drop after two.
      'mix-in-3x64': [
        { bar: 8, place: 'both' },
        { bar: 24, place: 'call' },
        { bar: 32, place: 'both' },
        { bar: 48, place: 'both' },
        { bar: 64, place: 'call' },
      ],
    },
    expect: MARKED_RIGHT,
  },
  // Real tracks carried a cue before anything sounds. Five seconds of silence and a
  // drop twelve bars in: at 180 the drop's 16-bar countdown lands in the silence (at 128 it would
  // fall before the file and the flow drops it). The rules count from the drop and never look
  // where the sound starts (cueRules.ts). A correct app places the rest and leaves no cue in
  // silence; the bench never expects one there (cueRun.ts), so that app is perfect here.
  {
    ...clean('silence-then-early-drop', 180, 500, [
      { kind: 'kicks', bars: 12 },
      { kind: 'drop', bars: 32 },
      { kind: 'break', bars: 8 },
      { kind: 'drop', bars: 32 },
      { kind: 'outro', bars: 16 },
    ]),
    leadSilenceMs: 5000,
    phrases: [
      { bar: 0, kind: 'intro' },
      { bar: 12, kind: 'chorus' },
      { bar: 44, kind: 'down' },
      { bar: 52, kind: 'chorus' },
      { bar: 84, kind: 'outro' },
    ],
    // Drops at bars 12 and 52; four bars before the first one is silence.
    handCues: {
      // Mix in 64: no countdown where nothing plays, so the first drop only gets its CALL.
      'mix-in': [
        { bar: 12, place: 'call' },
        { bar: 36, place: 'hot' },
        { bar: 52, place: 'call' },
      ],
      // Mix in 32: 8 bars before each drop, inside the music both times.
      'mix-in-32': [
        { bar: 4, place: 'hot' },
        { bar: 12, place: 'call' },
        { bar: 44, place: 'hot' },
        { bar: 52, place: 'call' },
      ],
      // Mix in 64 x3: nothing before the first drop, and 16 and 32 bars before the second,
      // where 48 would pass the first drop.
      'mix-in-3x64': [
        { bar: 12, place: 'call' },
        { bar: 20, place: 'both' },
        { bar: 36, place: 'both' },
        { bar: 52, place: 'call' },
      ],
      // My flow: the same countdowns, and the start cue (hot cue and CALL) on the first beat
      // that sounds, as no other cue comes before the first drop.
      [MY_FLOW_ID]: [
        { bar: 0, place: 'both' },
        { bar: 12, place: 'call' },
        { bar: 20, place: 'both' },
        { bar: 36, place: 'both' },
        { bar: 52, place: 'call' },
      ],
    },
    expect: MARKED_RIGHT,
  },
  // A real track whose grid starts three empty beats before the music (cueRules.ts,
  // firstBeatOf). A flow with a start cue must put it on the first beat that sounds, never on
  // the grid's first line, where the deck would start on nothing.
  {
    ...clean('silent-beats-before-music', 138.93, 0, [
      { kind: 'kicks', bars: 8 },
      { kind: 'drop', bars: 32 },
      { kind: 'break', bars: 8 },
      { kind: 'drop', bars: 16 },
      { kind: 'outro', bars: 8 },
    ]),
    leadSilenceMs: 1300,
    phrases: [
      { bar: 0, kind: 'intro' },
      { bar: 8, kind: 'chorus' },
      { bar: 40, kind: 'down' },
      { bar: 48, kind: 'chorus' },
      { bar: 64, kind: 'outro' },
    ],
    // Drops at bars 8 and 48.
    handCues: {
      // My flow: a hot cue and a CALL 16, 32 and 48 bars before each drop, stopping at the
      // track's start and at the previous mark, a CALL on each drop, and the start cue on the
      // first beat that sounds, as nothing comes before the first drop.
      [MY_FLOW_ID]: [
        { bar: 0, place: 'both' },
        { bar: 8, place: 'call' },
        { bar: 16, place: 'both' },
        { bar: 32, place: 'both' },
        { bar: 48, place: 'call' },
      ],
    },
    expect: MARKED_RIGHT,
  },
  // An intro of pads that swells for half a minute before the first kick: the cues still belong
  // on the drops, not on the rise.
  {
    ...clean('slow-rise-intro', 128, 250, [
      { kind: 'pads', bars: 8 },
      { kind: 'build', bars: 16 },
      { kind: 'drop', bars: 16 },
      { kind: 'break', bars: 8 },
      { kind: 'drop', bars: 16 },
      { kind: 'outro', bars: 8 },
    ]),
    phrases: [
      { bar: 0, kind: 'intro' },
      { bar: 8, kind: 'up' },
      { bar: 24, kind: 'chorus' },
      { bar: 40, kind: 'down' },
      { bar: 48, kind: 'chorus' },
      { bar: 64, kind: 'outro' },
    ],
    expect: MARKED_RIGHT,
  },
  // A real track whose hot cue A and memory cue sat on beat 3, two beats before the bar
  // where the music enters, the only track of MDT-2 with cues off the 1. The program's grid
  // counts the true 1 as its 3; its lines are on the kicks. A correct app puts the cues on the 1
  // the music enters on.
  {
    ...clean('bar-on-beat-3', 142.06, 180, LONG_BREAK),
    programGrid: { kind: 'barOn', beat: 3 },
    phrases: LONG_BREAK_PHRASES,
    // Drops at bars 12, 36 and 76, all on the true 1; the track starts 12 bars before the first.
    handCues: {
      // Mix in 64: 16 bars before the first drop is before the track, so it only gets its CALL.
      'mix-in': [
        { bar: 12, place: 'call' },
        { bar: 20, place: 'hot' },
        { bar: 36, place: 'call' },
        { bar: 60, place: 'hot' },
        { bar: 76, place: 'call' },
      ],
      // Mix in 32: 8 bars before each drop, all inside the track and after the previous drop.
      'mix-in-32': [
        { bar: 4, place: 'hot' },
        { bar: 12, place: 'call' },
        { bar: 28, place: 'hot' },
        { bar: 36, place: 'call' },
        { bar: 68, place: 'hot' },
        { bar: 76, place: 'call' },
      ],
      // Mix in 64 x3: each countdown stops at the drop before it, so one before bar 36 and two
      // before bar 76.
      'mix-in-3x64': [
        { bar: 12, place: 'call' },
        { bar: 20, place: 'both' },
        { bar: 36, place: 'call' },
        { bar: 44, place: 'both' },
        { bar: 60, place: 'both' },
        { bar: 76, place: 'call' },
      ],
    },
    expect: MARKED_RIGHT,
    knownGap: {
      cuesBasic:
        "The public engine puts each drop on the program's downbeat nearest its chorus phrase " +
        '(src/shared/autoCue/basic.ts:14), two beats from the true 1 the program counts as ' +
        'its 3, and the flow steps whole bars of that grid from there ' +
        '(src/shared/cueRules.ts:322), so no cue lands on the 1.',
    },
  },
  // Drops 8 and then 16 bars apart: closer than the public engine's MIN_BARS_APART and than the
  // flow's 16-bar countdown, so a drop must not be lost nor one countdown land on the other.
  {
    ...clean('two-breaks-8-and-16', 128, 250, [
      { kind: 'kicks', bars: 16 },
      { kind: 'break', bars: 8 },
      { kind: 'drop', bars: 4 },
      { kind: 'break', bars: 4 },
      { kind: 'drop', bars: 8 },
      { kind: 'break', bars: 8 },
      { kind: 'drop', bars: 32 },
      { kind: 'outro', bars: 8 },
    ]),
    phrases: [
      { bar: 0, kind: 'intro' },
      { bar: 16, kind: 'down' },
      { bar: 24, kind: 'chorus' },
      { bar: 28, kind: 'down' },
      { bar: 32, kind: 'chorus' },
      { bar: 40, kind: 'down' },
      { bar: 48, kind: 'chorus' },
      { bar: 80, kind: 'outro' },
    ],
    expect: MARKED_RIGHT,
    knownGap: {
      cuesBasic:
        'The public engine skips a chorus fewer than MIN_BARS_APART bars after the last drop ' +
        'it kept (src/shared/autoCue/basic.ts:16), so the drop eight bars after the first is ' +
        'never proposed and its cues are missing.',
    },
  },
  // rekordbox labels the second break a chorus and runs it into the drop after it: a drop
  // proposed there would cue a break, and the real drop eight bars later must still be marked.
  {
    ...clean('break-labelled-chorus', 128, 250, TEXTBOOK),
    phrases: [
      { bar: 0, kind: 'intro' },
      { bar: 16, kind: 'down' },
      { bar: 24, kind: 'chorus' },
      { bar: 56, kind: 'chorus' },
      { bar: 64, kind: 'chorus' },
      { bar: 80, kind: 'outro' },
    ],
    expect: MARKED_RIGHT,
    knownGap: {
      cuesBasic:
        'The public engine proposes only the first of consecutive chorus phrases ' +
        '(src/shared/autoCue/basic.ts:13), so it cues the break rekordbox labels a chorus and ' +
        'skips the real drop eight bars later.',
    },
  },
  // A DJ tool with kicks and a break but no drop: nothing to propose, and nothing proposed is
  // the right answer. Many DJs would call the kick coming back after the break a drop, but
  // nothing new enters there, so the expectation stays empty.
  {
    ...clean('no-drop', 128, 250, [
      { kind: 'kicks', bars: 32 },
      { kind: 'break', bars: 8 },
      { kind: 'kicks', bars: 32 },
      { kind: 'outro', bars: 16 },
    ]),
    phrases: [
      { bar: 0, kind: 'intro' },
      { bar: 32, kind: 'down' },
      { bar: 40, kind: 'up' },
      { bar: 72, kind: 'outro' },
    ],
    expect: MARKED_RIGHT,
  },
  // A drop eight bars in: the 16-bar countdown would fall before the file, and the flow must
  // place what fits without throwing the rest off.
  {
    ...clean('short-intro', 128, 250, [
      { kind: 'kicks', bars: 8 },
      { kind: 'drop', bars: 32 },
      { kind: 'break', bars: 8 },
      { kind: 'drop', bars: 32 },
      { kind: 'outro', bars: 8 },
    ]),
    phrases: [
      { bar: 0, kind: 'intro' },
      { bar: 8, kind: 'chorus' },
      { bar: 40, kind: 'down' },
      { bar: 48, kind: 'chorus' },
      { bar: 80, kind: 'outro' },
    ],
    expect: MARKED_RIGHT,
  },
  // The textbook track on a grid 15 ms late: the cues must land on the kicks, not 15 ms after.
  // Only the editor fits the grid before placing suggestions, and only when its check calls the
  // grid off and the grid toggle stays pressed (gridOffered, CuesSection.tsx). Auto mark in a
  // batch (renderer/src/lib/cueAutoMark.ts) and on new tracks (shared/autoMarkNew.ts) never
  // consult the grid check and place the cues on the program's grid as it is: the gap is theirs.
  {
    ...clean('grid-15-late', 128, 250, TEXTBOOK),
    programGrid: { kind: 'shifted', ms: 15 },
    phrases: [
      { bar: 0, kind: 'intro' },
      { bar: 16, kind: 'down' },
      { bar: 24, kind: 'chorus' },
      { bar: 56, kind: 'down' },
      { bar: 64, kind: 'chorus' },
      { bar: 80, kind: 'outro' },
    ],
    expect: { before: 'shifted', ...FIXED, cues: { perfect: true, inSilence: 0 } },
    knownGap: {
      cuesBasic:
        "Auto mark places the cues on the program's grid as it is and never asks the grid " +
        'check (src/shared/autoMarkNew.ts:33), so every cue sits on a late line, 15 ms after ' +
        'its kick.',
    },
  },
]

export const CORE_RECIPES: Recipe[] = [...GRID_RECIPES, ...CUE_RECIPES]

export const SWEEP_RECIPES: Recipe[] = [
  // Five minutes of pads before the first kick: the grid must hold from where the kicks start.
  clean('pads-intro-5min', 128, 250, [
    { kind: 'pads', bars: 160 },
    { kind: 'kicks', bars: 16 },
    { kind: 'drop', bars: 32 },
    { kind: 'outro', bars: 16 },
  ]),
  // A forty-minute mix recorded as one file: a right grid must stay right all the way.
  clean('forty-minutes', 128, 250, [
    { kind: 'kicks', bars: 16 },
    ...Array.from({ length: 20 }, (): Section[] => [
      { kind: 'drop', bars: 48 },
      { kind: 'break', bars: 16 },
    ]).flat(),
    { kind: 'outro', bars: 16 },
  ]),
]

const SWEEP_BPMS = [124, 128, 138, 140, 150]
const SWEEP_FIRST_BEAT_OFFSETS_MS = [0, 137, 411]
const SWEEP_SEEDS = [1, 2, 3]

// A part at another tempo is defined against the track's tempo, so it moves with it.
function scaled(change: TempoChange, ratio: number): TempoChange {
  if (change.kind === 'zone') return { ...change, bpm: change.bpm * ratio }
  if (change.kind === 'ramp') return { ...change, toBpm: change.toBpm * ratio }
  return change
}

export function sweepOf(recipe: Recipe): Recipe[] {
  return SWEEP_BPMS.flatMap((bpm) =>
    SWEEP_FIRST_BEAT_OFFSETS_MS.flatMap((offset) =>
      SWEEP_SEEDS.map((seed) => ({
        ...recipe,
        id: `${recipe.id}@${bpm}+${offset}#${seed}`,
        bpm,
        firstBeatMs: recipe.firstBeatMs + offset,
        seed,
        ...(recipe.tempo && { tempo: recipe.tempo.map((c) => scaled(c, bpm / recipe.bpm)) }),
      })),
    ),
  )
}
