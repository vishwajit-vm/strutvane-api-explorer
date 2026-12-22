// The slice of jsdom's API the tests use (jsdom 31 ships no types, and @types/jsdom trails it).
declare module 'jsdom' {
  export interface ConstructorOptions {
    readonly url?: string
    readonly runScripts?: 'dangerously' | 'outside-only'
    readonly pretendToBeVisual?: boolean
  }
  export class JSDOM {
    constructor(html?: string, options?: ConstructorOptions)
    readonly window: Window & typeof globalThis & { eval(code: string): unknown; close(): void }
  }
}
