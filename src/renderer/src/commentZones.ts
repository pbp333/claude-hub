import { monaco } from './monaco'

export interface ZoneCallbacks {
  /** Saves (or edits) the comment; `send` also sends it to Claude. */
  onSubmit(text: string, send: boolean): void
  onCancel(): void
  onDelete(): void
  onSend(): void
}

export interface ZoneSpec extends ZoneCallbacks {
  line: number
  /** A comment box being written, or a saved comment. */
  draft: boolean
  text: string
  sent: boolean
  /** False when no running session could receive it. */
  canSend: boolean
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) => {
  const e = document.createElement(tag)
  if (className) e.className = className
  if (text) e.textContent = text
  return e
}

function button(label: string, onClick: () => void, className = '') {
  const b = el('button', className, label)
  b.type = 'button'
  b.addEventListener('click', onClick)
  return b
}

function buildNode(spec: ZoneSpec): HTMLElement {
  const root = el('div', 'comment-zone')
  // Keep clicks and presses inside the box from reaching the editor underneath.
  for (const type of ['mousedown', 'pointerdown', 'click', 'dblclick', 'contextmenu'])
    root.addEventListener(type, (e) => e.stopPropagation())
  const actions = el('div', 'comment-actions')
  if (spec.draft) {
    const box = el('textarea', 'comment-input')
    box.value = spec.text
    box.rows = 3
    box.placeholder = 'Comment on this line. Ctrl/Cmd+Enter to save.'
    const submit = (send: boolean) => box.value.trim() && spec.onSubmit(box.value.trim(), send)
    box.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Escape') spec.onCancel()
      else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(false)
    })
    actions.append(
      button('Save', () => submit(false)),
      ...(spec.canSend ? [button('Save and send to Claude', () => submit(true), 'primary')] : []),
      button('Cancel', spec.onCancel)
    )
    root.append(box, actions)
    // The zone is attached to the page a frame later, so focus then (a microtask is too early).
    requestAnimationFrame(() => requestAnimationFrame(() => box.focus()))
  } else {
    root.append(el('div', 'comment-text', spec.text))
    if (spec.sent) actions.append(el('span', 'comment-sent', 'Sent to Claude'))
    else if (spec.canSend) actions.append(button('Send to Claude', spec.onSend, 'primary'))
    actions.append(button('Edit', () => spec.onSubmit(spec.text, false), 'edit'), button('Delete', spec.onDelete))
    root.append(actions)
  }
  return root
}

/**
 * Puts the specs into the editor as inline boxes under their lines. Returns a function that
 * removes them. Heights follow the content, so long comments are not cut off.
 */
export function addCommentZones(editor: monaco.editor.ICodeEditor, specs: ZoneSpec[]): () => void {
  const ids: string[] = []
  editor.changeViewZones((accessor) => {
    for (const spec of specs) {
      const node = buildNode(spec)
      const zone: monaco.editor.IViewZone = {
        afterLineNumber: spec.line,
        heightInPx: spec.draft ? 110 : 60,
        domNode: node,
        // false: Monaco leaves clicks in the box alone. true makes it grab focus and preventDefault them.
        suppressMouseDown: false
      }
      const id = accessor.addZone(zone)
      ids.push(id)
      // Measure once the node is in the page, then fit the zone to it.
      requestAnimationFrame(() => {
        const height = node.scrollHeight + 6
        if (height > 10 && height !== zone.heightInPx)
          editor.changeViewZones((a) => {
            zone.heightInPx = height
            a.layoutZone(id)
          })
      })
    }
  })
  return () => {
    editor.changeViewZones((accessor) => {
      for (const id of ids) accessor.removeZone(id)
    })
  }
}

/** Shows a "+" in the gutter of the hovered line and calls back when it (or the line number) is clicked. */
export function enableGutterComments(editor: monaco.editor.ICodeEditor, onAdd: (line: number) => void): () => void {
  const hover = editor.createDecorationsCollection()
  const disposers = [
    editor.onMouseMove((e) => {
      const line = e.target.position?.lineNumber
      const inGutter =
        e.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN ||
        e.target.type === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS
      hover.set(
        inGutter && line
          ? [{ range: new monaco.Range(line, 1, line, 1), options: { glyphMarginClassName: 'comment-add-glyph' } }]
          : []
      )
    }),
    editor.onMouseLeave(() => hover.clear()),
    editor.onMouseDown((e) => {
      const line = e.target.position?.lineNumber
      if (!line || !e.event.leftButton) return
      if (
        e.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN ||
        e.target.type === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS
      )
        onAdd(line)
    })
  ]
  return () => {
    for (const d of disposers) d.dispose()
    hover.clear()
  }
}
