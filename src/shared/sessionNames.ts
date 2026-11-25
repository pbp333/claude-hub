import type { SessionKind } from './types'

/**
 * The default name for a new session: "claude 1", "shell 1", and so on, using the lowest
 * number not taken by a session of that kind that is still open (names compare ignoring case).
 */
export function nextSessionName(kind: SessionKind, existing: string[]): string {
  const taken = new Set(existing.map((n) => n.trim().toLowerCase()))
  for (let n = 1; ; n++) {
    const name = `${kind} ${n}`
    if (!taken.has(name)) return name
  }
}
