import React, { useState } from 'react'
import {
  ArrowLeftRight,
  Columns2,
  Database,
  Globe,
  Moon,
  PanelLeftOpen,
  Pin,
  Radio,
  Search,
  X
} from 'lucide-react'
import type { PaneId, WorkbenchTab } from '@shared/types'
import { useWorkbenchStore } from '@renderer/stores/useWorkbenchStore'
import { formatShortcut } from '@renderer/utils/connection-meta'

interface TabBarProps {
  pane: PaneId
  tabs: WorkbenchTab[]
  activeTabId: string | null
  showGlobalControls?: boolean
}

export const TabBar: React.FC<TabBarProps> = ({
  pane,
  tabs,
  activeTabId,
  showGlobalControls = false
}) => {
  const {
    environments,
    workspace,
    webViewStates,
    appInfo,
    isFullScreen,
    selectTab,
    closeTab,
    togglePinTab,
    moveTabToOtherPane,
    reorderTabs,
    toggleSplit,
    toggleSidebar,
    setCommandPaletteOpen
  } = useWorkbenchStore()

  const [draggingTabId, setDraggingTabId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{
    tabId: string
    position: 'before' | 'after'
  } | null>(null)

  const envMap = new Map(environments.map((e) => [e.id, e]))
  const isMac = appInfo?.platform === 'darwin'
  const showCollapsedSidebarToggle = pane === 'left' && workspace.sidebarCollapsed
  const needsTrafficLightInset = showCollapsedSidebarToggle && isMac && !isFullScreen

  const renderTypeIcon = (type: WorkbenchTab['type']) => {
    if (type === 'webview') return <Globe className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
    if (type === 'kafka') return <Radio className="w-3.5 h-3.5 text-amber-400 shrink-0" />
    return <Database className="w-3.5 h-3.5 text-sky-400 shrink-0" />
  }

  const handleDragStart = (e: React.DragEvent, tabId: string) => {
    setDraggingTabId(tabId)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', tabId)
  }

  const handleDragOverTab = (e: React.DragEvent, targetTabId: string) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const position: 'before' | 'after' =
      e.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
    setDropTarget((prev) =>
      prev && prev.tabId === targetTabId && prev.position === position
        ? prev
        : { tabId: targetTabId, position }
    )
  }

  const handleDropOnTab = (e: React.DragEvent, targetTabId: string) => {
    e.preventDefault()
    const sourceId = e.dataTransfer.getData('text/plain') || draggingTabId
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const position: 'before' | 'after' =
      e.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
    if (sourceId && sourceId !== targetTabId) {
      reorderTabs(sourceId, targetTabId, position)
    }
    setDraggingTabId(null)
    setDropTarget(null)
  }

  const handleDropOnListTail = (e: React.DragEvent) => {
    e.preventDefault()
    const sourceId = e.dataTransfer.getData('text/plain') || draggingTabId
    const lastTab = tabs[tabs.length - 1]
    if (sourceId && lastTab && sourceId !== lastTab.id) {
      reorderTabs(sourceId, lastTab.id, 'after')
    }
    setDraggingTabId(null)
    setDropTarget(null)
  }

  const handleDragEnd = () => {
    setDraggingTabId(null)
    setDropTarget(null)
  }

  const handleDoubleClickBlank = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) {
      void window.omni.app.toggleMaximize()
    }
  }

  return (
    <div className="flex flex-col shrink-0">
      <div
        onDoubleClick={handleDoubleClickBlank}
        className={`app-drag h-11 bg-surface-1 border-b border-slate-800/90 flex items-center gap-1.5 ${
          showCollapsedSidebarToggle
            ? needsTrafficLightInset
              ? 'pl-[76px] pr-2'
              : 'pl-2.5 pr-2'
            : 'px-2'
        }`}
      >
        {showCollapsedSidebarToggle && (
          <button
            title={`Show Sidebar (${formatShortcut('B', appInfo?.platform)})`}
            onClick={toggleSidebar}
            className="app-no-drag p-1.5 rounded-md hover:bg-surface-2 text-slate-400 hover:text-slate-100 shrink-0 transition-colors"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        )}

        {/* Scrollable Draggable Tabs (double-click blank area to fit screen) */}
        <div
          className="app-no-drag flex-1 flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0 h-full"
          onDoubleClick={handleDoubleClickBlank}
          onDragOver={(e) => {
            if (tabs.length > 0) {
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
            }
          }}
          onDrop={handleDropOnListTail}
        >
          {tabs.length === 0 ? (
            <span
              onDoubleClick={() => void window.omni.app.toggleMaximize()}
              className="px-2 text-xs text-slate-500 select-none"
            >
              {pane === 'right' ? 'Right Split Pane — open any connection here' : 'No open tabs'}
            </span>
          ) : (
            tabs.map((tab) => {
              const env = envMap.get(tab.envId)
              const isActive = tab.id === activeTabId
              const isSleeping = tab.type === 'webview' && webViewStates[tab.id]?.sleeping
              const isDragging = draggingTabId === tab.id
              const showBeforeBar =
                dropTarget?.tabId === tab.id &&
                dropTarget.position === 'before' &&
                draggingTabId !== tab.id
              const showAfterBar =
                dropTarget?.tabId === tab.id &&
                dropTarget.position === 'after' &&
                draggingTabId !== tab.id

              return (
                <div
                  key={tab.id}
                  draggable
                  onDragStart={(e) => handleDragStart(e, tab.id)}
                  onDragOver={(e) => handleDragOverTab(e, tab.id)}
                  onDragLeave={() =>
                    setDropTarget((prev) => (prev?.tabId === tab.id ? null : prev))
                  }
                  onDrop={(e) => {
                    e.stopPropagation()
                    handleDropOnTab(e, tab.id)
                  }}
                  onDragEnd={handleDragEnd}
                  onClick={() => selectTab(tab.id)}
                  className={`app-no-drag group relative flex items-center gap-1.5 h-8 px-2.5 rounded-md cursor-grab active:cursor-grabbing max-w-[230px] shrink-0 border transition-colors ${
                    isActive
                      ? 'bg-surface-2 text-slate-100 border-slate-700/80'
                      : 'bg-transparent text-slate-400 border-transparent hover:bg-surface-2/50 hover:text-slate-200'
                  } ${isDragging ? 'opacity-45' : ''}`}
                >
                  {showBeforeBar && (
                    <span className="pointer-events-none absolute -left-[3px] top-1 bottom-1 w-[2px] rounded-full bg-sky-500" />
                  )}
                  {showAfterBar && (
                    <span className="pointer-events-none absolute -right-[3px] top-1 bottom-1 w-[2px] rounded-full bg-sky-500" />
                  )}

                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: env?.color ?? '#64748b' }}
                    title={env?.name}
                  />
                  {renderTypeIcon(tab.type)}
                  <span className="truncate text-[13px] font-medium">{tab.title}</span>
                  {isSleeping && (
                    <span title="Idle sleeping to save memory">
                      <Moon className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    </span>
                  )}

                  <div
                    className="flex items-center gap-0.5 ml-0.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      title={tab.pinned ? 'Unpin tab' : 'Pin tab (prevent idle sleep)'}
                      onClick={() => togglePinTab(tab.id)}
                      className={`p-0.5 rounded hover:bg-surface-4 ${
                        tab.pinned
                          ? 'text-sky-400'
                          : 'text-slate-500 opacity-0 group-hover:opacity-100'
                      }`}
                    >
                      <Pin className="w-3 h-3" />
                    </button>
                    <button
                      title={pane === 'left' ? 'Move to Right Split Pane' : 'Move to Left Pane'}
                      onClick={() => moveTabToOtherPane(tab.id)}
                      className="p-0.5 rounded hover:bg-surface-4 text-slate-500 opacity-0 group-hover:opacity-100 hover:text-slate-200"
                    >
                      <ArrowLeftRight className="w-3 h-3" />
                    </button>
                    <button
                      title="Close tab"
                      onClick={() => closeTab(tab.id)}
                      className="p-0.5 rounded hover:bg-surface-4 text-slate-500 hover:text-slate-100"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>

        {/* Right Controls */}
        {showGlobalControls && (
          <div className="app-no-drag flex items-center gap-1.5 shrink-0 pl-1.5 border-l border-slate-800/80">
            <button
              onClick={() => setCommandPaletteOpen(true)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-surface-0 border border-slate-800 hover:border-slate-700 text-xs text-slate-400 hover:text-slate-200 transition-colors"
              title="Quick Switcher"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="font-mono">{formatShortcut('K', appInfo?.platform)}</span>
            </button>
            <button
              onClick={toggleSplit}
              title="Toggle Split Pane"
              className={`p-1.5 rounded-md border transition-colors ${
                workspace.splitEnabled
                  ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                  : 'border-transparent text-slate-400 hover:bg-surface-2 hover:text-slate-100'
              }`}
            >
              <Columns2 className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
