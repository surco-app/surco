import { camelotDistance, camelotOf } from './camelot'

export function keysFit(a: string | undefined, b: string | undefined): boolean {
  const distance = camelotDistance(camelotOf(a), camelotOf(b))
  return distance !== null && distance <= 1
}
