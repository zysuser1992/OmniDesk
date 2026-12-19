import { Pool } from 'pg'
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

interface PooledPgEntry {
  poolsByDb: Map<string, Pool>
  forward?: LocalForwardHandle
  resolvedHost: string
  resolvedPort: number
}

function q(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`
}

export class PostgresAdapter implements DatabaseAdapter {
  readonly type = 'postgres' as const
  private tunnelPool: TunnelPool
  private entries = new Map<string, PooledPgEntry>()

  constructor(tunnelPool: TunnelPool) {
    this.tunnelPool = tunnelPool
  }

  private async getPool(ctx: WorkerConnectionContext, databaseOverride?: string): Promise<Pool> {
    const cfg = ctx.connection.config as DbConnectionConfig
    const dbName = databaseOverride || cfg.database || 'postgres'
    let entry = this.entries.get(ctx.connection.id)

    if (!entry) {
      let resolvedHost = cfg.host
      let resolvedPort = cfg.port || 5432
      let forward: LocalForwardHandle | undefined

      if (
        cfg.ssh?.enabled ||
        (ctx.environment.proxyConfig?.enabled && ctx.environment.proxyConfig.type === 'socks5')
      ) {
        forward = await this.tunnelPool.openLocalForward({
          targetHost: resolvedHost,
          targetPort: resolvedPort,
          ssh: cfg.ssh,
          proxy: ctx.environment.proxyConfig,
          secrets: ctx.secrets
        })
        resolvedHost = forward.localHost
        resolvedPort = forward.localPort
      }

      entry = {
        poolsByDb: new Map(),
        forward,
        resolvedHost,
        resolvedPort
      }
      this.entries.set(ctx.connection.id, entry)
    }

    let pool = entry.poolsByDb.get(dbName)
    if (!pool) {
      pool = new Pool({
        host: entry.resolvedHost,
        port: entry.resolvedPort,
        user: cfg.username,
        password: ctx.secrets.password || '',
        database: dbName,
        ssl: cfg.ssl ? { rejectUnauthorized: cfg.sslRejectUnauthorized ?? false } : undefined,
        max: 4,
        connectionTimeoutMillis: 15_000
      })
      entry.poolsByDb.set(dbName, pool)
    }

    return pool
  }

  async testConnection(ctx: WorkerConnectionContext): Promise<ConnectionTestResult> {
    const start = Date.now()
    try {
      const pool = await this.getPool(ctx)
      const res = await pool.query('SELECT version() AS ver')
      const ver = String(res.rows[0]?.ver ?? '').split(',')[0]
      return {
        ok: true,
        latencyMs: Date.now() - start,
        serverVersion: ver,
        message: `Connected to PostgreSQL (${ver})`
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
    const res = await pool.query(
      'SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname ASC'
    )
    return res.rows.map((r) => String(r.datname))
  }

  async listTables(ctx: WorkerConnectionContext, database: string): Promise<DbTableSummary[]> {
    const pool = await this.getPool(ctx, database)
    const res = await pool.query(
      `SELECT table_schema, table_name, table_type
       FROM information_schema.tables
       WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
       ORDER BY table_schema ASC, table_name ASC`
    )
    return res.rows.map((r) => ({
      name:
        r.table_schema && r.table_schema !== 'public'
          ? `${r.table_schema}.${r.table_name}`
          : String(r.table_name),
      type: String(r.table_type).includes('VIEW') ? 'VIEW' : 'TABLE'
    }))
  }

  private splitSchemaTable(rawTable: string): { schema: string; table: string } {
    if (rawTable.includes('.')) {
      const [schema, ...rest] = rawTable.split('.')
      return { schema, table: rest.join('.') }
    }
    return { schema: 'public', table: rawTable }
  }

  async describeTable(
    ctx: WorkerConnectionContext,
    database: string,
    rawTable: string
  ): Promise<DbTableDetail> {
    const pool = await this.getPool(ctx, database)
    const { schema, table } = this.splitSchemaTable(rawTable)

    const pkRes = await pool.query(
      `SELECT kcu.column_name
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
       WHERE tc.constraint_type = 'PRIMARY KEY'
         AND tc.table_schema = $1 AND tc.table_name = $2`,
      [schema, table]
    )
    const pkSet = new Set(pkRes.rows.map((r) => String(r.column_name)))

    const colRes = await pool.query(
      `SELECT column_name, data_type, udt_name, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = $2
       ORDER BY ordinal_position ASC`,
      [schema, table]
    )

    const columns: DbColumnInfo[] = colRes.rows.map((c) => ({
      name: String(c.column_name),
      dataType: String(c.data_type || c.udt_name),
      nullable: String(c.is_nullable).toUpperCase() === 'YES',
      defaultValue: c.column_default != null ? String(c.column_default) : null,
      isPrimaryKey: pkSet.has(String(c.column_name))
    }))

    const idxRes = await pool.query(
      `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = $1 AND tablename = $2`,
      [schema, table]
    )
    const indexes: DbIndexInfo[] = idxRes.rows.map((r) => {
      const def = String(r.indexdef || '')
      const colMatch = def.match(/\(([^)]+)\)/)
      return {
        name: String(r.indexname),
        columns: colMatch ? colMatch[1].split(',').map((s) => s.trim()) : [],
        unique: /CREATE UNIQUE INDEX/i.test(def),
        primary: String(r.indexname).endsWith('_pkey')
      }
    })

    const primaryKeys = [...pkSet]
    const ddl = `CREATE TABLE ${q(schema)}.${q(table)} (\n${columns
      .map((c) => `  ${q(c.name)} ${c.dataType}${c.nullable ? '' : ' NOT NULL'}`)
      .join(',\n')}\n);`

    return {
      database,
      table: rawTable,
      columns,
      indexes,
      ddl,
      editable: primaryKeys.length > 0,
      editDisabledReason:
        primaryKeys.length === 0
          ? 'Table has no primary key; single-row editing is disabled.'
          : undefined,
      primaryKeys
    }
  }

  private formatPgResult(rawRes: unknown, limit: number): RawQueryExecutionResult {
    const res = (Array.isArray(rawRes) ? rawRes[rawRes.length - 1] : rawRes) as {
      fields?: Array<{ name: string; dataTypeID?: number }>
      rows?: Record<string, unknown>[]
      command?: string
      rowCount?: number | null
    }
    if (res?.fields && res.fields.length > 0) {
      const allRows = res.rows ?? []
      const truncated = allRows.length > limit
      const rows = truncated ? allRows.slice(0, limit) : allRows
      return {
        columns: res.fields.map((f) => ({
          name: f.name,
          dataType: f.dataTypeID != null ? String(f.dataTypeID) : undefined
        })),
        rows,
        truncated
      }
    }
    return {
      columns: [{ name: 'command' }, { name: 'rowCount' }],
      rows: [{ command: res?.command ?? '', rowCount: res?.rowCount ?? 0 }],
      affectedRows: res?.rowCount ?? 0,
      truncated: false
    }
  }

  async executeQuery(
    ctx: WorkerConnectionContext,
    sql: string,
    options: { database?: string; limit: number }
  ): Promise<RawQueryExecutionResult> {
    const pool = await this.getPool(ctx, options.database)
    const res = await pool.query(sql)
    return this.formatPgResult(res, options.limit)
  }

  async executeBatch(
    ctx: WorkerConnectionContext,
    statements: string[],
    options: { database?: string; limit: number }
  ): Promise<RawStatementExecutionResult[]> {
    const pool = await this.getPool(ctx, options.database)
    const client = await pool.connect()
    const results: RawStatementExecutionResult[] = []
    let hadError = false
    try {
      for (let i = 0; i < statements.length; i++) {
        const stmt = statements[i]
        const start = Date.now()
        try {
          const res = await client.query(stmt)
          const formatted = this.formatPgResult(res, options.limit)
          results.push({
            index: i,
            sql: stmt,
            status: 'success',
            ...formatted,
            durationMs: Date.now() - start
          })
        } catch (err) {
          hadError = true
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
      client.release(hadError)
    }
  }

  async updateRow(
    ctx: WorkerConnectionContext,
    database: string,
    rawTable: string,
    primaryKeyValues: Record<string, unknown>,
    changes: Record<string, unknown>
  ): Promise<{ affectedRows: number }> {
    const pkEntries = Object.entries(primaryKeyValues)
    const changeEntries = Object.entries(changes)
    if (pkEntries.length === 0) throw new Error('Primary key is required for row update')
    if (changeEntries.length === 0) return { affectedRows: 0 }

    const pool = await this.getPool(ctx, database)
    const { schema, table } = this.splitSchemaTable(rawTable)
    const params: unknown[] = []

    const setParts = changeEntries.map(([col, val]) => {
      params.push(val)
      return `${q(col)} = $${params.length}`
    })
    const whereParts = pkEntries.map(([col, val]) => {
      params.push(val)
      return `${q(col)} = $${params.length}`
    })

    const sql = `UPDATE ${q(schema)}.${q(table)} SET ${setParts.join(', ')} WHERE ${whereParts.join(' AND ')}`
    const res = await pool.query(sql, params)
    return { affectedRows: res.rowCount ?? 0 }
  }

  async disposeConnection(connectionId: string): Promise<void> {
    const entry = this.entries.get(connectionId)
    if (!entry) return
    this.entries.delete(connectionId)
    for (const pool of entry.poolsByDb.values()) {
      try {
        await pool.end()
      } catch {
        // ignore
      }
    }
    if (entry.forward) {
      await entry.forward.close()
    }
  }
}
