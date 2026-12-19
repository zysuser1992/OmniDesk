import type {
  ConnectionTestResult,
  DbQueryColumn,
  DbTableDetail,
  DbTableSummary,
  NativeDbType
} from '@shared/types'
import type { WorkerConnectionContext } from '@shared/worker-protocol'

export interface RawQueryExecutionResult {
  columns: DbQueryColumn[]
  rows: Record<string, unknown>[]
  affectedRows?: number
  truncated: boolean
}

export interface RawStatementExecutionResult extends RawQueryExecutionResult {
  index: number
  sql: string
  status: 'success' | 'error' | 'skipped'
  durationMs: number
  error?: string
}

export interface DatabaseAdapter {
  readonly type: NativeDbType
  testConnection(ctx: WorkerConnectionContext): Promise<ConnectionTestResult>
  listDatabases(ctx: WorkerConnectionContext): Promise<string[]>
  listTables(ctx: WorkerConnectionContext, database: string): Promise<DbTableSummary[]>
  describeTable(
    ctx: WorkerConnectionContext,
    database: string,
    table: string
  ): Promise<DbTableDetail>
  executeQuery(
    ctx: WorkerConnectionContext,
    sql: string,
    options: { database?: string; limit: number }
  ): Promise<RawQueryExecutionResult>
  executeBatch(
    ctx: WorkerConnectionContext,
    statements: string[],
    options: { database?: string; limit: number }
  ): Promise<RawStatementExecutionResult[]>
  updateRow(
    ctx: WorkerConnectionContext,
    database: string,
    table: string,
    primaryKeyValues: Record<string, unknown>,
    changes: Record<string, unknown>
  ): Promise<{ affectedRows: number }>
  disposeConnection(connectionId: string): Promise<void>
}
