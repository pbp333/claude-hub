import type { DiffFile, DiffSource } from './types'

/**
 * A walkthrough: the changed files of a diff in the order Claude suggests reading them, each
 * with a short note on why it changed. Claude supplies only the order and the notes; the files
 * and their content always come from git, so a stop can never point at a change that is not there.
 */

export const LAYERS = ['api', 'service', 'repo', 'db', 'external', 'ui', 'test', 'config', 'docs', 'other'] as const
export type Layer = (typeof LAYERS)[number]
export const RISKS = ['low', 'medium', 'high'] as const
export type Risk = (typeof RISKS)[number]

export const MAX_STOPS = 200
export const MAX_NOTE = 600
export const MAX_TITLE = 120
export const MAX_SUMMARY = 1000

export interface WalkthroughStop {
  /** Path in the diff, relative to the repo root. */
  path: string
  note: string
  layer?: Layer
  /** Lines of the new version to look at first. */
  lines?: [number, number]
  risk?: Risk
  /** Not listed by Claude: added at the end so no change in the diff is hidden. */
  extra?: boolean
}

export interface Walkthrough {
  title: string
  summary?: string
  /** Absolute path of the repo root. */
  repo: string
  source: DiffSource
  stops: WalkthroughStop[]
}

export interface WalkthroughInput {
  title: string
  summary?: string
  repo?: string
  source: DiffSource
  stops: { file: string; note: string; layer?: Layer; lines?: [number, number]; risk?: Risk }[]
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => list.find((x) => x === v)

/** Normalizes a path Claude wrote: forward slashes, no "./" prefix. */
export function cleanPath(p: string): string {
  return p.trim().replace(/\\/g, '/').replace(/^\.\//, '')
}

/** What the tool was called with; a string is an error to return to Claude. */
export function parseWalkthroughArgs(args: Record<string, unknown>): WalkthroughInput | string {
  if (!Array.isArray(args.stops) || !args.stops.length) return '"stops" must be a non-empty list of { file, note }.'
  if (args.stops.length > MAX_STOPS) return `At most ${MAX_STOPS} stops; group small files or work through the diff in parts.`
  const stops: WalkthroughInput['stops'] = []
  for (const [i, raw] of args.stops.entries()) {
    const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const file = typeof s.file === 'string' ? cleanPath(s.file) : ''
    if (!file) return `Stop ${i + 1} needs a "file".`
    const stop: WalkthroughInput['stops'][number] = { file, note: text(s.note, MAX_NOTE) }
    stop.layer = oneOf(LAYERS, s.layer)
    stop.risk = oneOf(RISKS, s.risk)
    const l = s.lines
    if (Array.isArray(l) && l.length === 2 && l.every((n) => Number.isInteger(n) && n >= 1) && l[0] <= l[1]) stop.lines = [l[0], l[1]]
    stops.push(stop)
  }
  const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string).trim() : '')
  let source: DiffSource = { kind: 'worktree' }
  if (str('commit')) source = { kind: 'commit', sha: str('commit') }
  else if (str('base')) source = { kind: 'range', base: str('base'), head: str('head') || 'HEAD' }
  return {
    title: text(args.title, MAX_TITLE) || 'Changes',
    summary: text(args.summary, MAX_SUMMARY) || undefined,
    repo: str('repo') || undefined,
    source,
    stops
  }
}

/**
 * Checks Claude's stops against the files the diff really has. Unknown files and repeats are
 * dropped (and reported); files of the diff Claude left out are added at the end.
 */
export function buildWalkthrough(
  input: WalkthroughInput,
  files: DiffFile[],
  repo: string
): { walkthrough: Walkthrough; warnings: string[] } {
  const byPath = new Map<string, DiffFile>()
  for (const f of files) byPath.set(f.path, f)
  // A renamed file may be named by its old path.
  for (const f of files) if (f.oldPath && !byPath.has(f.oldPath)) byPath.set(f.oldPath, f)
  const warnings: string[] = []
  const seen = new Set<string>()
  const stops: WalkthroughStop[] = []
  for (const s of input.stops) {
    const file = byPath.get(s.file)
    if (!file) {
      warnings.push(`"${s.file}" has no changes in this diff; skipped.`)
      continue
    }
    if (seen.has(file.path)) {
      warnings.push(`"${s.file}" listed twice; kept the first.`)
      continue
    }
    seen.add(file.path)
    stops.push({ path: file.path, note: s.note, layer: s.layer, lines: s.lines, risk: s.risk })
  }
  const missing = files.filter((f) => !seen.has(f.path))
  for (const f of missing) stops.push({ path: f.path, note: '', extra: true })
  if (missing.length) warnings.push(`${missing.length} changed file${missing.length > 1 ? 's' : ''} you did not list were added at the end.`)
  return { walkthrough: { title: input.title, summary: input.summary, repo, source: input.source, stops }, warnings }
}
