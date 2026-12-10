import { describe, expect, it } from 'vitest'
import { ALL_SLOTS, HOT_KINDS } from '../../../shared/cueRules'
import { TRAKTOR_CUE_COLOR, TRAKTOR_SLOTS } from '../../../shared/traktorContent'
import { CUE_PROGRAMS, cueProgramOf } from './cuePrograms'

describe('CUE_PROGRAMS keeps what the cue editor does for each DJ program', () => {
  it('gives rekordbox every slot and the ten CALLs it shows, reads its stored waveform, fills a missing grid with Surco’s, lets the DJ colour cues and keeps its CALLs', () => {
    expect(CUE_PROGRAMS.rekordbox).toEqual({
      slots: { ...ALL_SLOTS, calls: 10 },
      readsAudio: false,
      surcoGrid: true,
      provisionalHelp: 'editor.cues.provisional.help',
      writesCalls: true,
      fixedColour: null,
      colourHelp: null,
      collectionGate: null,
      callsNote: null,
      runningNote: null,
      saveAllKey: 'editor.cues.saveAll',
      fixedGrid: null,
      takesFlows: true,
      twinsOnSurcoGrid: false,
    })
  })

  it('gives Traktor only its own slots, reads the audio, fills a missing grid with Surco’s, paints every cue its blue and waits for a confirmed collection', () => {
    expect(CUE_PROGRAMS.traktor).toEqual({
      slots: TRAKTOR_SLOTS,
      readsAudio: true,
      surcoGrid: true,
      provisionalHelp: null,
      writesCalls: false,
      fixedColour: TRAKTOR_CUE_COLOR,
      colourHelp: 'editor.cues.traktor.colours',
      collectionGate: 'traktor',
      callsNote: { key: 'editor.cues.traktor.calls', testId: 'cues-traktor-calls' },
      runningNote: null,
      saveAllKey: 'editor.cues.traktor.saveAll',
      fixedGrid: null,
      takesFlows: true,
      twinsOnSurcoGrid: false,
    })
  })

  it('gives Engine DJ every slot, reads the audio, never measures Surco’s grid and warns its CALLs are not kept', () => {
    expect(CUE_PROGRAMS.engine).toEqual({
      slots: ALL_SLOTS,
      readsAudio: true,
      surcoGrid: false,
      provisionalHelp: null,
      writesCalls: false,
      fixedColour: null,
      colourHelp: null,
      collectionGate: null,
      callsNote: { key: 'editor.cues.engine.calls', testId: 'cues-engine-calls' },
      runningNote: null,
      saveAllKey: 'editor.cues.engine.saveAll',
      fixedGrid: null,
      takesFlows: true,
      twinsOnSurcoGrid: false,
    })
  })

  it('gives Serato its eight hot cues and a free colour, reads the audio, keeps Serato’s grid, warns its CALLs are not kept and that changes wait while Serato is open', () => {
    expect(CUE_PROGRAMS.serato).toEqual({
      slots: { kinds: HOT_KINDS, pairCalls: false },
      readsAudio: true,
      surcoGrid: false,
      provisionalHelp: null,
      writesCalls: false,
      fixedColour: null,
      colourHelp: null,
      collectionGate: null,
      callsNote: { key: 'editor.cues.serato.calls', testId: 'cues-serato-calls' },
      runningNote: { key: 'editor.cues.serato.waiting', testId: 'cues-serato-waiting' },
      saveAllKey: 'editor.cues.serato.saveAll',
      fixedGrid: 'editor.cues.grid.serato',
      takesFlows: true,
      twinsOnSurcoGrid: false,
    })
  })
})

describe('cueProgramOf picks the entry by the track’s program', () => {
  it('lets a cue flow reach VirtualDJ, and places it on Surco’s grid where VirtualDJ has not analysed the track, since VirtualDJ counts on Surco’s clock', () => {
    expect(CUE_PROGRAMS.virtualdj.takesFlows).toBe(true)
    expect(CUE_PROGRAMS.virtualdj.twinsOnSurcoGrid).toBe(true)
  })

  it('opens a track VirtualDJ has not scanned on Surco’s grid, with a help that names VirtualDJ and promises no later move', () => {
    expect(CUE_PROGRAMS.virtualdj.surcoGrid).toBe(true)
    expect(CUE_PROGRAMS.virtualdj.provisionalHelp).toBe('editor.cues.virtualdj.provisionalHelp')
  })

  it('gives a Traktor track the Traktor slots', () => {
    expect(cueProgramOf('traktor:x').slots).toBe(TRAKTOR_SLOTS)
  })

  it('reads the audio of an Engine DJ track', () => {
    expect(cueProgramOf('engine:1').readsAudio).toBe(true)
  })

  it('reads the stored waveform of a rekordbox track', () => {
    expect(cueProgramOf('1').readsAudio).toBe(false)
  })
})
