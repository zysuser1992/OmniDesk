import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Columns2,
  Database,
  Download,
  Globe,
  Plus,
  Radio,
  Search,
  Sparkles
} from 'lucide-react'
import { useWorkbenchStore } from '@renderer/stores/useWorkbenchStore'
import { CONNECTION_META, getConnectionSubtitle } from '@renderer/utils/connection-meta'

interface PaletteItem {
  id: string
  group: 'Connections' | 'Quick Links' | 'Actions'
  title: string
  subtitle: string
  badge?: string
  envColor?: string
  envName?: string
  icon: React.ReactNode
  onExecute: (split?: boolean) => void
}

export const CommandPalette: React.FC = () => {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    connections,
    environments,
    openConnectionTab,
    toggleSplit,
    openModal
  } = useWorkbenchStore()

  const [query, setQuery] = useState('')
  const [selectedIdx, setSelectedIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (commandPaletteOpen) {
      setQuery('')
      setSelectedIdx(0)
      setTimeout(() => inputRef.current?.focus(), 20)
    }
  }, [commandPaletteOpen])

  const envMap = useMemo(
    () => new Map(environments.map((e) => [e.id, e])),
    [environments]
  )

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = []

    for (const conn of connections) {
      const env = envMap.get(conn.envId)
      const meta = CONNECTION_META[conn.type]
      list.push({
        id: `conn_${conn.id}`,
        group: 'Connections',
        title: conn.name,
        subtitle: `${getConnectionSubtitle(conn)} ${conn.tags.map((t) => `#${t}`).join(' ')}`,
        badge: meta.shortLabel,
        envColor: env?.color,
        envName: env?.name,
        icon:
          conn.type === 'webview' ? (
            <Globe className="w-4 h-4 text-emerald-400" />
          ) : conn.type === 'kafka' ? (
            <Radio className="w-4 h-4 text-amber-400" />
          ) : (
            <Database className="w-4 h-4 text-sky-400" />
          ),
        onExecute: (split) => {
          openConnectionTab(conn.id, split ? 'right' : undefined)
          setCommandPaletteOpen(false)
        }
      })

      // Also expose WebView quick sub-links directly in Cmd+K (e.g. jump straight to Apollo AppId!)
      if (conn.type === 'webview' && 'quickLinks' in conn.config && conn.config.quickLinks) {
        for (const ql of conn.config.quickLinks) {
          list.push({
            id: `ql_${conn.id}_${ql.id}`,
            group: 'Quick Links',
            title: `${conn.name} › ${ql.label}`,
            subtitle: ql.url,
            badge: 'LINK',
            envColor: env?.color,
            envName: env?.name,
            icon: <Globe className="w-3.5 h-3.5 text-emerald-300" />,
            onExecute: (split) => {
              openConnectionTab(conn.id, split ? 'right' : undefined, ql.url)
              setCommandPaletteOpen(false)
            }
          })
        }
      }
    }

    list.push(
      {
        id: 'act_new_conn',
        group: 'Actions',
        title: 'New Connection (DB / Kafka / WebView)',
        subtitle: 'Create a new database, Kafka cluster, or isolated web console',
        icon: <Plus className="w-4 h-4 text-sky-400" />,
        onExecute: () => {
          setCommandPaletteOpen(false)
          openModal({ type: 'connection' })
        }
      },
      {
        id: 'act_new_env',
        group: 'Actions',
        title: 'New Environment Workspace',
        subtitle: 'Add a color-coded environment with proxy & session isolation',
        icon: <Sparkles className="w-4 h-4 text-amber-400" />,
        onExecute: () => {
          setCommandPaletteOpen(false)
          openModal({ type: 'environment' })
        }
      },
      {
        id: 'act_split',
        group: 'Actions',
        title: 'Toggle Left / Right Split Pane',
        subtitle: 'Inspect Web console and query database side by side',
        icon: <Columns2 className="w-4 h-4 text-slate-300" />,
        onExecute: () => {
          toggleSplit()
          setCommandPaletteOpen(false)
        }
      },
      {
        id: 'act_export',
        group: 'Actions',
        title: 'Export / Import Topology & Encrypted Backup',
        subtitle: 'Share desensitized template or migrate encrypted credentials',
        icon: <Download className="w-4 h-4 text-emerald-400" />,
        onExecute: () => {
          setCommandPaletteOpen(false)
          openModal({ type: 'importExport' })
        }
      }
    )

    const q = query.trim().toLowerCase()
    if (!q) return list
    return list.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        (item.envName && item.envName.toLowerCase().includes(q)) ||
        (item.badge && item.badge.toLowerCase().includes(q))
    )
  }, [connections, envMap, openConnectionTab, openModal, query, setCommandPaletteOpen, toggleSplit])

  useEffect(() => {
    setSelectedIdx(0)
  }, [query])

  if (!commandPaletteOpen) return null

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      setCommandPaletteOpen(false)
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIdx((i) => Math.min(i + 1, Math.max(0, items.length - 1)))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIdx((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter' && items[selectedIdx]) {
      e.preventDefault()
      items[selectedIdx].onExecute(e.shiftKey)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-start justify-center pt-[12vh]"
      onClick={() => setCommandPaletteOpen(false)}
    >
      <div
        className="w-full max-w-[600px] bg-surface-1 border border-slate-700/90 rounded-xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-2.5 px-3.5 py-3 border-b border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to connection, environment, Apollo quick link, or action..."
            className="flex-1 bg-transparent text-sm text-slate-100 placeholder-slate-500 focus:outline-none"
          />
          <span className="text-[10.5px] font-mono text-slate-500 px-1.5 py-0.5 rounded bg-surface-2 border border-slate-800">
            ESC
          </span>
        </div>

        <div className="max-h-[420px] overflow-y-auto py-1.5">
          {items.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              No matching connections or actions
            </div>
          ) : (
            items.map((item, idx) => (
              <div
                key={item.id}
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={(e) => item.onExecute(e.shiftKey)}
                className={`flex items-center gap-3 px-3.5 py-2 cursor-pointer transition-colors ${
                  idx === selectedIdx ? 'bg-sky-500/15 text-slate-100' : 'text-slate-300'
                }`}
              >
                <div className="shrink-0">{item.icon}</div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-medium truncate">{item.title}</span>
                    {item.envName && (
                      <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.2 rounded bg-surface-2 border border-slate-700/70 text-slate-300 shrink-0">
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: item.envColor }}
                        />
                        {item.envName}
                      </span>
                    )}
                    {item.badge && (
                      <span className="text-[9.5px] font-mono px-1 rounded bg-surface-3 text-slate-400 shrink-0">
                        {item.badge}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate font-mono">
                    {item.subtitle}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="px-3.5 py-2 border-t border-slate-800 bg-surface-0/70 flex items-center justify-between text-[11px] text-slate-500">
          <div className="flex items-center gap-3">
            <span>
              <kbd className="font-mono text-slate-300">↵</kbd> Open
            </span>
            <span>
              <kbd className="font-mono text-slate-300">Shift+↵</kbd> Open in Right Split
            </span>
          </div>
          <span>{items.length} results</span>
        </div>
      </div>
    </div>
  )
}
