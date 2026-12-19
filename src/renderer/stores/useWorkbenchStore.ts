import { create } from 'zustand'
import type {
  AppInfo,
  Connection,
  ConnectionInput,
  Environment,
  Folder,
  PaneId,
  SavedQuery,
  ThemeMode,
  WebViewState,
  WorkbenchTab,
  WorkspaceState
} from '@shared/types'

export type ModalState =
  | { type: 'none' }
  | { type: 'environment'; editing?: Environment }
  | { type: 'folder'; envId: string; editing?: Folder }
  | { type: 'connection'; envId?: string; folderId?: string | null; editing?: Connection }
  | { type: 'importExport' }
  | { type: 'settings' }

export interface ToastItem {
  id: string
  kind: 'info' | 'success' | 'warning' | 'error'
  message: string
}

interface WorkbenchStore {
  loaded: boolean
  appInfo: AppInfo | null
  isFullScreen: boolean
  resolvedTheme: 'light' | 'dark'
  environments: Environment[]
  folders: Folder[]
  connections: Connection[]
  savedQueries: SavedQuery[]
  workspace: WorkspaceState
  webViewStates: Record<string, WebViewState>
  overlayDepth: number
  commandPaletteOpen: boolean
  modal: ModalState
  toasts: ToastItem[]

  bootstrap: () => Promise<void>
  reloadStoreData: () => Promise<void>

  // Entities
  saveEnvironment: (input: Partial<Environment> & { name: string }) => Promise<Environment>
  deleteEnvironment: (id: string) => Promise<void>
  saveFolder: (input: Partial<Folder> & { envId: string; name: string }) => Promise<Folder>
  deleteFolder: (id: string) => Promise<void>
  saveConnection: (input: ConnectionInput) => Promise<Connection>
  deleteConnection: (id: string) => Promise<void>
  saveQuery: (input: Partial<SavedQuery> & { title: string; sqlText: string }) => Promise<SavedQuery>
  deleteQuery: (id: string) => Promise<void>

  // Tabs & Split Panes
  openConnectionTab: (connectionId: string, targetPane?: PaneId, initialUrl?: string) => void
  selectTab: (tabId: string) => void
  closeTab: (tabId: string) => void
  togglePinTab: (tabId: string) => void
  moveTabToOtherPane: (tabId: string) => void
  reorderTabs: (sourceTabId: string, targetTabId: string, position?: 'before' | 'after') => void
  setFocusedPane: (pane: PaneId) => void
  toggleSplit: () => void
  setSplitRatio: (ratio: number) => void
  toggleSidebar: () => void
  setEnvFilter: (envId: string | null) => void
  setIdleSleepMinutes: (minutes: number) => void
  setThemeMode: (mode: ThemeMode) => Promise<void>
  applyResolvedTheme: (isDark: boolean) => void
  setFullScreen: (isFullScreen: boolean) => void
  updateTabMeta: (tabId: string, patch: Partial<WorkbenchTab>) => void

  // WebView states & Overlay z-index shield
  upsertWebViewState: (state: WebViewState) => void
  pushOverlay: () => void
  popOverlay: () => void
  setCommandPaletteOpen: (open: boolean) => void
  openModal: (modal: ModalState) => void
  closeModal: () => void

  // Toasts
  notify: (message: string, kind?: ToastItem['kind']) => void
  dismissToast: (id: string) => void
}

const DEFAULT_WORKSPACE: WorkspaceState = {
  tabs: [],
  activeLeftTabId: null,
  activeRightTabId: null,
  focusedPane: 'left',
  splitEnabled: false,
  splitRatio: 0.5,
  sidebarCollapsed: false,
  activeEnvFilter: null,
  idleSleepMinutes: 15,
  themeMode: 'system'
}

let persistWorkspaceTimer: ReturnType<typeof setTimeout> | null = null

function persistWorkspaceDebounced(ws: WorkspaceState): void {
  if (persistWorkspaceTimer) clearTimeout(persistWorkspaceTimer)
  persistWorkspaceTimer = setTimeout(() => {
    void window.omni.store.saveWorkspace(ws)
  }, 250)
}

export const useWorkbenchStore = create<WorkbenchStore>((set, get) => ({
  loaded: false,
  appInfo: null,
  isFullScreen: false,
  resolvedTheme:
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light',
  environments: [],
  folders: [],
  connections: [],
  savedQueries: [],
  workspace: DEFAULT_WORKSPACE,
  webViewStates: {},
  overlayDepth: 0,
  commandPaletteOpen: false,
  modal: { type: 'none' },
  toasts: [],

  bootstrap: async () => {
    const [data, info] = await Promise.all([
      window.omni.store.getBootstrap(),
      window.omni.app.getInfo()
    ])
    // Prune tabs referencing deleted connections
    const connIds = new Set(data.connections.map((c) => c.id))
    const validTabs = data.workspaceState.tabs.filter((t) => connIds.has(t.connectionId))
    const leftExists = validTabs.some((t) => t.id === data.workspaceState.activeLeftTabId)
    const rightExists = validTabs.some((t) => t.id === data.workspaceState.activeRightTabId)

    const ws: WorkspaceState = {
      ...data.workspaceState,
      themeMode: data.workspaceState.themeMode || 'system',
      tabs: validTabs,
      activeLeftTabId: leftExists
        ? data.workspaceState.activeLeftTabId
        : validTabs.find((t) => t.pane === 'left')?.id ?? null,
      activeRightTabId: rightExists
        ? data.workspaceState.activeRightTabId
        : validTabs.find((t) => t.pane === 'right')?.id ?? null
    }

    const themeRes = await window.omni.app.setTheme(ws.themeMode)
    get().applyResolvedTheme(themeRes.shouldUseDarkColors)

    set({
      loaded: true,
      appInfo: info,
      isFullScreen: Boolean(info.isFullScreen),
      environments: data.environments,
      folders: data.folders,
      connections: data.connections,
      savedQueries: data.savedQueries,
      workspace: ws
    })
  },

  reloadStoreData: async () => {
    const data = await window.omni.store.getBootstrap()
    set({
      environments: data.environments,
      folders: data.folders,
      connections: data.connections,
      savedQueries: data.savedQueries
    })
  },

  saveEnvironment: async (input) => {
    const saved = await window.omni.store.saveEnvironment(input)
    await get().reloadStoreData()
    get().notify(`Environment "${saved.name}" saved`, 'success')
    return saved
  },

  deleteEnvironment: async (id) => {
    await window.omni.store.deleteEnvironment(id)
    const tabsToClose = get().workspace.tabs.filter((t) => t.envId === id)
    for (const t of tabsToClose) {
      get().closeTab(t.id)
    }
    await get().reloadStoreData()
    get().notify('Environment deleted', 'info')
  },

  saveFolder: async (input) => {
    const saved = await window.omni.store.saveFolder(input)
    await get().reloadStoreData()
    return saved
  },

  deleteFolder: async (id) => {
    await window.omni.store.deleteFolder(id)
    await get().reloadStoreData()
  },

  saveConnection: async (input) => {
    const saved = await window.omni.store.saveConnection(input)
    await get().reloadStoreData()
    // Sync tab title/envId if open
    const ws = get().workspace
    const updatedTabs = ws.tabs.map((t) =>
      t.connectionId === saved.id ? { ...t, title: saved.name, envId: saved.envId } : t
    )
    const nextWs = { ...ws, tabs: updatedTabs }
    set({ workspace: nextWs })
    persistWorkspaceDebounced(nextWs)
    get().notify(`Connection "${saved.name}" saved`, 'success')
    return saved
  },

  deleteConnection: async (id) => {
    const openTabs = get().workspace.tabs.filter((t) => t.connectionId === id)
    for (const t of openTabs) {
      get().closeTab(t.id)
    }
    await window.omni.store.deleteConnection(id)
    await get().reloadStoreData()
    get().notify('Connection deleted', 'info')
  },

  saveQuery: async (input) => {
    const saved = await window.omni.store.saveQuery(input)
    await get().reloadStoreData()
    get().notify(`Saved query "${saved.title}"`, 'success')
    return saved
  },

  deleteQuery: async (id) => {
    await window.omni.store.deleteQuery(id)
    await get().reloadStoreData()
  },

  openConnectionTab: (connectionId, targetPane, initialUrl) => {
    const conn = get().connections.find((c) => c.id === connectionId)
    if (!conn) return
    const ws = get().workspace
    const pane: PaneId = targetPane ?? ws.focusedPane
    const splitEnabled = pane === 'right' ? true : ws.splitEnabled

    // For webview & kafka connections, reuse existing tab in the same pane unless user explicitly opens a new DB SQL tab
    const existing =
      conn.type === 'webview' || conn.type === 'kafka'
        ? ws.tabs.find((t) => t.connectionId === connectionId && t.pane === pane)
        : undefined

    if (existing) {
      const nextTabs = ws.tabs.map((t) =>
        t.id === existing.id
          ? { ...t, lastActiveAt: Date.now(), webviewUrl: initialUrl || t.webviewUrl }
          : t
      )
      const nextWs: WorkspaceState = {
        ...ws,
        splitEnabled,
        focusedPane: pane,
        tabs: nextTabs,
        activeLeftTabId: pane === 'left' ? existing.id : ws.activeLeftTabId,
        activeRightTabId: pane === 'right' ? existing.id : ws.activeRightTabId
      }
      set({ workspace: nextWs })
      persistWorkspaceDebounced(nextWs)
      if (initialUrl && conn.type === 'webview') {
        void window.omni.webview.navigate(existing.id, initialUrl)
      }
      return
    }

    const sameConnCount = ws.tabs.filter((t) => t.connectionId === connectionId).length
    const tabId = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
    const newTab: WorkbenchTab = {
      id: tabId,
      connectionId: conn.id,
      envId: conn.envId,
      type: conn.type,
      title: sameConnCount > 0 ? `${conn.name} #${sameConnCount + 1}` : conn.name,
      pinned: false,
      pane,
      lastActiveAt: Date.now(),
      webviewUrl: initialUrl,
      sqlDraft:
        conn.type === 'mysql' || conn.type === 'doris' || conn.type === 'postgres' || conn.type === 'oracle'
          ? ''
          : undefined
    }

    const nextWs: WorkspaceState = {
      ...ws,
      splitEnabled,
      focusedPane: pane,
      tabs: [...ws.tabs, newTab],
      activeLeftTabId: pane === 'left' ? tabId : ws.activeLeftTabId,
      activeRightTabId: pane === 'right' ? tabId : ws.activeRightTabId
    }
    set({ workspace: nextWs })
    persistWorkspaceDebounced(nextWs)
  },

  selectTab: (tabId) => {
    const ws = get().workspace
    const tab = ws.tabs.find((t) => t.id === tabId)
    if (!tab) return
    const nextWs: WorkspaceState = {
      ...ws,
      focusedPane: tab.pane,
      tabs: ws.tabs.map((t) => (t.id === tabId ? { ...t, lastActiveAt: Date.now() } : t)),
      activeLeftTabId: tab.pane === 'left' ? tabId : ws.activeLeftTabId,
      activeRightTabId: tab.pane === 'right' ? tabId : ws.activeRightTabId
    }
    set({ workspace: nextWs })
    persistWorkspaceDebounced(nextWs)
  },

  closeTab: (tabId) => {
    const ws = get().workspace
    const target = ws.tabs.find((t) => t.id === tabId)
    if (!target) return

    if (target.type === 'webview') {
      void window.omni.webview.destroy(tabId)
    }

    const remaining = ws.tabs.filter((t) => t.id !== tabId)
    const leftTabs = remaining.filter((t) => t.pane === 'left')
    const rightTabs = remaining.filter((t) => t.pane === 'right')

    const activeLeftTabId =
      ws.activeLeftTabId === tabId
        ? leftTabs[leftTabs.length - 1]?.id ?? null
        : ws.activeLeftTabId
    const activeRightTabId =
      ws.activeRightTabId === tabId
        ? rightTabs[rightTabs.length - 1]?.id ?? null
        : ws.activeRightTabId

    const splitEnabled = rightTabs.length === 0 ? false : ws.splitEnabled

    const nextWs: WorkspaceState = {
      ...ws,
      tabs: remaining,
      activeLeftTabId,
      activeRightTabId,
      splitEnabled,
      focusedPane: !splitEnabled ? 'left' : ws.focusedPane
    }
    set((s) => {
      const nextWv = { ...s.webViewStates }
      delete nextWv[tabId]
      return { workspace: nextWs, webViewStates: nextWv }
    })
    persistWorkspaceDebounced(nextWs)
  },

  togglePinTab: (tabId) => {
    const ws = get().workspace
    const tab = ws.tabs.find((t) => t.id === tabId)
    if (!tab) return
    const nextPinned = !tab.pinned
    if (tab.type === 'webview') {
      void window.omni.webview.setPinned(tabId, nextPinned)
    }
    const nextWs: WorkspaceState = {
      ...ws,
      tabs: ws.tabs.map((t) => (t.id === tabId ? { ...t, pinned: nextPinned } : t))
    }
    set({ workspace: nextWs })
    persistWorkspaceDebounced(nextWs)
  },

  moveTabToOtherPane: (tabId) => {
    const ws = get().workspace
    const tab = ws.tabs.find((t) => t.id === tabId)
    if (!tab) return
    const nextPane: PaneId = tab.pane === 'left' ? 'right' : 'left'
    const nextTabs = ws.tabs.map((t) => (t.id === tabId ? { ...t, pane: nextPane } : t))
    const leftTabs = nextTabs.filter((t) => t.pane === 'left')
    const rightTabs = nextTabs.filter((t) => t.pane === 'right')

    const nextWs: WorkspaceState = {
      ...ws,
      splitEnabled: rightTabs.length > 0,
      focusedPane: nextPane,
      tabs: nextTabs,
      activeLeftTabId:
        nextPane === 'left'
          ? tabId
          : ws.activeLeftTabId === tabId
            ? leftTabs[leftTabs.length - 1]?.id ?? null
            : ws.activeLeftTabId,
      activeRightTabId:
        nextPane === 'right'
          ? tabId
          : ws.activeRightTabId === tabId
            ? rightTabs[rightTabs.length - 1]?.id ?? null
            : ws.activeRightTabId
    }
    set({ workspace: nextWs })
    persistWorkspaceDebounced(nextWs)
  },

  reorderTabs: (sourceTabId, targetTabId, position = 'before') => {
    if (sourceTabId === targetTabId) return
    const ws = get().workspace
    const sourceTab = ws.tabs.find((t) => t.id === sourceTabId)
    const targetTab = ws.tabs.find((t) => t.id === targetTabId)
    if (!sourceTab || !targetTab) return

    const withoutSource = ws.tabs.filter((t) => t.id !== sourceTabId)
    const targetIdx = withoutSource.findIndex((t) => t.id === targetTabId)
    if (targetIdx < 0) return

    const movedTab: WorkbenchTab =
      sourceTab.pane === targetTab.pane ? sourceTab : { ...sourceTab, pane: targetTab.pane }
    const insertIdx = position === 'after' ? targetIdx + 1 : targetIdx
    const nextTabs = [
      ...withoutSource.slice(0, insertIdx),
      movedTab,
      ...withoutSource.slice(insertIdx)
    ]

    const crossPane = sourceTab.pane !== targetTab.pane
    const leftTabs = nextTabs.filter((t) => t.pane === 'left')
    const rightTabs = nextTabs.filter((t) => t.pane === 'right')

    const nextWs: WorkspaceState = crossPane
      ? {
          ...ws,
          splitEnabled: rightTabs.length > 0 ? true : ws.splitEnabled,
          focusedPane: targetTab.pane,
          tabs: nextTabs,
          activeLeftTabId:
            targetTab.pane === 'left'
              ? movedTab.id
              : ws.activeLeftTabId === sourceTabId
                ? leftTabs[leftTabs.length - 1]?.id ?? null
                : ws.activeLeftTabId,
          activeRightTabId:
            targetTab.pane === 'right'
              ? movedTab.id
              : ws.activeRightTabId === sourceTabId
                ? rightTabs[rightTabs.length - 1]?.id ?? null
                : ws.activeRightTabId
        }
      : {
          ...ws,
          tabs: nextTabs
        }

    set({ workspace: nextWs })
    persistWorkspaceDebounced(nextWs)
  },

  setFocusedPane: (pane) => {
    const ws = get().workspace
    if (ws.focusedPane === pane) return
    const nextWs = { ...ws, focusedPane: pane }
    set({ workspace: nextWs })
    persistWorkspaceDebounced(nextWs)
  },

  toggleSplit: () => {
    const ws = get().workspace
    const nextSplit = !ws.splitEnabled
    if (!nextSplit) {
      // Collapse right pane tabs back into left pane seamlessly
      const mergedTabs = ws.tabs.map((t) => ({ ...t, pane: 'left' as PaneId }))
      const nextWs: WorkspaceState = {
        ...ws,
        splitEnabled: false,
        focusedPane: 'left',
        tabs: mergedTabs,
        activeLeftTabId: ws.activeLeftTabId || ws.activeRightTabId || mergedTabs[0]?.id || null,
        activeRightTabId: null
      }
      set({ workspace: nextWs })
      persistWorkspaceDebounced(nextWs)
    } else {
      const nextWs: WorkspaceState = {
        ...ws,
        splitEnabled: true,
        focusedPane: 'right'
      }
      set({ workspace: nextWs })
      persistWorkspaceDebounced(nextWs)
    }
  },

  setSplitRatio: (ratio) => {
    const clamped = Math.min(0.78, Math.max(0.22, ratio))
    const nextWs = { ...get().workspace, splitRatio: clamped }
    set({ workspace: nextWs })
    persistWorkspaceDebounced(nextWs)
  },

  toggleSidebar: () => {
    const nextWs = { ...get().workspace, sidebarCollapsed: !get().workspace.sidebarCollapsed }
    set({ workspace: nextWs })
    persistWorkspaceDebounced(nextWs)
  },

  setEnvFilter: (envId) => {
    const nextWs = { ...get().workspace, activeEnvFilter: envId }
    set({ workspace: nextWs })
    persistWorkspaceDebounced(nextWs)
  },

  setIdleSleepMinutes: (minutes) => {
    const nextWs = { ...get().workspace, idleSleepMinutes: Math.max(0, minutes) }
    set({ workspace: nextWs })
    persistWorkspaceDebounced(nextWs)
  },

  setThemeMode: async (mode) => {
    const nextWs = { ...get().workspace, themeMode: mode }
    set({ workspace: nextWs })
    persistWorkspaceDebounced(nextWs)
    const res = await window.omni.app.setTheme(mode)
    get().applyResolvedTheme(res.shouldUseDarkColors)
  },

  applyResolvedTheme: (isDark) => {
    document.documentElement.classList.toggle('dark', isDark)
    set({ resolvedTheme: isDark ? 'dark' : 'light' })
  },

  setFullScreen: (isFullScreen) => {
    set({ isFullScreen })
  },

  updateTabMeta: (tabId, patch) => {
    const ws = get().workspace
    const nextWs: WorkspaceState = {
      ...ws,
      tabs: ws.tabs.map((t) => (t.id === tabId ? { ...t, ...patch } : t))
    }
    set({ workspace: nextWs })
    persistWorkspaceDebounced(nextWs)
  },

  upsertWebViewState: (state) => {
    set((s) => ({
      webViewStates: { ...s.webViewStates, [state.tabId]: state }
    }))
  },

  pushOverlay: () => {
    const next = get().overlayDepth + 1
    set({ overlayDepth: next })
    void window.omni.webview.setOverlayDepth(next)
  },

  popOverlay: () => {
    const next = Math.max(0, get().overlayDepth - 1)
    set({ overlayDepth: next })
    void window.omni.webview.setOverlayDepth(next)
  },

  setCommandPaletteOpen: (open) => {
    const prev = get().commandPaletteOpen
    if (prev === open) return
    set({ commandPaletteOpen: open })
    if (open) get().pushOverlay()
    else get().popOverlay()
  },

  openModal: (modal) => {
    const wasOpen = get().modal.type !== 'none'
    const willOpen = modal.type !== 'none'
    set({ modal })
    if (!wasOpen && willOpen) get().pushOverlay()
    else if (wasOpen && !willOpen) get().popOverlay()
  },

  closeModal: () => {
    const wasOpen = get().modal.type !== 'none'
    set({ modal: { type: 'none' } })
    if (wasOpen) get().popOverlay()
  },

  notify: (message, kind = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, message }] }))
    setTimeout(() => {
      get().dismissToast(id)
    }, 3800)
  },

  dismissToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
  }
}))
