import type { DbExportFormat, DbQueryColumn, NativeDbType } from '@shared/types'

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return ''
  const str = typeof val === 'object' ? JSON.stringify(val) : String(val)
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

function escapeSqlLiteral(val: unknown): string {
  if (val === null || val === undefined) return 'NULL'
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL'
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE'
  if (val instanceof Date) return `'${val.toISOString()}'`
  const str = typeof val === 'object' ? JSON.stringify(val) : String(val)
  return `'${str.replace(/'/g, "''")}'`
}

function quoteIdent(name: string, dbType: NativeDbType): string {
  if (dbType === 'mysql' || dbType === 'doris') {
    return `\`${name.replace(/`/g, '``')}\``
  }
  return `"${name.replace(/"/g, '""')}"`
}

export function formatExportRows(
  columns: DbQueryColumn[],
  rows: Record<string, unknown>[],
  format: DbExportFormat,
  dbType: NativeDbType,
  tableName = 'exported_table'
): string {
  const colNames =
    columns.length > 0
      ? columns.map((c) => c.name)
      : rows[0]
        ? Object.keys(rows[0])
        : []

  if (format === 'json') {
    return JSON.stringify(rows, null, 2)
  }

  if (format === 'csv') {
    const header = colNames.map(escapeCsvCell).join(',')
    const lines = rows.map((row) => colNames.map((c) => escapeCsvCell(row[c])).join(','))
    return [header, ...lines].join('\n')
  }

  // SQL INSERT statements
  const quotedTable = quoteIdent(tableName, dbType)
  const quotedCols = colNames.map((c) => quoteIdent(c, dbType)).join(', ')
  return rows
    .map((row) => {
      const vals = colNames.map((c) => escapeSqlLiteral(row[c])).join(', ')
      return `INSERT INTO ${quotedTable} (${quotedCols}) VALUES (${vals});`
    })
    .join('\n')
}
