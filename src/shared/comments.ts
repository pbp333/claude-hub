/** A comment a person left on a line of a walkthrough's diff. */
export interface DiffComment {
  id: string
  /** Path in the diff, relative to the repo root. */
  path: string
  /** Which side of the diff the line is on: the old version or the new one. */
  side: 'original' | 'modified'
  line: number
  /** The text of that line when the comment was written, so Claude can find it again if lines move. */
  code: string
  text: string
  /** Set once the comment was sent to Claude. */
  sentAt?: string
}

const quote = (s: string) => s.trim().slice(0, 300)

/** One prompt for Claude with the comments, each anchored to its file, line and code. */
export function formatComments(comments: DiffComment[], repoName: string, repoPath?: string): string {
  // Paths are relative to the repo; its absolute path tells the agent where to edit when it is not the session's own.
  const where = repoPath ? `${repoName} (${repoPath})` : repoName
  const head =
    comments.length === 1
      ? `I have a comment on your changes in ${where}.`
      : `I have ${comments.length} comments on your changes in ${where}.`
  const body = comments.map((c) => {
    const where = `${c.path}:${c.line} (${c.side === 'original' ? 'old version' : 'new version'})`
    const code = quote(c.code)
    return [`${where}`, code ? `> ${code}` : '', c.text.trim()].filter(Boolean).join('\n')
  })
  return [head, ...body].join('\n\n')
}
