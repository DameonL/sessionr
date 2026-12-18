import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createSampleRecorder, MicCaptureError } from './pitchDetector'

/**
 * The identifier's mic start, against a fake getUserMedia and AudioContext, covering the ways it
 * went silently wrong after the app came back from the background (seen on Firefox for Android).
 */

interface FakeTrack {
  readyState: 'live' | 'ended'
  stop: ReturnType<typeof vi.fn>
  getSettings(): { sampleRate?: number }
}

interface Scenario {
  /** Per context created, in order: whether a connected graph delivers audio once running. */
  delivers: boolean[]
  /** The state each new context starts in. */
  initialState: AudioContextState
  /** Whether resume() actually gets the context running. */
  resumeWorks: boolean
  /** Contexts created at this rate (unless given one) refuse the mic, as Firefox does on a mismatch. */
  rejectDefaultRate: boolean
  trackState: 'live' | 'ended'
  getUserMediaHangs: boolean
}

let scenario: Scenario
let tracks: FakeTrack[]
let contexts: FakeAudioContext[]

class FakeAudioContext extends EventTarget {
  state: AudioContextState
  sampleRate: number
  destination = {}
  resume = vi.fn(async () => {
    if (scenario.resumeWorks) this.state = 'running'
  })
  close = vi.fn(async () => {
    this.state = 'closed'
  })
  private readonly index: number

  constructor(opts?: { sampleRate?: number }) {
    super()
    this.state = scenario.initialState
    this.sampleRate = opts?.sampleRate ?? 44100
    this.index = contexts.length
    contexts.push(this)
  }

  createMediaStreamSource() {
    if (scenario.rejectDefaultRate && this.sampleRate === 44100) {
      throw new DOMException('different sample-rate', 'NotSupportedError')
    }
    return { connect: (node: { onaudioprocess?: (e: unknown) => void }) => this.pump(node), disconnect() {} }
  }

  createGain() {
    return { gain: { value: 1 }, connect() {}, disconnect() {} }
  }

  createScriptProcessor() {
    return { onaudioprocess: null as null | ((e: unknown) => void), connect() {}, disconnect() {} }
  }

  /** Delivers one block of audio shortly after connecting, if this context is running and allowed to. */
  private pump(node: { onaudioprocess?: ((e: unknown) => void) | null }) {
    setTimeout(() => {
      if (this.state !== 'running' || !scenario.delivers[this.index]) return
      node.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(4096) } })
    }, 10)
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  tracks = []
  contexts = []
  scenario = {
    delivers: [true, true],
    initialState: 'running',
    resumeWorks: true,
    rejectDefaultRate: false,
    trackState: 'live',
    getUserMediaHangs: false,
  }
  vi.stubGlobal('AudioContext', FakeAudioContext)
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn(() => {
        if (scenario.getUserMediaHangs) return new Promise(() => {})
        const track: FakeTrack = {
          readyState: scenario.trackState,
          stop: vi.fn(),
          getSettings: () => ({ sampleRate: 48000 }),
        }
        tracks.push(track)
        return Promise.resolve({ getTracks: () => [track], getAudioTracks: () => [track] })
      }),
    },
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function startRecorder() {
  const recorder = createSampleRecorder(20_000)
  const started = recorder.start()
  started.catch(() => {})
  await vi.advanceTimersByTimeAsync(20_000)
  return { recorder, started }
}

describe('identifier mic start', () => {
  it('starts when audio flows straight away', async () => {
    const { started } = await startRecorder()
    await expect(started).resolves.toBeUndefined()
    expect(contexts).toHaveLength(1)
  })

  it('resumes a context that starts suspended, rather than recording silence', async () => {
    scenario.initialState = 'suspended'
    const { started } = await startRecorder()
    await expect(started).resolves.toBeUndefined()
    expect(contexts[0].resume).toHaveBeenCalled()
  })

  it('reopens the mic once when no audio arrives, and releases the dead capture', async () => {
    scenario.delivers = [false, true]
    const { started } = await startRecorder()
    await expect(started).resolves.toBeUndefined()
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(2)
    expect(tracks[0].stop).toHaveBeenCalled()
    expect(contexts[0].close).toHaveBeenCalled()
  })

  it('reports no audio, instead of silently recording nothing, when the retry is silent too', async () => {
    scenario.initialState = 'suspended'
    scenario.resumeWorks = false
    const { started } = await startRecorder()
    await expect(started).rejects.toMatchObject({ name: 'MicCaptureError', reason: 'no-audio' })
    expect(tracks.every((t) => t.stop.mock.calls.length > 0)).toBe(true)
  })

  it('rejects a track that is already ended', async () => {
    scenario.trackState = 'ended'
    const { started } = await startRecorder()
    await expect(started).rejects.toBeInstanceOf(MicCaptureError)
    await expect(started).rejects.toMatchObject({ reason: 'ended' })
  })

  it('recreates the context at the track’s rate when Firefox refuses a rate mismatch', async () => {
    scenario.rejectDefaultRate = true
    const { started } = await startRecorder()
    await expect(started).resolves.toBeUndefined()
    expect(contexts.map((c) => c.sampleRate)).toEqual([44100, 48000])
    expect(contexts[0].close).toHaveBeenCalled()
  })

  it('gives up on a getUserMedia that never answers', async () => {
    scenario.getUserMediaHangs = true
    const { started } = await startRecorder()
    await expect(started).rejects.toMatchObject({ reason: 'timeout' })
  })

  it('resumes the context when the browser suspends it mid-recording', async () => {
    const { started } = await startRecorder()
    await started
    const ctx = contexts[0]
    ctx.state = 'suspended'
    ctx.dispatchEvent(new Event('statechange'))
    expect(ctx.resume).toHaveBeenCalled()
  })
})
