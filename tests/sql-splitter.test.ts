import { describe, expect, it } from 'vitest'
import {
  findStatementAtCursor,
  hasExecutableSql,
  splitSqlStatements,
  splitSqlStatementsWithRanges
} from '@shared/utils/sql-splitter'

describe('SQL statement splitter & cursor lookup', () => {
  it('splits multiple standard statements cleanly', () => {
    const sql = `
      SELECT 1 AS a;
      SELECT 2 AS b;
      SELECT 3 AS c
    `
    const stmts = splitSqlStatements(sql, 'mysql')
    expect(stmts).toEqual(['SELECT 1 AS a', 'SELECT 2 AS b', 'SELECT 3 AS c'])
  })

  it('ignores semicolons inside single/double quotes, escapes, backticks, and comments', () => {
    const sql = `
      -- comment with ; semicolon
      SELECT 'a;b', 'it\\'s;ok', "c;d", \`col;name\` FROM t1; # hash ; comment
      /* block ; comment */
      SELECT 'x''y;z' FROM t2;
    `
    const stmts = splitSqlStatements(sql, 'mysql')
    expect(stmts).toHaveLength(2)
    expect(stmts[0]).toContain("SELECT 'a;b'")
    expect(stmts[1]).toContain("SELECT 'x''y;z' FROM t2")
  })

  it('preserves PostgreSQL dollar-quoted strings containing semicolons and # operators', () => {
    const sql = `
      CREATE FUNCTION demo() RETURNS text AS $$
      BEGIN
        RETURN 'a;b';
      END;
      $$ LANGUAGE plpgsql;
      SELECT data #>> '{a,b}' FROM docs;
    `
    const stmts = splitSqlStatements(sql, 'postgres')
    expect(stmts).toHaveLength(2)
    expect(stmts[0]).toContain("RETURN 'a;b';")
    expect(stmts[1]).toBe("SELECT data #>> '{a,b}' FROM docs")
  })

  it('omits empty and comment-only segments', () => {
    const sql = `
      ;;
      SELECT 1;
      -- trailing comment only
      /* another comment */
    `
    expect(splitSqlStatements(sql, 'mysql')).toEqual(['SELECT 1'])
    expect(hasExecutableSql('-- just a comment\n/* block */', 'mysql')).toBe(false)
    expect(hasExecutableSql('/*!50000 SELECT 1 */', 'mysql')).toBe(true)
  })

  it('finds the exact statement at cursor position', () => {
    const sql = 'SELECT 1;\nSELECT 2;\nSELECT 3;'
    const ranges = splitSqlStatementsWithRanges(sql, 'mysql')
    expect(ranges).toHaveLength(3)

    expect(findStatementAtCursor(sql, 0, 'mysql')?.sql).toBe('SELECT 1')
    expect(findStatementAtCursor(sql, 9, 'mysql')?.sql).toBe('SELECT 1') // right after first ;
    expect(findStatementAtCursor(sql, 12, 'mysql')?.sql).toBe('SELECT 2')
    expect(findStatementAtCursor(sql, sql.length, 'mysql')?.sql).toBe('SELECT 3')
  })
})
