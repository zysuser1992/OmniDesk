import React, { useState } from 'react'
import { Download, Lock, Share2, Upload, X } from 'lucide-react'
import { useWorkbenchStore } from '@renderer/stores/useWorkbenchStore'

export const ImportExportModal: React.FC = () => {
  const { closeModal, reloadStoreData, notify } = useWorkbenchStore()
  const [passphrase, setPassphrase] = useState('')
  const [busy, setBusy] = useState(false)

  const handleExportTemplate = async () => {
    setBusy(true)
    try {
      const res = await window.omni.store.exportTemplate()
      if (!res.canceled) {
        notify(`Desensitized topology exported to ${res.filePath}`, 'success')
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleImportTemplate = async () => {
    setBusy(true)
    try {
      const res = await window.omni.store.importTemplate()
      if (!res.canceled && res.summary) {
        await reloadStoreData()
        notify(
          `Imported ${res.summary.environmentsImported} envs, ${res.summary.connectionsImported} connections, ${res.summary.savedQueriesImported} queries`,
          'success'
        )
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleExportBackup = async () => {
    if (passphrase.length < 4) {
      notify('Enter a passphrase of at least 4 characters', 'warning')
      return
    }
    setBusy(true)
    try {
      const res = await window.omni.store.exportBackup(passphrase)
      if (!res.canceled) {
        notify(`Encrypted backup saved to ${res.filePath}`, 'success')
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleImportBackup = async () => {
    if (passphrase.length < 4) {
      notify('Enter the backup passphrase first', 'warning')
      return
    }
    setBusy(true)
    try {
      const res = await window.omni.store.importBackup(passphrase)
      if (!res.canceled && res.summary) {
        await reloadStoreData()
        notify(
          `Restored ${res.summary.connectionsImported} connections (with credentials) and ${res.summary.savedQueriesImported} queries`,
          'success'
        )
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
      onClick={closeModal}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[540px] bg-surface-1 border border-slate-700/90 rounded-xl shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
          <h2 className="text-sm font-semibold text-slate-100">
            Dual-Mode Export & Import
          </h2>
          <button
            onClick={closeModal}
            className="p-1 rounded hover:bg-surface-3 text-slate-400 hover:text-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {/* Mode 1: Team Share Desensitized Template */}
          <div className="rounded-lg bg-surface-0/80 border border-slate-800 p-3.5 space-y-2.5">
            <div className="flex items-center gap-2">
              <Share2 className="w-4 h-4 text-emerald-400" />
              <div>
                <div className="text-xs font-semibold text-slate-100">
                  Team Topology Template (.omni-template.json)
                </div>
                <div className="text-[11px] text-slate-400">
                  Strips all passwords, SSH keys, and SASL secrets. Keeps environments, hosts, WebView URLs, quick sub-links, and saved SQL.
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                disabled={busy}
                onClick={() => void handleExportTemplate()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-medium"
              >
                <Download className="w-3.5 h-3.5" />
                Export Desensitized Template
              </button>
              <button
                disabled={busy}
                onClick={() => void handleImportTemplate()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-surface-2 hover:bg-surface-3 border border-slate-700 text-slate-200 text-xs font-medium"
              >
                <Upload className="w-3.5 h-3.5" />
                Import Template
              </button>
            </div>
          </div>

          {/* Mode 2: Passphrase Encrypted Personal Backup */}
          <div className="rounded-lg bg-surface-0/80 border border-slate-800 p-3.5 space-y-2.5">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-sky-400" />
              <div>
                <div className="text-xs font-semibold text-slate-100">
                  Encrypted Full Backup (.omni-backup.enc)
                </div>
                <div className="text-[11px] text-slate-400">
                  Uses scrypt + AES-256-GCM to protect all configurations and decrypted credentials for machine migration.
                </div>
              </div>
            </div>

            <input
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Enter encryption / decryption passphrase (min 4 chars)"
              className="w-full bg-surface-1 border border-slate-700 rounded-md px-3 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
            />

            <div className="flex items-center gap-2">
              <button
                disabled={busy}
                onClick={() => void handleExportBackup()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                Export Encrypted Backup
              </button>
              <button
                disabled={busy}
                onClick={() => void handleImportBackup()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-surface-2 hover:bg-surface-3 border border-slate-700 text-slate-200 text-xs font-medium disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                Restore Backup
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
