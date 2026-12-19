import React from 'react'
import { Columns2, KeyRound, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useWorkbenchStore } from '@renderer/stores/useWorkbenchStore'
import { formatShortcut } from '@renderer/utils/connection-meta'

export const StatusBar: React.FC = () => {
  const { workspace, environments, appInfo, setCommandPaletteOpen, toggleSplit } =
    useWorkbenchStore()

  const activeTabId =
    workspace.focusedPane === 'right' && workspace.splitEnabled
      ? workspace.activeRightTabId
      : workspace.activeLeftTabId
  const activeTab = workspace.tabs.find((t) => t.id === activeTabId)
  const activeEnv = activeTab
    ? environments.find((e) => e.id === activeTab.envId)
    : undefined

  return (
    <footer className="h-7 bg-surface-0 border-t border-slate-800/90 px-3 flex items-center justify-between text-xs text-slate-400 select-none shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        {activeEnv ? (
          <div className="flex items-center gap-1.5">
            <span
              className="w-2 h-2 rounded-full"
              style={{ backgroundColor: activeEnv.color }}
            />
            <span className="font-semibold text-slate-200">{activeEnv.name}</span>
            {activeEnv.isProd ? (
              <span className="inline-flex items-center gap-1 text-red-400 font-medium">
                <ShieldAlert className="w-3 h-3" />
                PROD GUARD · READ-ONLY DEFAULT
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-emerald-400">
                <ShieldCheck className="w-3 h-3" />
                {activeEnv.defaultReadOnly ? 'READ-ONLY GUARD' : 'WRITABLE'}
              </span>
            )}
          </div>
        ) : (
          <span className="text-slate-500">Ready</span>
        )}
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <span
          className="inline-flex items-center gap-1 text-slate-500"
          title={
            appInfo?.safeStorageAvailable
              ? 'OS Keychain encryption active (Electron safeStorage)'
              : 'OS Keychain unavailable — local fallback active'
          }
        >
          <KeyRound className="w-3 h-3" />
          <span>{appInfo?.safeStorageAvailable ? 'Keychain Vault' : 'Local Vault'}</span>
        </span>
        <button
          onClick={toggleSplit}
          className="inline-flex items-center gap-1 hover:text-slate-200 transition-colors"
        >
          <Columns2 className="w-3 h-3" />
          <span>{workspace.splitEnabled ? 'Split: On' : 'Split: Off'}</span>
        </button>
        <button
          onClick={() => setCommandPaletteOpen(true)}
          className="font-mono text-slate-400 hover:text-slate-100"
        >
          {formatShortcut('K', appInfo?.platform)} Quick Switch
        </button>
      </div>
    </footer>
  )
}
