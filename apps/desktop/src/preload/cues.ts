import type { IpcRenderer } from 'electron'
import type { CuesApi } from './api'

export function createCuesApi(ipc: Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>): CuesApi {
  return {
    trackCues: (contentId) => ipc.invoke('cues:trackCues', contentId),
    liveCues: (contentIds) => ipc.invoke('cues:liveCues', contentIds),
    silentCues: (contentIds) => ipc.invoke('cues:silentCues', contentIds),
    waveDetail: (contentId) => ipc.invoke('cues:waveDetail', contentId),
    waveFine: (contentId) => ipc.invoke('cues:waveFine', contentId),
    analysisShift: (contentId) => ipc.invoke('cues:analysisShift', contentId),
    dropInput: (contentId) => ipc.invoke('cues:dropInput', contentId),
    twins: (file) => ipc.invoke('cues:twins', file),
    auditionLead: (contentId) => ipc.invoke('cues:auditionLead', contentId),
    deckLead: (contentId) => ipc.invoke('cues:deckLead', contentId),
    surcoGrid: (contentId) => ipc.invoke('cues:surcoGrid', contentId),
    gridFit: (contentId, priority = 'high') => ipc.invoke('cues:gridFit', contentId, priority),
    gridAudit: (contentId, beats, priority = 'high', asWritten = false) =>
      ipc.invoke('cues:gridAudit', contentId, beats, priority, asWritten),
    queued: (contentId) => ipc.invoke('cues:queued', contentId),
    undo: (contentId) => ipc.invoke('cues:undo', contentId),
    answerRelocated: (ref, audio) => ipc.invoke('cues:answerRelocated', ref, audio),
    save: (reqs, opts) => ipc.invoke('cues:save', reqs, opts),
    settle: (contentId) => ipc.invoke('cues:settle', contentId),
    stopHearing: (file) => ipc.invoke('cues:stopHearing', file),
    saveComments: (items, toFile) => ipc.invoke('cues:saveComments', items, toFile),
    cancelComments: () => ipc.invoke('cues:cancelComments'),
    onCommentProgress: (cb) => {
      const listener = (_e: unknown, p: { done: number; total: number }): void => cb(p)
      ipc.on('cues:commentProgress', listener)
      return () => ipc.removeListener('cues:commentProgress', listener)
    },
  }
}
