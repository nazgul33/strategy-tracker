/** A promise a test settles by hand with `release`, to hold one step while another runs. */
export interface Deferred<T = void> { promise: Promise<T>; release: (value: T) => void }
export function deferred<T = void>(): Deferred<T> {
  let release!: (value: T) => void
  const promise = new Promise<T>((r) => { release = r })
  return { promise, release }
}

/** A timer wait, 5 ms unless given. */
export const tick = (ms = 5): Promise<void> => new Promise<void>((r) => setTimeout(r, ms))

/** One macrotask turn (setImmediate): a lock's promise chain settles every step that can run. */
export const turn = (): Promise<void> => new Promise<void>((r) => setImmediate(r))

/** Answers 'pending' after `ms`: raced against a step, it shows the step had not finished. */
export const never = (ms: number): Promise<'pending'> => new Promise<'pending'>((r) => setTimeout(() => r('pending'), ms))
