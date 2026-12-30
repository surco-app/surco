import { describe, expect, it } from 'vitest'
import { placesWithout, placeWith } from './listPlaces'

const LIST = [...'abcdef']
const without = (list: string[], rows: string[]) => list.filter((row) => !rows.includes(row))
const placesOf = (list: string[], rows: string[]) => rows.map((row) => list.indexOf(row))
const putBack = (list: string[], rows: string[], places: number[]) => {
  const back = [...list]
  for (const { row, at } of rows
    .map((row, i) => ({ row, at: places[i] }))
    .sort((a, b) => a.at - b.at))
    back.splice(at, 0, row)
  return back
}
const PAIRS = LIST.flatMap((a, i) => LIST.slice(i + 1).map((b) => [a, b]))

// Two gestures, undone in the order they were not made in: whichever rows they took, the list
// has to read as if only the other one had ever happened, and then as it was.
describe('rows of two removals put back in the order they left', () => {
  it.each(
    PAIRS.flatMap((first) =>
      PAIRS.filter((second) => !second.some((row) => first.includes(row))).map((second) => ({
        first,
        second,
      })),
    ),
  )('$first, then $second', ({ first, second }) => {
    const afterFirst = without(LIST, first)
    const left = without(afterFirst, second)
    const firstAt = placesOf(LIST, first)
    const secondAt = placesOf(afterFirst, second)
    const firstBack = putBack(left, first, placesWithout(firstAt, secondAt))
    expect(firstBack).toEqual(without(LIST, second))
    const secondNow = secondAt.map((at) => placeWith(firstAt, at))
    expect(putBack(firstBack, second, secondNow)).toEqual(LIST)
  })
})
