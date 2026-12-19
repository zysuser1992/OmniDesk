import React from 'react'
import { Columns2, Database, Download, Globe, Radio, Search } from 'lucide-react'
import { useWorkbenchStore } from '@renderer/stores/useWorkbenchStore'
import { formatShortcut } from '@renderer/utils/connection-meta'
import { BrandLogo } from '../brand/BrandLogo'

export const EmptyWorkbench: React.FC = () => {
  const { openModal, setCommandPaletteOpen, toggleSplit, appInfo } = useWorkbenchStore()

  return (
    <div className="h-full w-full flex flex-col items-center justify-center p-8 bg-surface-0 select-none">
      <div className="max-w-xl w-full space-y-8">
        {/* Hero Brand Logo Placeholder Slot */}
        <div className="flex flex-col items-center text-center space-y-3">
          <BrandLogo size="hero" showWordmark slot="welcome-hero" className="flex-col" />
          <p className="text-xs text-slate-400 max-w-md leading-relaxed">
            One local workspace for MySQL / Doris, PostgreSQL, Oracle 12c+ Thin, native Kafka, and cookie-isolated Web consoles (Apollo, Consul, Grafana).
          </p>
        </div>

        {/* Quick Actions Grid */}
        <div className="grid grid-cols-3 gap-3">
          <button
            onClick={() => openModal({ type: 'connection' })}
            className="p-4 rounded-xl bg-surface-1 hover:bg-surface-2 border border-slate-800 hover:border-sky-500/40 text-left transition-colors space-y-2"
          >
            <Database className="w-5 h-5 text-sky-400" />
            <div className="text-xs font-semibold text-slate-100">Connect Database</div>
            <div className="text-[11px] text-slate-500">
              MySQL, Doris, PostgreSQL, Oracle Thin + SSH tunnel
            </div>
          </button>

          <button
            onClick={() => openModal({ type: 'connection' })}
            className="p-4 rounded-xl bg-surface-1 hover:bg-surface-2 border border-slate-800 hover:border-emerald-500/40 text-left transition-colors space-y-2"
          >
            <Globe className="w-5 h-5 text-emerald-400" />
            <div className="text-xs font-semibold text-slate-100">Add Web Console</div>
            <div className="text-[11px] text-slate-500">
              Apollo, Consul, Kafka-UI with env SSO isolation
            </div>
          </button>

          <button
            onClick={() => openModal({ type: 'connection' })}
            className="p-4 rounded-xl bg-surface-1 hover:bg-surface-2 border border-slate-800 hover:border-amber-500/40 text-left transition-colors space-y-2"
          >
            <Radio className="w-5 h-5 text-amber-400" />
            <div className="text-xs font-semibold text-slate-100">Inspect Kafka</div>
            <div className="text-[11px] text-slate-500">
              Topics, consumer lag, JSON messages & SSH routing
            </div>
          </button>
        </div>

        {/* Keyboard Shortcuts Footer */}
        <div className="flex items-center justify-center gap-6 text-[11.5px] text-slate-500 pt-2">
          <button
            onClick={() => setCommandPaletteOpen(true)}
            className="inline-flex items-center gap-1.5 hover:text-slate-200"
          >
            <Search className="w-3.5 h-3.5" />
            <span className="font-mono text-slate-300">{formatShortcut('K', appInfo?.platform)}</span>
            <span>Quick Switch</span>
          </button>
          <button
            onClick={toggleSplit}
            className="inline-flex items-center gap-1.5 hover:text-slate-200"
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span className="font-mono text-slate-300">{formatShortcut('\\', appInfo?.platform)}</span>
            <span>Split Pane</span>
          </button>
          <button
            onClick={() => openModal({ type: 'importExport' })}
            className="inline-flex items-center gap-1.5 hover:text-slate-200"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Import Team Template</span>
          </button>
        </div>
      </div>
    </div>
  )
}
