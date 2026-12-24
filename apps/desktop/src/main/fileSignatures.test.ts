import { describe, expect, it, vi } from 'vitest'
import { createFileSignatures } from './fileSignatures'

// Measured 01/11 on a 2041-track Music library on a NAS: every cache lookup asked the NAS
// for the file's date first, and those 2041 questions held the list's tags back 11-19 s.
// With the dates seen last time the same lookups took 0.55 s.
function setup(saved: Record<string, number> = {}, onDisk: Record<string, number> = {}) {
  const disk = { ...onDisk }
  const look = async (path: string) => {
    if (!(path in disk)) throw Object.assign(new Error('gone'), { code: 'ENOENT' })
    return { mtimeMs: disk[path] }
  }
  const stat = vi.fn(look)
  const deferred: (() => Promise<void>)[] = []
  const onChanged = vi.fn()
  const save = vi.fn()
  const verifyStat = vi.fn(look)
  const signatures = createFileSignatures({
    load: () => saved,
    save,
    stat,
    verifyStat,
    onChanged,
    defer: (run) => deferred.push(run),
  })
  const verify = async () => {
    while (deferred.length > 0) await deferred.shift()?.()
  }
  return { signatures, stat, verifyStat, onChanged, save, disk, verify }
}

describe('fileSignatures', () => {
  it('answers a date seen last time without asking the disk', async () => {
    const { signatures, stat } = setup({ '/nas/a.wav': 100 }, { '/nas/a.wav': 100 })

    expect(await signatures.mtimeOf('/nas/a.wav')).toBe(100)
    expect(stat).not.toHaveBeenCalled()
  })

  it('asks the disk once for a file never seen and remembers the answer', async () => {
    const { signatures, stat, save } = setup({}, { '/nas/a.wav': 100 })

    expect(await signatures.mtimeOf('/nas/a.wav')).toBe(100)
    expect(await signatures.mtimeOf('/nas/a.wav')).toBe(100)

    expect(stat).toHaveBeenCalledOnce()
    signatures.flush()
    expect(save).toHaveBeenLastCalledWith({ '/nas/a.wav': 100 })
  })

  // The list's peeks ask for a few thousand dates at once: through the shared stat queue they
  // leave libuv's threads to every other read, which otherwise waited seconds behind a NAS.
  // A caller that names no way of asking is one waiting on the answer now (a wave, a write):
  // it goes ahead of the queue, but still through it, since a direct stat beside three that hang
  // on an unanswering NAS took libuv's last thread from every local read for a minute.
  it('asks the disk for a file never seen the way its caller asks, ahead of the queue when it names none', async () => {
    const { signatures, stat } = setup({}, { '/nas/a.wav': 100, '/nas/b.wav': 200 })

    await signatures.mtimeOf('/nas/a.wav', { urgent: false })
    await signatures.mtimeOf('/nas/b.wav')

    expect(stat).toHaveBeenNthCalledWith(1, '/nas/a.wav', { urgent: false })
    expect(stat).toHaveBeenNthCalledWith(2, '/nas/b.wav', { urgent: true })
  })

  it('asks a fresh date and a change before a write ahead of the queue as well', async () => {
    const { signatures, stat } = setup({ '/nas/a.wav': 100 }, { '/nas/a.wav': 100 })

    await signatures.fresh('/nas/a.wav')
    await signatures.changed('/nas/a.wav')

    expect(stat).toHaveBeenNthCalledWith(1, '/nas/a.wav', { urgent: true })
    expect(stat).toHaveBeenNthCalledWith(2, '/nas/a.wav', { urgent: true })
  })

  // The list peeks three caches of each track at once: three questions to the NAS for one date.
  it('asks the disk once for a file never seen that is looked up several times at once', async () => {
    const { signatures, stat } = setup({}, { '/nas/a.wav': 100 })

    const dates = await Promise.all([1, 2, 3].map(() => signatures.mtimeOf('/nas/a.wav')))

    expect(dates).toEqual([100, 100, 100])
    expect(stat).toHaveBeenCalledOnce()
  })

  // Opening a collection asks for the date of every file for its verdicts, behind everything else.
  // A row on screen that waited on that same question waited for the whole collection.
  it('asks ahead of the queue for a file whose date is already being asked for behind it', async () => {
    const { signatures, stat } = setup({}, { '/nas/a.wav': 100 })

    const behind = signatures.mtimeOf('/nas/a.wav', { urgent: false })
    const ahead = [1, 2].map(() => signatures.mtimeOf('/nas/a.wav', { urgent: true }))

    expect(stat.mock.calls).toEqual([
      ['/nas/a.wav', { urgent: false }],
      ['/nas/a.wav', { urgent: true }],
    ])
    expect(await Promise.all([behind, ...ahead])).toEqual([100, 100, 100])
  })

  // The row took its tags at the first date. Untold, the edit made in between was lost: a
  // conversion found the last date already known and wrote the old tags over the new ones.
  it('tells of a file changed between the two questions asked about it', async () => {
    const { signatures, stat, onChanged } = setup()
    const answers: ((date: { mtimeMs: number }) => void)[] = []
    stat.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    const behind = signatures.mtimeOf('/nas/a.wav', { urgent: false })
    const ahead = signatures.mtimeOf('/nas/a.wav', { urgent: true })

    answers[1]({ mtimeMs: 100 })
    expect(await ahead).toBe(100)
    expect(onChanged).not.toHaveBeenCalled()
    answers[0]({ mtimeMs: 200 })
    expect(await behind).toBe(200)

    expect(onChanged).toHaveBeenCalledExactlyOnceWith({ changed: ['/nas/a.wav'], gone: [] })
  })

  it('checks a remembered date in the background and says nothing when it still holds', async () => {
    const { signatures, onChanged, verify, verifyStat } = setup(
      { '/nas/a.wav': 100 },
      { '/nas/a.wav': 100 },
    )
    await signatures.mtimeOf('/nas/a.wav')

    await verify()

    expect(verifyStat).toHaveBeenCalledOnce()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('reports a file changed outside Surco and serves its new date from then on', async () => {
    const { signatures, onChanged, verify } = setup({ '/nas/a.wav': 100 }, { '/nas/a.wav': 200 })
    await signatures.mtimeOf('/nas/a.wav')

    await verify()

    expect(onChanged).toHaveBeenCalledExactlyOnceWith({ changed: ['/nas/a.wav'], gone: [] })
    expect(await signatures.mtimeOf('/nas/a.wav')).toBe(200)
  })

  it('reports a file that is gone', async () => {
    const { signatures, onChanged, verify } = setup({ '/nas/a.wav': 100 }, {})
    await signatures.mtimeOf('/nas/a.wav')

    await verify()

    expect(onChanged).toHaveBeenCalledExactlyOnceWith({ changed: [], gone: ['/nas/a.wav'] })
  })

  it('checks each file once per session, however often it is looked up', async () => {
    const { signatures, verify, verifyStat } = setup({ '/nas/a.wav': 100 }, { '/nas/a.wav': 100 })
    await signatures.mtimeOf('/nas/a.wav')
    await verify()
    await signatures.mtimeOf('/nas/a.wav')

    await verify()

    expect(verifyStat).toHaveBeenCalledOnce()
  })

  it('always asks the disk for a fresh date, and reports the change it finds', async () => {
    const { signatures, onChanged, stat } = setup({ '/nas/a.wav': 100 }, { '/nas/a.wav': 200 })

    expect(await signatures.fresh('/nas/a.wav')).toBe(200)

    expect(stat).toHaveBeenCalledOnce()
    expect(onChanged).toHaveBeenCalledExactlyOnceWith({ changed: ['/nas/a.wav'], gone: [] })
    expect(await signatures.mtimeOf('/nas/a.wav')).toBe(200)
  })

  // The tag index asks for every file it reads, thousands at a launch after a retag elsewhere:
  // ahead of the queue they would hold the interface's own reads back, and told one by one
  // they would be thousands of events to the window.
  it('asks the current date the gentle way and tells the changes it found in one go', async () => {
    const { signatures, onChanged, stat, verifyStat, verify } = setup(
      { '/nas/a.wav': 100, '/nas/b.wav': 100, '/nas/c.wav': 100 },
      { '/nas/a.wav': 200, '/nas/b.wav': 300, '/nas/c.wav': 100 },
    )

    expect(await signatures.current('/nas/a.wav')).toBe(200)
    expect(await signatures.current('/nas/b.wav')).toBe(300)
    expect(await signatures.current('/nas/c.wav')).toBe(100)

    expect(stat).not.toHaveBeenCalled()
    expect(verifyStat).toHaveBeenCalledTimes(3)
    expect(onChanged).not.toHaveBeenCalled()
    expect(await signatures.mtimeOf('/nas/a.wav')).toBe(200)
    await verify()
    expect(onChanged).toHaveBeenCalledExactlyOnceWith({
      changed: ['/nas/a.wav', '/nas/b.wav'],
      gone: [],
    })
    await verify()
    expect(verifyStat).toHaveBeenCalledTimes(3)
  })

  // A genre edited in Music with Surco closed: the index's sweep reaches the file at launch, and
  // a batch conversion reaches its row before the sweep's changes are told. Answered "not
  // changed", the conversion wrote the row's old tags over the edit.
  it('still answers that a file changed between the gentle date and its telling', async () => {
    const { signatures, onChanged, verify } = setup({ '/nas/a.wav': 100 }, { '/nas/a.wav': 200 })
    await signatures.current('/nas/a.wav')

    expect(await signatures.changed('/nas/a.wav')).toBe(true)

    expect(await signatures.changed('/nas/a.wav')).toBe(false)
    await verify()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('answers that a file the gentle date saw changed went away before its telling', async () => {
    const { signatures, disk, onChanged, verify } = setup(
      { '/nas/a.wav': 100 },
      { '/nas/a.wav': 200 },
    )
    await signatures.current('/nas/a.wav')
    delete disk['/nas/a.wav']

    expect(await signatures.changed('/nas/a.wav')).toBe(true)

    await verify()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('tells at once of a change the gentle date saw first when the fresh date is asked', async () => {
    const { signatures, onChanged, verify } = setup({ '/nas/a.wav': 100 }, { '/nas/a.wav': 200 })
    await signatures.current('/nas/a.wav')

    await signatures.fresh('/nas/a.wav')

    expect(onChanged).toHaveBeenCalledExactlyOnceWith({ changed: ['/nas/a.wav'], gone: [] })
    await verify()
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('keeps a remembered date when the disk cannot be asked for another reason', async () => {
    const { signatures, onChanged, verify, verifyStat } = setup({ '/nas/a.wav': 100 })
    verifyStat.mockRejectedValueOnce(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }))
    await signatures.mtimeOf('/nas/a.wav')

    await verify()

    expect(onChanged).not.toHaveBeenCalled()
    expect(await signatures.mtimeOf('/nas/a.wav')).toBe(100)
  })

  it('checks in the background through its own, gentler way of asking the disk', async () => {
    const { signatures, verify, stat, verifyStat } = setup(
      { '/nas/a.wav': 100 },
      { '/nas/a.wav': 100 },
    )
    await signatures.mtimeOf('/nas/a.wav')

    await verify()

    expect(verifyStat).toHaveBeenCalledWith('/nas/a.wav')
    expect(stat).not.toHaveBeenCalled()
  })

  // Asked right before a write: tags read from a file changed since must not be written back.
  describe('changed', () => {
    it('says a file changed since it was last seen', async () => {
      const { signatures } = setup({ '/nas/a.wav': 100 }, { '/nas/a.wav': 200 })
      expect(await signatures.changed('/nas/a.wav')).toBe(true)
      expect(await signatures.mtimeOf('/nas/a.wav')).toBe(200)
    })

    it('says a file that is gone changed', async () => {
      const { signatures } = setup({ '/nas/a.wav': 100 }, {})
      expect(await signatures.changed('/nas/a.wav')).toBe(true)
    })

    it('says an unchanged file did not', async () => {
      const { signatures } = setup({ '/nas/a.wav': 100 }, { '/nas/a.wav': 100 })
      expect(await signatures.changed('/nas/a.wav')).toBe(false)
    })
  })

  // Opening a playlist asks which of its files are on disk: a file whose date is remembered
  // counts as there at once, and the background check takes back the ones that went.
  // The library's size sets how much room the analysis cache gives its small results.
  describe('count', () => {
    it('counts the files whose date is remembered, and forgets the ones gone', async () => {
      const { signatures, verify } = setup({ '/a.wav': 1, '/b.wav': 2 }, { '/a.wav': 1 })
      await signatures.mtimeOf('/c.wav').catch(() => {})
      expect(signatures.count()).toBe(2)

      await signatures.mtimeOf('/b.wav')
      await verify()

      expect(signatures.count()).toBe(1)
    })
  })

  describe('knows', () => {
    it('knows a file with a remembered date, and checks it in the background', async () => {
      const { signatures, verify, onChanged } = setup({ '/nas/a.wav': 100 }, {})

      expect(signatures.knows('/nas/a.wav')).toBe(true)
      await verify()

      expect(onChanged).toHaveBeenCalledExactlyOnceWith({ changed: [], gone: ['/nas/a.wav'] })
    })

    it('does not know a file never seen', () => {
      const { signatures } = setup({}, { '/nas/a.wav': 100 })
      expect(signatures.knows('/nas/a.wav')).toBe(false)
    })
  })

  // The similar-sound sweep looks up every track of the collection on each read; a background
  // check queued for each one would ask a NAS for ten thousand dates.
  describe('remembered', () => {
    it('answers the remembered date without asking the disk now or later', async () => {
      const { signatures, stat, verifyStat, verify } = setup({ '/nas/a.wav': 100 }, {})

      expect(signatures.remembered('/nas/a.wav')).toBe(100)
      expect(signatures.remembered('/nas/b.wav')).toBeUndefined()
      await verify()

      expect(stat).not.toHaveBeenCalled()
      expect(verifyStat).not.toHaveBeenCalled()
    })
  })
})
