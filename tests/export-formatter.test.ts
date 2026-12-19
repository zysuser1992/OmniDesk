import { describe, expect, it } from 'vitest'
import { formatExportRows } from '../src/worker/adapters/export-formatter'

describe('DB Result Export Formatter', () => {
  const cols = [{ name: 'id' }, { name: 'note' }, { name: 'active' }]
  const rows = [
    { id: 1, note: 'hello, "world"', active: true },
    { id: 2, note: null, active: false }
  ]

  it('formats RFC-4180 CSV properly', () => {
    const csv = formatExportRows(cols, rows, 'csv', 'mysql')
    expect(csv).toBe('id,note,active\n1,"hello, ""world""",true\n2,,false')
  })

  it('formats dialect-aware SQL INSERT statements', () => {
    const mysqlSql = formatExportRows(cols, rows, 'sql', 'mysql', 'orders')
    expect(mysqlSql).toContain("INSERT INTO `orders` (`id`, `note`, `active`) VALUES (1, 'hello, \"world\"', TRUE);")
    expect(mysqlSql).toContain('VALUES (2, NULL, FALSE);')

    const pgSql = formatExportRows(cols, rows, 'sql', 'postgres', 'orders')
    expect(pgSql).toContain('INSERT INTO "orders" ("id", "note", "active")')
  })
})
