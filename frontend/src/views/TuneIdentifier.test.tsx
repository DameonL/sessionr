import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'

const { matchTune, analyze } = vi.hoisted(() => ({
  matchTune: vi.fn(),
  analyze: vi.fn(() => [62, 64, 66, 67, 69, 71]),
}))

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  matchTune,
}))
vi.mock('../hooks/usePageMeta', () => ({ usePageMeta: () => {} }))
vi.mock('../services/tuneMatcher', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/tuneMatcher')>()),
  createTuneSample: () => ({
    start: () => Promise.resolve(),
    isDone: () => false,
    stop: () => {},
    analyze,
  }),
}))

import { TuneIdentifier } from './TuneIdentifier'
import { ApiError } from '../services/api'
import { SAMPLE_DURATION_MS } from '../services/tuneMatcher'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

function render() {
  const client = new QueryClient()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <TuneIdentifier />
        </MemoryRouter>
      </QueryClientProvider>,
    )
  })
}

function button(label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
}

/** Records a (fake) sample to the end and lets every automatic match attempt run out. */
async function recordAndMatch() {
  await act(async () => button('Start listening')!.click())
  await act(async () => {
    await vi.advanceTimersByTimeAsync(SAMPLE_DURATION_MS + 30_000)
  })
}

const result = { candidates: [{ tuneId: 't1', title: 'The Kesh', tuneType: 'jig', key: 'G major', difficulty: 2, confidence: 88, matchedTuneSettingId: null }], hasConfidentMatch: true }

beforeEach(() => {
  vi.useFakeTimers()
  matchTune.mockReset()
  analyze.mockClear()
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

describe('TuneIdentifier match retry', () => {
  it('retries a slow or unreachable API on its own before giving up', async () => {
    matchTune.mockRejectedValueOnce(new Error('timed out')).mockResolvedValueOnce(result)
    render()
    await recordAndMatch()
    expect(matchTune).toHaveBeenCalledTimes(2)
    expect(container.textContent).toContain('The Kesh')
  })

  it('keeps the recording after a failure, so Try again resends it without re-recording', async () => {
    matchTune.mockRejectedValue(new ApiError(503, 'Service Unavailable', ''))
    render()
    await recordAndMatch()
    expect(matchTune).toHaveBeenCalledTimes(3)
    expect(container.textContent).toContain('Your recording is kept')

    matchTune.mockReset()
    matchTune.mockResolvedValue(result)
    await act(async () => button('Try again')!.click())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(matchTune).toHaveBeenCalledWith([62, 64, 66, 67, 69, 71])
    expect(analyze).toHaveBeenCalledTimes(1) // the same notes, not a new recording
    expect(container.textContent).toContain('The Kesh')
  })

  it('does not keep resending a request the server refused', async () => {
    matchTune.mockRejectedValue(new ApiError(400, 'Bad Request', '{"error":"Too few notes"}'))
    render()
    await recordAndMatch()
    expect(matchTune).toHaveBeenCalledTimes(1)
    expect(container.textContent).not.toContain('Your recording is kept')
  })
})
