import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js'
import type {
  Connection,
  ConnectionConfig,
  ConnectionInput,
  ConnectionSecrets,
  EncryptedBackupEnvelope,
  Environment,
  ExportBackupPlainPayload,
  ExportTemplatePayload,
  Folder,
  ImportResult,
  ProxyConfig,
  QueryHistoryItem,
  SavedQuery,
  WorkspaceState
} from '@shared/types'
import {
  decryptBackupWithPassphrase,
  decryptSecrets,
  encryptBackupWithPassphrase,
  encryptSecrets,
  type KeychainAdapter
} from './crypto'

const DEFAULT_WORKSPACE_STATE: WorkspaceState = {
  tabs: [],
  activeLeftTabId: null,
  activeRightTabId: null,
  focusedPane: 'left',
  splitEnabled: false,
  splitRatio: 0.5,
  sidebarCollapsed: false,
  activeEnvFilter: null,
  idleSleepMinutes: 15,
  themeMode: 'system'
}

export interface BootstrapData {
  environments: Environment[]
  folders: Folder[]
  connections: Connection[]
  savedQueries: SavedQuery[]
  workspaceState: WorkspaceState
}

export interface InternalConnectionRecord {
  connection: Connection
  secrets: ConnectionSecrets
  environment: Environment
}

function genId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
}

export class OmniStore {
  private SQL!: SqlJsStatic
  private db!: Database
  private dbPath: string
  private keychain: KeychainAdapter
  private persistTimer: NodeJS.Timeout | null = null

  constructor(dbPath: string, keychain: KeychainAdapter) {
    this.dbPath = dbPath
    this.keychain = keychain
  }

  async init(): Promise<void> {
    const wasmLocate = (file: string): string => {
      const candidates = [
        path.join(process.cwd(), 'node_modules/sql.js/dist', file),
        path.join(__dirname, '../../node_modules/sql.js/dist', file),
        path.join(process.resourcesPath ?? '', 'app.asar.unpacked/node_modules/sql.js/dist', file)
      ]
      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) return candidate
      }
      return file
    }

    this.SQL = await initSqlJs({ locateFile: wasmLocate })

    if (fs.existsSync(this.dbPath)) {
      const buf = fs.readFileSync(this.dbPath)
      this.db = new this.SQL.Database(buf)
    } else {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true })
      this.db = new this.SQL.Database()
    }

    this.migrate()
    this.seedDefaultsIfEmpty()
    this.flushSync()
  }

  private migrate(): void {
    this.db.run(`
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS environments (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        color TEXT NOT NULL,
        is_prod INTEGER NOT NULL DEFAULT 0,
        default_read_only INTEGER NOT NULL DEFAULT 0,
        proxy_config_json TEXT,
        webview_partition_id TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS folders (
        id TEXT PRIMARY KEY,
        env_id TEXT NOT NULL,
        parent_id TEXT,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (env_id) REFERENCES environments(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS connections (
        id TEXT PRIMARY KEY,
        env_id TEXT NOT NULL,
        folder_id TEXT,
        type TEXT NOT NULL,
        name TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        config_json TEXT NOT NULL,
        secret_ref TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (env_id) REFERENCES environments(id) ON DELETE CASCADE,
        FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS saved_queries (
        id TEXT PRIMARY KEY,
        connection_id TEXT,
        env_id TEXT,
        title TEXT NOT NULL,
        sql_text TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS query_history (
        id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL,
        sql_text TEXT NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        row_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        error_msg TEXT,
        executed_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_history_conn_time
        ON query_history(connection_id, executed_at DESC);

      CREATE TABLE IF NOT EXISTS workspace_state (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)
  }

  private seedDefaultsIfEmpty(): void {
    const res = this.db.exec('SELECT COUNT(*) AS cnt FROM environments')
    const count = Number(res[0]?.values[0]?.[0] ?? 0)
    if (count > 0) return

    const now = Date.now()
    const defaultEnvs: Environment[] = [
      {
        id: 'env_dev',
        name: 'DEV',
        color: '#22c55e',
        isProd: false,
        defaultReadOnly: false,
        webviewPartitionId: 'persist:env-dev',
        sortOrder: 0,
        createdAt: now
      },
      {
        id: 'env_test',
        name: 'TEST',
        color: '#f59e0b',
        isProd: false,
        defaultReadOnly: false,
        webviewPartitionId: 'persist:env-test',
        sortOrder: 1,
        createdAt: now
      },
      {
        id: 'env_prod',
        name: 'PROD',
        color: '#ef4444',
        isProd: true,
        defaultReadOnly: true,
        webviewPartitionId: 'persist:env-prod',
        sortOrder: 2,
        createdAt: now
      }
    ]

    for (const env of defaultEnvs) {
      this.saveEnvironment(env, true)
    }

    // Starter folders & sample template entries so the workspace is immediately self-explanatory
    const devWebFolder: Folder = {
      id: 'fld_dev_web',
      envId: 'env_dev',
      parentId: null,
      name: 'Web Consoles',
      sortOrder: 0
    }
    const devDataFolder: Folder = {
      id: 'fld_dev_data',
      envId: 'env_dev',
      parentId: null,
      name: 'Databases & MQ',
      sortOrder: 1
    }
    this.saveFolder(devWebFolder, true)
    this.saveFolder(devDataFolder, true)

    this.saveConnection(
      {
        id: 'conn_sample_apollo_dev',
        envId: 'env_dev',
        folderId: devWebFolder.id,
        type: 'webview',
        name: 'Apollo Config (Sample)',
        tags: ['apollo', 'config'],
        config: {
          url: 'http://localhost:8070',
          isolationMode: 'env',
          trustSelfSignedCert: true,
          idleSleepMinutes: 15,
          quickLinks: [
            { id: 'ql_1', label: 'Portal Home', url: 'http://localhost:8070' },
            { id: 'ql_2', label: 'App Config', url: 'http://localhost:8070/config.html' }
          ]
        }
      },
      true
    )

    this.saveConnection(
      {
        id: 'conn_sample_mysql_dev',
        envId: 'env_dev',
        folderId: devDataFolder.id,
        type: 'mysql',
        name: 'Local MySQL (Sample)',
        tags: ['mysql', 'local'],
        config: {
          host: '127.0.0.1',
          port: 3306,
          database: 'test',
          username: 'root'
        }
      },
      true
    )
  }

  private schedulePersist(): void {
    if (this.persistTimer) clearTimeout(this.persistTimer)
    this.persistTimer = setTimeout(() => {
      this.flushSync()
    }, 150)
  }

  flushSync(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
    if (!this.db) return
    const data = this.db.export()
    const tmpPath = `${this.dbPath}.tmp`
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true })
    fs.writeFileSync(tmpPath, Buffer.from(data))
    fs.renameSync(tmpPath, this.dbPath)
  }

  close(): void {
    this.flushSync()
    if (this.db) {
      this.db.close()
    }
  }

  private queryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    const stmt = this.db.prepare(sql)
    stmt.bind(params as (string | number | null | Uint8Array)[])
    const rows: T[] = []
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as T)
    }
    stmt.free()
    return rows
  }

  private runSql(sql: string, params: unknown[] = []): void {
    const stmt = this.db.prepare(sql)
    stmt.run(params as (string | number | null | Uint8Array)[])
    stmt.free()
  }

  getBootstrap(): BootstrapData {
    return {
      environments: this.listEnvironments(),
      folders: this.listFolders(),
      connections: this.listConnections(),
      savedQueries: this.listSavedQueries(),
      workspaceState: this.getWorkspaceState()
    }
  }

  // ---- Environments ----

  listEnvironments(): Environment[] {
    const rows = this.queryAll<{
      id: string
      name: string
      color: string
      is_prod: number
      default_read_only: number
      proxy_config_json: string | null
      webview_partition_id: string
      sort_order: number
      created_at: number
    }>('SELECT * FROM environments ORDER BY sort_order ASC, created_at ASC')

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      isProd: Boolean(r.is_prod),
      defaultReadOnly: Boolean(r.default_read_only),
      proxyConfig: r.proxy_config_json ? (JSON.parse(r.proxy_config_json) as ProxyConfig) : undefined,
      webviewPartitionId: r.webview_partition_id,
      sortOrder: r.sort_order,
      createdAt: r.created_at
    }))
  }

  getEnvironment(id: string): Environment | null {
    return this.listEnvironments().find((e) => e.id === id) ?? null
  }

  saveEnvironment(input: Partial<Environment> & { name: string }, skipPersist = false): Environment {
    const existing = input.id ? this.getEnvironment(input.id) : null
    const id = input.id || genId('env')
    const env: Environment = {
      id,
      name: input.name.trim(),
      color: input.color || existing?.color || '#3b82f6',
      isProd: input.isProd ?? existing?.isProd ?? false,
      defaultReadOnly: input.defaultReadOnly ?? existing?.defaultReadOnly ?? Boolean(input.isProd),
      proxyConfig: input.proxyConfig ?? existing?.proxyConfig,
      webviewPartitionId:
        input.webviewPartitionId || existing?.webviewPartitionId || `persist:env-${id}`,
      sortOrder: input.sortOrder ?? existing?.sortOrder ?? this.listEnvironments().length,
      createdAt: existing?.createdAt ?? Date.now()
    }

    this.runSql(
      `INSERT INTO environments
       (id, name, color, is_prod, default_read_only, proxy_config_json, webview_partition_id, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         color = excluded.color,
         is_prod = excluded.is_prod,
         default_read_only = excluded.default_read_only,
         proxy_config_json = excluded.proxy_config_json,
         webview_partition_id = excluded.webview_partition_id,
         sort_order = excluded.sort_order`,
      [
        env.id,
        env.name,
        env.color,
        env.isProd ? 1 : 0,
        env.defaultReadOnly ? 1 : 0,
        env.proxyConfig ? JSON.stringify(env.proxyConfig) : null,
        env.webviewPartitionId,
        env.sortOrder,
        env.createdAt
      ]
    )

    if (!skipPersist) this.schedulePersist()
    return env
  }

  deleteEnvironment(id: string): void {
    this.runSql('DELETE FROM environments WHERE id = ?', [id])
    this.schedulePersist()
  }

  // ---- Folders ----

  listFolders(): Folder[] {
    const rows = this.queryAll<{
      id: string
      env_id: string
      parent_id: string | null
      name: string
      sort_order: number
    }>('SELECT * FROM folders ORDER BY sort_order ASC, name ASC')

    return rows.map((r) => ({
      id: r.id,
      envId: r.env_id,
      parentId: r.parent_id,
      name: r.name,
      sortOrder: r.sort_order
    }))
  }

  saveFolder(input: Partial<Folder> & { envId: string; name: string }, skipPersist = false): Folder {
    const existing = input.id ? this.listFolders().find((f) => f.id === input.id) ?? null : null
    const id = input.id || genId('fld')
    const folder: Folder = {
      id,
      envId: input.envId,
      parentId: input.parentId !== undefined ? input.parentId : existing?.parentId ?? null,
      name: input.name.trim(),
      sortOrder: input.sortOrder ?? existing?.sortOrder ?? 0
    }
    this.runSql(
      `INSERT INTO folders (id, env_id, parent_id, name, sort_order)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         env_id = excluded.env_id,
         parent_id = excluded.parent_id,
         name = excluded.name,
         sort_order = excluded.sort_order`,
      [folder.id, folder.envId, folder.parentId, folder.name, folder.sortOrder]
    )
    if (!skipPersist) this.schedulePersist()
    return folder
  }

  deleteFolder(id: string): void {
    this.runSql('UPDATE connections SET folder_id = NULL WHERE folder_id = ?', [id])
    this.runSql('DELETE FROM folders WHERE id = ?', [id])
    this.schedulePersist()
  }

  // ---- Connections ----

  listConnections(): Connection[] {
    const rows = this.queryAll<{
      id: string
      env_id: string
      folder_id: string | null
      type: Connection['type']
      name: string
      tags_json: string
      config_json: string
      secret_ref: string | null
      sort_order: number
      created_at: number
      updated_at: number
    }>('SELECT * FROM connections ORDER BY sort_order ASC, created_at ASC')

    return rows.map((r) => ({
      id: r.id,
      envId: r.env_id,
      folderId: r.folder_id,
      type: r.type,
      name: r.name,
      tags: JSON.parse(r.tags_json || '[]') as string[],
      config: JSON.parse(r.config_json) as ConnectionConfig,
      hasSecrets: Boolean(r.secret_ref),
      sortOrder: r.sort_order,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }))
  }

  getConnectionWithSecrets(id: string): InternalConnectionRecord | null {
    const rows = this.queryAll<{
      id: string
      env_id: string
      folder_id: string | null
      type: Connection['type']
      name: string
      tags_json: string
      config_json: string
      secret_ref: string | null
      sort_order: number
      created_at: number
      updated_at: number
    }>('SELECT * FROM connections WHERE id = ?', [id])

    const r = rows[0]
    if (!r) return null
    const env = this.getEnvironment(r.env_id)
    if (!env) return null

    const connection: Connection = {
      id: r.id,
      envId: r.env_id,
      folderId: r.folder_id,
      type: r.type,
      name: r.name,
      tags: JSON.parse(r.tags_json || '[]') as string[],
      config: JSON.parse(r.config_json) as ConnectionConfig,
      hasSecrets: Boolean(r.secret_ref),
      sortOrder: r.sort_order,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }

    return {
      connection,
      secrets: decryptSecrets(r.secret_ref, this.keychain),
      environment: env
    }
  }

  saveConnection(input: ConnectionInput, skipPersist = false): Connection {
    const now = Date.now()
    const id = input.id || genId('conn')
    const existingRows = this.queryAll<{
      secret_ref: string | null
      created_at: number
      sort_order: number
    }>('SELECT secret_ref, created_at, sort_order FROM connections WHERE id = ?', [id])
    const existing = existingRows[0]

    let nextSecretRef = existing?.secret_ref ?? null
    if (input.secrets !== undefined) {
      // Merge with existing secrets so blank password inputs during edit preserve saved secrets
      const prevSecrets = decryptSecrets(existing?.secret_ref, this.keychain)
      const merged: ConnectionSecrets = { ...prevSecrets }
      for (const [k, v] of Object.entries(input.secrets)) {
        if (v === '__CLEAR__') {
          delete merged[k as keyof ConnectionSecrets]
        } else if (typeof v === 'string' && v.length > 0) {
          merged[k as keyof ConnectionSecrets] = v
        }
      }
      nextSecretRef = encryptSecrets(merged, this.keychain)
    }

    const sortOrder = input.sortOrder ?? existing?.sort_order ?? 0
    const createdAt = existing?.created_at ?? now

    this.runSql(
      `INSERT INTO connections
       (id, env_id, folder_id, type, name, tags_json, config_json, secret_ref, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         env_id = excluded.env_id,
         folder_id = excluded.folder_id,
         type = excluded.type,
         name = excluded.name,
         tags_json = excluded.tags_json,
         config_json = excluded.config_json,
         secret_ref = excluded.secret_ref,
         sort_order = excluded.sort_order,
         updated_at = excluded.updated_at`,
      [
        id,
        input.envId,
        input.folderId ?? null,
        input.type,
        input.name.trim(),
        JSON.stringify(input.tags ?? []),
        JSON.stringify(input.config),
        nextSecretRef,
        sortOrder,
        createdAt,
        now
      ]
    )

    if (!skipPersist) this.schedulePersist()

    return {
      id,
      envId: input.envId,
      folderId: input.folderId ?? null,
      type: input.type,
      name: input.name.trim(),
      tags: input.tags ?? [],
      config: input.config,
      hasSecrets: Boolean(nextSecretRef),
      sortOrder,
      createdAt,
      updatedAt: now
    }
  }

  deleteConnection(id: string): void {
    this.runSql('DELETE FROM connections WHERE id = ?', [id])
    this.schedulePersist()
  }

  // ---- Saved Queries ----

  listSavedQueries(): SavedQuery[] {
    const rows = this.queryAll<{
      id: string
      connection_id: string | null
      env_id: string | null
      title: string
      sql_text: string
      tags_json: string
      updated_at: number
    }>('SELECT * FROM saved_queries ORDER BY updated_at DESC')

    return rows.map((r) => ({
      id: r.id,
      connectionId: r.connection_id,
      envId: r.env_id,
      title: r.title,
      sqlText: r.sql_text,
      tags: JSON.parse(r.tags_json || '[]') as string[],
      updatedAt: r.updated_at
    }))
  }

  saveQuery(input: Partial<SavedQuery> & { title: string; sqlText: string }): SavedQuery {
    const id = input.id || genId('qry')
    const now = Date.now()
    const item: SavedQuery = {
      id,
      connectionId: input.connectionId ?? null,
      envId: input.envId ?? null,
      title: input.title.trim(),
      sqlText: input.sqlText,
      tags: input.tags ?? [],
      updatedAt: now
    }
    this.runSql(
      `INSERT OR REPLACE INTO saved_queries
       (id, connection_id, env_id, title, sql_text, tags_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        item.id,
        item.connectionId,
        item.envId,
        item.title,
        item.sqlText,
        JSON.stringify(item.tags),
        item.updatedAt
      ]
    )
    this.schedulePersist()
    return item
  }

  deleteQuery(id: string): void {
    this.runSql('DELETE FROM saved_queries WHERE id = ?', [id])
    this.schedulePersist()
  }

  // ---- Query History ----

  appendQueryHistory(item: Omit<QueryHistoryItem, 'id'>): QueryHistoryItem {
    const entry: QueryHistoryItem = {
      ...item,
      id: genId('hist')
    }
    this.runSql(
      `INSERT INTO query_history
       (id, connection_id, sql_text, duration_ms, row_count, status, error_msg, executed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.id,
        entry.connectionId,
        entry.sqlText,
        entry.durationMs,
        entry.rowCount,
        entry.status,
        entry.errorMsg ?? null,
        entry.executedAt
      ]
    )
    // Trim history per connection to latest 500 entries
    this.runSql(
      `DELETE FROM query_history WHERE connection_id = ? AND id NOT IN (
         SELECT id FROM query_history WHERE connection_id = ? ORDER BY executed_at DESC LIMIT 500
       )`,
      [entry.connectionId, entry.connectionId]
    )
    this.schedulePersist()
    return entry
  }

  listQueryHistory(connectionId?: string, limit = 100): QueryHistoryItem[] {
    const sql = connectionId
      ? 'SELECT * FROM query_history WHERE connection_id = ? ORDER BY executed_at DESC LIMIT ?'
      : 'SELECT * FROM query_history ORDER BY executed_at DESC LIMIT ?'
    const params = connectionId ? [connectionId, limit] : [limit]
    const rows = this.queryAll<{
      id: string
      connection_id: string
      sql_text: string
      duration_ms: number
      row_count: number
      status: QueryHistoryItem['status']
      error_msg: string | null
      executed_at: number
    }>(sql, params)

    return rows.map((r) => ({
      id: r.id,
      connectionId: r.connection_id,
      sqlText: r.sql_text,
      durationMs: r.duration_ms,
      rowCount: r.row_count,
      status: r.status,
      errorMsg: r.error_msg ?? undefined,
      executedAt: r.executed_at
    }))
  }

  clearQueryHistory(connectionId?: string): void {
    if (connectionId) {
      this.runSql('DELETE FROM query_history WHERE connection_id = ?', [connectionId])
    } else {
      this.runSql('DELETE FROM query_history')
    }
    this.schedulePersist()
  }

  // ---- Workspace State ----

  getWorkspaceState(): WorkspaceState {
    const rows = this.queryAll<{ value_json: string }>(
      "SELECT value_json FROM workspace_state WHERE key = 'default'"
    )
    if (!rows[0]) return { ...DEFAULT_WORKSPACE_STATE }
    try {
      return {
        ...DEFAULT_WORKSPACE_STATE,
        ...(JSON.parse(rows[0].value_json) as Partial<WorkspaceState>)
      }
    } catch {
      return { ...DEFAULT_WORKSPACE_STATE }
    }
  }

  saveWorkspaceState(state: WorkspaceState): void {
    this.runSql(
      `INSERT OR REPLACE INTO workspace_state (key, value_json, updated_at)
       VALUES ('default', ?, ?)`,
      [JSON.stringify(state), Date.now()]
    )
    this.schedulePersist()
  }

  // ---- Dual-Mode Export / Import ----

  exportTemplate(): ExportTemplatePayload {
    const connections = this.listConnections().map(({ hasSecrets: _omit, ...rest }) => rest)
    return {
      format: 'omnidesk-template',
      version: 1,
      exportedAt: new Date().toISOString(),
      environments: this.listEnvironments(),
      folders: this.listFolders(),
      connections,
      savedQueries: this.listSavedQueries()
    }
  }

  importTemplate(payload: ExportTemplatePayload): ImportResult {
    if (payload?.format !== 'omnidesk-template' || payload.version !== 1) {
      throw new Error('Invalid OmniDesk template JSON file')
    }
    return this.mergeImportedEntities(
      payload.environments,
      payload.folders,
      payload.connections.map((c) => ({ ...c, secrets: undefined })),
      payload.savedQueries
    )
  }

  exportEncryptedBackup(passphrase: string): EncryptedBackupEnvelope {
    const connections = this.listConnections().map(({ hasSecrets: _omit, ...conn }) => {
      const full = this.getConnectionWithSecrets(conn.id)
      return {
        ...conn,
        secrets: full?.secrets
      }
    })
    const plain: ExportBackupPlainPayload = {
      format: 'omnidesk-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      environments: this.listEnvironments(),
      folders: this.listFolders(),
      connections,
      savedQueries: this.listSavedQueries()
    }
    return encryptBackupWithPassphrase(plain, passphrase)
  }

  importEncryptedBackup(envelope: EncryptedBackupEnvelope, passphrase: string): ImportResult {
    const plain = decryptBackupWithPassphrase(envelope, passphrase)
    return this.mergeImportedEntities(
      plain.environments,
      plain.folders,
      plain.connections,
      plain.savedQueries
    )
  }

  private mergeImportedEntities(
    environments: Environment[],
    folders: Folder[],
    connections: Array<Omit<Connection, 'hasSecrets'> & { secrets?: ConnectionSecrets }>,
    savedQueries: SavedQuery[]
  ): ImportResult {
    let environmentsImported = 0
    let foldersImported = 0
    let connectionsImported = 0
    let savedQueriesImported = 0

    for (const env of environments ?? []) {
      this.saveEnvironment(env, true)
      environmentsImported++
    }
    for (const folder of folders ?? []) {
      this.saveFolder(folder, true)
      foldersImported++
    }
    for (const conn of connections ?? []) {
      this.saveConnection(
        {
          id: conn.id,
          envId: conn.envId,
          folderId: conn.folderId,
          type: conn.type,
          name: conn.name,
          tags: conn.tags,
          config: conn.config,
          secrets: conn.secrets,
          sortOrder: conn.sortOrder
        },
        true
      )
      connectionsImported++
    }
    for (const q of savedQueries ?? []) {
      this.saveQuery(q)
      savedQueriesImported++
    }

    this.flushSync()
    return {
      environmentsImported,
      foldersImported,
      connectionsImported,
      savedQueriesImported
    }
  }
}
