import type { DiffContent, DiffFile, DiffSource, DirEntry, GitStatus, HistoryItem, HubState, NewSessionOptions, Transcript, TranscriptEntry, UiCommand, WindowInfo } from '../shared/types'

export interface HubApi {
  getState(): Promise<HubState>
  onState(cb: (state: HubState) => void): () => void
  onCommand(cb: (cmd: UiCommand) => void): () => void
  windowInfo(): Promise<WindowInfo>
  onWindowInfo(cb: (info: WindowInfo) => void): () => void
  /** Folder picker; the chosen folder opens in this window (or focuses the window that has it). */
  openFolder(): void
  openRecent(folder: string): void
  newWindow(): void
  createSession(opts: NewSessionOptions): Promise<string>
  restartSession(id: string): void
  closeSession(id: string): void
  /** Closes the session, asking first if Claude is mid-turn. */
  requestCloseSession(id: string): void
  renameSession(id: string, name: string): void
  sessionMenu(id: string): void
  setActiveSession(id: string | undefined): void
  toggleTag(id: string, tagId: string): void
  /** Replaces the session's steps (names, or empty names for a plain count); [] clears them. */
  setSteps(id: string, steps: string[]): void
  moveStep(id: string, direction: 'next' | 'back'): void
  /** 0-based; the step count means all done. */
  goToStep(id: string, index: number): void
  ptyWrite(id: string, data: string): void
  ptyResize(id: string, cols: number, rows: number): void
  ptyBuffer(id: string): Promise<string>
  /** Starts (or reuses) the workspace's bottom terminal shell; resolves to the id its pty calls use. */
  openTerminal(projectId: string): Promise<string>
  /** The bottom terminal's shell exited. */
  onTerminalExit(cb: (id: string) => void): () => void
  onPtyData(cb: (id: string, data: string) => void): () => void
  listDir(dir: string): Promise<DirEntry[]>
  readFile(path: string): Promise<string>
  writeFile(path: string, content: string): Promise<void>
  headContent(path: string): Promise<string>
  /** Changed files of a repo (its root folder) for a walkthrough. */
  diffFiles(repo: string, source: DiffSource): Promise<DiffFile[]>
  diffContent(repo: string, source: DiffSource, file: DiffFile): Promise<DiffContent>
  /** origin's default branch, else main or master; undefined if none. */
  defaultBranch(repo: string): Promise<string | undefined>
  gitStatus(workspace: string): Promise<GitStatus>
  listFiles(workspace: string): Promise<string[]>
  resolveLinks(cwd: string, candidates: string[]): Promise<{ text: string; path: string }[]>
  onFsChanged(cb: (paths: string[]) => void): () => void
  configPath(file: string): Promise<string | undefined>
  /** Claude conversations recorded for the workspace, newest first. */
  listHistory(projectId: string): Promise<HistoryItem[]>
  readTranscript(projectId: string, claudeSessionId: string): Promise<Transcript | undefined>
  readSubagent(projectId: string, claudeSessionId: string, agentId: string): Promise<TranscriptEntry[] | undefined>
  /** Continues a conversation in a hub session; returns that session's id. */
  resumeHistory(projectId: string, claudeSessionId: string, title?: string): Promise<string>
  loadLayout(projectId: string): Promise<unknown>
  saveLayout(projectId: string, layout: unknown): void
  openExternal(url: string): void
}

declare global {
  interface Window {
    hub: HubApi
  }
}
