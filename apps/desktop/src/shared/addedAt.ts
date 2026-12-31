// The date a program or Music added a track, from its text. One with a day alone is that day
// here, where Date.parse would take it for midnight in London, the day before in America.
export function parseAdded(text: string): number {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  return day ? new Date(+day[1], +day[2] - 1, +day[3]).getTime() : Date.parse(text)
}
