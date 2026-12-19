import React, { useMemo, useRef, useState } from 'react'
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Check, Copy, Edit3, X } from 'lucide-react'
import type { DbQueryColumn } from '@shared/types'

interface ResultGridProps {
  columns: DbQueryColumn[]
  rows: Record<string, unknown>[]
  editable?: boolean
  primaryKeys?: string[]
  onCellUpdate?: (
    row: Record<string, unknown>,
    column: string,
    newValue: string
  ) => Promise<boolean>
}

function formatCellValue(v: unknown): string {
  if (v === null || v === undefined) return 'NULL'
  if (typeof v === 'object') {
    try {
      return JSON.stringify(v)
    } catch {
      return String(v)
    }
  }
  return String(v)
}

export const ResultGrid: React.FC<ResultGridProps> = ({
  columns,
  rows,
  editable = false,
  primaryKeys = [],
  onCellUpdate
}) => {
  const parentRef = useRef<HTMLDivElement>(null)
  const [editingCell, setEditingCell] = useState<{
    rowIdx: number
    colName: string
    draft: string
  } | null>(null)
  const [selectedCell, setSelectedCell] = useState<{
    colName: string
    value: unknown
  } | null>(null)
  const [savingCell, setSavingCell] = useState(false)

  const pkSet = useMemo(() => new Set(primaryKeys), [primaryKeys])

  const commitEdit = async () => {
    if (!editingCell || !onCellUpdate) return
    const row = rows[editingCell.rowIdx]
    if (!row) return
    setSavingCell(true)
    try {
      const ok = await onCellUpdate(row, editingCell.colName, editingCell.draft)
      if (ok) {
        setEditingCell(null)
      }
    } finally {
      setSavingCell(false)
    }
  }

  const colDefs = useMemo<ColumnDef<Record<string, unknown>>[]>(() => {
    const numCol: ColumnDef<Record<string, unknown>> = {
      id: '__row_num__',
      header: '#',
      size: 46,
      cell: ({ row }) => (
        <span className="text-[11px] font-mono text-slate-600 select-none">{row.index + 1}</span>
      )
    }

    const dataCols: ColumnDef<Record<string, unknown>>[] = columns.map((col) => ({
      id: col.name,
      accessorFn: (row) => row[col.name],
      header: () => (
        <div className="flex items-center gap-1 font-mono text-xs text-slate-300 truncate">
          <span className="truncate">{col.name}</span>
          {pkSet.has(col.name) && (
            <span className="text-[10px] px-1 rounded bg-amber-500/20 text-amber-300">PK</span>
          )}
        </div>
      ),
      size: 165,
      cell: ({ row, getValue }) => {
        const val = getValue()
        const isEditing =
          editingCell?.rowIdx === row.index && editingCell?.colName === col.name

        if (isEditing) {
          return (
            <div className="flex items-center gap-1 w-full" onClick={(e) => e.stopPropagation()}>
              <input
                autoFocus
                disabled={savingCell}
                value={editingCell.draft}
                onChange={(e) =>
                  setEditingCell((prev) => (prev ? { ...prev, draft: e.target.value } : null))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void commitEdit()
                  if (e.key === 'Escape') setEditingCell(null)
                }}
                className="flex-1 min-w-0 bg-surface-0 border border-sky-500 rounded px-1.5 py-0.5 text-xs font-mono text-slate-100 focus:outline-none"
              />
              <button
                onClick={() => void commitEdit()}
                className="p-0.5 rounded bg-emerald-600 text-white"
              >
                <Check className="w-3 h-3" />
              </button>
              <button
                onClick={() => setEditingCell(null)}
                className="p-0.5 rounded bg-surface-3 text-slate-300"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )
        }

        const isNull = val === null || val === undefined
        return (
          <div
            onClick={() => setSelectedCell({ colName: col.name, value: val })}
            onDoubleClick={() => {
              if (!editable || !onCellUpdate || pkSet.has(col.name)) return
              setEditingCell({
                rowIdx: row.index,
                colName: col.name,
                draft: isNull ? '' : formatCellValue(val)
              })
            }}
            className={`w-full truncate font-mono text-[12.5px] cursor-default ${
              isNull ? 'text-slate-600 italic' : 'text-slate-200'
            } ${editable && !pkSet.has(col.name) ? 'hover:text-sky-200' : ''}`}
            title={
              editable && !pkSet.has(col.name)
                ? 'Double-click to edit cell'
                : formatCellValue(val)
            }
          >
            {formatCellValue(val)}
          </div>
        )
      }
    }))

    return [numCol, ...dataCols]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columns, editable, editingCell, pkSet, savingCell])

  const table = useReactTable({
    data: rows,
    columns: colDefs,
    getCoreRowModel: getCoreRowModel()
  })

  const tableRows = table.getRowModel().rows
  const rowVirtualizer = useVirtualizer({
    count: tableRows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 30,
    overscan: 20
  })

  if (columns.length === 0) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-slate-500">
        Run a SQL query to view results
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full w-full overflow-hidden">
      <div ref={parentRef} className="flex-1 overflow-auto bg-surface-0">
        <div style={{ minWidth: `${Math.max(600, 46 + columns.length * 165)}px` }}>
          {/* Sticky Header */}
          <div className="sticky top-0 z-10 flex bg-surface-2 border-b border-slate-800">
            {table.getHeaderGroups().map((hg) =>
              hg.headers.map((header) => (
                <div
                  key={header.id}
                  style={{ width: header.getSize(), flexShrink: 0 }}
                  className="px-2.5 py-1.5 border-r border-slate-800/80 font-semibold select-none"
                >
                  {flexRender(header.column.columnDef.header, header.getContext())}
                </div>
              ))
            )}
          </div>

          {/* Virtualized Body */}
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              position: 'relative'
            }}
          >
            {rowVirtualizer.getVirtualItems().map((vRow) => {
              const row = tableRows[vRow.index]
              return (
                <div
                  key={row.id}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: `${vRow.size}px`,
                    transform: `translateY(${vRow.start}px)`
                  }}
                  className={`flex items-center border-b border-slate-800/50 ${
                    vRow.index % 2 === 0 ? 'bg-surface-0' : 'bg-surface-1/40'
                  } hover:bg-sky-500/10`}
                >
                  {row.getVisibleCells().map((cell) => (
                    <div
                      key={cell.id}
                      style={{ width: cell.column.getSize(), flexShrink: 0 }}
                      className="px-2.5 h-full flex items-center border-r border-slate-800/40 overflow-hidden"
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </div>
                  ))}
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Selected Cell Preview Bar */}
      {selectedCell && (
        <div className="h-8 px-3 bg-surface-1 border-t border-slate-800 flex items-center gap-2 text-xs shrink-0">
          <span className="font-mono text-sky-400 shrink-0">{selectedCell.colName}:</span>
          <span className="font-mono text-slate-300 truncate flex-1">
            {formatCellValue(selectedCell.value)}
          </span>
          {editable && (
            <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400 shrink-0">
              <Edit3 className="w-3 h-3" /> Double-click cell to edit
            </span>
          )}
          <button
            onClick={() => void navigator.clipboard.writeText(formatCellValue(selectedCell.value))}
            className="p-1 rounded hover:bg-surface-3 text-slate-400 hover:text-slate-100"
            title="Copy cell value"
          >
            <Copy className="w-3 h-3" />
          </button>
        </div>
      )}
    </div>
  )
}
