// Where a place in the list ends up once the rows that stood at `positions` are back in it.
export const placeWith = (positions: number[], at: number): number =>
  positions
    .toSorted((a, b) => a - b)
    .reduce((place, back) => (back <= place ? place + 1 : place), at)

// The places of rows that left together, once the rows at `gone` have left the list too. Each
// place counts the rows that left with it, and `gone` counts none of them.
export const placesWithout = (positions: number[], gone: number[]): number[] =>
  positions.map((place) => {
    const beside = place - positions.filter((other) => other < place).length
    return place - gone.filter((other) => other < beside).length
  })
