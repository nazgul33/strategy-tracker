// The act waits the web tests share. `act` is imported statically: react itself may load before happy-dom is registered
// (only react-dom may not), and it is the same function a suite's `await import('react')` returns.
import { act } from 'react';

/**
 * Six turns of `act` around one resolved promise. `act` drains promise-only work whatever the count, so this one wait
 * stands for the suites' old 4, 5 and 6 round copies.
 */
export async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

/** `rounds` turns of `act` around a zero-ms timer, for code that waits on a timer. */
export async function flushTimers(rounds: number): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}
