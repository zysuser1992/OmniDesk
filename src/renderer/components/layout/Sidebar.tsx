import React, { useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Columns2,
  Database,
  Download,
  Folder as FolderIcon,
  FolderPlus,
  Globe,
  PanelLeftClose,
  Pencil,
  Plus,
  Radio,
  Search,
  Settings,
  ShieldAlert,
  Trash2
} from 'lucide-react'
import type { Connection, Environment, Folder } from '@shared/types'
import { useWorkbenchStore } from '@renderer/stores/useWorkbenchStore'
import {
  CONNECTION_META,
  formatShortcut,
  getConnectionSubtitle,
  isNativeDbType
} from '@renderer/utils/connection-meta'
import { BrandLogo } from '../brand/BrandLogo'

function ConnectionIcon({ type }: { type: Connection['type'] }) {
  if (type === 'webview') return <Globe className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
  if (type === 'kafka') return <Radio className="w-3.5 h-3.5 text-amber-400 shrink-0" />
  return <Database className="w-3.5 h-3.5 text-sky-400 shrink-0" />
}

export const Sidebar: React.FC = () => {
  const {
    environments,
    folders,
    connections,
    workspace,
    appInfo,
    isFullScreen,
    openConnectionTab,
    openModal,
    deleteConnection,
    deleteFolder,
    setEnvFilter,
    toggleSidebar
  } = useWorkbenchStore()

  const [search, setSearch] = useState('')
  const [collapsedEnvs, setCollapsedEnvs] = useState<Record<string, boolean>>({})
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({})

  const isMac = appInfo?.platform === 'darwin'
  const needsTrafficLightInset = isMac && !isFullScreen

  const filteredEnvs = useMemo(() => {
    if (!workspace.activeEnvFilter) return environments
    return environments.filter((e) => e.id === workspace.activeEnvFilter)
  }, [environments, workspace.activeEnvFilter])

  const query = search.trim().toLowerCase()

  const matchesSearch = (conn: Connection): boolean => {
    if (!query) return true
    return (
      conn.name.toLowerCase().includes(query) ||
      conn.type.toLowerCase().includes(query) ||
      getConnectionSubtitle(conn).toLowerCase().includes(query) ||
      conn.tags.some((t) => t.toLowerCase().includes(query))
    )
  }

  const toggleEnv = (id: string) =>
    setCollapsedEnvs((prev) => ({ ...prev, [id]: !prev[id] }))

  const toggleFolder = (id: string) =>
    setCollapsedFolders((prev) => ({ ...prev, [id]: !prev[id] }))

  const renderConnectionRow = (conn: Connection) => {
    const meta = CONNECTION_META[conn.type]
    const isActive =
      workspace.tabs.some(
        (t) =>
          (t.id === workspace.activeLeftTabId || t.id === workspace.activeRightTabId) &&
          t.connectionId === conn.id
      )

    return (
      <div
        key={conn.id}
        onClick={() => openConnectionTab(conn.id)}
        className={`group relative flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer transition-colors ${
          isActive
            ? 'bg-surface-3 text-slate-100'
            : 'text-slate-300 hover:bg-surface-2 hover:text-slate-100'
        }`}
      >
        <ConnectionIcon type={conn.type} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-medium">{conn.name}</span>
            <span
              className={`text-[10px] px-1 py-0.2 rounded border font-mono uppercase shrink-0 ${meta.badgeClass}`}
            >
              {meta.shortLabel}
            </span>
          </div>
          <div className="text-[11.5px] text-slate-500 truncate font-mono">
            {getConnectionSubtitle(conn)}
          </div>
        </div>

        <div
          className={`absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5 pl-4 pr-0.5 py-0.5 rounded-md bg-gradient-to-l ${
            isActive ? 'from-surface-3 via-surface-3' : 'from-surface-2 via-surface-2'
          } to-transparent opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto transition-opacity`}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            title="Open in right split pane"
            onClick={() => openConnectionTab(conn.id, 'right')}
            className="p-1 rounded hover:bg-surface-4 text-slate-400 hover:text-slate-100"
          >
            <Columns2 className="w-3.5 h-3.5" />
          </button>
          <button
            title="Edit connection"
            onClick={() => openModal({ type: 'connection', editing: conn })}
            className="p-1 rounded hover:bg-surface-4 text-slate-400 hover:text-slate-100"
          >
            <Pencil className="w-3 h-3" />
          </button>
          <button
            title="Delete connection"
            onClick={() => {
              if (window.confirm(`Delete connection "${conn.name}"?`)) {
                void deleteConnection(conn.id)
              }
            }}
            className="p-1 rounded hover:bg-red-500/20 text-slate-400 hover:text-red-400"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>
    )
  }

  const renderEnvSection = (env: Environment) => {
    const envFolders = folders.filter((f) => f.envId === env.id)
    const envConns = connections.filter((c) => c.envId === env.id && matchesSearch(c))
    const unfoldered = envConns.filter((c) => !c.folderId)
    const isCollapsed = Boolean(collapsedEnvs[env.id]) && !query

    // Group unfoldered connections neatly by system category (Database / Messaging / Web Console)
    const groupedUnfoldered = {
      Database: unfoldered.filter((c) => isNativeDbType(c.type)),
      Messaging: unfoldered.filter((c) => c.type === 'kafka'),
      'Web Console': unfoldered.filter((c) => c.type === 'webview')
    }

    return (
      <div key={env.id} className="mb-2">
        <div className="group relative flex items-center h-8 px-2 rounded-md hover:bg-surface-2 transition-colors">
          <button
            onClick={() => toggleEnv(env.id)}
            className="flex items-center gap-1.5 flex-1 min-w-0 h-full text-left"
          >
            {isCollapsed ? (
              <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            )}
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0 ring-2 ring-black/40"
              style={{ backgroundColor: env.color }}
            />
            <span className="text-[13px] font-semibold tracking-wide text-slate-200 truncate">
              {env.name}
            </span>
            {env.isProd && (
              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-red-500/15 text-red-400 border border-red-500/30 shrink-0">
                <ShieldAlert className="w-2.5 h-2.5" />
                PROD
              </span>
            )}
            {env.proxyConfig?.enabled && (
              <span className="text-[9px] px-1 rounded bg-surface-3 text-slate-400 font-mono shrink-0">
                PROXY
              </span>
            )}
          </button>

          <div
            className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5 pl-4 pr-0.5 py-0.5 rounded-md bg-gradient-to-l from-surface-2 via-surface-2 to-transparent opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto transition-opacity"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              title="Add connection to environment"
              onClick={() => openModal({ type: 'connection', envId: env.id })}
              className="p-1 rounded hover:bg-surface-4 text-slate-400 hover:text-slate-100"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              title="New folder"
              onClick={() => openModal({ type: 'folder', envId: env.id })}
              className="p-1 rounded hover:bg-surface-4 text-slate-400 hover:text-slate-100"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
            <button
              title="Edit environment"
              onClick={() => openModal({ type: 'environment', editing: env })}
              className="p-1 rounded hover:bg-surface-4 text-slate-400 hover:text-slate-100"
            >
              <Pencil className="w-3 h-3" />
            </button>
          </div>
        </div>

        {!isCollapsed && (
          <div className="pl-3 mt-0.5 space-y-1 border-l border-slate-800/80 ml-3.5">
            {envFolders.map((folder: Folder) => {
              const folderConns = envConns.filter((c) => c.folderId === folder.id)
              if (query && folderConns.length === 0) return null
              const fCollapsed = Boolean(collapsedFolders[folder.id]) && !query
              return (
                <div key={folder.id}>
                  <div className="group relative flex items-center h-7 px-1.5 rounded hover:bg-surface-2 text-slate-400 transition-colors">
                    <button
                      onClick={() => toggleFolder(folder.id)}
                      className="flex items-center gap-1.5 flex-1 min-w-0 h-full text-left"
                    >
                      {fCollapsed ? (
                        <ChevronRight className="w-3 h-3 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3 h-3 shrink-0" />
                      )}
                      <FolderIcon className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <span className="text-[12.5px] font-medium truncate">{folder.name}</span>
                      <span className="text-[11px] text-slate-600 shrink-0">{folderConns.length}</span>
                    </button>
                    <div
                      className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5 pl-4 pr-0.5 py-0.5 rounded bg-gradient-to-l from-surface-2 via-surface-2 to-transparent opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto transition-opacity"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        title="Add connection in folder"
                        onClick={() =>
                          openModal({ type: 'connection', envId: env.id, folderId: folder.id })
                        }
                        className="p-0.5 rounded hover:bg-surface-4 hover:text-slate-100"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        title="Rename folder"
                        onClick={() => openModal({ type: 'folder', envId: env.id, editing: folder })}
                        className="p-0.5 rounded hover:bg-surface-4 hover:text-slate-100"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        title="Delete folder"
                        onClick={() => {
                          if (window.confirm(`Delete folder "${folder.name}"? Connections inside will be kept.`)) {
                            void deleteFolder(folder.id)
                          }
                        }}
                        className="p-0.5 rounded hover:bg-red-500/20 hover:text-red-400"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  {!fCollapsed && (
                    <div className="pl-2.5 space-y-0.5 mt-0.5">
                      {folderConns.length === 0 ? (
                        <div className="px-2 py-1 text-[11px] text-slate-600 italic">Empty folder</div>
                      ) : (
                        folderConns.map(renderConnectionRow)
                      )}
                    </div>
                  )}
                </div>
              )
            })}

            {(Object.entries(groupedUnfoldered) as Array<[string, Connection[]]>).map(
              ([cat, list]) => {
                if (list.length === 0) return null
                return (
                  <div key={cat} className="pt-0.5">
                    {envFolders.length > 0 && (
                      <div className="px-2 py-0.5 text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
                        {cat}
                      </div>
                    )}
                    <div className="space-y-0.5">{list.map(renderConnectionRow)}</div>
                  </div>
                )
              }
            )}

            {envConns.length === 0 && envFolders.length === 0 && (
              <button
                onClick={() => openModal({ type: 'connection', envId: env.id })}
                className="w-full text-left px-2 py-1.5 text-[11.5px] text-slate-500 hover:text-slate-300 hover:bg-surface-2 rounded"
              >
                + Add connection to {env.name}
              </button>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <aside className="w-[276px] shrink-0 bg-surface-1 border-r border-slate-800/90 flex flex-col h-full overflow-hidden select-none">
      {/* Top Drag Region + Solar Prism Logo + Top-Right Collapse Toggle */}
      <div
        className={`app-drag flex items-center justify-between gap-2 pr-2.5 border-b border-slate-800/80 h-11 shrink-0 ${
          needsTrafficLightInset ? 'pl-[76px]' : 'pl-2.5'
        }`}
      >
        <BrandLogo size="sm" showWordmark slot="sidebar-header" className="app-no-drag min-w-0" />
        <button
          title={`Collapse Sidebar (${formatShortcut('B', appInfo?.platform)})`}
          onClick={toggleSidebar}
          className="app-no-drag p-1.5 rounded-md hover:bg-surface-2 text-slate-400 hover:text-slate-100 shrink-0 transition-colors"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>
      </div>

      {/* Environment Quick Filter Pills */}
      <div className="px-2.5 pt-2.5 pb-1.5 flex items-center gap-1 flex-wrap border-b border-slate-800/60">
        <button
          onClick={() => setEnvFilter(null)}
          className={`px-2 py-0.5 rounded text-xs font-medium transition-colors ${
            workspace.activeEnvFilter === null
              ? 'bg-surface-3 text-slate-100 font-semibold'
              : 'text-slate-400 hover:bg-surface-2 hover:text-slate-200'
          }`}
        >
          All
        </button>
        {environments.map((env) => {
          const active = workspace.activeEnvFilter === env.id
          return (
            <button
              key={env.id}
              onClick={() => setEnvFilter(active ? null : env.id)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium border transition-colors ${
                active
                  ? 'bg-surface-3 text-slate-100 border-slate-600'
                  : 'border-transparent text-slate-400 hover:bg-surface-2 hover:text-slate-200'
              }`}
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: env.color }}
              />
              {env.name}
            </button>
          )
        })}
        <button
          title="Add Environment"
          onClick={() => openModal({ type: 'environment' })}
          className="ml-auto p-1 rounded text-slate-500 hover:text-slate-200 hover:bg-surface-2"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Search Box + New Connection */}
      <div className="px-2.5 py-2 flex items-center gap-1.5">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter connections, hosts, tags..."
            className="w-full bg-surface-0 border border-slate-800 rounded-md pl-8 pr-2.5 py-1.5 text-[13px] text-slate-200 placeholder-slate-500 focus:outline-none focus:border-sky-500/60"
          />
        </div>
        <button
          title="New Connection"
          onClick={() => openModal({ type: 'connection' })}
          className="p-1.5 rounded-md bg-surface-2 hover:bg-surface-3 border border-slate-700/70 text-slate-300 hover:text-slate-100 shrink-0 transition-colors"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      {/* Tree Content */}
      <div className="flex-1 overflow-y-auto px-1.5 pb-3">
        {filteredEnvs.map(renderEnvSection)}
      </div>

      {/* Footer Actions */}
      <div className="border-t border-slate-800/80 px-2.5 py-2 flex items-center justify-between gap-1 bg-surface-0/50">
        <button
          onClick={() => openModal({ type: 'importExport' })}
          className="flex items-center gap-1.5 px-2 py-1 rounded text-xs text-slate-400 hover:text-slate-100 hover:bg-surface-2 transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Share / Backup</span>
        </button>
        <button
          onClick={() => openModal({ type: 'settings' })}
          className="flex items-center gap-1.5 px-2 py-1 rounded text-xs text-slate-400 hover:text-slate-100 hover:bg-surface-2 transition-colors"
        >
          <Settings className="w-3.5 h-3.5" />
          <span>Settings</span>
        </button>
      </div>
    </aside>
  )
}
