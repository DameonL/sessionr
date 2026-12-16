import { chromium } from '@playwright/test'

/**
 * Verifies that SetPlayer recovers without a page refresh when the shared AudioContext is
 * suspended or closed while the app sits open, covering both Play-from-stopped and
 * Play-from-paused (resume).
 */
const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
const p = await b.newPage()
const errors = []
p.on('pageerror', (e) => errors.push(e.message))

await p.addInitScript(() => {
  window.__tuneStarts = 0
  const orig = AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.start = function (w, o, d) {
    if (this.buffer && this.buffer.duration > 5) {
      window.__tuneStarts += 1
    }
    return orig.call(this, w, o, d)
  }
})

await p.goto('http://localhost:5199/harness/', { waitUntil: 'networkidle' })
await p.waitForSelector('.sheet-music svg')

const btn = (n) => p.getByRole('button', { name: n })
const ok = (label, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`)
  return cond
}
const snap = () =>
  p.evaluate(() => ({
    starts: window.__tuneStarts,
    ctxState: window.abcjsAudioContext?.state ?? null,
    highlighted: document.querySelectorAll('.abcjs-note.highlight').length,
    errorText: document.querySelector('.error')?.textContent ?? null,
  }))

let pass = true

// 1. Initial Play.
await btn(/^Play$/).click()
await p.waitForSelector('button:text-is("Pause")')
await p.waitForTimeout(2500)
const initial = await snap()
pass =
  ok(
    `initial play succeeds (${JSON.stringify(initial)})`,
    initial.starts >= 1 && initial.ctxState === 'running' && initial.highlighted > 0 && !initial.errorText,
  ) && pass

// 2. Stop, suspend AudioContext (simulating long background/idle), then Play again without refresh.
await btn(/^Stop$/).click()
await p.evaluate(async () => {
  window.__prevCtx = window.abcjsAudioContext
  await window.abcjsAudioContext.suspend()
})
const suspendedState = await p.evaluate(() => window.abcjsAudioContext?.state)
pass = ok(`AudioContext suspended (${suspendedState})`, suspendedState === 'suspended') && pass

const startsBeforeResumePlay = initial.starts
await btn(/^Play$/).click()
await p.waitForSelector('button:text-is("Pause")')
await p.waitForTimeout(2500)
const afterSuspend = await snap()
pass =
  ok(
    `play recovers from suspended AudioContext (${JSON.stringify(afterSuspend)})`,
    afterSuspend.starts > startsBeforeResumePlay &&
      afterSuspend.ctxState === 'running' &&
      afterSuspend.highlighted > 0 &&
      !afterSuspend.errorText,
  ) && pass

// 3. Stop, close AudioContext (simulating torn-down audio session), then Play again without refresh.
await btn(/^Stop$/).click()
await p.evaluate(async () => {
  await window.abcjsAudioContext.close()
})
const closedState = await p.evaluate(() => window.abcjsAudioContext?.state)
pass = ok(`AudioContext closed (${closedState})`, closedState === 'closed') && pass

const startsBeforeClosedPlay = afterSuspend.starts
await btn(/^Play$/).click()
await p.waitForSelector('button:text-is("Pause")')
await p.waitForTimeout(2500)
const afterClose = await p.evaluate(() => ({
  starts: window.__tuneStarts,
  ctxState: window.abcjsAudioContext?.state ?? null,
  ctxReplaced: window.abcjsAudioContext !== window.__prevCtx,
  highlighted: document.querySelectorAll('.abcjs-note.highlight').length,
  errorText: document.querySelector('.error')?.textContent ?? null,
}))
pass =
  ok(
    `play recovers from closed AudioContext with fresh context (${JSON.stringify(afterClose)})`,
    afterClose.ctxReplaced &&
      afterClose.starts > startsBeforeClosedPlay &&
      afterClose.ctxState === 'running' &&
      afterClose.highlighted > 0 &&
      !afterClose.errorText,
  ) && pass

// 4. Pause, suspend AudioContext while paused, then Play (resume path) without refresh.
await btn(/^Pause$/).click()
await p.waitForSelector('button:text-is("Play")')
await p.evaluate(async () => {
  await window.abcjsAudioContext.suspend()
})
const startsBeforePauseResume = afterClose.starts
await btn(/^Play$/).click()
await p.waitForSelector('button:text-is("Pause")')
await p.waitForTimeout(1000)
const afterPauseResume = await snap()
pass =
  ok(
    `resume recovers from suspended AudioContext while paused (${JSON.stringify(afterPauseResume)})`,
    afterPauseResume.starts > startsBeforePauseResume &&
      afterPauseResume.ctxState === 'running' &&
      afterPauseResume.highlighted > 0 &&
      !afterPauseResume.errorText,
  ) && pass

// 5. A note request cut off by the device sleeping stays pending in abcjs's cache forever, and every
// later Play used to wait on it in silence. Poison every cached note, then Play: the stall must be
// detected, the cache swept, and the tune start on the retry.
await btn(/^Stop$/).click()
const poisoned = await p.evaluate(() => {
  const cache = window.__abcjsSoundsCache
  let n = 0
  for (const inst of Object.keys(cache)) {
    for (const note of Object.keys(cache[inst])) {
      cache[inst][note] = new Promise(() => {})
      n++
    }
  }
  return n
})
// Non-zero proves the page's import and abcjs share one cache instance, so eviction reaches it.
pass = ok(`poisoned ${poisoned} cached notes in abcjs's own cache`, poisoned > 0) && pass
const startsBeforePoison = afterPauseResume.starts
await btn(/^Play$/).click()
await p.waitForTimeout(1500)
const startingLabel = await p.evaluate(
  () => [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Starting…'),
)
pass = ok(`Play shows it is starting while the stall is pending (${startingLabel})`, startingLabel) && pass
await p.waitForSelector('button:text-is("Pause")', { timeout: 40_000 })
await p.waitForTimeout(2500)
const afterPoison = await snap()
pass =
  ok(
    `play recovers from a poisoned sound cache (${JSON.stringify(afterPoison)})`,
    afterPoison.starts > startsBeforePoison && afterPoison.highlighted > 0 && !afterPoison.errorText,
  ) && pass

// 6. resume() that never settles on a suspended context (Safari after a long idle). Play must end in
// sound or a visible error, never silence.
await btn(/^Stop$/).click()
await p.evaluate(async () => {
  await window.abcjsAudioContext.suspend()
  window.__origResume = AudioContext.prototype.resume
  const hung = window.abcjsAudioContext
  AudioContext.prototype.resume = function () {
    return this === hung ? new Promise(() => {}) : window.__origResume.call(this)
  }
})
const startsBeforeHungResume = afterPoison.starts
await btn(/^Play$/).click()
await p.waitForFunction(
  () =>
    [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Pause') ||
    !!document.querySelector('.error'),
  null,
  { timeout: 40_000 },
)
await p.waitForTimeout(2500)
const afterHungResume = await snap()
pass =
  ok(
    `play with a hung resume() ends in sound or an error, not silence (${JSON.stringify(afterHungResume)})`,
    (afterHungResume.starts > startsBeforeHungResume && afterHungResume.highlighted > 0) || !!afterHungResume.errorText,
  ) && pass
await p.evaluate(() => {
  AudioContext.prototype.resume = window.__origResume
})

pass = ok(`no page errors (${errors.length ? errors.join('; ') : 'none'})`, errors.length === 0) && pass

await b.close()
process.exit(pass ? 0 : 1)
