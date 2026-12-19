import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { format as formatSql } from 'sql-formatter'
import {
  AlertTriangle,
  Bookmark,
  BookmarkPlus,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  Download,
  History,
  Key,
  ListChecks,
  MinusCircle,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Table2,
  TextSelect,
  Trash2,
  Wand2,
  XCircle
} from 'lucide-react'
import type {
  Connection,
  DbConnectionConfig,
  DbExportFormat,
  DbQueryResult,
  DbStatementResult,
  DbTableDetail,
  DbTableSummary,
  Environment,
  NativeDbType,
  QueryHistoryItem,
  WorkbenchTab
} from '@shared/types'
import { findStatementAtCursor, splitSqlStatements } from '@shared/utils/sql-splitter'
import { useWorkbenchStore } from '@renderer/stores/useWorkbenchStore'
import {
  SqlEditor,
  type SqlEditorHandle,
  type SqlExecuteMode,
  type SqlSelectionInfo
} from './SqlEditor'
import { ResultGrid } from './ResultGrid'

interface Props {
  tab: WorkbenchTab
  connection: Connection
  environment: Environment
}

type BottomTab = 'results' | 'structure' | 'history' | 'saved'

export const DbWorkbench: React.FC<Props> = ({ tab, connection, environment }) => {
  const {
    savedQueries,
    saveQuery,
    deleteQuery,
    updateTabMeta,
    pushOverlay,
    popOverlay,
    notify
  } = useWorkbenchStore()

  const dbType = connection.type as NativeDbType
  const dbCfg = connection.config as DbConnectionConfig

  const [databases, setDatabases] = useState<string[]>([])
  const [selectedDb, setSelectedDb] = useState<string>(
    tab.selectedDatabase || dbCfg.database || ''
  )
  const [tables, setTables] = useState<DbTableSummary[]>([])
  const [tableFilter, setTableFilter] = useState('')
  const [selectedTable, setSelectedTable] = useState<string | null>(null)
  const [tableDetail, setTableDetail] = useState<DbTableDetail | null>(null)
  const [loadingSchema, setLoadingSchema] = useState(false)
  const [schemaError, setSchemaError] = useState<string | null>(null)

  const editorRef = useRef<SqlEditorHandle>(null)
  const [sqlText, setSqlText] = useState<string>(tab.sqlDraft || '')
  const [selectionInfo, setSelectionInfo] = useState<SqlSelectionInfo>({
    selectedText: '',
    cursorOffset: 0
  })
  const [rowLimit, setRowLimit] = useState<number>(1000)
  const [executing, setExecuting] = useState(false)
  const [queryResult, setQueryResult] = useState<DbQueryResult | null>(null)
  const [activeResultTab, setActiveResultTab] = useState<'summary' | number>(0)
  const [queryError, setQueryError] = useState<string | null>(null)
  const [lastExecutedSql, setLastExecutedSql] = useState<string>('')
  const [activeBottomTab, setActiveBottomTab] = useState<BottomTab>('results')
  const [history, setHistory] = useState<QueryHistoryItem[]>([])

  // Confirmation dialog state (for Prod/Read-Only SQL writes or row updates)
  const [pendingConfirm, setPendingConfirm] = useState<{
    kind: 'query' | 'row_update'
    title: string
    reason: string
    sqlPreview: string
    hardBlocked?: boolean
    onConfirm: () => Promise<void>
  } | null>(null)

  const openConfirm = (data: NonNullable<typeof pendingConfirm>) => {
    setPendingConfirm(data)
    pushOverlay()
  }

  const closeConfirm = () => {
    setPendingConfirm(null)
    popOverlay()
  }

  const loadDatabases = useCallback(async () => {
    setLoadingSchema(true)
    setSchemaError(null)
    try {
      const dbs = await window.omni.db.listDatabases(connection.id)
      setDatabases(dbs)
      if (!selectedDb && dbs.length > 0) {
        const preferred =
          (dbCfg.database && dbs.includes(dbCfg.database) ? dbCfg.database : null) ||
          dbs.find((d) => !['information_schema', 'mysql', 'performance_schema', 'sys'].includes(d)) ||
          dbs[0]
        setSelectedDb(preferred)
        updateTabMeta(tab.id, { selectedDatabase: preferred })
      }
    } catch (err) {
      setSchemaError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoadingSchema(false)
    }
  }, [connection.id, dbCfg.database, selectedDb, tab.id, updateTabMeta])

  const loadTables = useCallback(
    async (dbName: string) => {
      if (!dbName) return
      setLoadingSchema(true)
      setSchemaError(null)
      try {
        const list = await window.omni.db.listTables(connection.id, dbName)
        setTables(list)
      } catch (err) {
        setSchemaError(err instanceof Error ? err.message : String(err))
      } finally {
        setLoadingSchema(false)
      }
    },
    [connection.id]
  )

  const loadHistory = useCallback(async () => {
    try {
      const list = await window.omni.store.listHistory(connection.id, 100)
      setHistory(list)
    } catch {
      // ignore
    }
  }, [connection.id])

  useEffect(() => {
    void loadDatabases()
    void loadHistory()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection.id])

  useEffect(() => {
    if (selectedDb) {
      void loadTables(selectedDb)
    }
  }, [loadTables, selectedDb])

  const handleSelectTable = async (tbl: DbTableSummary, quickSelect = false) => {
    setSelectedTable(tbl.name)
    try {
      const detail = await window.omni.db.describeTable(connection.id, selectedDb, tbl.name)
      setTableDetail(detail)
      if (!quickSelect) {
        setActiveBottomTab('structure')
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error')
    }

    if (quickSelect) {
      const q =
        dbType === 'mysql' || dbType === 'doris'
          ? `SELECT * FROM \`${selectedDb}\`.\`${tbl.name}\` LIMIT 100;`
          : dbType === 'oracle'
            ? `SELECT * FROM "${selectedDb}"."${tbl.name}" FETCH FIRST 100 ROWS ONLY`
            : `SELECT * FROM "${tbl.name}" LIMIT 100;`
      setSqlText(q)
      updateTabMeta(tab.id, { sqlDraft: q })
      void runQuery(q)
    }
  }

  const runQuery = async (
    targetSql?: string,
    opts?: { confirmedWrite?: boolean; overrideDangerous?: boolean }
  ) => {
    const toRun = (targetSql ?? sqlText).trim()
    if (!toRun) return
    setExecuting(true)
    setQueryError(null)
    setActiveBottomTab('results')

    try {
      const res = await window.omni.db.executeQuery({
        connectionId: connection.id,
        sql: toRun,
        database: selectedDb || undefined,
        limit: rowLimit,
        confirmedWrite: opts?.confirmedWrite,
        overrideDangerous: opts?.overrideDangerous
      })

      if (res.blocked && !res.needsConfirmation) {
        // Hard blocked on PROD (UPDATE/DELETE without WHERE)
        openConfirm({
          kind: 'query',
          title: 'Query Hard-Blocked by Production Guard',
          reason: res.analysis.reason,
          sqlPreview: toRun,
          hardBlocked: true,
          onConfirm: async () => {}
        })
        setQueryResult(res)
        void loadHistory()
        return
      }

      if (res.needsConfirmation) {
        openConfirm({
          kind: 'query',
          title:
            res.analysis.riskLevel === 'dangerous_no_where'
              ? 'Dangerous Query Missing WHERE Clause'
              : `Confirm Write Operation (${environment.name})`,
          reason: `${res.analysis.reason} [Parser: ${res.analysis.parserSource}]`,
          sqlPreview: toRun,
          hardBlocked: false,
          onConfirm: async () => {
            closeConfirm()
            await runQuery(toRun, {
              confirmedWrite: true,
              overrideDangerous: res.analysis.riskLevel === 'dangerous_no_where'
            })
          }
        })
        return
      }

      setQueryResult(res)
      setLastExecutedSql(toRun)
      const stmtResults = res.results ?? []
      if (stmtResults.length <= 1) {
        setActiveResultTab(0)
      } else {
        const firstErrIdx = stmtResults.findIndex((r) => r.status === 'error')
        if (firstErrIdx >= 0) {
          setActiveResultTab(firstErrIdx)
        } else {
          const firstWithRows = stmtResults.findIndex((r) => r.status === 'success' && r.columns.length > 0)
          setActiveResultTab(firstWithRows >= 0 ? firstWithRows : 0)
        }
      }
      void loadHistory()
    } catch (err) {
      setQueryError(err instanceof Error ? err.message : String(err))
      void loadHistory()
    } finally {
      setExecuting(false)
    }
  }

  const allStatements = useMemo(() => splitSqlStatements(sqlText, dbType), [sqlText, dbType])
  const selectedStatements = useMemo(
    () =>
      selectionInfo.selectedText.trim()
        ? splitSqlStatements(selectionInfo.selectedText, dbType)
        : [],
    [selectionInfo.selectedText, dbType]
  )
  const hasExecutableSelection = selectedStatements.length > 0

  const handleExecuteAction = (
    mode: SqlExecuteMode,
    explicitSql?: string,
    cursorOffset?: number
  ) => {
    if (executing) return
    if (mode === 'selected') {
      const liveSel = explicitSql ?? editorRef.current?.getSelectionInfo().selectedText ?? selectionInfo.selectedText
      if (splitSqlStatements(liveSel, dbType).length === 0) {
        notify('Please highlight executable SQL in the editor first', 'warning')
        return
      }
      void runQuery(liveSel)
      return
    }
    if (mode === 'current') {
      const docSql = explicitSql ?? sqlText
      const offset =
        cursorOffset ?? editorRef.current?.getSelectionInfo().cursorOffset ?? selectionInfo.cursorOffset
      const currentStmt = findStatementAtCursor(docSql, offset, dbType)
      if (!currentStmt) {
        notify('No executable SQL statement found at cursor', 'warning')
        return
      }
      void runQuery(currentStmt.sql)
      return
    }
    const docSql = explicitSql ?? sqlText
    if (splitSqlStatements(docSql, dbType).length === 0) {
      notify('No executable SQL statements to run', 'warning')
      return
    }
    void runQuery(docSql)
  }

  const handleFormatSql = () => {
    if (!sqlText.trim()) return
    try {
      const lang =
        dbType === 'postgres' ? 'postgresql' : dbType === 'oracle' ? 'plsql' : 'mysql'
      const formatted = formatSql(sqlText, { language: lang })
      setSqlText(formatted)
      updateTabMeta(tab.id, { sqlDraft: formatted })
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to format SQL', 'warning')
    }
  }

  const handleSaveCurrentSql = async () => {
    if (!sqlText.trim()) return
    const title = window.prompt('Save SQL snippet title:', selectedTable ? `Query ${selectedTable}` : 'My Query')
    if (!title?.trim()) return
    await saveQuery({
      connectionId: connection.id,
      envId: environment.id,
      title: title.trim(),
      sqlText
    })
  }

  const handleExport = async (format: DbExportFormat, targetSql?: string) => {
    const sqlToExport = (targetSql || lastExecutedSql || sqlText).trim()
    if (!sqlToExport) return
    try {
      const res = await window.omni.db.exportResult({
        connectionId: connection.id,
        sql: sqlToExport,
        database: selectedDb || undefined,
        format,
        tableName: selectedTable || 'query_result'
      })
      if (!res.canceled) {
        notify(`Exported ${format.toUpperCase()} to ${res.filePath}`, 'success')
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  const handleCellUpdate = async (
    row: Record<string, unknown>,
    column: string,
    newValue: string
  ): Promise<boolean> => {
    if (!tableDetail || !selectedTable || !selectedDb) return false
    const pkValues: Record<string, unknown> = {}
    for (const pk of tableDetail.primaryKeys) {
      pkValues[pk] = row[pk]
    }
    const performUpdate = async (confirmedWrite: boolean): Promise<boolean> => {
      const res = await window.omni.db.updateRow({
        connectionId: connection.id,
        database: selectedDb,
        table: selectedTable,
        primaryKeyValues: pkValues,
        changes: { [column]: newValue === '' ? null : newValue },
        confirmedWrite
      })
      if (res.needsConfirmation) {
        openConfirm({
          kind: 'row_update',
          title: `Confirm Row Edit (${environment.name})`,
          reason: res.reason || 'Editing a row in a protected environment requires confirmation.',
          sqlPreview: `UPDATE ${selectedDb}.${selectedTable} SET ${column} = '${newValue}' WHERE ${Object.entries(pkValues)
            .map(([k, v]) => `${k} = ${JSON.stringify(v)}`)
            .join(' AND ')}`,
          onConfirm: async () => {
            closeConfirm()
            await performUpdate(true)
          }
        })
        return false
      }
      notify(`Updated ${res.affectedRows ?? 1} row(s)`, 'success')
      // Refresh grid
      const refreshSql =
        (activeStatementResult?.status === 'success' ? activeStatementResult.sql : null) ||
        lastExecutedSql
      if (refreshSql) void runQuery(refreshSql)
      return true
    }

    try {
      return await performUpdate(false)
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error')
      return false
    }
  }

  // CodeMirror autocomplete schema object
  const autocompleteSchema = useMemo(() => {
    const map: Record<string, string[]> = {}
    for (const t of tables) {
      map[t.name] =
        tableDetail && tableDetail.table === t.name
          ? tableDetail.columns.map((c) => c.name)
          : []
    }
    return map
  }, [tables, tableDetail])

  const filteredTables = useMemo(() => {
    const q = tableFilter.trim().toLowerCase()
    if (!q) return tables
    return tables.filter((t) => t.name.toLowerCase().includes(q))
  }, [tables, tableFilter])

  const connSavedQueries = useMemo(
    () =>
      savedQueries.filter(
        (q) => !q.connectionId || q.connectionId === connection.id || q.envId === environment.id
      ),
    [savedQueries, connection.id, environment.id]
  )

  const statementResults = useMemo<DbStatementResult[]>(() => {
    if (!queryResult) return []
    if (queryResult.results && queryResult.results.length > 0) {
      return queryResult.results
    }
    if (queryResult.columns.length > 0 || queryResult.rows.length > 0) {
      return [
        {
          index: 0,
          sql: lastExecutedSql,
          statementType: queryResult.analysis.statementType,
          status: 'success',
          columns: queryResult.columns,
          rows: queryResult.rows,
          rowCount: queryResult.rowCount,
          affectedRows: queryResult.affectedRows,
          durationMs: queryResult.durationMs,
          truncated: queryResult.truncated
        }
      ]
    }
    return []
  }, [queryResult, lastExecutedSql])

  const activeStatementResult: DbStatementResult | null = useMemo(() => {
    if (statementResults.length === 0) return null
    if (activeResultTab === 'summary') return null
    return statementResults[activeResultTab] ?? statementResults[0] ?? null
  }, [statementResults, activeResultTab])

  const batchSummaryStats = useMemo(() => {
    let ok = 0
    let err = 0
    let skipped = 0
    for (const r of statementResults) {
      if (r.status === 'success') ok++
      else if (r.status === 'error') err++
      else skipped++
    }
    return { ok, err, skipped, total: statementResults.length }
  }, [statementResults])

  const canEditRows = Boolean(
    tableDetail?.editable &&
      selectedTable &&
      activeStatementResult?.status === 'success' &&
      activeStatementResult.columns.length > 0 &&
      activeStatementResult.columns.every((c) =>
        tableDetail.columns.some((tc) => tc.name === c.name)
      ) &&
      tableDetail.primaryKeys.every((pk) =>
        activeStatementResult.columns.some((c) => c.name === pk)
      )
  )

  return (
    <div className="flex h-full w-full overflow-hidden bg-surface-0">
      {/* Left Schema Sidebar */}
      <div className="w-[244px] shrink-0 border-r border-slate-800 bg-surface-1/60 flex flex-col">
        <div className="p-2 border-b border-slate-800 space-y-1.5">
          <div className="flex items-center gap-1">
            <Database className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <select
              value={selectedDb}
              onChange={(e) => {
                setSelectedDb(e.target.value)
                updateTabMeta(tab.id, { selectedDatabase: e.target.value })
              }}
              className="flex-1 min-w-0 bg-surface-0 border border-slate-800 rounded px-2 py-1 text-xs font-mono text-slate-200 focus:outline-none focus:border-sky-500"
            >
              {databases.length === 0 && <option value="">(No database)</option>}
              {databases.map((db) => (
                <option key={db} value={db}>
                  {db}
                </option>
              ))}
            </select>
            <button
              title="Refresh databases & tables"
              onClick={() => {
                void loadDatabases()
                if (selectedDb) void loadTables(selectedDb)
              }}
              className="p-1.5 rounded hover:bg-surface-2 text-slate-400 hover:text-slate-100"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingSchema ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="relative">
            <Search className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2" />
            <input
              value={tableFilter}
              onChange={(e) => setTableFilter(e.target.value)}
              placeholder={`Filter ${tables.length} tables...`}
              className="w-full bg-surface-0 border border-slate-800 rounded pl-6 pr-2 py-1 text-[11.5px] text-slate-200 placeholder-slate-500 focus:outline-none focus:border-sky-500"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
          {schemaError ? (
            <div className="p-2.5 rounded bg-red-500/10 border border-red-500/30 text-[11px] text-red-300 space-y-2">
              <div className="font-semibold">Connection Failed</div>
              <div className="font-mono break-all text-red-200/80">{schemaError}</div>
              <button
                onClick={() => void loadDatabases()}
                className="px-2 py-1 rounded bg-red-500/20 hover:bg-red-500/30 text-red-200"
              >
                Retry
              </button>
            </div>
          ) : filteredTables.length === 0 ? (
            <div className="p-3 text-center text-[11px] text-slate-500">
              {loadingSchema ? 'Loading tables...' : 'No tables found'}
            </div>
          ) : (
            filteredTables.map((t) => (
              <div
                key={t.name}
                onClick={() => void handleSelectTable(t, false)}
                onDoubleClick={() => void handleSelectTable(t, true)}
                className={`group flex items-center gap-1.5 px-2 py-1.5 rounded cursor-pointer text-[13px] ${
                  selectedTable === t.name
                    ? 'bg-sky-500/15 text-sky-200'
                    : 'text-slate-300 hover:bg-surface-2'
                }`}
                title="Click: inspect structure | Double-click: SELECT * LIMIT 100"
              >
                <Table2
                  className={`w-3.5 h-3.5 shrink-0 ${
                    t.type === 'VIEW' ? 'text-purple-400' : 'text-slate-500'
                  }`}
                />
                <span className="truncate font-mono text-[12.5px] flex-1">{t.name}</span>
                <button
                  title="Quick SELECT * LIMIT 100"
                  onClick={(e) => {
                    e.stopPropagation()
                    void handleSelectTable(t, true)
                  }}
                  className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-surface-3 text-emerald-400"
                >
                  <Play className="w-3 h-3" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Right Main SQL Editor + Results Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* SQL Toolbar */}
        <div className="h-9 px-2.5 bg-surface-1 border-b border-slate-800 flex items-center gap-1.5 shrink-0">
          {hasExecutableSelection ? (
            <>
              <button
                disabled={executing}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleExecuteAction('selected')}
                title="Execute highlighted SQL (⌘↵)"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium disabled:opacity-50"
              >
                <TextSelect className="w-3.5 h-3.5" />
                <span>
                  {executing
                    ? 'Running...'
                    : selectedStatements.length > 1
                      ? `Run Selected (${selectedStatements.length}) ⌘↵`
                      : 'Run Selected (⌘↵)'}
                </span>
              </button>
              <button
                disabled={executing || allStatements.length === 0}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleExecuteAction('all')}
                title="Execute all SQL statements in editor (⇧⌘↵)"
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-surface-2 hover:bg-surface-3 text-slate-200 text-xs disabled:opacity-40"
              >
                <Play className="w-3 h-3 fill-current" />
                <span>
                  {allStatements.length > 1 ? `Run All (${allStatements.length})` : 'Run All'}
                </span>
              </button>
            </>
          ) : (
            <>
              <button
                disabled={executing || allStatements.length === 0}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleExecuteAction('all')}
                title={
                  allStatements.length > 1
                    ? `Execute all ${allStatements.length} SQL statements sequentially (⌘↵)`
                    : 'Execute SQL (⌘↵)'
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium disabled:opacity-50"
              >
                <Play className="w-3 h-3 fill-current" />
                <span>
                  {executing
                    ? 'Running...'
                    : allStatements.length > 1
                      ? `Run All (${allStatements.length}) ⌘↵`
                      : 'Run (⌘↵)'}
                </span>
              </button>
              <button
                disabled
                onMouseDown={(e) => e.preventDefault()}
                title="Highlight SQL in the editor to enable Run Selected"
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-surface-2 text-slate-500 text-xs opacity-50 cursor-not-allowed"
              >
                <TextSelect className="w-3.5 h-3.5" />
                <span>Run Selected</span>
              </button>
              {allStatements.length > 1 && (
                <button
                  disabled={executing}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleExecuteAction('current')}
                  title="Execute only the SQL statement under the cursor (⌥⌘↵)"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-surface-2 hover:bg-surface-3 text-slate-300 text-xs disabled:opacity-40"
                >
                  <Play className="w-3 h-3" />
                  <span>Current (⌥⌘↵)</span>
                </button>
              )}
            </>
          )}

          <button
            title="Format SQL"
            onClick={handleFormatSql}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-surface-2 hover:bg-surface-3 text-slate-300 text-xs"
          >
            <Wand2 className="w-3.5 h-3.5" />
            <span>Format</span>
          </button>

          <button
            title="Save SQL Snippet"
            onClick={() => void handleSaveCurrentSql()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-surface-2 hover:bg-surface-3 text-slate-300 text-xs"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
            <span>Save</span>
          </button>

          <div className="flex items-center gap-1 text-[11px] text-slate-400 ml-1">
            <span>Limit:</span>
            <select
              value={rowLimit}
              onChange={(e) => setRowLimit(Number(e.target.value))}
              className="bg-surface-0 border border-slate-800 rounded px-1.5 py-0.5 text-xs font-mono text-slate-200"
            >
              <option value={200}>200</option>
              <option value={1000}>1,000</option>
              <option value={5000}>5,000</option>
            </select>
          </div>

          <div className="ml-auto flex items-center gap-2">
            {environment.isProd ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-500/15 border border-red-500/30 text-[11px] font-semibold text-red-400">
                <ShieldAlert className="w-3 h-3" />
                PROD GUARD ON
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface-2 text-[11px] text-slate-400">
                <ShieldCheck className="w-3 h-3 text-emerald-400" />
                {environment.name}
              </span>
            )}
          </div>
        </div>

        {/* CodeMirror SQL Editor (Top 42%) */}
        <div className="h-[40%] min-h-[150px] border-b border-slate-800 shrink-0">
          <SqlEditor
            ref={editorRef}
            value={sqlText}
            dialect={dbType}
            schema={autocompleteSchema}
            onChange={(val) => {
              setSqlText(val)
              updateTabMeta(tab.id, { sqlDraft: val })
            }}
            onSelectionChange={setSelectionInfo}
            onExecute={(sql, mode, offset) => handleExecuteAction(mode, sql, offset)}
          />
        </div>

        {/* Bottom Panel Tabs */}
        <div className="h-8 px-2 bg-surface-1 border-b border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-1">
            {(
              [
                [
                  'results',
                  statementResults.length > 1
                    ? `Results (${statementResults.length})`
                    : 'Results'
                ],
                ['structure', selectedTable ? `Structure: ${selectedTable}` : 'Structure'],
                ['history', `History (${history.length})`],
                ['saved', `Saved (${connSavedQueries.length})`]
              ] as Array<[BottomTab, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setActiveBottomTab(key)}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  activeBottomTab === key
                    ? 'bg-surface-3 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-surface-2'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Result stats & Export buttons */}
          {activeBottomTab === 'results' && queryResult && (
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              {activeResultTab === 'summary' && statementResults.length > 1 ? (
                <span className="font-mono">
                  {batchSummaryStats.ok}/{batchSummaryStats.total} succeeded
                  {batchSummaryStats.err > 0 ? ` · ${batchSummaryStats.err} failed` : ''} ·{' '}
                  {queryResult.durationMs}ms
                </span>
              ) : activeStatementResult ? (
                <>
                  <span className="font-mono">
                    {activeStatementResult.status === 'success'
                      ? `${activeStatementResult.rowCount} rows${activeStatementResult.truncated ? ' (capped)' : ''} · ${activeStatementResult.durationMs}ms`
                      : activeStatementResult.status === 'error'
                        ? `Failed · ${activeStatementResult.durationMs}ms`
                        : 'Skipped'}
                  </span>
                  {activeStatementResult.status === 'success' &&
                    activeStatementResult.columns.length > 0 && (
                      <div className="flex items-center gap-1 border-l border-slate-800 pl-2">
                        {(['csv', 'json', 'sql'] as DbExportFormat[]).map((fmt) => (
                          <button
                            key={fmt}
                            onClick={() => void handleExport(fmt, activeStatementResult.sql)}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-surface-2 hover:bg-surface-3 text-slate-300 uppercase font-mono text-[10px]"
                          >
                            <Download className="w-2.5 h-2.5" />
                            {fmt}
                          </button>
                        ))}
                      </div>
                    )}
                </>
              ) : null}
            </div>
          )}
        </div>

        {/* Bottom Panel Content */}
        <div className="flex-1 min-h-0 overflow-hidden bg-surface-0">
          {activeBottomTab === 'results' && (
            <div className="h-full flex flex-col overflow-hidden">
              {/* Multi-Statement Result Sub-Tab Strip */}
              {!queryError && statementResults.length > 1 && (
                <div className="h-8 px-2 bg-surface-1/70 border-b border-slate-800 flex items-center gap-1 overflow-x-auto shrink-0">
                  <button
                    onClick={() => setActiveResultTab('summary')}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium shrink-0 transition-colors ${
                      activeResultTab === 'summary'
                        ? 'bg-sky-500/20 text-sky-200 border border-sky-500/40'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-surface-2'
                    }`}
                  >
                    <ListChecks className="w-3 h-3" />
                    <span>
                      Summary ({batchSummaryStats.ok}/{batchSummaryStats.total})
                    </span>
                  </button>

                  {statementResults.map((stmtRes) => {
                    const isActive = activeResultTab === stmtRes.index
                    return (
                      <button
                        key={stmtRes.index}
                        onClick={() => setActiveResultTab(stmtRes.index)}
                        title={stmtRes.sql}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono shrink-0 transition-colors ${
                          isActive
                            ? 'bg-surface-3 text-slate-100 border border-slate-700'
                            : 'text-slate-400 hover:text-slate-200 hover:bg-surface-2'
                        }`}
                      >
                        {stmtRes.status === 'success' ? (
                          <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                        ) : stmtRes.status === 'error' ? (
                          <XCircle className="w-3 h-3 text-red-400 shrink-0" />
                        ) : (
                          <MinusCircle className="w-3 h-3 text-slate-500 shrink-0" />
                        )}
                        <span>Result {stmtRes.index + 1}</span>
                        <span className="text-[10px] opacity-70">
                          {stmtRes.status === 'success'
                            ? `(${stmtRes.rowCount})`
                            : stmtRes.status === 'error'
                              ? '(err)'
                              : '(skip)'}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}

              {/* Active Result Body */}
              <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
                {queryError ? (
                  <div className="p-4 overflow-y-auto">
                    <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300 font-mono whitespace-pre-wrap">
                      {queryError}
                    </div>
                  </div>
                ) : activeResultTab === 'summary' && statementResults.length > 1 ? (
                  <div className="flex-1 overflow-auto p-3">
                    <div className="rounded-lg border border-slate-800 overflow-hidden">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="bg-surface-2 text-slate-400 font-mono text-[11px]">
                          <tr>
                            <th className="px-3 py-1.5 w-10">#</th>
                            <th className="px-3 py-1.5 w-24">Status</th>
                            <th className="px-3 py-1.5 w-24">Type</th>
                            <th className="px-3 py-1.5">SQL</th>
                            <th className="px-3 py-1.5 w-24 text-right">Rows</th>
                            <th className="px-3 py-1.5 w-20 text-right">Time</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/60 font-mono text-[11.5px]">
                          {statementResults.map((r) => (
                            <tr
                              key={r.index}
                              onClick={() => setActiveResultTab(r.index)}
                              className="hover:bg-surface-1 cursor-pointer"
                            >
                              <td className="px-3 py-1.5 text-slate-500">{r.index + 1}</td>
                              <td className="px-3 py-1.5">
                                {r.status === 'success' ? (
                                  <span className="inline-flex items-center gap-1 text-emerald-400">
                                    <CheckCircle2 className="w-3 h-3" /> OK
                                  </span>
                                ) : r.status === 'error' ? (
                                  <span className="inline-flex items-center gap-1 text-red-400">
                                    <XCircle className="w-3 h-3" /> ERROR
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-slate-500">
                                    <MinusCircle className="w-3 h-3" /> SKIP
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-1.5 text-sky-400">{r.statementType}</td>
                              <td className="px-3 py-1.5 max-w-[420px]">
                                <div className="truncate text-slate-200" title={r.sql}>
                                  {r.sql.replace(/\s+/g, ' ')}
                                </div>
                                {r.error && (
                                  <div className="text-[11px] text-red-400 truncate mt-0.5">
                                    {r.error}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-1.5 text-right text-slate-300">
                                {r.status === 'success'
                                  ? r.affectedRows != null && r.columns.length <= 3
                                    ? `${r.affectedRows} aff`
                                    : r.rowCount
                                  : '-'}
                              </td>
                              <td className="px-3 py-1.5 text-right text-slate-400">
                                {r.status === 'skipped' ? '-' : `${r.durationMs}ms`}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : activeStatementResult ? (
                  <>
                    {statementResults.length > 1 && (
                      <div className="h-7 px-3 bg-surface-1/40 border-b border-slate-800/80 flex items-center gap-2 text-[11px] shrink-0">
                        <span className="font-mono text-sky-400 shrink-0">
                          #{activeStatementResult.index + 1} {activeStatementResult.statementType}
                        </span>
                        <span
                          className="font-mono text-slate-400 truncate flex-1"
                          title={activeStatementResult.sql}
                        >
                          {activeStatementResult.sql.replace(/\s+/g, ' ')}
                        </span>
                        <button
                          onClick={() => void navigator.clipboard.writeText(activeStatementResult.sql)}
                          title="Copy statement SQL"
                          className="p-1 rounded hover:bg-surface-3 text-slate-400 hover:text-slate-100 shrink-0"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                      </div>
                    )}

                    {activeStatementResult.status === 'error' ? (
                      <div className="p-4 space-y-3 overflow-y-auto">
                        <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300 font-mono whitespace-pre-wrap">
                          {activeStatementResult.error || 'Statement execution failed'}
                        </div>
                        {statementResults.length > 1 && (
                          <pre className="p-3 rounded-lg bg-surface-1 border border-slate-800 text-[11.5px] font-mono text-slate-300 whitespace-pre-wrap overflow-x-auto">
                            {activeStatementResult.sql}
                          </pre>
                        )}
                      </div>
                    ) : activeStatementResult.status === 'skipped' ? (
                      <div className="p-4 space-y-3 overflow-y-auto">
                        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 flex items-center justify-between gap-3">
                          <span>
                            Skipped because an earlier statement in the batch failed.
                          </span>
                          <button
                            onClick={() => void runQuery(activeStatementResult.sql)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-surface-2 hover:bg-surface-3 text-slate-200 text-xs shrink-0"
                          >
                            <Play className="w-3 h-3 fill-current" />
                            <span>Run This Statement</span>
                          </button>
                        </div>
                        <pre className="p-3 rounded-lg bg-surface-1 border border-slate-800 text-[11.5px] font-mono text-slate-300 whitespace-pre-wrap overflow-x-auto">
                          {activeStatementResult.sql}
                        </pre>
                      </div>
                    ) : (
                      <div className="flex-1 min-h-0 overflow-hidden">
                        <ResultGrid
                          key={`${activeStatementResult.index}-${activeStatementResult.sql.length}`}
                          columns={activeStatementResult.columns}
                          rows={activeStatementResult.rows}
                          editable={canEditRows}
                          primaryKeys={tableDetail?.primaryKeys ?? []}
                          onCellUpdate={canEditRows ? handleCellUpdate : undefined}
                        />
                      </div>
                    )}
                  </>
                ) : (
                  <ResultGrid
                    columns={[]}
                    rows={[]}
                    editable={false}
                    primaryKeys={[]}
                  />
                )}
              </div>
            </div>
          )}

          {activeBottomTab === 'structure' && (
            <div className="h-full overflow-y-auto p-3 space-y-4">
              {!tableDetail ? (
                <div className="text-xs text-slate-500 text-center py-10">
                  Click a table in the left schema tree to view columns, indexes, and DDL.
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-mono font-semibold text-slate-100">
                        {tableDetail.database}.{tableDetail.table}
                      </span>
                      {tableDetail.dorisModel && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-mono">
                          DORIS {tableDetail.dorisModel}
                        </span>
                      )}
                    </div>
                    {!tableDetail.editable && tableDetail.editDisabledReason && (
                      <span className="text-[11px] text-amber-400">
                        {tableDetail.editDisabledReason}
                      </span>
                    )}
                  </div>

                  {/* Columns Table */}
                  <div className="rounded-lg border border-slate-800 overflow-hidden">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-surface-2 text-slate-400 font-mono text-[11px]">
                        <tr>
                          <th className="px-3 py-1.5">Column</th>
                          <th className="px-3 py-1.5">Type</th>
                          <th className="px-3 py-1.5">Nullable</th>
                          <th className="px-3 py-1.5">Default</th>
                          <th className="px-3 py-1.5">Comment</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60 font-mono text-[11.5px]">
                        {tableDetail.columns.map((c) => (
                          <tr key={c.name} className="hover:bg-surface-1">
                            <td className="px-3 py-1.5 text-slate-100 flex items-center gap-1.5">
                              {c.isPrimaryKey && <Key className="w-3 h-3 text-amber-400" />}
                              <span>{c.name}</span>
                            </td>
                            <td className="px-3 py-1.5 text-sky-300">{c.dataType}</td>
                            <td className="px-3 py-1.5 text-slate-400">
                              {c.nullable ? 'YES' : 'NO'}
                            </td>
                            <td className="px-3 py-1.5 text-slate-400">
                              {c.defaultValue ?? 'NULL'}
                            </td>
                            <td className="px-3 py-1.5 text-slate-500 font-sans">
                              {c.comment || ''}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Indexes */}
                  {tableDetail.indexes.length > 0 && (
                    <div>
                      <div className="text-xs font-semibold text-slate-300 mb-1.5">Indexes</div>
                      <div className="rounded-lg border border-slate-800 overflow-hidden">
                        <table className="w-full text-left border-collapse text-xs font-mono">
                          <thead className="bg-surface-2 text-slate-400 text-[11px]">
                            <tr>
                              <th className="px-3 py-1.5">Index Name</th>
                              <th className="px-3 py-1.5">Columns</th>
                              <th className="px-3 py-1.5">Unique</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/60 text-[11.5px]">
                            {tableDetail.indexes.map((idx) => (
                              <tr key={idx.name}>
                                <td className="px-3 py-1.5 text-slate-200">{idx.name}</td>
                                <td className="px-3 py-1.5 text-sky-300">
                                  {idx.columns.join(', ')}
                                </td>
                                <td className="px-3 py-1.5 text-slate-400">
                                  {idx.primary ? 'PRIMARY' : idx.unique ? 'UNIQUE' : 'NON-UNIQUE'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* DDL */}
                  {tableDetail.ddl && (
                    <div>
                      <div className="text-xs font-semibold text-slate-300 mb-1.5">DDL</div>
                      <pre className="p-3 rounded-lg bg-surface-1 border border-slate-800 text-[11.5px] font-mono text-slate-300 overflow-x-auto">
                        {tableDetail.ddl}
                      </pre>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {activeBottomTab === 'history' && (
            <div className="h-full overflow-y-auto divide-y divide-slate-800/60">
              {history.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  No SQL execution history yet
                </div>
              ) : (
                history.map((h) => (
                  <div
                    key={h.id}
                    onClick={() => {
                      setSqlText(h.sqlText)
                      updateTabMeta(tab.id, { sqlDraft: h.sqlText })
                    }}
                    className="px-3 py-2 hover:bg-surface-1 cursor-pointer flex items-start gap-2.5"
                  >
                    <History className="w-3.5 h-3.5 text-slate-500 mt-0.5 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="font-mono text-xs text-slate-200 truncate">{h.sqlText}</div>
                      <div className="flex items-center gap-3 text-[10.5px] text-slate-500 mt-0.5">
                        <span
                          className={
                            h.status === 'success'
                              ? 'text-emerald-400'
                              : h.status === 'blocked'
                                ? 'text-amber-400'
                                : 'text-red-400'
                          }
                        >
                          {h.status.toUpperCase()}
                        </span>
                        <span>{h.rowCount} rows</span>
                        <span>{h.durationMs}ms</span>
                        <span className="inline-flex items-center gap-0.5">
                          <Clock className="w-2.5 h-2.5" />
                          {new Date(h.executedAt).toLocaleTimeString()}
                        </span>
                      </div>
                      {h.errorMsg && (
                        <div className="text-[11px] text-red-400 truncate mt-0.5">{h.errorMsg}</div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {activeBottomTab === 'saved' && (
            <div className="h-full overflow-y-auto divide-y divide-slate-800/60">
              {connSavedQueries.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  No saved SQL snippets yet. Click &ldquo;Save&rdquo; in the toolbar to bookmark frequent queries.
                </div>
              ) : (
                connSavedQueries.map((q) => (
                  <div
                    key={q.id}
                    onClick={() => {
                      setSqlText(q.sqlText)
                      updateTabMeta(tab.id, { sqlDraft: q.sqlText })
                    }}
                    className="group px-3 py-2 hover:bg-surface-1 cursor-pointer flex items-start gap-2.5"
                  >
                    <Bookmark className="w-3.5 h-3.5 text-sky-400 mt-0.5 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-medium text-slate-200">{q.title}</div>
                      <div className="font-mono text-[11px] text-slate-500 truncate mt-0.5">
                        {q.sqlText}
                      </div>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        void deleteQuery(q.id)
                      }}
                      className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-red-500/20 text-slate-500 hover:text-red-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {/* Safety Guard Confirmation / Hard-Block Modal */}
      {pendingConfirm && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={closeConfirm}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[520px] bg-surface-1 border border-red-500/50 rounded-xl shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 bg-red-500/15 border-b border-red-500/30 flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-red-400 shrink-0" />
              <h3 className="text-sm font-semibold text-red-200">{pendingConfirm.title}</h3>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-xs text-slate-300 leading-relaxed">{pendingConfirm.reason}</p>
              <pre className="p-3 rounded-lg bg-surface-0 border border-slate-800 text-xs font-mono text-amber-200 max-h-44 overflow-auto whitespace-pre-wrap">
                {pendingConfirm.sqlPreview}
              </pre>
            </div>
            <div className="px-4 py-3 border-t border-slate-800 bg-surface-0/60 flex justify-end gap-2">
              <button
                onClick={closeConfirm}
                className="px-3.5 py-1.5 rounded-md text-xs text-slate-300 hover:bg-surface-3"
              >
                {pendingConfirm.hardBlocked ? 'Close' : 'Cancel'}
              </button>
              {!pendingConfirm.hardBlocked && (
                <button
                  onClick={() => void pendingConfirm.onConfirm()}
                  className="px-3.5 py-1.5 rounded-md text-xs font-semibold bg-red-600 hover:bg-red-500 text-white"
                >
                  Confirm & Execute
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
