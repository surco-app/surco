export const QUIT_ASK = 'quit:ask'
export const QUIT_SEEN = 'quit:seen'
export const QUIT_ANSWER = 'quit:answer'
export const QUIT_WITHDRAWN = 'quit:withdrawn'

export interface QuitAsk {
  id: number
  running: number
  exporting: boolean
  playing: boolean
  recording: boolean
}

export interface QuitApi {
  onAsk(cb: (question: QuitAsk) => void): () => void
  onWithdrawn(cb: (id: number) => void): () => void
  seen(id: number): void
  answer(id: number, quit: boolean): void
}
