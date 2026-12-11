/**
 * The default name for a new session: "claude 1", "claude 2", and so on, using the lowest
 * number not taken by a session that is still open (names compare ignoring case).
 */
export function nextSessionName(existing: string[]): string {
  const taken = new Set(existing.map((n) => n.trim().toLowerCase()))
  for (let n = 1; ; n++) {
    const name = `claude ${n}`
    if (!taken.has(name)) return name
  }
}
