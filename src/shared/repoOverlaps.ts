import type { Session } from './types'

/** For each running session, the other running sessions that have edited files in the same repos. */
export function repoOverlaps(sessions: Pick<Session, 'id' | 'name' | 'running' | 'repos' | 'editedRepos'>[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const running = sessions.filter((s) => s.running)
  for (const s of running) {
    const notes: string[] = []
    const mine = s.editedRepos ?? []
    for (const other of running) {
      if (other.id === s.id) continue
      const theirs = other.editedRepos ?? []
      const shared = s.repos.filter((r) => mine.includes(r.path) && theirs.includes(r.path)).map((r) => r.name)
      if (shared.length) notes.push(`${shared.join(', ')} (also in "${other.name}")`)
    }
    if (notes.length) out.set(s.id, notes)
  }
  return out
}
