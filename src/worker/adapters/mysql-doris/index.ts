import mysql, { type Pool, type RowDataPacket, type FieldPacket, type ResultSetHeader } from 'mysql2/promise'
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

interface PooledMysqlEntry {
  pool: Pool
  forward?: LocalForwardHandle
}

function q(ident: string): string {
  return `\`${ident.replace(/`/g, '``')}\``
}

function detectDorisModelFromDdl(ddl?: string): DbTableSummary['dorisModel'] {
  if (!ddl) return 'UNKNOWN'
  const upper = ddl.toUpperCase()
  if (/\bUNIQUE\s+KEY\b/.test(upper)) return 'UNIQUE'
  if (/\bPRIMARY\s+KEY\b/.test(upper)) return 'PRIMARY'
  if (/\bAGGREGATE\s+KEY\b/.test(upper)) return 'AGGREGATE'
  if (/\bDUPLICATE\s+KEY\b/.test(upper)) return 'DUPLICATE'
  return 'UNKNOWN'
}

export class MySqlDorisAdapter implements DatabaseAdapter {
  readonly type: 'mysql' | 'doris'
  private tunnelPool: TunnelPool
  private pools = new Map<string, PooledMysqlEntry>()

  constructor(type: 'mysql' | 'doris', tunnelPool: TunnelPool) {
    this.type = type
    this.tunnelPool = tunnelPool
  }

  private async getPool(ctx: WorkerConnectionContext): Promise<Pool> {
    const existing = this.pools.get(ctx.connection.id)
    if (existing) return existing.pool

    const cfg = ctx.connection.config as DbConnectionConfig
    let host = cfg.host
    let port = cfg.port || (this.type === 'doris' ? 9030 : 3306)
    let forward: LocalForwardHandle | undefined

    if (cfg.ssh?.enabled || (ctx.environment.proxyConfig?.enabled && ctx.environment.proxyConfig.type === 'socks5')) {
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

    const pool = mysql.createPool({
      host,
      port,
      user: cfg.username,
      password: ctx.secrets.password || '',
      database: cfg.database || undefined,
      ssl: cfg.ssl ? { rejectUnauthorized: cfg.sslRejectUnauthorized ?? false } : undefined,
      waitForConnections: true,
      connectionLimit: 4,
      connectTimeout: 15_000,
      dateStrings: true,
      supportBigNumbers: true,
      bigNumberStrings: true
    })

    this.pools.set(ctx.connection.id, { pool, forward })
    return pool
  }

  async testConnection(ctx: WorkerConnectionContext): Promise<ConnectionTestResult> {
    const start = Date.now()
    try {
      const pool = await this.getPool(ctx)
      const [rows] = await pool.query<RowDataPacket[]>('SELECT VERSION() AS ver')
      const ver = String(rows[0]?.ver ?? '')
      return {
        ok: true,
        latencyMs: Date.now() - start,
        serverVersion: ver,
        message: `Connected to ${this.type.toUpperCase()} (${ver})`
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
    const [rows] = await pool.query<RowDataPacket[]>('SHOW DATABASES')
    return rows
      .map((r) => String(Object.values(r)[0] ?? ''))
      .filter((name) => name.length > 0)
  }

  async listTables(ctx: WorkerConnectionContext, database: string): Promise<DbTableSummary[]> {
    const pool = await this.getPool(ctx)
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT TABLE_NAME, TABLE_TYPE, ENGINE, TABLE_ROWS, TABLE_COMMENT
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = ?
       ORDER BY TABLE_NAME ASC`,
      [database]
    )
    return rows.map((r) => ({
      name: String(r.TABLE_NAME),
      type: String(r.TABLE_TYPE).includes('VIEW') ? 'VIEW' : 'TABLE',
      engine: r.ENGINE ? String(r.ENGINE) : undefined,
      rowEstimate: r.TABLE_ROWS != null ? Number(r.TABLE_ROWS) : undefined,
      comment: r.TABLE_COMMENT ? String(r.TABLE_COMMENT) : undefined
    }))
  }

  async describeTable(
    ctx: WorkerConnectionContext,
    database: string,
    table: string
  ): Promise<DbTableDetail> {
    const pool = await this.getPool(ctx)

    const [colRows] = await pool.query<RowDataPacket[]>(
      `SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_KEY, EXTRA, COLUMN_COMMENT
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
       ORDER BY ORDINAL_POSITION ASC`,
      [database, table]
    )

    const columns: DbColumnInfo[] = colRows.map((c) => ({
      name: String(c.COLUMN_NAME),
      dataType: String(c.COLUMN_TYPE),
      nullable: String(c.IS_NULLABLE).toUpperCase() === 'YES',
      defaultValue: c.COLUMN_DEFAULT != null ? String(c.COLUMN_DEFAULT) : null,
      isPrimaryKey: String(c.COLUMN_KEY).toUpperCase() === 'PRI',
      extra: c.EXTRA ? String(c.EXTRA) : undefined,
      comment: c.COLUMN_COMMENT ? String(c.COLUMN_COMMENT) : undefined
    }))

    let indexes: DbIndexInfo[] = []
    try {
      const [idxRows] = await pool.query<RowDataPacket[]>(
        `SHOW INDEX FROM ${q(database)}.${q(table)}`
      )
      const byName = new Map<string, DbIndexInfo>()
      for (const r of idxRows) {
        const name = String(r.Key_name ?? r.INDEX_NAME ?? 'idx')
        const col = String(r.Column_name ?? r.COLUMN_NAME ?? '')
        const existing = byName.get(name)
        if (existing) {
          if (col) existing.columns.push(col)
        } else {
          byName.set(name, {
            name,
            columns: col ? [col] : [],
            unique: Number(r.Non_unique ?? 1) === 0,
            primary: name === 'PRIMARY',
            type: r.Index_type ? String(r.Index_type) : undefined
          })
        }
      }
      indexes = [...byName.values()]
    } catch {
      // Views or restricted Doris catalogs may not support SHOW INDEX
    }

    let ddl: string | undefined
    try {
      const [ddlRows] = await pool.query<RowDataPacket[]>(
        `SHOW CREATE TABLE ${q(database)}.${q(table)}`
      )
      if (ddlRows[0]) {
        const vals = Object.values(ddlRows[0])
        ddl = vals[1] ? String(vals[1]) : undefined
      }
    } catch {
      // Ignore DDL failure on views/permissions
    }

    const primaryKeys = columns.filter((c) => c.isPrimaryKey).map((c) => c.name)
    let editable = primaryKeys.length > 0
    let editDisabledReason: string | undefined =
      primaryKeys.length === 0 ? 'Table has no primary key; single-row editing is disabled.' : undefined
    let dorisModel: string | undefined

    if (this.type === 'doris') {
      const model = detectDorisModelFromDdl(ddl)
      dorisModel = model
      if (model !== 'UNIQUE' && model !== 'PRIMARY') {
        editable = false
        editDisabledReason = `Doris ${model} KEY table does not support primary-key row updates.`
      }
    }

    return {
      database,
      table,
      columns,
      indexes,
      ddl,
      editable,
      editDisabledReason,
      primaryKeys,
      dorisModel
    }
  }

  private formatQueryResult(
    result: unknown,
    fields: unknown,
    limit: number
  ): RawQueryExecutionResult {
    if (Array.isArray(result)) {
      const fieldList = (fields as FieldPacket[] | undefined) ?? []
      const columns = fieldList.map((f) => ({
        name: f.name,
        dataType: f.type != null ? String(f.type) : undefined
      }))
      const truncated = result.length > limit
      const sliced = truncated ? result.slice(0, limit) : result
      return {
        columns,
        rows: sliced as Record<string, unknown>[],
        truncated
      }
    }
    const header = result as ResultSetHeader
    return {
      columns: [
        { name: 'affectedRows' },
        { name: 'insertId' },
        { name: 'info' }
      ],
      rows: [
        {
          affectedRows: header.affectedRows ?? 0,
          insertId: header.insertId ?? 0,
          info: header.info ?? ''
        }
      ],
      affectedRows: header.affectedRows ?? 0,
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
        await conn.query(`USE ${q(options.database)}`)
      }
      const [result, fields] = await conn.query(sql)
      return this.formatQueryResult(result, fields, options.limit)
    } finally {
      conn.release()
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
        await conn.query(`USE ${q(options.database)}`)
      }
      for (let i = 0; i < statements.length; i++) {
        const stmt = statements[i]
        const start = Date.now()
        try {
          const [result, fields] = await conn.query(stmt)
          const formatted = this.formatQueryResult(result, fields, options.limit)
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
      conn.release()
    }
  }

  async updateRow(
    ctx: WorkerConnectionContext,
    database: string,
    table: string,
    primaryKeyValues: Record<string, unknown>,
    changes: Record<string, unknown>
  ): Promise<{ affectedRows: number }> {
    const pkEntries = Object.entries(primaryKeyValues)
    const changeEntries = Object.entries(changes)
    if (pkEntries.length === 0) {
      throw new Error('Cannot update row without primary key values')
    }
    if (changeEntries.length === 0) {
      return { affectedRows: 0 }
    }

    const pool = await this.getPool(ctx)
    const setSql = changeEntries.map(([col]) => `${q(col)} = ?`).join(', ')
    const whereSql = pkEntries.map(([col]) => `${q(col)} = ?`).join(' AND ')
    const params = [...changeEntries.map(([, v]) => v), ...pkEntries.map(([, v]) => v)]
    const sql = `UPDATE ${q(database)}.${q(table)} SET ${setSql} WHERE ${whereSql} LIMIT 1`
    const [res] = await pool.query<ResultSetHeader>(sql, params)
    return { affectedRows: res.affectedRows ?? 0 }
  }

  async disposeConnection(connectionId: string): Promise<void> {
    const entry = this.pools.get(connectionId)
    if (!entry) return
    this.pools.delete(connectionId)
    try {
      await entry.pool.end()
    } catch {
      // ignore
    }
    if (entry.forward) {
      await entry.forward.close()
    }
  }
}
