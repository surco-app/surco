import { expect, it } from 'vitest'
import { keepUnanswered, unansweredSave } from './unansweredSaves'

// ⌘Z waits for the last save sent of a track: forgotten when an earlier one is answered, the press
// would take back whatever is under it.
it('keeps the last save of a track until its own answer, whatever is answered before', async () => {
  let first = (): void => {}
  let second = (): void => {}
  const one = keepUnanswered('1', 1, new Promise((resolve) => (first = resolve)))
  const two = keepUnanswered('1', 2, new Promise((resolve) => (second = resolve)))
  first()
  await one
  expect(unansweredSave('1')?.at).toBe(2)
  second()
  await two
  expect(unansweredSave('1')).toBeUndefined()
})
