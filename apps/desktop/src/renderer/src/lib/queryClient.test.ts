import { onlineManager, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createQueryClient } from './queryClient'

describe('createQueryClient', () => {
  // The spectrogram's PNG is ~300 KB per track and is collected minutes after the editor
  // stops showing it, but the list's quality dot must outlive it: the verdict is filed
  // apart, image-free, so the dot stays for the session while the image is let go.
  it('files every spectrogram verdict apart, without the image', () => {
    const client = createQueryClient()

    client.setQueryData(['spectrogram', '/m/a.wav'], {
      image: 'data:image/png;base64,x',
      cutoffHz: 16000,
      sampleRateHz: 44100,
    })

    expect(client.getQueryData(['spectrumVerdict', '/m/a.wav'])).toEqual({
      cutoffHz: 16000,
      sampleRateHz: 44100,
    })
  })

  // At this rate only the picture tells silence from music, so what it says stays behind.
  it('keeps that the picture was empty on the verdict of a low-rate file', () => {
    const client = createQueryClient()
    const low = { cutoffHz: 11025, sampleRateHz: 22050, hasKnee: false, fineStepDb: 0 }

    client.setQueryData(['spectrogram', '/m/silent.wav'], { ...low, image: 'x'.repeat(411) })
    client.setQueryData(['spectrogram', '/m/music.wav'], { ...low, image: 'x'.repeat(9000) })

    expect(client.getQueryData(['spectrumVerdict', '/m/silent.wav'])).toEqual({
      ...low,
      blankPicture: true,
    })
    expect(client.getQueryData(['spectrumVerdict', '/m/music.wav'])).toEqual(low)
  })

  // Same for the channel scan: its per-channel lanes are ~400 KB a track and collectable,
  // but the list's clipping flag is one boolean and must stay for the session.
  it('files every channel scan verdict apart, as the clipping fact alone', () => {
    const client = createQueryClient()

    client.setQueryData(['waveformScan', '/m/a.wav'], {
      clipped: [false, true],
      channels: [{ peaks: [0.5, 1], clipped: [false, true] }],
    })
    client.setQueryData(['waveformScan', '/m/b.wav'], { clipped: [false, false] })

    expect(client.getQueryData(['scanVerdict', '/m/a.wav'])).toEqual({ clipping: true })
    expect(client.getQueryData(['scanVerdict', '/m/b.wav'])).toEqual({ clipping: false })
  })

  // A failed scan resolves null and claims nothing, so it files no verdict either.
  it('files no scan verdict for a failed scan', () => {
    const client = createQueryClient()

    client.setQueryData(['waveformScan', '/m/a.wav'], null)

    expect(client.getQueryData(['scanVerdict', '/m/a.wav'])).toBeUndefined()
  })

  describe('without a connection', () => {
    afterEach(() => onlineManager.setOnline(true))

    // Waves, cues and tags are read from the disk: a DJ in a booth without Wi-Fi needs them all.
    it('still reads what is on the disk', async () => {
      const client = createQueryClient()
      onlineManager.setOnline(false)
      const read = vi.fn(async () => 'tags')

      void client.fetchQuery({ queryKey: ['trackTags', '/m/a.wav'], queryFn: read })

      await vi.waitFor(() => expect(client.getQueryData(['trackTags', '/m/a.wav'])).toBe('tags'))
    })

    // A search that failed for want of a connection comes back by itself, without a new press.
    it('tries again what failed once the connection is back', async () => {
      const client = createQueryClient()
      client.mount()
      onlineManager.setOnline(false)
      const search = vi
        .fn<() => Promise<string>>()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue('found')
      const observer = new QueryObserver(client, { queryKey: ['search', 'x'], queryFn: search })
      const stop = observer.subscribe(() => {})
      await vi.waitFor(() => expect(observer.getCurrentResult().isError).toBe(true))

      onlineManager.setOnline(true)

      await vi.waitFor(() => expect(observer.getCurrentResult().data).toBe('found'))
      stop()
      client.unmount()
    })
  })
})
