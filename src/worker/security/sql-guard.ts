import { Parser } from 'node-sql-parser'
import type {
  NativeDbType,
  SqlAnalysisResult,
  SqlRiskLevel,
  SqlStatementAnalysis
} from '@shared/types'
import { splitSqlStatements } from '@shared/utils/sql-splitter'

export { splitSqlStatements }

const parser = new Parser()

const READ_ONLY_KEYWORDS = new Set([
  'SELECT',
  'SHOW',
  'DESCRIBE',
  'DESC',
  'EXPLAIN',
  'VALUES',
  'PRAGMA'
])

const DDL_KEYWORDS = new Set([
  'CREATE',
  'ALTER',
  'DROP',
  'TRUNCATE',
  'RENAME',
  'GRANT',
  'REVOKE',
  'COMMENT'
])

const WRITE_KEYWORDS = new Set([
  'INSERT',
  'UPDATE',
  'DELETE',
  'REPLACE',
  'MERGE',
  'UPSERT',
  'LOAD',
  'COPY',
  'CALL',
  'EXEC',
  'EXECUTE',
  'DO'
])

function mapDialect(dbType: NativeDbType): string {
  switch (dbType) {
    case 'mysql':
    case 'doris':
      return 'MySQL'
    case 'postgres':
      return 'PostgresQL'
    case 'oracle':
      return 'MySQL' // Oracle syntax falls back cleanly to lexical layer when AST fails
  }
}

/**
 * Strips SQL comments and string literals so lexical keyword inspection
 * cannot be fooled by strings containing keywords or comment-obfuscated SQL.
 */
export function stripCommentsAndLiterals(sql: string): string {
  let out = ''
  let i = 0
  const len = sql.length
  while (i < len) {
    const ch = sql[i]
    const next = sql[i + 1]

    // Line comment --
    if (ch === '-' && next === '-') {
      i += 2
      while (i < len && sql[i] !== '\n') i++
      out += ' '
      continue
    }
    // MySQL # line comment
    if (ch === '#') {
      i++
      while (i < len && sql[i] !== '\n') i++
      out += ' '
      continue
    }
    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      i += 2
      while (i < len && !(sql[i] === '*' && sql[i + 1] === '/')) i++
      i += 2
      out += ' '
      continue
    }
    // Single-quoted string
    if (ch === "'") {
      i++
      while (i < len) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2
          continue
        }
        if (sql[i] === '\\' && i + 1 < len) {
          i += 2
          continue
        }
        if (sql[i] === "'") {
          i++
          break
        }
        i++
      }
      out += " '' "
      continue
    }
    // Double-quoted identifier/string
    if (ch === '"') {
      i++
      let inner = ''
      while (i < len) {
        if (sql[i] === '"' && sql[i + 1] === '"') {
          inner += '"'
          i += 2
          continue
        }
        if (sql[i] === '"') {
          i++
          break
        }
        inner += sql[i]
        i++
      }
      out += ` "${inner}" `
      continue
    }
    out += ch
    i++
  }
  return out
}

function isTrivialAlwaysTrueWhere(whereNode: unknown): boolean {
  if (!whereNode || typeof whereNode !== 'object') return false
  const node = whereNode as Record<string, unknown>
  if (node.type === 'binary_expr' && node.operator === '=') {
    const left = node.left as Record<string, unknown> | undefined
    const right = node.right as Record<string, unknown> | undefined
    if (
      left &&
      right &&
      left.type === right.type &&
      (left.type === 'number' || left.type === 'bool' || left.type === 'single_quote_string') &&
      left.value === right.value
    ) {
      return true
    }
  }
  if (node.type === 'bool' && node.value === true) return true
  if (node.type === 'number' && Number(node.value) === 1) return true
  return false
}

function analyzeSingleStatementLexical(stmtSql: string): SqlStatementAnalysis {
  const cleaned = stripCommentsAndLiterals(stmtSql).trim()
  const upper = cleaned.toUpperCase()
  const tokens = upper.split(/\s+/).filter(Boolean)
  const first = tokens[0] || 'UNKNOWN'

  if (READ_ONLY_KEYWORDS.has(first)) {
    // Guard against SELECT ... INTO OUTFILE / SELECT ... FOR UPDATE
    if (first === 'SELECT' && /\bINTO\s+(OUTFILE|DUMPFILE)\b/.test(upper)) {
      return { sql: stmtSql, type: 'SELECT_INTO', riskLevel: 'write' }
    }
    return { sql: stmtSql, type: first, riskLevel: 'read' }
  }

  if (first === 'WITH') {
    // CTE can wrap INSERT/UPDATE/DELETE in PostgreSQL
    if (/\b(INSERT|UPDATE|DELETE|MERGE)\b/.test(upper)) {
      const hasWhere = /\bWHERE\b/.test(upper)
      if (/\b(UPDATE|DELETE)\b/.test(upper) && !hasWhere) {
        return { sql: stmtSql, type: 'WITH_WRITE', riskLevel: 'dangerous_no_where', hasWhere: false }
      }
      return { sql: stmtSql, type: 'WITH_WRITE', riskLevel: 'write', hasWhere }
    }
    return { sql: stmtSql, type: 'WITH_SELECT', riskLevel: 'read' }
  }

  if (first === 'UPDATE' || first === 'DELETE') {
    const hasWhere = /\bWHERE\b/.test(upper)
    const trivialWhere = /\bWHERE\s+(1\s*=\s*1|TRUE)\s*$/i.test(upper)
    if (!hasWhere || trivialWhere) {
      return {
        sql: stmtSql,
        type: first,
        riskLevel: 'dangerous_no_where',
        hasWhere: false
      }
    }
    return { sql: stmtSql, type: first, riskLevel: 'write', hasWhere: true }
  }

  if (DDL_KEYWORDS.has(first)) {
    return { sql: stmtSql, type: first, riskLevel: 'ddl' }
  }

  if (WRITE_KEYWORDS.has(first)) {
    return { sql: stmtSql, type: first, riskLevel: 'write' }
  }

  // Fail-closed: unknown statements are treated as potential writes
  return { sql: stmtSql, type: first, riskLevel: 'unknown_write' }
}

function analyzeSingleStatementAst(
  stmtSql: string,
  dbType: NativeDbType
): { analysis: SqlStatementAnalysis; usedAst: boolean } {
  try {
    const ast = parser.astify(stmtSql, { database: mapDialect(dbType) })
    const node = Array.isArray(ast) ? ast[0] : ast
    if (!node || typeof node !== 'object' || !('type' in node)) {
      return { analysis: analyzeSingleStatementLexical(stmtSql), usedAst: false }
    }

    const type = String((node as { type: string }).type).toUpperCase()

    if (type === 'SELECT') {
      return {
        analysis: { sql: stmtSql, type: 'SELECT', riskLevel: 'read' },
        usedAst: true
      }
    }

    if (type === 'SHOW' || type === 'DESCRIBE' || type === 'DESC' || type === 'EXPLAIN') {
      return {
        analysis: { sql: stmtSql, type, riskLevel: 'read' },
        usedAst: true
      }
    }

    if (type === 'UPDATE' || type === 'DELETE') {
      const whereNode = (node as { where?: unknown }).where
      const hasValidWhere = Boolean(whereNode) && !isTrivialAlwaysTrueWhere(whereNode)
      return {
        analysis: {
          sql: stmtSql,
          type,
          riskLevel: hasValidWhere ? 'write' : 'dangerous_no_where',
          hasWhere: hasValidWhere
        },
        usedAst: true
      }
    }

    if (DDL_KEYWORDS.has(type)) {
      return {
        analysis: { sql: stmtSql, type, riskLevel: 'ddl' },
        usedAst: true
      }
    }

    if (WRITE_KEYWORDS.has(type)) {
      return {
        analysis: { sql: stmtSql, type, riskLevel: 'write' },
        usedAst: true
      }
    }

    return {
      analysis: { sql: stmtSql, type, riskLevel: 'unknown_write' },
      usedAst: true
    }
  } catch {
    return { analysis: analyzeSingleStatementLexical(stmtSql), usedAst: false }
  }
}

const RISK_PRIORITY: Record<SqlRiskLevel, number> = {
  read: 0,
  write: 1,
  unknown_write: 2,
  ddl: 3,
  dangerous_no_where: 4
}

export interface SqlGuardPolicy {
  dbType: NativeDbType
  isProd: boolean
  readOnly: boolean
}

export function analyzeSqlSafety(sql: string, policy: SqlGuardPolicy): SqlAnalysisResult {
  const rawStatements = splitSqlStatements(sql, policy.dbType)
  if (rawStatements.length === 0) {
    return {
      allowed: true,
      requiresConfirmation: false,
      hardBlocked: false,
      riskLevel: 'read',
      statementType: 'EMPTY',
      parserSource: 'lexical_fallback',
      reason: 'Empty SQL statement',
      statements: []
    }
  }

  const statements: SqlStatementAnalysis[] = []
  let allAst = true
  let highestRisk: SqlRiskLevel = 'read'
  let primaryType = 'SELECT'

  for (const raw of rawStatements) {
    const { analysis, usedAst } = analyzeSingleStatementAst(raw, policy.dbType)
    if (!usedAst) allAst = false
    statements.push(analysis)
    if (RISK_PRIORITY[analysis.riskLevel] >= RISK_PRIORITY[highestRisk]) {
      highestRisk = analysis.riskLevel
      primaryType = analysis.type
    }
  }

  const parserSource = allAst ? 'ast' : 'lexical_fallback'

  if (highestRisk === 'read') {
    return {
      allowed: true,
      requiresConfirmation: false,
      hardBlocked: false,
      riskLevel: 'read',
      statementType: primaryType,
      parserSource,
      reason: 'Read-only query permitted',
      statements
    }
  }

  if (highestRisk === 'dangerous_no_where') {
    return {
      allowed: false,
      requiresConfirmation: true,
      hardBlocked: true,
      riskLevel: 'dangerous_no_where',
      statementType: primaryType,
      parserSource,
      reason: policy.isProd
        ? `BLOCKED ON PROD: ${primaryType} without an effective WHERE clause is strictly forbidden.`
        : `DANGEROUS QUERY: ${primaryType} is missing an effective WHERE clause and would affect all rows.`,
      statements
    }
  }

  if (policy.isProd || policy.readOnly) {
    const modeLabel = policy.isProd ? 'Production environment' : 'Read-only connection'
    const fallbackNote =
      highestRisk === 'unknown_write'
        ? ' (AST could not confirm read-only; fail-closed guard triggered)'
        : ''
    return {
      allowed: false,
      requiresConfirmation: true,
      hardBlocked: false,
      riskLevel: highestRisk,
      statementType: primaryType,
      parserSource,
      reason: `${modeLabel} requires confirmation before executing ${primaryType}${fallbackNote}.`,
      statements
    }
  }

  return {
    allowed: true,
    requiresConfirmation: false,
    hardBlocked: false,
    riskLevel: highestRisk,
    statementType: primaryType,
    parserSource,
    reason: 'Write operation permitted in non-production writable environment',
    statements
  }
}
