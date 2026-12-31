// Where the press of a count leads, so it never ends in a view without one of the rows it counts.
export async function countPlace<T>({
  left,
  here,
  began,
}: {
  left: (row: T) => boolean
  // The rows of the list the DJ has, whatever stands over it.
  here: T[]
  // Those of the list the run began in, read now: it may have lost them since.
  began: () => Promise<T[]>
}): Promise<'here' | 'began' | 'activity'> {
  if (here.some(left)) return 'here'
  const rows = await began().catch((): T[] => [])
  return rows.some(left) ? 'began' : 'activity'
}
