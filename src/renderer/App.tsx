import React, { useEffect, useMemo, useRef } from 'react'
import type { PaneId, WorkbenchTab } from '@shared/types'
import { useWorkbenchStore } from './stores/useWorkbenchStore'
import { Sidebar } from './components/layout/Sidebar'
import { TabBar } from './components/layout/TabBar'
import { StatusBar } from './components/layout/StatusBar'
import { EmptyWorkbench } from './components/layout/EmptyWorkbench'
import { CommandPalette } from './components/command-palette/CommandPalette'
import { EnvironmentModal } from './components/settings/EnvironmentModal'
import { FolderModal } from './components/settings/FolderModal'
import { ConnectionModal } from './components/settings/ConnectionModal'
import { ImportExportModal } from './components/settings/ImportExportModal'
import { SettingsModal } from './components/settings/SettingsModal'
import { WebViewHost } from './components/webview-host/WebViewHost'
import { DbWorkbench } from './components/db-workbench/DbWorkbench'
import { KafkaViewer } from './components/kafka-viewer/KafkaViewer'
import { isNativeDbType } from './utils/connection-meta'

export default function App() {
  const {
    loaded,
    environments,
    connections,
    workspace,
    modal,
    toasts,
    bootstrap,
    upsertWebViewState,
    applyResolvedTheme,
    setFullScreen,
    setCommandPaletteOpen,
    toggleSplit,
    toggleSidebar,
    closeTab,
    setFocusedPane,
    setSplitRatio,
    dismissToast
  } = useWorkbenchStore()

  const splitContainerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void bootstrap()
    const unsubWebView = window.omni.webview.onStateChange((state) => {
      upsertWebViewState(state)
    })
    const unsubTheme = window.omni.app.onThemeChange(({ shouldUseDarkColors }) => {
      applyResolvedTheme(shouldUseDarkColors)
    })
    const unsubFullScreen = window.omni.app.onFullScreenChange(({ isFullScreen }) => {
      setFullScreen(isFullScreen)
    })
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onMqChange = (e: MediaQueryListEvent) => {
      if (useWorkbenchStore.getState().workspace.themeMode === 'system') {
        applyResolvedTheme(e.matches)
      }
    }
    mq.addEventListener('change', onMqChange)
    return () => {
      unsubWebView()
      unsubTheme()
      unsubFullScreen()
      mq.removeEventListener('change', onMqChange)
    }
  }, [applyResolvedTheme, bootstrap, setFullScreen, upsertWebViewState])

  // Global cross-platform keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (!mod) return

      const key = e.key.toLowerCase()
      if (key === 'k') {
        e.preventDefault()
        setCommandPaletteOpen(!useWorkbenchStore.getState().commandPaletteOpen)
      } else if (key === '\\') {
        e.preventDefault()
        toggleSplit()
      } else if (key === 'b') {
        e.preventDefault()
        toggleSidebar()
      } else if (key === 'w') {
        const ws = useWorkbenchStore.getState().workspace
        const activeId =
          ws.focusedPane === 'right' && ws.splitEnabled ? ws.activeRightTabId : ws.activeLeftTabId
        if (activeId) {
          e.preventDefault()
          closeTab(activeId)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeTab, setCommandPaletteOpen, toggleSidebar, toggleSplit])

  const envMap = useMemo(() => new Map(environments.map((e) => [e.id, e])), [environments])
  const connMap = useMemo(() => new Map(connections.map((c) => [c.id, c])), [connections])

  const leftTabs = useMemo(
    () => workspace.tabs.filter((t) => t.pane === 'left'),
    [workspace.tabs]
  )
  const rightTabs = useMemo(
    () => workspace.tabs.filter((t) => t.pane === 'right'),
    [workspace.tabs]
  )

  const handleDragSplit = (e: React.MouseEvent) => {
    e.preventDefault()
    const container = splitContainerRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()

    const onMove = (ev: MouseEvent) => {
      const ratio = (ev.clientX - rect.left) / rect.width
      setSplitRatio(ratio)
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const renderPaneContent = (pane: PaneId, tabs: WorkbenchTab[], activeTabId: string | null) => {
    if (tabs.length === 0 || !activeTabId) {
      return pane === 'left' ? (
        <EmptyWorkbench />
      ) : (
        <div className="h-full flex items-center justify-center text-xs text-slate-500 p-6 text-center bg-surface-0">
          Open any connection with the split icon or Shift+Enter in Cmd+K to inspect side-by-side.
        </div>
      )
    }

    return (
      <div className="relative flex-1 min-h-0 overflow-hidden">
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId
          const conn = connMap.get(tab.connectionId)
          const env = envMap.get(tab.envId)
          if (!conn || !env) return null

          return (
            <div
              key={tab.id}
              className={`absolute inset-0 ${isActive ? 'flex flex-col' : 'hidden'}`}
            >
              {conn.type === 'webview' ? (
                <WebViewHost
                  tab={tab}
                  connection={conn}
                  environment={env}
                  isActive={isActive}
                />
              ) : isNativeDbType(conn.type) ? (
                <DbWorkbench tab={tab} connection={conn} environment={env} />
              ) : (
                <KafkaViewer tab={tab} connection={conn} environment={env} />
              )}
            </div>
          )
        })}
      </div>
    )
  }

  if (!loaded) {
    return (
      <div className="h-screen w-screen bg-surface-0 flex items-center justify-center text-xs text-slate-400">
        Loading OmniDesk workspace...
      </div>
    )
  }

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-surface-0 text-slate-200">
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {!workspace.sidebarCollapsed && <Sidebar />}

        {/* Main Split-Capable Workspace */}
        <main
          ref={splitContainerRef}
          className="flex-1 flex min-w-0 min-h-0 overflow-hidden"
        >
          {/* Left Pane */}
          <section
            onMouseDown={() => setFocusedPane('left')}
            style={{
              flex: workspace.splitEnabled ? workspace.splitRatio : 1
            }}
            className="flex flex-col min-w-0 h-full overflow-hidden"
          >
            <TabBar
              pane="left"
              tabs={leftTabs}
              activeTabId={workspace.activeLeftTabId}
              showGlobalControls={!workspace.splitEnabled}
            />
            {renderPaneContent('left', leftTabs, workspace.activeLeftTabId)}
          </section>

          {/* Resizable Split Divider + Right Pane */}
          {workspace.splitEnabled && (
            <>
              <div
                onMouseDown={handleDragSplit}
                title="Drag to resize split panes"
                className="w-1 bg-slate-800 hover:bg-sky-500/70 cursor-col-resize shrink-0 transition-colors"
              />
              <section
                onMouseDown={() => setFocusedPane('right')}
                style={{ flex: 1 - workspace.splitRatio }}
                className="flex flex-col min-w-0 h-full overflow-hidden"
              >
                <TabBar
                  pane="right"
                  tabs={rightTabs}
                  activeTabId={workspace.activeRightTabId}
                  showGlobalControls
                />
                {renderPaneContent('right', rightTabs, workspace.activeRightTabId)}
              </section>
            </>
          )}
        </main>
      </div>

      <StatusBar />

      {/* Overlays & Modals */}
      <CommandPalette />
      {modal.type === 'environment' && <EnvironmentModal editing={modal.editing} />}
      {modal.type === 'folder' && <FolderModal envId={modal.envId} editing={modal.editing} />}
      {modal.type === 'connection' && (
        <ConnectionModal
          envId={modal.envId}
          folderId={modal.folderId}
          editing={modal.editing}
        />
      )}
      {modal.type === 'importExport' && <ImportExportModal />}
      {modal.type === 'settings' && <SettingsModal />}

      {/* Toasts */}
      {toasts.length > 0 && (
        <div className="fixed bottom-9 right-4 z-[60] flex flex-col gap-1.5 pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              onClick={() => dismissToast(t.id)}
              className={`pointer-events-auto cursor-pointer px-3 py-2 rounded-lg text-xs border shadow-lg max-w-sm ${
                t.kind === 'error'
                  ? 'bg-red-50 border-red-300 text-red-800 dark:bg-red-950/95 dark:border-red-700 dark:text-red-200'
                  : t.kind === 'warning'
                    ? 'bg-amber-50 border-amber-300 text-amber-900 dark:bg-amber-950/95 dark:border-amber-700 dark:text-amber-200'
                    : t.kind === 'success'
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900 dark:bg-emerald-950/95 dark:border-emerald-700 dark:text-emerald-200'
                      : 'bg-surface-2 border-slate-700 text-slate-200'
              }`}
            >
              {t.message}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
