import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Code2,
  Copy,
  Eraser,
  ExternalLink,
  Moon,
  RefreshCw,
  Search,
  ShieldAlert,
  Sun,
  X
} from 'lucide-react'
import type { Connection, Environment, WebViewConnectionConfig, WorkbenchTab } from '@shared/types'
import { useWorkbenchStore } from '@renderer/stores/useWorkbenchStore'

interface Props {
  tab: WorkbenchTab
  connection: Connection
  environment: Environment
  isActive: boolean
}

export const WebViewHost: React.FC<Props> = ({ tab, connection, environment, isActive }) => {
  const { workspace, webViewStates, overlayDepth, notify, updateTabMeta } = useWorkbenchStore()
  const config = connection.config as WebViewConnectionConfig
  const state = webViewStates[tab.id]

  const slotRef = useRef<HTMLDivElement>(null)
  const attachedRef = useRef(false)
  const isActiveRef = useRef(isActive)
  const isSleepingRef = useRef(Boolean(state?.sleeping))
  const lastBoundsKeyRef = useRef('')
  const rafIdRef = useRef<number | null>(null)
  const [urlInput, setUrlInput] = useState(state?.url || tab.webviewUrl || config.url)
  const [copied, setCopied] = useState(false)
  const [findOpen, setFindOpen] = useState(false)
  const [findText, setFindText] = useState('')
  const findInputRef = useRef<HTMLInputElement>(null)

  const quickLinks = config.quickLinks ?? []
  const isSleeping = Boolean(state?.sleeping)
  isActiveRef.current = isActive
  isSleepingRef.current = isSleeping

  useEffect(() => {
    if (state?.url) {
      setUrlInput(state.url)
      updateTabMeta(tab.id, { webviewUrl: state.url })
    }
  }, [state?.url, tab.id, updateTabMeta])

  // Cmd/Ctrl+F shortcut for active WebView
  useEffect(() => {
    if (!isActive) return
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        setFindOpen(true)
        setTimeout(() => findInputRef.current?.focus(), 20)
      } else if (e.key === 'Escape' && findOpen) {
        setFindOpen(false)
        void window.omni.webview.stopFindInPage(tab.id)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [findOpen, isActive, tab.id])

  const readSlotBounds = () => {
    const el = slotRef.current
    if (!el) return { x: 0, y: 0, width: 0, height: 0 }
    const rect = el.getBoundingClientRect()
    return {
      x: rect.left,
      y: rect.top,
      width: Math.max(0, rect.width),
      height: Math.max(0, rect.height)
    }
  }

  const pushBounds = (force = false) => {
    if (!attachedRef.current || !isActiveRef.current || isSleepingRef.current) return
    const bounds = readSlotBounds()
    if (bounds.width <= 0 || bounds.height <= 0) return
    const key = `${bounds.x.toFixed(2)}:${bounds.y.toFixed(2)}:${bounds.width.toFixed(2)}:${bounds.height.toFixed(2)}:${window.innerWidth}x${window.innerHeight}`
    if (!force && key === lastBoundsKeyRef.current) return
    lastBoundsKeyRef.current = key
    void window.omni.webview.syncBounds(tab.id, bounds)
  }

  const scheduleBoundsSync = (force = false) => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current)
    }
    rafIdRef.current = requestAnimationFrame(() => {
      rafIdRef.current = null
      pushBounds(force)
    })
  }

  // Attach / activate / observe WebContentsView geometry cleanly (without tearing down on URL changes)
  useEffect(() => {
    const el = slotRef.current
    if (!el) return

    if (!isActive) {
      lastBoundsKeyRef.current = ''
      if (attachedRef.current) {
        void window.omni.webview.hide(tab.id)
      }
      return
    }

    const bounds = readSlotBounds()
    if (!attachedRef.current) {
      attachedRef.current = true
      lastBoundsKeyRef.current = ''
      void window.omni.webview
        .attach({
          tabId: tab.id,
          connectionId: connection.id,
          envId: environment.id,
          url: tab.webviewUrl || config.url,
          bounds,
          pinned: tab.pinned
        })
        .then(() => {
          scheduleBoundsSync(true)
        })
    } else if (!isSleepingRef.current) {
      pushBounds(true)
      scheduleBoundsSync(true)
    }

    const onLayoutShift = () => scheduleBoundsSync(false)
    const onResize = () => scheduleBoundsSync(true)

    const ro = new ResizeObserver(onLayoutShift)
    ro.observe(el)
    if (el.parentElement) ro.observe(el.parentElement)
    const mainEl = el.closest('main')
    if (mainEl) ro.observe(mainEl)
    ro.observe(document.body)

    window.addEventListener('resize', onResize)
    window.visualViewport?.addEventListener('resize', onResize)

    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current)
        rafIdRef.current = null
      }
      ro.disconnect()
      window.removeEventListener('resize', onResize)
      window.visualViewport?.removeEventListener('resize', onResize)
      lastBoundsKeyRef.current = ''
      void window.omni.webview.hide(tab.id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection.id, environment.id, isActive, tab.id])

  // Re-sync bounds whenever surrounding layout chrome or sleeping/overlay state changes
  useEffect(() => {
    if (!isActive || isSleeping) return
    pushBounds(true)
    scheduleBoundsSync(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isActive,
    isSleeping,
    overlayDepth,
    workspace.sidebarCollapsed,
    workspace.splitEnabled,
    workspace.splitRatio,
    tab.pane,
    findOpen,
    quickLinks.length,
    environment.isProd
  ])

  const handleNavigateSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    let target = urlInput.trim()
    if (!target) return
    if (!/^https?:\/\//i.test(target)) {
      target = `https://${target}`
    }
    void window.omni.webview.navigate(tab.id, target)
  }

  const handleCopyUrl = () => {
    void navigator.clipboard.writeText(urlInput)
    setCopied(true)
    setTimeout(() => setCopied(false), 1400)
  }

  const runFind = (forward = true, findNext = false) => {
    if (!findText.trim()) return
    void window.omni.webview.findInPage(tab.id, findText, forward, findNext)
  }

  return (
    <div className="flex flex-col h-full w-full min-w-0 min-h-0 overflow-hidden bg-surface-0">
      {/* Prod Banner Strip (rendered inside workbench too so user sees it even before page finishes loading) */}
      {environment.isProd && (
        <div
          className="h-6 px-3 flex items-center justify-center gap-1.5 text-[11px] font-semibold text-white shrink-0"
          style={{ backgroundColor: environment.color || '#ef4444' }}
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          <span>PRODUCTION WEB CONSOLE — {environment.name}</span>
          <span className="opacity-80 font-mono text-[10px]">
            ({config.isolationMode === 'connection' ? 'Dedicated Cookie Partition' : `Env Partition: ${environment.name}`})
          </span>
        </div>
      )}

      {/* Navigation Toolbar */}
      <div className="h-9 px-2 bg-surface-1 border-b border-slate-800 flex items-center gap-1.5 shrink-0">
        <button
          title="Back"
          disabled={!state?.canGoBack}
          onClick={() => void window.omni.webview.goBack(tab.id)}
          className="p-1.5 rounded hover:bg-surface-2 text-slate-300 disabled:opacity-30"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
        </button>
        <button
          title="Forward"
          disabled={!state?.canGoForward}
          onClick={() => void window.omni.webview.goForward(tab.id)}
          className="p-1.5 rounded hover:bg-surface-2 text-slate-300 disabled:opacity-30"
        >
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
        <button
          title="Reload"
          onClick={() => void window.omni.webview.reload(tab.id)}
          className="p-1.5 rounded hover:bg-surface-2 text-slate-300"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${state?.isLoading ? 'animate-spin text-sky-400' : ''}`} />
        </button>

        {/* Address Bar */}
        <form onSubmit={handleNavigateSubmit} className="flex-1 flex items-center min-w-0">
          <input
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            className="w-full bg-surface-0 border border-slate-800 rounded-md px-2.5 py-1 text-xs font-mono text-slate-200 focus:outline-none focus:border-sky-500/70"
          />
        </form>

        <button
          title="Copy current URL"
          onClick={handleCopyUrl}
          className="p-1.5 rounded hover:bg-surface-2 text-slate-400 hover:text-slate-100"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
        </button>
        <button
          title="Find in page (Cmd/Ctrl+F)"
          onClick={() => {
            setFindOpen((v) => !v)
            setTimeout(() => findInputRef.current?.focus(), 20)
          }}
          className={`p-1.5 rounded hover:bg-surface-2 ${
            findOpen ? 'bg-surface-3 text-sky-400' : 'text-slate-400 hover:text-slate-100'
          }`}
        >
          <Search className="w-3.5 h-3.5" />
        </button>
        <button
          title={isSleeping ? 'Wake tab' : 'Sleep tab to free RAM (keeps SSO)'}
          onClick={() =>
            isSleeping
              ? void window.omni.webview.wake(tab.id)
              : void window.omni.webview.sleep(tab.id)
          }
          className="p-1.5 rounded hover:bg-surface-2 text-slate-400 hover:text-slate-100"
        >
          {isSleeping ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
        </button>
        <button
          title="Clear isolated session cookies/storage"
          onClick={() => {
            if (window.confirm(`Clear cookies & session data for this ${environment.name} partition?`)) {
              void window.omni.webview.clearSession(tab.id).then(() => {
                notify('Session cookies cleared & reloaded', 'info')
              })
            }
          }}
          className="p-1.5 rounded hover:bg-surface-2 text-slate-400 hover:text-amber-300"
        >
          <Eraser className="w-3.5 h-3.5" />
        </button>
        <button
          title="Open DevTools"
          onClick={() => void window.omni.webview.openDevTools(tab.id)}
          className="p-1.5 rounded hover:bg-surface-2 text-slate-400 hover:text-slate-100"
        >
          <Code2 className="w-3.5 h-3.5" />
        </button>
        <button
          title="Open in System Browser"
          onClick={() => void window.omni.app.openExternal(urlInput)}
          className="p-1.5 rounded hover:bg-surface-2 text-slate-400 hover:text-slate-100"
        >
          <ExternalLink className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Quick Sub-Links Bar (e.g. Apollo AppIds / Consul Services) */}
      {quickLinks.length > 0 && (
        <div className="h-7 px-2.5 bg-surface-0 border-b border-slate-800/80 flex items-center gap-1.5 overflow-x-auto shrink-0">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 shrink-0">
            Shortcuts:
          </span>
          {quickLinks.map((ql) => (
            <button
              key={ql.id}
              onClick={() => void window.omni.webview.navigate(tab.id, ql.url)}
              className="px-2 py-0.5 rounded bg-surface-2 hover:bg-surface-3 border border-slate-800 text-[11px] text-slate-300 hover:text-slate-100 shrink-0 transition-colors"
              title={ql.url}
            >
              {ql.label}
            </button>
          ))}
        </div>
      )}

      {/* In-Page Find Bar */}
      {findOpen && (
        <div className="h-8 px-3 bg-surface-2 border-b border-slate-700 flex items-center gap-2 shrink-0">
          <Search className="w-3.5 h-3.5 text-slate-400" />
          <input
            ref={findInputRef}
            value={findText}
            onChange={(e) => {
              setFindText(e.target.value)
              if (e.target.value) {
                void window.omni.webview.findInPage(tab.id, e.target.value, true, false)
              } else {
                void window.omni.webview.stopFindInPage(tab.id)
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                runFind(!e.shiftKey, true)
              }
            }}
            placeholder="Find in page..."
            className="w-56 bg-surface-0 border border-slate-700 rounded px-2 py-0.5 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
          />
          {state?.findMatches && (
            <span className="text-[11px] font-mono text-slate-400">
              {state.findMatches.activeMatchOrdinal}/{state.findMatches.matches}
            </span>
          )}
          <button
            onClick={() => runFind(false, true)}
            className="px-1.5 py-0.5 text-[11px] rounded bg-surface-3 hover:bg-surface-4 text-slate-200"
          >
            Prev
          </button>
          <button
            onClick={() => runFind(true, true)}
            className="px-1.5 py-0.5 text-[11px] rounded bg-surface-3 hover:bg-surface-4 text-slate-200"
          >
            Next
          </button>
          <button
            onClick={() => {
              setFindOpen(false)
              setFindText('')
              void window.omni.webview.stopFindInPage(tab.id)
            }}
            className="ml-auto p-1 rounded hover:bg-surface-3 text-slate-400"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Native WebContentsView Viewport Slot */}
      <div ref={slotRef} className="relative flex-1 min-w-0 min-h-0 w-full overflow-hidden bg-surface-0">
        {/* Snapshot Overlay Shield when modals/Cmd+K are open OR when tab is sleeping */}
        {(overlayDepth > 0 || isSleeping) && state?.snapshotDataUrl && (
          <img
            src={state.snapshotDataUrl}
            alt="WebView snapshot"
            className={`w-full h-full object-cover object-top select-none ${
              isSleeping ? 'opacity-25 blur-[2px]' : ''
            }`}
          />
        )}

        {/* Sleeping Card */}
        {isSleeping && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-surface-0/75 p-6 text-center">
            <Moon className="w-8 h-8 text-slate-400 mb-3" />
            <div className="text-sm font-semibold text-slate-200 mb-1">
              Tab Sleeping to Save Memory
            </div>
            <div className="text-xs text-slate-400 font-mono mb-4 max-w-md truncate">
              {state?.url || config.url}
            </div>
            <button
              onClick={() => void window.omni.webview.wake(tab.id)}
              className="px-4 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium"
            >
              Wake Tab (SSO Session Preserved)
            </button>
          </div>
        )}

        {/* Load Error Banner */}
        {state?.lastError && !isSleeping && overlayDepth === 0 && (
          <div className="absolute bottom-3 left-3 right-3 bg-red-950/90 border border-red-700/70 rounded-lg px-3 py-2 text-xs text-red-200 flex items-center justify-between gap-2">
            <span className="truncate font-mono">{state.lastError}</span>
            <button
              onClick={() => void window.omni.webview.reload(tab.id)}
              className="px-2 py-1 rounded bg-red-800/70 hover:bg-red-700 text-white text-[11px] shrink-0"
            >
              Retry
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
