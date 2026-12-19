import React, { useState } from 'react'
import { Monitor, Moon, Sun, X } from 'lucide-react'
import type { ThemeMode } from '@shared/types'
import { useWorkbenchStore } from '@renderer/stores/useWorkbenchStore'
import { BrandLogo } from '../brand/BrandLogo'

export const SettingsModal: React.FC = () => {
  const {
    workspace,
    appInfo,
    resolvedTheme,
    setIdleSleepMinutes,
    setThemeMode,
    closeModal,
    notify
  } = useWorkbenchStore()
  const [sleepMins, setSleepMins] = useState(String(workspace.idleSleepMinutes))

  const handleSave = () => {
    setIdleSleepMinutes(Math.max(0, Number(sleepMins) || 0))
    notify('Workbench settings updated', 'success')
    closeModal()
  }

  const themeOptions: Array<{ mode: ThemeMode; label: string; icon: React.ReactNode }> = [
    { mode: 'system', label: 'Follow System', icon: <Monitor className="w-3.5 h-3.5" /> },
    { mode: 'light', label: 'Light', icon: <Sun className="w-3.5 h-3.5" /> },
    { mode: 'dark', label: 'Dark', icon: <Moon className="w-3.5 h-3.5" /> }
  ]

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
      onClick={closeModal}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[460px] bg-surface-1 border border-slate-700/90 rounded-xl shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
          <h2 className="text-sm font-semibold text-slate-100">Workbench Settings</h2>
          <button
            onClick={closeModal}
            className="p-1 rounded hover:bg-surface-3 text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="flex items-center justify-between p-3 rounded-lg bg-surface-0 border border-slate-800">
            <BrandLogo size="md" showWordmark slot="settings-about" />
            <div className="text-right">
              <div className="text-xs font-mono text-slate-300">v{appInfo?.version ?? '0.1.0'}</div>
              <div className="text-[10.5px] text-slate-500">
                {appInfo?.platform === 'darwin' ? 'macOS' : appInfo?.platform ?? 'Desktop'}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-300">Appearance</label>
              <span className="text-[11px] font-mono text-slate-500">
                Active: {resolvedTheme === 'dark' ? 'Dark' : 'Light'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {themeOptions.map((opt) => {
                const active = workspace.themeMode === opt.mode
                return (
                  <button
                    key={opt.mode}
                    type="button"
                    onClick={() => void setThemeMode(opt.mode)}
                    className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-medium transition-colors ${
                      active
                        ? 'bg-sky-500/15 border-sky-500/60 text-sky-700 dark:text-sky-300'
                        : 'bg-surface-0 border-slate-800 text-slate-400 hover:bg-surface-2 hover:text-slate-100'
                    }`}
                  >
                    {opt.icon}
                    <span>{opt.label}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-300">
              Default WebView Idle Auto-Sleep (minutes)
            </label>
            <input
              type="number"
              min={0}
              value={sleepMins}
              onChange={(e) => setSleepMins(e.target.value)}
              className="w-full bg-surface-0 border border-slate-700 rounded-md px-3 py-1.5 text-xs font-mono text-slate-100"
            />
            <p className="text-[11px] text-slate-500">
              Unpinned background WebViews automatically sleep after this idle period to save RAM while preserving SSO sessions. Set 0 to disable.
            </p>
          </div>

          <div className="rounded-lg bg-surface-0 border border-slate-800 p-3 text-[11px] text-slate-400 space-y-1 font-mono">
            <div>
              <span className="text-slate-500">Data Dir:</span> {appInfo?.userDataPath}
            </div>
            <div>
              <span className="text-slate-500">Keychain:</span>{' '}
              {appInfo?.safeStorageAvailable ? 'Electron safeStorage (Active)' : 'Fallback'}
            </div>
            <div>
              <span className="text-slate-500">Brand Identity:</span> Solar Prism
            </div>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-slate-800 bg-surface-0/60 flex justify-end gap-2">
          <button
            onClick={closeModal}
            className="px-3 py-1.5 rounded-md text-xs text-slate-300 hover:bg-surface-3"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            className="px-3.5 py-1.5 rounded-md text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white"
          >
            Save Settings
          </button>
        </div>
      </div>
    </div>
  )
}
