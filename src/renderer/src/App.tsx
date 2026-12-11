import {
  DockviewDefaultTab,
  DockviewReact,
  themeDark,
  type DockviewReadyEvent,
  type IDockviewPanelHeaderProps,
  type IDockviewPanelProps
} from 'dockview-react'
import { useEffect } from 'react'
import type { UiCommand } from '../../shared/types'
import { Dialogs, goToNextNeedsYou } from './components/Dialogs'
import { DiffPanel, EditorPanel } from './components/EditorPanel'
import { FileTree } from './components/FileTree'
import { KindIcon, Sidebar } from './components/Sidebar'
import { TerminalDock } from './components/TerminalDock'
import { TerminalPanel } from './components/TerminalPanel'
import { TranscriptPanel } from './components/TranscriptPanel'
import { WalkthroughPanel } from './components/WalkthroughPanel'
import { Welcome } from './components/Welcome'
import { ATTENTION_LABEL, attentionKind } from '../../shared/tags'
import { getSession, useProject, useSession, useUi } from './store'
import { disposeTerminal } from './terminals'
import {
  activeSessionFromPanel,
  closeActivePanel,
  closeSessionPanel,
  openFile,
  openSession,
  openTranscript,
  retryPendingSession,
  saveLayout,
  showWalkthrough,
  setWorkspaceApi
} from './workspace'

const components: Record<string, React.FunctionComponent<IDockviewPanelProps>> = {
  terminal: TerminalPanel as React.FunctionComponent<IDockviewPanelProps>,
  editor: EditorPanel as React.FunctionComponent<IDockviewPanelProps>,
  diff: DiffPanel as React.FunctionComponent<IDockviewPanelProps>,
  transcript: TranscriptPanel as React.FunctionComponent<IDockviewPanelProps>,
  walkthrough: WalkthroughPanel as React.FunctionComponent<IDockviewPanelProps>
}

function Watermark() {
  return (
    <div className="watermark">
      <p>Pick a session on the left, or start a new one.</p>
      <p className="muted">
        <kbd>⌘/Ctrl T</kbd> new session · <kbd>⌘/Ctrl P</kbd> open file · <kbd>⌘/Ctrl ⇧ P</kbd> commands
      </p>
    </div>
  )
}

async function onReady(event: DockviewReadyEvent, projectId: string): Promise<void> {
  const api = event.api
  const layout = await window.hub.loadLayout(projectId)
  if (layout) {
    try {
      api.fromJSON(layout as Parameters<typeof api.fromJSON>[0])
    } catch {
      api.clear()
    }
    // Drop tabs for sessions that no longer exist or belong to another workspace.
    for (const panel of [...api.panels]) {
      const sessionId = panel.id.startsWith('session:') ? panel.id.slice(8) : undefined
      const s = sessionId ? getSession(sessionId) : undefined
      if (sessionId && (s?.projectId !== projectId || s.archived)) panel.api.close()
    }
  }
  setWorkspaceApi(api)
  api.onDidLayoutChange(() => saveLayout())
  api.onDidActivePanelChange(({ panel }) => {
    const id = activeSessionFromPanel(panel)
    if (id !== useUi.getState().activeSessionId) useUi.getState().setActiveSession(id)
  })
  api.onDidRemovePanel((panel) => {
    // A terminal tab closed for good (not moved): its xterm can go; the process keeps running.
    if (panel.id.startsWith('session:') && !api.getPanel(panel.id)) disposeTerminal(panel.id.slice(8))
  })
  const id = activeSessionFromPanel(api.activePanel)
  if (id) useUi.getState().setActiveSession(id)
}

/**
 * Session tabs show the session's status dot and stand out while it needs you (red: waiting
 * for your input; amber: new output you haven't read); their ×
 * closes the session itself, not just the tab.
 */
function Tab(props: IDockviewPanelHeaderProps) {
  const id = props.api.id.startsWith('session:') ? props.api.id.slice(8) : undefined
  const session = useSession(id)
  if (!id) return <DockviewDefaultTab {...props} />
  const kind = session && attentionKind(session)
  return (
    <div className={`hub-tab${kind ? ` attention ${kind}` : ''}`} title={kind ? ATTENTION_LABEL[kind] : undefined}>
      {session && <span className={`dot ${session.attentionState}${session.unread ? ' unread' : ''}`} />}
      {session && <KindIcon />}
      <DockviewDefaultTab {...props} closeActionOverride={() => window.hub.requestCloseSession(id)} />
    </div>
  )
}

function handleCommand(cmd: UiCommand): void {
  const ui = useUi.getState()
  switch (cmd.type) {
    case 'newSession':
      return ui.openDialog({ type: 'newSession' })
    case 'quickOpen':
      return ui.openDialog({ type: 'palette', mode: 'files' })
    case 'commandPalette':
      return ui.openDialog({ type: 'palette', mode: 'commands' })
    case 'toggleFileTree':
      return ui.toggleFileTree()
    case 'toggleTerminal':
      return ui.toggleTerminal()
    case 'showHistory':
      return ui.setSidebarTab(ui.sidebarTab === 'history' ? 'sessions' : 'history')
    case 'openTranscript':
      return openTranscript(cmd.claudeSessionId, cmd.title)
    case 'editSteps':
      return ui.openDialog({ type: 'steps', sessionId: cmd.sessionId })
    case 'closeTab':
      return closeActivePanel()
    case 'nextNeedsYou':
      return goToNextNeedsYou()
    case 'nextStep':
      if (ui.activeSessionId) window.hub.moveStep(ui.activeSessionId, 'next')
      return
    case 'focusSession':
      return openSession(cmd.sessionId)
    case 'switchSession': {
      const id = ui.sidebarOrder[cmd.index]
      if (id) openSession(id)
      return
    }
    case 'openFile':
      return openFile(cmd.path, { line: cmd.line, column: cmd.column })
    case 'rename':
      return ui.openDialog({ type: 'rename', sessionId: cmd.sessionId })
    case 'openWalkthrough':
      return showWalkthrough(cmd.sessionId, cmd.walkthrough)
  }
}

export function App() {
  const hub = useUi((s) => s.hub)
  const project = useProject()
  const fileTreeVisible = useUi((s) => s.fileTreeVisible)

  useEffect(() => {
    void window.hub.getState().then((state) => {
      useUi.getState().setHub(state)
      retryPendingSession()
    })
    void window.hub.windowInfo().then((info) => useUi.getState().setProject(info.projectId))
    const offWindow = window.hub.onWindowInfo((info) => {
      if (info.projectId !== useUi.getState().projectId) {
        setWorkspaceApi(undefined)
        useUi.getState().setProject(info.projectId)
      }
    })
    const offState = window.hub.onState((state) => {
      const prev = useUi.getState().hub
      useUi.getState().setHub(state)
      retryPendingSession()
      // Close tabs of sessions that were closed (archived) or removed.
      for (const s of prev?.sessions ?? []) {
        if (s.archived) continue
        const now = state.sessions.find((x) => x.id === s.id)
        if (!now || now.archived) {
          closeSessionPanel(s.id)
          disposeTerminal(s.id)
        }
      }
    })
    const offCommand = window.hub.onCommand(handleCommand)
    return () => {
      offWindow()
      offState()
      offCommand()
    }
  }, [])

  if (!hub) return null
  if (!project) return <Welcome />
  return (
    <div className={`app${fileTreeVisible ? ' with-tree' : ''}`}>
      <Sidebar />
      <main className="workspace">
        {/* Keyed by workspace: opening another folder in this window starts a fresh layout. */}
        <div className="dock-area">
        <DockviewReact
            key={project.id}
            components={components}
            onReady={(e) => void onReady(e, project.id)}
            theme={themeDark}
            watermarkComponent={Watermark}
            defaultTabComponent={Tab}
            defaultRenderer="always"
          />
        </div>
        <TerminalDock key={project.id} projectId={project.id} />
      </main>
      {fileTreeVisible && <FileTree />}
      <Dialogs />
    </div>
  )
}
