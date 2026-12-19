export type SqlRiskLevel = 'read' | 'write' | 'ddl' | 'dangerous_no_where' | 'unknown_write'

export interface SqlStatementAnalysis {
  sql: string
  type: string
  riskLevel: SqlRiskLevel
  hasWhere?: boolean
}

export interface SqlAnalysisResult {
  allowed: boolean
  requiresConfirmation: boolean
  hardBlocked: boolean
  riskLevel: SqlRiskLevel
  statementType: string
  parserSource: 'ast' | 'lexical_fallback'
  reason: string
  statements: SqlStatementAnalysis[]
}

export interface DbTableSummary {
  name: string
  type: 'TABLE' | 'VIEW'
  engine?: string
  dorisModel?: 'DUPLICATE' | 'AGGREGATE' | 'UNIQUE' | 'PRIMARY' | 'UNKNOWN'
  rowEstimate?: number
  comment?: string
}

export interface DbColumnInfo {
  name: string
  dataType: string
  nullable: boolean
  defaultValue: string | null
  isPrimaryKey: boolean
  extra?: string
  comment?: string
}

export interface DbIndexInfo {
  name: string
  columns: string[]
  unique: boolean
  primary: boolean
  type?: string
}

export interface DbTableDetail {
  database: string
  table: string
  columns: DbColumnInfo[]
  indexes: DbIndexInfo[]
  ddl?: string
  editable: boolean
  editDisabledReason?: string
  primaryKeys: string[]
  dorisModel?: string
}

export interface DbQueryRequest {
  connectionId: string
  sql: string
  database?: string
  limit?: number
  offset?: number
  confirmedWrite?: boolean
  overrideDangerous?: boolean
  queryId?: string
}

export interface DbQueryColumn {
  name: string
  dataType?: string
}

export interface DbStatementResult {
  index: number
  sql: string
  statementType: string
  status: 'success' | 'error' | 'skipped'
  columns: DbQueryColumn[]
  rows: Record<string, unknown>[]
  rowCount: number
  affectedRows?: number
  durationMs: number
  truncated: boolean
  error?: string
}

export interface DbQueryResult {
  columns: DbQueryColumn[]
  rows: Record<string, unknown>[]
  rowCount: number
  affectedRows?: number
  durationMs: number
  truncated: boolean
  analysis: SqlAnalysisResult
  needsConfirmation?: boolean
  blocked?: boolean
  results?: DbStatementResult[]
}

export interface DbRowUpdateRequest {
  connectionId: string
  database: string
  table: string
  primaryKeyValues: Record<string, unknown>
  changes: Record<string, unknown>
  confirmedWrite?: boolean
}

export type DbExportFormat = 'csv' | 'json' | 'sql'

export interface DbExportRequest {
  connectionId: string
  sql: string
  database?: string
  format: DbExportFormat
  tableName?: string
  maxRows?: number
}

export interface ConnectionTestResult {
  ok: boolean
  latencyMs: number
  serverVersion?: string
  message: string
}
