import type { NativeDbType } from '../types/models'

export interface SqlStatementSegment {
  /** Trimmed SQL statement without trailing semicolon */
  sql: string
  /** 0-based start offset of trimmed SQL in source text */
  from: number
  /** 0-based end offset of trimmed SQL in source text */
  to: number
  /** 0-based start offset of raw segment (including leading whitespace/comments) */
  rawFrom: number
  /** 0-based end offset of raw segment (including trailing semicolon) */
  rawTo: number
}

function matchDollarTag(sql: string, index: number): string | null {
  if (sql[index] !== '$') return null
  const slice = sql.slice(index)
  const m = slice.match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/)
  return m ? m[0] : null
}

/**
 * Checks whether a SQL segment contains any executable tokens outside of
 * whitespace and SQL comments.
 */
export function hasExecutableSql(segment: string, dialect?: NativeDbType): boolean {
  const allowHashComment = !dialect || dialect === 'mysql' || dialect === 'doris'
  const allowBacktick = !dialect || dialect === 'mysql' || dialect === 'doris'
  const allowBackslashEscape = !dialect || dialect === 'mysql' || dialect === 'doris'
  const allowDollarQuote = !dialect || dialect === 'postgres'

  let i = 0
  const len = segment.length

  while (i < len) {
    const ch = segment[i]
    const next = segment[i + 1]

    if (/\s/.test(ch)) {
      i++
      continue
    }
    if (ch === '-' && next === '-') {
      i += 2
      while (i < len && segment[i] !== '\n') i++
      continue
    }
    if (allowHashComment && ch === '#') {
      i++
      while (i < len && segment[i] !== '\n') i++
      continue
    }
    if (ch === '/' && next === '*') {
      // MySQL executable comments /*! ... */ contain executable SQL
      if (segment[i + 2] === '!') return true
      i += 2
      while (i < len && !(segment[i] === '*' && segment[i + 1] === '/')) i++
      i += 2
      continue
    }
    // Any other non-whitespace character (including quotes/identifiers/keywords) is executable
    if (
      ch === "'" ||
      ch === '"' ||
      (allowBacktick && ch === '`') ||
      (allowDollarQuote && ch === '$' && matchDollarTag(segment, i))
    ) {
      return true
    }
    if (allowBackslashEscape && ch === '\\') {
      return true
    }
    return true
  }

  return false
}

/**
 * Splits a SQL script into individual executable statements with exact source offsets.
 * Respects single/double quotes, backticks, PostgreSQL dollar-quoted strings,
 * line comments (-- and MySQL #), and block comments.
 * Empty and comment-only segments are omitted.
 */
export function splitSqlStatementsWithRanges(
  sql: string,
  dialect?: NativeDbType
): SqlStatementSegment[] {
  const allowHashComment = !dialect || dialect === 'mysql' || dialect === 'doris'
  const allowBacktick = !dialect || dialect === 'mysql' || dialect === 'doris'
  const allowBackslashEscape = !dialect || dialect === 'mysql' || dialect === 'doris'
  const allowDollarQuote = !dialect || dialect === 'postgres'

  const segments: SqlStatementSegment[] = []
  let segStart = 0

  let inSingle = false
  let inDouble = false
  let inBacktick = false
  let inLineComment = false
  let inBlockComment = false
  let dollarTag: string | null = null

  const pushSegment = (rawFrom: number, contentEnd: number, rawTo: number) => {
    const rawContent = sql.slice(rawFrom, contentEnd)
    const trimmed = rawContent.trim()
    if (!trimmed) return
    if (!hasExecutableSql(trimmed, dialect)) return

    const leadingWs = rawContent.length - rawContent.trimStart().length
    const from = rawFrom + leadingWs
    const to = from + trimmed.length
    segments.push({
      sql: trimmed,
      from,
      to,
      rawFrom,
      rawTo
    })
  }

  const len = sql.length
  for (let i = 0; i < len; i++) {
    const ch = sql[i]
    const next = sql[i + 1]

    if (inLineComment) {
      if (ch === '\n') inLineComment = false
      continue
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        i++
        inBlockComment = false
      }
      continue
    }

    if (dollarTag) {
      if (ch === '$' && sql.startsWith(dollarTag, i)) {
        i += dollarTag.length - 1
        dollarTag = null
      }
      continue
    }

    if (inSingle) {
      if (allowBackslashEscape && ch === '\\' && i + 1 < len) {
        i++
        continue
      }
      if (ch === "'") {
        if (next === "'") {
          i++
          continue
        }
        inSingle = false
      }
      continue
    }

    if (inDouble) {
      if (allowBackslashEscape && ch === '\\' && i + 1 < len) {
        i++
        continue
      }
      if (ch === '"') {
        if (next === '"') {
          i++
          continue
        }
        inDouble = false
      }
      continue
    }

    if (inBacktick) {
      if (ch === '`') {
        if (next === '`') {
          i++
          continue
        }
        inBacktick = false
      }
      continue
    }

    // Normal state (outside strings & comments)
    if (ch === '-' && next === '-') {
      inLineComment = true
      i++
      continue
    }
    if (allowHashComment && ch === '#') {
      inLineComment = true
      continue
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true
      i++
      continue
    }
    if (ch === "'") {
      inSingle = true
      continue
    }
    if (ch === '"') {
      inDouble = true
      continue
    }
    if (allowBacktick && ch === '`') {
      inBacktick = true
      continue
    }
    if (allowDollarQuote && ch === '$') {
      const tag = matchDollarTag(sql, i)
      if (tag) {
        dollarTag = tag
        i += tag.length - 1
        continue
      }
    }
    if (ch === ';') {
      pushSegment(segStart, i, i + 1)
      segStart = i + 1
    }
  }

  if (segStart < len) {
    pushSegment(segStart, len, len)
  }

  return segments
}

export function splitSqlStatements(sql: string, dialect?: NativeDbType): string[] {
  return splitSqlStatementsWithRanges(sql, dialect).map((s) => s.sql)
}

/**
 * Finds the SQL statement containing (or immediately preceding) the given cursor offset.
 */
export function findStatementAtCursor(
  sql: string,
  cursorPos: number,
  dialect?: NativeDbType
): SqlStatementSegment | null {
  const segments = splitSqlStatementsWithRanges(sql, dialect)
  if (segments.length === 0) return null

  for (const seg of segments) {
    if (cursorPos >= seg.from && cursorPos <= seg.rawTo) {
      return seg
    }
  }

  for (const seg of segments) {
    if (cursorPos >= seg.rawFrom && cursorPos <= seg.rawTo) {
      return seg
    }
  }

  // If cursor is after the last statement (e.g. trailing blank lines), return the last statement
  if (cursorPos >= segments[segments.length - 1].rawTo) {
    return segments[segments.length - 1]
  }

  return segments[0]
}
