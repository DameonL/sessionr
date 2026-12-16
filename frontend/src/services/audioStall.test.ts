import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type abcjs from 'abcjs'
import soundsCache from 'abcjs/src/synth/sounds-cache.js'
import {
  AudioStallError,
  evictUnsettledSounds,
  isAudioStallError,
  primeSafely,
  withAudioTimeout,
} from './audioStall'

const { ensureAudioContextReady, order } = vi.hoisted(() => ({
  ensureAudioContextReady: vi.fn(),
  order: [] as string[],
}))

vi.mock('./audioClock', () => ({ ensureAudioContextReady }))

const never = <T,>() => new Promise<T>(() => {})

beforeEach(() => {
  order.length = 0
  ensureAudioContextReady.mockReset()
  ensureAudioContextReady.mockImplementation(() => {
    order.push('ensure')
    return Promise.resolve(true)
  })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('withAudioTimeout', () => {
  it('passes a value through', async () => {
    await expect(withAudioTimeout(Promise.resolve(7), 100, 'x')).resolves.toBe(7)
  })

  it('passes a rejection through unchanged', async () => {
    const err = new Error('boom')
    await expect(withAudioTimeout(Promise.reject(err), 100, 'x')).rejects.toBe(err)
  })

  it('rejects with an AudioStallError naming the stage when the promise never settles', async () => {
    vi.useFakeTimers()
    const result = withAudioTimeout(never<void>(), 500, 'init')
    const assertion = expect(result).rejects.toMatchObject({ name: 'AudioStallError', stage: 'init' })
    await vi.advanceTimersByTimeAsync(500)
    await assertion
  })

  it('isAudioStallError tells stalls from other errors', () => {
    expect(isAudioStallError(new AudioStallError('prime', 1))).toBe(true)
    expect(isAudioStallError(new Error('nope'))).toBe(false)
  })
})

describe('evictUnsettledSounds', () => {
  it('drops pending and failed notes and keeps loaded ones', async () => {
    const failed = Promise.reject(new Error('404'))
    failed.catch(() => {})
    const cache: Record<string, Record<string, Promise<unknown> | undefined>> = {
      piano: { A4: Promise.resolve({ status: 'loaded' }), B4: never(), C5: failed },
      fiddle: { D4: never() },
    }

    await expect(evictUnsettledSounds(cache)).resolves.toBe(3)
    expect(Object.keys(cache.piano)).toEqual(['A4'])
    expect(Object.keys(cache.fiddle)).toEqual([])
  })

  it('works on abcjs’s own cache by default', async () => {
    const shared = soundsCache as Record<string, Record<string, Promise<unknown>>>
    shared.__test = { A4: never() }
    try {
      await evictUnsettledSounds()
      expect(shared.__test).toEqual({})
    } finally {
      delete shared.__test
    }
  })
})

describe('primeSafely', () => {
  it('makes sure the context is running before priming', async () => {
    const synth = {
      prime: () => {
        order.push('prime')
        return Promise.resolve({})
      },
    } as unknown as abcjs.MidiBuffer
    await primeSafely(synth, 1000)
    expect(order).toEqual(['ensure', 'prime'])
  })

  it('times out a prime that never settles', async () => {
    vi.useFakeTimers()
    const synth = { prime: () => never() } as unknown as abcjs.MidiBuffer
    const result = primeSafely(synth, 1000)
    const assertion = expect(result).rejects.toMatchObject({ stage: 'prime' })
    await vi.advanceTimersByTimeAsync(1000)
    await assertion
  })
})
