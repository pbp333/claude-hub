import type { IDockviewPanelProps } from 'dockview-react'
import { useEffect, useRef, useState } from 'react'
import { formatComments, type DiffComment } from '../../../shared/comments'
import type { DiffFile, DiffSource } from '../../../shared/types'
import type { Walkthrough, WalkthroughStop } from '../../../shared/walkthrough'
import { errorMessage } from '../errors'
import { monaco } from '../monaco'
import { addCommentZones, enableGutterComments, type ZoneSpec } from '../commentZones'
import { useSession } from '../store'
import { fileName } from '../workspace'

interface Params {
  repo: string
  source: DiffSource
  /** From Claude (set_walkthrough); without it the stops are the changed files in path order. */
  walkthrough?: Walkthrough
  /** The session comments are sent to. */
  sessionId?: string
  comments?: DiffComment[]
}

interface Draft {
  side: DiffComment['side']
  line: number
  /** Set when editing a saved comment. */
  id?: string
}

/** Types a prompt into a Claude session: pasted (so newlines don't submit), then Enter. */
function sendToSession(sessionId: string, text: string): void {
  window.hub.ptyWrite(sessionId, `\x1b[200~${text}\x1b[201~`)
  setTimeout(() => window.hub.ptyWrite(sessionId, '\r'), 200)
}

/** A stop of the walkthrough: one file, in the order to read it, with a note on why it changed. */
interface Stop extends Omit<WalkthroughStop, 'path'> {
  file: DiffFile
}

const PLACEHOLDER_NOTE = 'No explanation yet. Ask Claude for a walkthrough to get one.'

/**
 * Claude's order and notes laid over the files git reports now. The files come from git, so a
 * stop whose file is no longer in the diff disappears and a new one is added at the end.
 */
function toStops(files: DiffFile[], walkthrough?: Walkthrough): Stop[] {
  if (!walkthrough) return files.map((file) => ({ file, note: PLACEHOLDER_NOTE }))
  const byPath = new Map(files.map((f) => [f.path, f]))
  const stops: Stop[] = []
  for (const { path, ...rest } of walkthrough.stops) {
    const file = byPath.get(path)
    if (!file) continue
    byPath.delete(path)
    stops.push({ file, ...rest })
  }
  for (const file of byPath.values()) stops.push({ file, note: '', extra: true })
  return stops
}

export function WalkthroughPanel({ params, api }: IDockviewPanelProps<Params>) {
  const { repo, source, walkthrough, sessionId } = params
  const session = useSession(sessionId)
  const canSend = !!session?.running && session.kind === 'claude'
  const [comments, setComments] = useState<DiffComment[]>(params.comments ?? [])
  const [draft, setDraft] = useState<Draft>()
  // Bumped each time a file's models are set, so comment boxes are placed after them.
  const [modelVersion, setModelVersion] = useState(0)
  const [listOpen, setListOpen] = useState(true)
  const [, rerender] = useState(0)
  const maximized = api.isMaximized()
  const toggleMaximize = () => {
    if (api.isMaximized()) api.exitMaximized()
    else api.maximize()
    rerender((n) => n + 1)
  }
  const ref = useRef<HTMLDivElement>(null)
  const [stops, setStops] = useState<Stop[]>()
  const [current, setCurrent] = useState(0)
  const [binary, setBinary] = useState(false)
  const [error, setError] = useState<string>()
  const diffRef = useRef<monaco.editor.IStandaloneDiffEditor>(undefined)

  useEffect(() => {
    let disposed = false
    window.hub
      .diffFiles(repo, source)
      .then((files) => {
        if (disposed) return
        setStops(toStops(files, walkthrough))
        setCurrent(0)
      })
      .catch((err) => !disposed && setError(errorMessage(err)))
    return () => {
      disposed = true
    }
  }, [repo, source, walkthrough])

  useEffect(() => {
    if (!ref.current) return
    const diff = monaco.editor.createDiffEditor(ref.current, {
      automaticLayout: true,
      renderSideBySide: true,
      glyphMargin: true,
      // Stay side by side in a moderately narrow pane; Monaco's default flips to inline at 900px.
      renderSideBySideInlineBreakpoint: 560,
      readOnly: true,
      originalEditable: false,
      minimap: { enabled: false },
      fontSize: 13
    })
    diffRef.current = diff
    const addAt = (side: Draft['side']) => (line: number) => setDraft({ side, line })
    const offGutter = [enableGutterComments(diff.getOriginalEditor(), addAt('original')), enableGutterComments(diff.getModifiedEditor(), addAt('modified'))]
    return () => {
      for (const off of offGutter) off()
      const model = diff.getModel()
      diff.dispose()
      model?.original.dispose()
      model?.modified.dispose()
      diffRef.current = undefined
    }
  }, [stops?.length])

  const stop = stops?.[current]
  useEffect(() => {
    const diff = diffRef.current
    if (!stop || !diff) return
    let disposed = false
    let focus: monaco.editor.IEditorDecorationsCollection | undefined
    window.hub
      .diffContent(repo, source, stop.file)
      .then((content) => {
        if (disposed) return
        setBinary(content.binary)
        const previous = diff.getModel()
        // Own URI scheme, so these never collide with the editor's models of the same files.
        const uri = (side: string) => monaco.Uri.from({ scheme: 'walkthrough', path: `/${side}/${stop.file.path}` })
        // The same file can be shown again (the effect re-runs, or the tab is restored), and a model's URI must be
        // unique, so drop the old models before creating new ones.
        diff.setModel(null)
        previous?.original.dispose()
        previous?.modified.dispose()
        monaco.editor.getModel(uri('original'))?.dispose()
        monaco.editor.getModel(uri('modified'))?.dispose()
        diff.setModel({
          original: monaco.editor.createModel(content.original, undefined, uri('original')),
          modified: monaco.editor.createModel(content.modified, undefined, uri('modified'))
        })
        setDraft(undefined)
        setModelVersion((v) => v + 1)
        focus?.clear()
        if (stop.lines) {
          const [start, end] = stop.lines
          const editor = diff.getModifiedEditor()
          focus = editor.createDecorationsCollection([
            { range: new monaco.Range(start, 1, end, 1), options: { isWholeLine: true, className: 'walkthrough-focus' } }
          ])
          // The diff is computed asynchronously; wait for it, or the view jumps back to the top.
          const off = diff.onDidUpdateDiff(() => {
            off.dispose()
            editor.revealLineInCenter(start)
          })
        }
      })
      .catch((err) => !disposed && setError(errorMessage(err)))
    return () => {
      disposed = true
      focus?.clear()
    }
  }, [repo, source, stop, stops?.length])

  // Saved comments live with the tab, so they survive a restart.
  const firstRun = useRef(true)
  useEffect(() => {
    if (firstRun.current) firstRun.current = false
    else api.updateParameters({ comments })
  }, [comments, api])

  const path = stop?.file.path
  useEffect(() => {
    const diff = diffRef.current
    const model = diff?.getModel()
    if (!diff || !model || !path) return
    const lineText = (side: Draft['side'], line: number) => {
      const m = side === 'original' ? model.original : model.modified
      return line >= 1 && line <= m.getLineCount() ? m.getLineContent(line) : ''
    }
    const specs: Record<Draft['side'], ZoneSpec[]> = { original: [], modified: [] }
    const base = { canSend, onCancel: () => setDraft(undefined) }
    for (const c of comments.filter((x) => x.path === path)) {
      if (draft?.id === c.id) continue
      specs[c.side].push({
        ...base,
        line: c.line,
        draft: false,
        text: c.text,
        sent: !!c.sentAt,
        onSubmit: () => setDraft({ side: c.side, line: c.line, id: c.id }),
        onDelete: () => setComments((all) => all.filter((x) => x.id !== c.id)),
        onSend: () => send([c])
      })
    }
    if (draft) {
      const existing = comments.find((c) => c.id === draft.id)
      specs[draft.side].push({
        ...base,
        line: draft.line,
        draft: true,
        text: existing?.text ?? '',
        sent: false,
        onDelete: () => undefined,
        onSend: () => undefined,
        onSubmit: (text, sendNow) => {
          const comment: DiffComment = {
            id: existing?.id ?? crypto.randomUUID(),
            path,
            side: draft.side,
            line: draft.line,
            code: existing?.code ?? lineText(draft.side, draft.line),
            text
          }
          setComments((all) => (existing ? all.map((c) => (c.id === existing.id ? comment : c)) : [...all, comment]))
          setDraft(undefined)
          if (sendNow) send([comment])
        }
      })
    }
    const offs = [addCommentZones(diff.getOriginalEditor(), specs.original), addCommentZones(diff.getModifiedEditor(), specs.modified)]
    return () => {
      for (const off of offs) off()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, comments, draft, modelVersion, canSend])

  /** Sends the comments to Claude as one prompt and marks them sent. */
  function send(list: DiffComment[]): void {
    if (!sessionId || !canSend || !list.length) return
    sendToSession(sessionId, formatComments(list, fileName(repo)))
    const ids = new Set(list.map((c) => c.id))
    const at = new Date().toISOString()
    setComments((all) => all.map((c) => (ids.has(c.id) ? { ...c, sentAt: at } : c)))
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (!stops?.length) return
    const next = e.altKey && e.key === 'ArrowDown'
    const prev = e.altKey && e.key === 'ArrowUp'
    // Plain keys only count outside the editors and comment boxes, where they are for typing.
    const typing = (e.target as HTMLElement).closest('.monaco-editor, textarea, input')
    const plain = !typing && !e.altKey && !e.metaKey && !e.ctrlKey
    if (next || (plain && (e.key === 'ArrowDown' || e.key === 'j'))) setCurrent((c) => Math.min(c + 1, stops.length - 1))
    else if (prev || (plain && (e.key === 'ArrowUp' || e.key === 'k'))) setCurrent((c) => Math.max(c - 1, 0))
    else return
    e.preventDefault()
  }

  if (error) return <div className="panel-error">{error}</div>
  if (!stops) return <div className="panel-empty">Loading changes…</div>
  if (!stops.length) return <div className="panel-empty">No changes.</div>
  return (
    <div className="walkthrough" tabIndex={0} onKeyDown={onKeyDown}>
      {listOpen && (
      <ol className="walkthrough-stops">
        {stops.map((s, i) => (
          <li key={s.file.path}>
            <button className={i === current ? 'active' : ''} onClick={() => setCurrent(i)} title={s.file.path}>
              <span className={`git-mark git-${s.file.status}`}>{s.file.status}</span>
              <span className="stop-name">
                <strong>{fileName(s.file.path)}</strong>
                <bdi className="stop-dir">{s.file.path.slice(0, s.file.path.length - fileName(s.file.path).length)}</bdi>
              </span>
              {comments.some((c) => c.path === s.file.path) && (
                <span className="comment-count">{comments.filter((c) => c.path === s.file.path).length}</span>
              )}
            </button>
          </li>
        ))}
      </ol>
      )}
      <div className="walkthrough-main">
        {walkthrough?.summary && current === 0 && <div className="walkthrough-summary">{walkthrough.summary}</div>}
        <div className="walkthrough-note">
          <strong>
            {current + 1}/{stops.length}
          </strong>
          {stop?.layer && <span className="walkthrough-tag">{stop.layer}</span>}
          {stop?.risk && stop.risk !== 'low' && <span className={`walkthrough-tag risk-${stop.risk}`}>{stop.risk} risk</span>}{' '}
          {stop?.note || (stop?.extra ? 'Not covered by Claude\'s notes.' : '')}
          <span className="walkthrough-buttons">
            <button onClick={() => setListOpen((o) => !o)} title="Show or hide the file list">
              {listOpen ? 'Hide files' : 'Files'}
            </button>
            <button onClick={toggleMaximize} title="Give the walkthrough the whole window">
              {maximized ? 'Restore' : 'Expand'}
            </button>
          </span>
        </div>
        {comments.length > 0 && (
          <div className="walkthrough-toolbar">
            <span>
              {comments.length} comment{comments.length > 1 ? 's' : ''}, {comments.filter((c) => !c.sentAt).length} not sent
            </span>
            <span className="spacer" />
            <button
              disabled={!canSend || comments.every((c) => c.sentAt)}
              title={canSend ? undefined : 'Needs a running Claude session'}
              onClick={() => send(comments.filter((c) => !c.sentAt))}
            >
              Send all to Claude
            </button>
          </div>
        )}
        {binary && <div className="panel-empty">Binary or very large file: not shown.</div>}
        <div ref={ref} className="editor-container full" />
      </div>
    </div>
  )
}
