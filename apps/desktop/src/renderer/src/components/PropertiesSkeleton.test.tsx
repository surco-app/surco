// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Api } from '../../../preload/api'
import type { TrackProperties } from '../../../shared/types'
import '../i18n'
import { stubApi } from '../test/api'
import { Fact, FactList } from './FactList'
import { PropertiesReadout } from './PropertiesReadout'
import { PropertiesSkeleton } from './PropertiesSkeleton'

beforeEach(() => {
  ;(window as unknown as { api: Api }).api = stubApi()
})

afterEach(cleanup)

describe('PropertiesSkeleton', () => {
  // The placeholder must occupy the same two-group, two-column shape as the real readout so
  // ffprobe resolving swaps the table in without a layout jump — an open Properties section
  // on a cold track showed an empty body before this.
  it('renders the two grouped placeholder cards', () => {
    render(<PropertiesSkeleton inputPath="/m/a.flac" fileName="a" duration={300} />)
    const root = screen.getByTestId('properties-skeleton')
    expect(root).toBeInTheDocument()
    // Two grid groups (AUDIO + FILE), each a two-column grid.
    const grids = within(root).getAllByTestId('properties-skeleton-group')
    expect(grids).toHaveLength(2)
  })

  it('draws the very rows the facts arrive in', () => {
    render(<PropertiesSkeleton inputPath="/m/a.flac" fileName="a" duration={300} />)
    const [audio] = screen.getAllByTestId('properties-skeleton-group')
    const skeleton = audio.className
    cleanup()
    render(
      <FactList testid="facts">
        <Fact label="Kind">WAV</Fact>
      </FactList>,
    )
    expect(skeleton).toBe(screen.getByTestId('facts').className)
  })

  const probed = (over: Partial<TrackProperties>): TrackProperties => ({
    codec: 'flac',
    container: 'flac',
    sampleRateHz: 44100,
    bitDepth: 16,
    channels: 2,
    bitrateKbps: 900,
    sizeBytes: 40_000_000,
    createdMs: 1_700_000_000_000,
    modifiedMs: 1_700_000_000_000,
    tagFormats: ['ID3v2.3'],
    ...over,
  })

  // Rows per group, each as one cell or both: what sets the height of the two-up grid.
  const shape = (testid: RegExp): (string | null)[][] =>
    screen
      .getAllByTestId(testid)
      .map((group) => Array.from(group.children).map((row) => row.getAttribute('data-full-width')))

  // A fixed 8 and 6 rows came out taller or shorter than what an MP3, a FLAC or a WAV shows,
  // so the section grew or shrank by a row or two the moment ffprobe answered. The skeleton
  // takes the rows the readout shows for the format the path already names.
  it.each([
    ['/m/a.mp3', { codec: 'mp3', container: 'mp3', bitDepth: null, bitrateKbps: 320 }],
    ['/m/a.flac', {}],
    ['/m/a.wav', { codec: 'pcm_s16le', container: 'wav', bitrateKbps: 1411 }],
    ['/m/a.aiff', { codec: 'pcm_s16be', container: 'aiff', bitrateKbps: 1411 }],
    ['/m/a.m4a', { codec: 'aac', container: 'mov', bitDepth: null, bitrateKbps: 256 }],
  ] as const)('draws the rows the facts of %s land in', (inputPath, over) => {
    render(<PropertiesSkeleton inputPath={inputPath} fileName="a" duration={300} />)
    const skeleton = shape(/^properties-skeleton-group$/)
    cleanup()
    render(
      <PropertiesReadout
        properties={probed(over)}
        fileName="a"
        inputPath={inputPath}
        duration={300}
      />,
    )
    expect(skeleton).toEqual(shape(/^properties-rows-/))
  })
})
