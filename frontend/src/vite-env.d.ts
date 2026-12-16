/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/react" />

/** abcjs's module-global decoded-note cache: instrument -> note name -> load promise. Untyped upstream. */
declare module 'abcjs/src/synth/sounds-cache.js' {
  const soundsCache: Record<string, Record<string, Promise<unknown> | undefined>>
  export default soundsCache
}
