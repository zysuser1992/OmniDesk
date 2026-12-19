import React, { useState } from 'react'
import { X } from 'lucide-react'
import type { Folder } from '@shared/types'
import { useWorkbenchStore } from '@renderer/stores/useWorkbenchStore'

interface Props {
  envId: string
  editing?: Folder
}

export const FolderModal: React.FC<Props> = ({ envId, editing }) => {
  const { saveFolder, closeModal } = useWorkbenchStore()
  const [name, setName] = useState(editing?.name ?? '')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    await saveFolder({ id: editing?.id, envId, name: name.trim() })
    closeModal()
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
      onClick={closeModal}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[380px] bg-surface-1 border border-slate-700/90 rounded-xl shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
          <h2 className="text-sm font-semibold text-slate-100">
            {editing ? 'Rename Folder' : 'New Folder'}
          </h2>
          <button
            type="button"
            onClick={closeModal}
            className="p-1 rounded hover:bg-surface-3 text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4">
          <label className="block text-xs text-slate-300 mb-1">Folder Name</label>
          <input
            required
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Core Services, Analytics, Web Consoles"
            className="w-full bg-surface-0 border border-slate-700 rounded-md px-3 py-1.5 text-sm text-slate-100 focus:outline-none focus:border-sky-500"
          />
        </div>

        <div className="px-4 py-3 border-t border-slate-800 bg-surface-0/60 flex justify-end gap-2">
          <button
            type="button"
            onClick={closeModal}
            className="px-3 py-1.5 rounded-md text-xs text-slate-300 hover:bg-surface-3"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!name.trim()}
            className="px-3.5 py-1.5 rounded-md text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50"
          >
            Save
          </button>
        </div>
      </form>
    </div>
  )
}
