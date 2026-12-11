import { useEffect, useRef, useState } from 'react'
import { errorMessage } from '../errors'
import { useUi } from '../store'
import { attachTerminal, disposeTerminal, fitTerminal } from '../terminals'

const MIN_HEIGHT = 80

/**
 * The workspace's own shell, in a panel along the bottom of the window (⌃`). It is not a
 * session: Claude never sees it, and it isn't listed in the sidebar or History. The process
 * lives in the main process, so hiding the panel keeps it (and its scrollback); `exit` ends it.
 */
export function TerminalDock({ projectId }: { projectId: string }) {
  const visible = useUi((s) => s.terminalVisible)
  const height = useUi((s) => s.terminalHeight)
  const [id, setId] = useState<string>()
  const [error, setError] = useState<string>()
  const ref = useRef<HTMLDivElement>(null)

  // Start (or reuse) the shell whenever the panel opens.
  useEffect(() => {
    if (!visible) return
    let cancelled = false
    setError(undefined)
    window.hub.openTerminal(projectId).then(
      (termId) => !cancelled && setId(termId),
      (err) => {
        if (cancelled) return
        setError(errorMessage(err))
        useUi.getState().setTerminalVisible(false)
      }
    )
    return () => {
      cancelled = true
    }
  }, [visible, projectId])

  // The shell exited: close the panel; opening it again starts a fresh shell.
  useEffect(
    () =>
      window.hub.onTerminalExit((exited) => {
        disposeTerminal(exited)
        setId(undefined)
        useUi.getState().setTerminalVisible(false)
      }),
    []
  )

  useEffect(() => {
    const container = ref.current
    if (!visible || !id || !container) return
    const entry = attachTerminal(id, container)
    const observer = new ResizeObserver(() => fitTerminal(id))
    observer.observe(container)
    requestAnimationFrame(() => {
      fitTerminal(id)
      entry.term.focus()
    })
    return () => {
      observer.disconnect()
      if (entry.element.parentElement === container) container.removeChild(entry.element)
    }
  }, [visible, id])

  function startResize(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault()
    const startY = e.clientY
    const startHeight = height
    const max = Math.max(MIN_HEIGHT, window.innerHeight - 160)
    const move = (ev: PointerEvent) =>
      useUi.getState().setTerminalHeight(Math.min(max, Math.max(MIN_HEIGHT, startHeight + startY - ev.clientY)))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <>
      {visible && (
        <div className="terminal-dock" style={{ height }}>
          <div className="terminal-dock-resize" onPointerDown={startResize} />
          <div className="terminal-dock-header">
            <span>Terminal</span>
            <button title="Hide terminal (⌃`)" onClick={() => useUi.getState().setTerminalVisible(false)}>
              ×
            </button>
          </div>
          <div className="terminal-dock-body">
            <div ref={ref} className="terminal-container" />
          </div>
        </div>
      )}
      <div className="status-bar">
        <button className={`status-btn${visible ? ' on' : ''}`} title="Toggle terminal (⌃`)" onClick={() => useUi.getState().toggleTerminal()}>
          <span className="status-icon">{'>_'}</span> Terminal
        </button>
        {error && <span className="form-error">{error}</span>}
      </div>
    </>
  )
}
