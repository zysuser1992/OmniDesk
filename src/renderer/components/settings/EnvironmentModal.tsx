import React, { useState } from 'react'
import { ShieldAlert, Trash2, X } from 'lucide-react'
import type { Environment, ProxyConfig } from '@shared/types'
import { useWorkbenchStore } from '@renderer/stores/useWorkbenchStore'
import { ENV_COLOR_PRESETS } from '@renderer/utils/connection-meta'

interface Props {
  editing?: Environment
}

export const EnvironmentModal: React.FC<Props> = ({ editing }) => {
  const { saveEnvironment, deleteEnvironment, closeModal } = useWorkbenchStore()

  const [name, setName] = useState(editing?.name ?? '')
  const [color, setColor] = useState(editing?.color ?? '#3b82f6')
  const [isProd, setIsProd] = useState(editing?.isProd ?? false)
  const [defaultReadOnly, setDefaultReadOnly] = useState(editing?.defaultReadOnly ?? false)
  const [proxyEnabled, setProxyEnabled] = useState(editing?.proxyConfig?.enabled ?? false)
  const [proxyType, setProxyType] = useState<'http' | 'socks5'>(editing?.proxyConfig?.type ?? 'socks5')
  const [proxyHost, setProxyHost] = useState(editing?.proxyConfig?.host ?? '127.0.0.1')
  const [proxyPort, setProxyPort] = useState(String(editing?.proxyConfig?.port ?? 1080))
  const [proxyBypass, setProxyBypass] = useState(
    editing?.proxyConfig?.bypassRules ?? '<local>,localhost,127.0.0.1'
  )
  const [saving, setSaving] = useState(false)

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    setSaving(true)
    try {
      const proxyConfig: ProxyConfig = {
        enabled: proxyEnabled,
        type: proxyType,
        host: proxyHost.trim(),
        port: Number(proxyPort) || 1080,
        bypassRules: proxyBypass.trim()
      }
      await saveEnvironment({
        id: editing?.id,
        name: name.trim(),
        color,
        isProd,
        defaultReadOnly: isProd ? true : defaultReadOnly,
        proxyConfig
      })
      closeModal()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
      onClick={closeModal}
    >
      <form
        onSubmit={handleSave}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[480px] bg-surface-1 border border-slate-700/90 rounded-xl shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
          <h2 className="text-sm font-semibold text-slate-100">
            {editing ? `Edit Environment: ${editing.name}` : 'New Environment Workspace'}
          </h2>
          <button
            type="button"
            onClick={closeModal}
            className="p-1 rounded hover:bg-surface-3 text-slate-400 hover:text-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Environment Name
            </label>
            <input
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. DEV, STAGING, PROD-CN"
              className="w-full bg-surface-0 border border-slate-700 rounded-md px-3 py-1.5 text-sm text-slate-100 focus:outline-none focus:border-sky-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Theme Accent Color
            </label>
            <div className="flex items-center gap-2">
              {ENV_COLOR_PRESETS.map((preset) => (
                <button
                  type="button"
                  key={preset.value}
                  title={preset.label}
                  onClick={() => setColor(preset.value)}
                  className={`w-6 h-6 rounded-full border-2 transition-transform ${
                    color === preset.value ? 'border-white scale-110' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: preset.value }}
                />
              ))}
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="ml-2 w-7 h-7 rounded cursor-pointer bg-transparent border-0"
              />
            </div>
          </div>

          <div className="space-y-2 rounded-lg bg-surface-0/70 border border-slate-800 p-3">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={isProd}
                onChange={(e) => {
                  setIsProd(e.target.checked)
                  if (e.target.checked) setDefaultReadOnly(true)
                }}
                className="rounded border-slate-600 bg-surface-2 text-red-500"
              />
              <div>
                <div className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
                  Production Safety Mode
                </div>
                <div className="text-[11px] text-slate-500">
                  Enables WebView top warning banner, strict SQL no-WHERE block, and write confirmation.
                </div>
              </div>
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={isProd || defaultReadOnly}
                disabled={isProd}
                onChange={(e) => setDefaultReadOnly(e.target.checked)}
                className="rounded border-slate-600 bg-surface-2 text-sky-500"
              />
              <span className="text-xs text-slate-300">
                Default Read-Only Guard for all DB & Kafka connections
              </span>
            </label>
          </div>

          {/* Per-Environment Proxy */}
          <div className="space-y-2.5 rounded-lg bg-surface-0/70 border border-slate-800 p-3">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-xs font-medium text-slate-200">
                Environment Proxy (WebView & Native Drivers)
              </span>
              <input
                type="checkbox"
                checked={proxyEnabled}
                onChange={(e) => setProxyEnabled(e.target.checked)}
                className="rounded border-slate-600 bg-surface-2"
              />
            </label>

            {proxyEnabled && (
              <div className="grid grid-cols-12 gap-2 pt-1">
                <select
                  value={proxyType}
                  onChange={(e) => setProxyType(e.target.value as 'http' | 'socks5')}
                  className="col-span-3 bg-surface-1 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100"
                >
                  <option value="socks5">SOCKS5</option>
                  <option value="http">HTTP</option>
                </select>
                <input
                  value={proxyHost}
                  onChange={(e) => setProxyHost(e.target.value)}
                  placeholder="Proxy Host"
                  className="col-span-6 bg-surface-1 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100 font-mono"
                />
                <input
                  value={proxyPort}
                  onChange={(e) => setProxyPort(e.target.value)}
                  placeholder="Port"
                  className="col-span-3 bg-surface-1 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100 font-mono"
                />
                <input
                  value={proxyBypass}
                  onChange={(e) => setProxyBypass(e.target.value)}
                  placeholder="Bypass rules (comma-separated)"
                  className="col-span-12 bg-surface-1 border border-slate-700 rounded px-2 py-1 text-xs text-slate-300 font-mono"
                />
              </div>
            )}
          </div>
        </div>

        <div className="px-4 py-3 border-t border-slate-800 bg-surface-0/60 flex items-center justify-between">
          {editing ? (
            <button
              type="button"
              onClick={() => {
                if (
                  window.confirm(
                    `Delete environment "${editing.name}" and all connections inside it?`
                  )
                ) {
                  void deleteEnvironment(editing.id).then(closeModal)
                }
              }}
              className="inline-flex items-center gap-1 text-xs text-red-400 hover:text-red-300 px-2 py-1 rounded hover:bg-red-500/10"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={closeModal}
              className="px-3 py-1.5 rounded-md text-xs text-slate-300 hover:bg-surface-3"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="px-3.5 py-1.5 rounded-md text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Environment'}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
