import oracledb, { type Pool } from 'oracledb'
import type {
  ConnectionTestResult,
  DbColumnInfo,
  DbConnectionConfig,
  DbIndexInfo,
  DbTableDetail,
  DbTableSummary
} from '@shared/types'
import type { WorkerConnectionContext } from '@shared/worker-protocol'
import type { LocalForwardHandle, TunnelPool } from '../../network/tunnel-pool'
import type {
  DatabaseAdapter,
  RawQueryExecutionResult,
  RawStatementExecutionResult
} from '../types'

// Ensure Thin mode (pure JS, no Oracle Instant Client required for Oracle 12c+)
oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT

interface PooledOracleEntry {
  pool: Pool
  forward?: LocalForwardHandle
}

function q(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`
}

export class OracleThinAdapter implements DatabaseAdapter {
  readonly type = 'oracle' as const
  private tunnelPool: TunnelPool
  private pools = new Map<string, PooledOracleEntry>()

  constructor(tunnelPool: TunnelPool) {
    this.tunnelPool = tunnelPool
  }

  private async getPool(ctx: WorkerConnectionContext): Promise<Pool> {
    const existing = this.pools.get(ctx.connection.id)
    if (existing) return existing.pool

    const cfg = ctx.connection.config as DbConnectionConfig
    let host = cfg.host
    let port = cfg.port || 1521
    let forward: LocalForwardHandle | undefined

    if (
      cfg.ssh?.enabled ||
      (ctx.environment.proxyConfig?.enabled && ctx.environment.proxyConfig.type === 'socks5')
    ) {
      forward = await this.tunnelPool.openLocalForward({
        targetHost: host,
        targetPort: port,
        ssh: cfg.ssh,
        proxy: ctx.environment.proxyConfig,
        secrets: ctx.secrets
      })
      host = forward.localHost
      port = forward.localPort
    }

    const service = cfg.serviceName || cfg.database || 'ORCL'
    const connectString =
      cfg.connectString && !forward ? cfg.connectString : `${host}:${port}/${service}`

    const pool = await oracledb.createPool({
      user: cfg.username,
      password: ctx.secrets.password || '',
      connectString,
      poolMin: 0,
      poolMax: 4,
      poolIncrement: 1
    })

    this.pools.set(ctx.connection.id, { pool, forward })
    return pool
  }

  async testConnection(ctx: WorkerConnectionContext): Promise<ConnectionTestResult> {
    const start = Date.now()
    try {
      const pool = await this.getPool(ctx)
      const conn = await pool.getConnection()
      try {
        const res = await conn.execute<{ BANNER: string }>(
          'SELECT banner AS BANNER FROM v$version WHERE ROWNUM = 1'
        )
        const ver = res.rows?.[0]?.BANNER || `Oracle Thin (${conn.oracleServerVersionString || '12c+'})`
        return {
          ok: true,
          latencyMs: Date.now() - start,
          serverVersion: ver,
          message: `Connected via Oracle Thin mode (${ver})`
        }
      } finally {
        await conn.close()
      }
    } catch (err) {
      await this.disposeConnection(ctx.connection.id)
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : String(err)
      }
    }
  }

  async listDatabases(ctx: WorkerConnectionContext): Promise<string[]> {
    const pool = await this.getPool(ctx)
    const conn = await pool.getConnection()
    try {
      const res = await conn.execute<{ OWNER: string }>(
        `SELECT DISTINCT OWNER FROM ALL_TABLES
         WHERE OWNER NOT IN ('SYS','SYSTEM','OUTLN','XDB','WMSYS','CTXSYS','MDSYS','ORDSYS','DBSNMP')
         ORDER BY OWNER ASC`
      )
      const owners = (res.rows ?? []).map((r) => String(r.OWNER))
      if (owners.length === 0) {
        const cur = await conn.execute<{ U: string }>('SELECT USER AS U FROM DUAL')
        if (cur.rows?.[0]?.U) owners.push(String(cur.rows[0].U))
      }
      return owners
    } finally {
      await conn.close()
    }
  }

  async listTables(ctx: WorkerConnectionContext, schema: string): Promise<DbTableSummary[]> {
    const pool = await this.getPool(ctx)
    const conn = await pool.getConnection()
    try {
      const [tblRes, viewRes] = await Promise.all([
        conn.execute<{ TABLE_NAME: string; NUM_ROWS: number | null }>(
          `SELECT TABLE_NAME, NUM_ROWS FROM ALL_TABLES WHERE OWNER = :owner ORDER BY TABLE_NAME ASC`,
          { owner: schema }
        ),
        conn.execute<{ VIEW_NAME: string }>(
          `SELECT VIEW_NAME FROM ALL_VIEWS WHERE OWNER = :owner ORDER BY VIEW_NAME ASC`,
          { owner: schema }
        )
      ])
      const tables: DbTableSummary[] = (tblRes.rows ?? []).map((r) => ({
        name: String(r.TABLE_NAME),
        type: 'TABLE',
        rowEstimate: r.NUM_ROWS != null ? Number(r.NUM_ROWS) : undefined
      }))
      const views: DbTableSummary[] = (viewRes.rows ?? []).map((r) => ({
        name: String(r.VIEW_NAME),
        type: 'VIEW'
      }))
      return [...tables, ...views]
    } finally {
      await conn.close()
    }
  }

  async describeTable(
    ctx: WorkerConnectionContext,
    schema: string,
    table: string
  ): Promise<DbTableDetail> {
    const pool = await this.getPool(ctx)
    const conn = await pool.getConnection()
    try {
      const pkRes = await conn.execute<{ COLUMN_NAME: string }>(
        `SELECT cols.column_name AS COLUMN_NAME
         FROM all_constraints cons
         JOIN all_cons_columns cols
           ON cons.constraint_name = cols.constraint_name AND cons.owner = cols.owner
         WHERE cons.constraint_type = 'P'
           AND cons.owner = :owner AND cons.table_name = :tbl`,
        { owner: schema, tbl: table }
      )
      const pkSet = new Set((pkRes.rows ?? []).map((r) => String(r.COLUMN_NAME)))

      const colRes = await conn.execute<{
        COLUMN_NAME: string
        DATA_TYPE: string
        DATA_LENGTH: number | null
        NULLABLE: string
        DATA_DEFAULT: string | null
      }>(
        `SELECT COLUMN_NAME, DATA_TYPE, DATA_LENGTH, NULLABLE, DATA_DEFAULT
         FROM ALL_TAB_COLUMNS
         WHERE OWNER = :owner AND TABLE_NAME = :tbl
         ORDER BY COLUMN_ID ASC`,
        { owner: schema, tbl: table }
      )

      const columns: DbColumnInfo[] = (colRes.rows ?? []).map((c) => ({
        name: String(c.COLUMN_NAME),
        dataType: c.DATA_LENGTH ? `${c.DATA_TYPE}(${c.DATA_LENGTH})` : String(c.DATA_TYPE),
        nullable: c.NULLABLE === 'Y',
        defaultValue: c.DATA_DEFAULT != null ? String(c.DATA_DEFAULT).trim() : null,
        isPrimaryKey: pkSet.has(String(c.COLUMN_NAME))
      }))

      const idxRes = await conn.execute<{
        INDEX_NAME: string
        UNIQUENESS: string
        COLUMN_NAME: string
      }>(
        `SELECT i.index_name AS INDEX_NAME, i.uniqueness AS UNIQUENESS, ic.column_name AS COLUMN_NAME
         FROM all_indexes i
         JOIN all_ind_columns ic
           ON i.index_name = ic.index_name AND i.owner = ic.index_owner
         WHERE i.table_owner = :owner AND i.table_name = :tbl
         ORDER BY i.index_name, ic.column_position`,
        { owner: schema, tbl: table }
      )

      const idxMap = new Map<string, DbIndexInfo>()
      for (const r of idxRes.rows ?? []) {
        const name = String(r.INDEX_NAME)
        const existing = idxMap.get(name)
        if (existing) {
          existing.columns.push(String(r.COLUMN_NAME))
        } else {
          idxMap.set(name, {
            name,
            columns: [String(r.COLUMN_NAME)],
            unique: String(r.UNIQUENESS).toUpperCase() === 'UNIQUE',
            primary: false
          })
        }
      }

      const primaryKeys = [...pkSet]
      return {
        database: schema,
        table,
        columns,
        indexes: [...idxMap.values()],
        editable: primaryKeys.length > 0,
        editDisabledReason:
          primaryKeys.length === 0
            ? 'Table has no primary key; single-row editing is disabled.'
            : undefined,
        primaryKeys
      }
    } finally {
      await conn.close()
    }
  }

  private formatOracleResult(
    res: {
      metaData?: Array<{ name: string; dbTypeName?: string }>
      rows?: Record<string, unknown>[]
      rowsAffected?: number
    },
    limit: number
  ): RawQueryExecutionResult {
    if (res.metaData && res.metaData.length > 0) {
      const allRows = res.rows ?? []
      const truncated = allRows.length > limit
      const rows = truncated ? allRows.slice(0, limit) : allRows
      return {
        columns: res.metaData.map((m) => ({
          name: m.name,
          dataType: m.dbTypeName
        })),
        rows,
        truncated
      }
    }

    return {
      columns: [{ name: 'rowsAffected' }],
      rows: [{ rowsAffected: res.rowsAffected ?? 0 }],
      affectedRows: res.rowsAffected ?? 0,
      truncated: false
    }
  }

  async executeQuery(
    ctx: WorkerConnectionContext,
    sql: string,
    options: { database?: string; limit: number }
  ): Promise<RawQueryExecutionResult> {
    const pool = await this.getPool(ctx)
    const conn = await pool.getConnection()
    try {
      if (options.database) {
        await conn.execute(`ALTER SESSION SET CURRENT_SCHEMA = ${q(options.database)}`)
      }
      // Oracle does not accept trailing semicolons in single execute() calls
      const trimmed = sql.trim().replace(/;\s*$/, '')
      const res = await conn.execute<Record<string, unknown>>(trimmed, [], {
        maxRows: options.limit + 1,
        autoCommit: true
      })
      return this.formatOracleResult(res, options.limit)
    } finally {
      await conn.close()
    }
  }

  async executeBatch(
    ctx: WorkerConnectionContext,
    statements: string[],
    options: { database?: string; limit: number }
  ): Promise<RawStatementExecutionResult[]> {
    const pool = await this.getPool(ctx)
    const conn = await pool.getConnection()
    const results: RawStatementExecutionResult[] = []
    try {
      if (options.database) {
        await conn.execute(`ALTER SESSION SET CURRENT_SCHEMA = ${q(options.database)}`)
      }
      for (let i = 0; i < statements.length; i++) {
        const stmt = statements[i]
        const trimmed = stmt.trim().replace(/;\s*$/, '')
        const start = Date.now()
        try {
          const res = await conn.execute<Record<string, unknown>>(trimmed, [], {
            maxRows: options.limit + 1,
            autoCommit: true
          })
          const formatted = this.formatOracleResult(res, options.limit)
          results.push({
            index: i,
            sql: stmt,
            status: 'success',
            ...formatted,
            durationMs: Date.now() - start
          })
        } catch (err) {
          results.push({
            index: i,
            sql: stmt,
            status: 'error',
            columns: [],
            rows: [],
            truncated: false,
            durationMs: Date.now() - start,
            error: err instanceof Error ? err.message : String(err)
          })
          for (let j = i + 1; j < statements.length; j++) {
            results.push({
              index: j,
              sql: statements[j],
              status: 'skipped',
              columns: [],
              rows: [],
              truncated: false,
              durationMs: 0
            })
          }
          break
        }
      }
      return results
    } finally {
      await conn.close()
    }
  }

  async updateRow(
    ctx: WorkerConnectionContext,
    schema: string,
    table: string,
    primaryKeyValues: Record<string, unknown>,
    changes: Record<string, unknown>
  ): Promise<{ affectedRows: number }> {
    const pkEntries = Object.entries(primaryKeyValues)
    const changeEntries = Object.entries(changes)
    if (pkEntries.length === 0) throw new Error('Primary key is required for row update')
    if (changeEntries.length === 0) return { affectedRows: 0 }

    const pool = await this.getPool(ctx)
    const conn = await pool.getConnection()
    try {
      const binds: Record<string, unknown> = {}
      const setSql = changeEntries
        .map(([col, val], idx) => {
          binds[`v${idx}`] = val
          return `${q(col)} = :v${idx}`
        })
        .join(', ')
      const whereSql = pkEntries
        .map(([col, val], idx) => {
          binds[`pk${idx}`] = val
          return `${q(col)} = :pk${idx}`
        })
        .join(' AND ')

      const res = await conn.execute(
        `UPDATE ${q(schema)}.${q(table)} SET ${setSql} WHERE ${whereSql}`,
        binds,
        { autoCommit: true }
      )
      return { affectedRows: res.rowsAffected ?? 0 }
    } finally {
      await conn.close()
    }
  }

  async disposeConnection(connectionId: string): Promise<void> {
    const entry = this.pools.get(connectionId)
    if (!entry) return
    this.pools.delete(connectionId)
    try {
      await entry.pool.close(2)
    } catch {
      // ignore
    }
    if (entry.forward) {
      await entry.forward.close()
    }
  }
}
