import { describe, expect, it } from 'vitest'
import { analyzeSqlSafety } from '../src/worker/security/sql-guard'

describe('Dual-layer Fail-Closed SQL Security Guard', () => {
  it('allows SELECT / SHOW / EXPLAIN in PROD read-only mode', () => {
    const res1 = analyzeSqlSafety('SELECT id, name FROM users WHERE id = 1;', {
      dbType: 'mysql',
      isProd: true,
      readOnly: true
    })
    expect(res1.allowed).toBe(true)
    expect(res1.requiresConfirmation).toBe(false)
    expect(res1.riskLevel).toBe('read')

    const res2 = analyzeSqlSafety('SHOW CREATE TABLE orders', {
      dbType: 'doris',
      isProd: true,
      readOnly: true
    })
    expect(res2.allowed).toBe(true)
    expect(res2.riskLevel).toBe('read')
  })

  it('hard-blocks UPDATE/DELETE without WHERE on PROD', () => {
    const resUpdate = analyzeSqlSafety('UPDATE users SET active = 0', {
      dbType: 'mysql',
      isProd: true,
      readOnly: true
    })
    expect(resUpdate.allowed).toBe(false)
    expect(resUpdate.hardBlocked).toBe(true)
    expect(resUpdate.riskLevel).toBe('dangerous_no_where')

    const resDelete = analyzeSqlSafety('DELETE FROM audit_logs;', {
      dbType: 'postgres',
      isProd: true,
      readOnly: true
    })
    expect(resDelete.hardBlocked).toBe(true)
    expect(resDelete.riskLevel).toBe('dangerous_no_where')
  })

  it('hard-blocks trivial always-true WHERE 1=1 updates', () => {
    const res = analyzeSqlSafety('DELETE FROM orders WHERE 1 = 1', {
      dbType: 'mysql',
      isProd: true,
      readOnly: true
    })
    expect(res.hardBlocked).toBe(true)
    expect(res.riskLevel).toBe('dangerous_no_where')
  })

  it('requires confirmation for scoped UPDATE with WHERE on PROD', () => {
    const res = analyzeSqlSafety("UPDATE users SET status = 'ok' WHERE id = 42", {
      dbType: 'mysql',
      isProd: true,
      readOnly: true
    })
    expect(res.allowed).toBe(false)
    expect(res.hardBlocked).toBe(false)
    expect(res.requiresConfirmation).toBe(true)
    expect(res.riskLevel).toBe('write')
  })

  it('fails closed on Doris/Oracle vendor statements that AST cannot parse', () => {
    const dorisLoad = analyzeSqlSafety(
      "LOAD LABEL db1.lbl1 (DATA INFILE('s3://bucket/a.csv') INTO TABLE t1)",
      { dbType: 'doris', isProd: true, readOnly: true }
    )
    expect(dorisLoad.allowed).toBe(false)
    expect(dorisLoad.requiresConfirmation).toBe(true)
    expect(dorisLoad.parserSource).toBe('lexical_fallback')

    const oracleMerge = analyzeSqlSafety(
      'MERGE INTO target_tbl t USING src_tbl s ON (t.id = s.id) WHEN MATCHED THEN UPDATE SET t.val = s.val',
      { dbType: 'oracle', isProd: true, readOnly: true }
    )
    expect(oracleMerge.allowed).toBe(false)
    expect(oracleMerge.requiresConfirmation).toBe(true)
  })

  it('catches comment-obfuscated write statements and mixed multi-statement SQL', () => {
    const obfuscated = analyzeSqlSafety('/* SELECT 1 */ DROP TABLE users', {
      dbType: 'mysql',
      isProd: true,
      readOnly: true
    })
    expect(obfuscated.allowed).toBe(false)
    expect(obfuscated.riskLevel).toBe('ddl')

    const mixed = analyzeSqlSafety('SELECT 1; DELETE FROM users WHERE id = 9;', {
      dbType: 'mysql',
      isProd: true,
      readOnly: true
    })
    expect(mixed.allowed).toBe(false)
    expect(mixed.requiresConfirmation).toBe(true)
  })

  it('permits normal scoped writes on non-prod writable environment', () => {
    const res = analyzeSqlSafety('UPDATE users SET name = "alice" WHERE id = 1', {
      dbType: 'mysql',
      isProd: false,
      readOnly: false
    })
    expect(res.allowed).toBe(true)
    expect(res.requiresConfirmation).toBe(false)
  })
})
