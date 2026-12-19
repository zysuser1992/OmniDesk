import type {
  DbConnectionConfig,
  DbExportRequest,
  DbQueryRequest,
  DbQueryResult,
  DbRowUpdateRequest,
  DbStatementResult,
  KafkaConsumeRequest,
  KafkaProduceRequest,
  NativeDbType
} from '@shared/types'
import type {
  WorkerConnectionContext,
  WorkerRequestMessage,
  WorkerResponseMessage
} from '@shared/worker-protocol'
import { AdapterRegistry } from './adapters/registry'
import { formatExportRows } from './adapters/export-formatter'
import { analyzeSqlSafety } from './security/sql-guard'

const registry = new AdapterRegistry()

function resolveReadOnly(ctx: WorkerConnectionContext): boolean {
  const cfg = ctx.connection.config as DbConnectionConfig
  if (cfg.readOnlyOverride === true) return true
  if (cfg.readOnlyOverride === false) return false
  return ctx.environment.defaultReadOnly || ctx.environment.isProd
}

async function handleRequest(msg: WorkerRequestMessage): Promise<unknown> {
  const payload = msg.payload as Record<string, unknown>
  const ctx = payload?.ctx as WorkerConnectionContext | undefined

  switch (msg.method) {
    case 'worker.disposeConnection': {
      await registry.disposeConnection(String(payload.connectionId))
      return { ok: true }
    }

    // ---- Native DB ----
    case 'db.testConnection': {
      return registry.getDbAdapter(ctx!.connection.type).testConnection(ctx!)
    }
    case 'db.listDatabases': {
      return registry.getDbAdapter(ctx!.connection.type).listDatabases(ctx!)
    }
    case 'db.listTables': {
      return registry
        .getDbAdapter(ctx!.connection.type)
        .listTables(ctx!, String(payload.database))
    }
    case 'db.describeTable': {
      return registry
        .getDbAdapter(ctx!.connection.type)
        .describeTable(ctx!, String(payload.database), String(payload.table))
    }
    case 'db.analyzeSql': {
      return analyzeSqlSafety(String(payload.sql), {
        dbType: ctx!.connection.type as NativeDbType,
        isProd: ctx!.environment.isProd,
        readOnly: resolveReadOnly(ctx!)
      })
    }
    case 'db.executeQuery': {
      const req = payload.request as DbQueryRequest
      const analysis = analyzeSqlSafety(req.sql, {
        dbType: ctx!.connection.type as NativeDbType,
        isProd: ctx!.environment.isProd,
        readOnly: resolveReadOnly(ctx!)
      })

      // Hard block UPDATE/DELETE without WHERE on production
      if (analysis.hardBlocked && ctx!.environment.isProd) {
        const blockedRes: DbQueryResult = {
          columns: [],
          rows: [],
          rowCount: 0,
          durationMs: 0,
          truncated: false,
          analysis,
          blocked: true
        }
        return blockedRes
      }

      if (analysis.hardBlocked && !req.overrideDangerous) {
        const blockedRes: DbQueryResult = {
          columns: [],
          rows: [],
          rowCount: 0,
          durationMs: 0,
          truncated: false,
          analysis,
          needsConfirmation: true,
          blocked: true
        }
        return blockedRes
      }

      if (analysis.requiresConfirmation && !req.confirmedWrite) {
        const confirmRes: DbQueryResult = {
          columns: [],
          rows: [],
          rowCount: 0,
          durationMs: 0,
          truncated: false,
          analysis,
          needsConfirmation: true
        }
        return confirmRes
      }

      const start = Date.now()
      const limit = Math.min(Math.max(req.limit ?? 1000, 1), 10_000)
      const statements = analysis.statements.map((s) => s.sql)

      if (statements.length === 0) {
        const emptyResult: DbQueryResult = {
          columns: [],
          rows: [],
          rowCount: 0,
          durationMs: 0,
          truncated: false,
          analysis,
          results: []
        }
        return emptyResult
      }

      const rawBatch = await registry
        .getDbAdapter(ctx!.connection.type)
        .executeBatch(ctx!, statements, { database: req.database, limit })

      const statementResults: DbStatementResult[] = rawBatch.map((r) => ({
        index: r.index,
        sql: r.sql,
        statementType: analysis.statements[r.index]?.type ?? 'UNKNOWN',
        status: r.status,
        columns: r.columns,
        rows: r.rows,
        rowCount: r.rows.length,
        affectedRows: r.affectedRows,
        durationMs: r.durationMs,
        truncated: r.truncated,
        error: r.error
      }))

      const primary =
        [...statementResults].reverse().find((r) => r.status === 'success') ?? statementResults[0]
      const totalRows = statementResults.reduce(
        (acc, r) => acc + (r.status === 'success' ? r.rowCount : 0),
        0
      )

      const result: DbQueryResult = {
        columns: primary?.columns ?? [],
        rows: primary?.rows ?? [],
        rowCount: totalRows,
        affectedRows: primary?.affectedRows,
        durationMs: Date.now() - start,
        truncated: primary?.truncated ?? false,
        analysis,
        results: statementResults
      }
      return result
    }
    case 'db.cancelQuery': {
      return { ok: true }
    }
    case 'db.updateRow': {
      const req = payload.request as DbRowUpdateRequest
      const isProtected = ctx!.environment.isProd || resolveReadOnly(ctx!)
      if (isProtected && !req.confirmedWrite) {
        return {
          ok: false,
          needsConfirmation: true,
          reason: `Updating a row in ${req.database}.${req.table} (${ctx!.environment.name}) requires explicit confirmation.`
        }
      }
      const res = await registry
        .getDbAdapter(ctx!.connection.type)
        .updateRow(ctx!, req.database, req.table, req.primaryKeyValues, req.changes)
      return { ok: true, affectedRows: res.affectedRows }
    }
    case 'db.exportResult': {
      const req = payload.request as DbExportRequest
      const analysis = analyzeSqlSafety(req.sql, {
        dbType: ctx!.connection.type as NativeDbType,
        isProd: ctx!.environment.isProd,
        readOnly: true
      })
      if (analysis.riskLevel !== 'read' || analysis.statements.length === 0) {
        throw new Error('Only read-only SELECT queries can be exported')
      }
      const maxRows = Math.min(Math.max(req.maxRows ?? 50_000, 1), 100_000)
      const exportSql = analysis.statements[0].sql
      const raw = await registry
        .getDbAdapter(ctx!.connection.type)
        .executeQuery(ctx!, exportSql, { database: req.database, limit: maxRows })
      return formatExportRows(
        raw.columns,
        raw.rows,
        req.format,
        ctx!.connection.type as NativeDbType,
        req.tableName || 'exported_table'
      )
    }

    // ---- Native Kafka ----
    case 'kafka.testConnection': {
      return registry.kafkaAdapter.testConnection(ctx!)
    }
    case 'kafka.listTopics': {
      return registry.kafkaAdapter.listTopics(ctx!)
    }
    case 'kafka.getTopicOffsets': {
      return registry.kafkaAdapter.getTopicOffsets(ctx!, String(payload.topic))
    }
    case 'kafka.listConsumerGroups': {
      return registry.kafkaAdapter.listConsumerGroups(ctx!)
    }
    case 'kafka.getConsumerGroupLag': {
      return registry.kafkaAdapter.getConsumerGroupLag(
        ctx!,
        String(payload.groupId),
        String(payload.topic)
      )
    }
    case 'kafka.fetchMessages': {
      return registry.kafkaAdapter.fetchMessages(ctx!, payload.request as KafkaConsumeRequest)
    }
    case 'kafka.produceMessage': {
      return registry.kafkaAdapter.produceMessage(ctx!, payload.request as KafkaProduceRequest)
    }

    default:
      throw new Error(`Unknown worker method: ${String(msg.method)}`)
  }
}

const port = process.parentPort
if (port) {
  port.on('message', async (event) => {
    const msg = event.data as WorkerRequestMessage
    if (!msg || !msg.id) return
    try {
      const data = await handleRequest(msg)
      const response: WorkerResponseMessage = { id: msg.id, ok: true, data }
      port.postMessage(response)
    } catch (err) {
      const response: WorkerResponseMessage = {
        id: msg.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      }
      port.postMessage(response)
    }
  })
}
