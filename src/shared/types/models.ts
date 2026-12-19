export type ConnectionType = 'mysql' | 'doris' | 'postgres' | 'oracle' | 'kafka' | 'webview'

export type NativeDbType = 'mysql' | 'doris' | 'postgres' | 'oracle'

export interface ProxyConfig {
  enabled: boolean
  type: 'http' | 'socks5'
  host: string
  port: number
  username?: string
  bypassRules?: string
}

export interface Environment {
  id: string
  name: string
  color: string
  isProd: boolean
  defaultReadOnly: boolean
  proxyConfig?: ProxyConfig
  webviewPartitionId: string
  sortOrder: number
  createdAt: number
}

export interface Folder {
  id: string
  envId: string
  parentId: string | null
  name: string
  sortOrder: number
}

export interface SshTunnelConfig {
  enabled: boolean
  host: string
  port: number
  username: string
  authType: 'password' | 'privateKey'
  privateKeyPath?: string
}

export interface DbConnectionConfig {
  host: string
  port: number
  database?: string
  username: string
  ssl?: boolean
  sslRejectUnauthorized?: boolean
  serviceName?: string
  connectString?: string
  readOnlyOverride?: boolean | null
  ssh?: SshTunnelConfig
}

export interface KafkaConnectionConfig {
  brokers: string[]
  clientId?: string
  ssl?: boolean
  sslRejectUnauthorized?: boolean
  saslMechanism?: 'none' | 'plain' | 'scram-sha-256' | 'scram-sha-512'
  saslUsername?: string
  ssh?: SshTunnelConfig
}

export interface WebViewQuickLink {
  id: string
  label: string
  url: string
}

export interface WebViewConnectionConfig {
  url: string
  isolationMode: 'env' | 'connection'
  trustSelfSignedCert?: boolean
  quickLinks?: WebViewQuickLink[]
  idleSleepMinutes?: number
  customUserAgent?: string
}

export type ConnectionConfig =
  | DbConnectionConfig
  | KafkaConnectionConfig
  | WebViewConnectionConfig

export interface ConnectionSecrets {
  password?: string
  sshPassword?: string
  sshPrivateKey?: string
  sshPassphrase?: string
  saslPassword?: string
  proxyPassword?: string
}

export interface Connection {
  id: string
  envId: string
  folderId: string | null
  type: ConnectionType
  name: string
  tags: string[]
  config: ConnectionConfig
  hasSecrets: boolean
  sortOrder: number
  createdAt: number
  updatedAt: number
}

export interface ConnectionInput {
  id?: string
  envId: string
  folderId: string | null
  type: ConnectionType
  name: string
  tags: string[]
  config: ConnectionConfig
  secrets?: ConnectionSecrets
  sortOrder?: number
}

export interface SavedQuery {
  id: string
  connectionId: string | null
  envId: string | null
  title: string
  sqlText: string
  tags: string[]
  updatedAt: number
}

export interface QueryHistoryItem {
  id: string
  connectionId: string
  sqlText: string
  durationMs: number
  rowCount: number
  status: 'success' | 'error' | 'blocked'
  errorMsg?: string
  executedAt: number
}

export type PaneId = 'left' | 'right'

export interface WorkbenchTab {
  id: string
  connectionId: string
  envId: string
  type: ConnectionType
  title: string
  pinned: boolean
  pane: PaneId
  lastActiveAt: number
  webviewUrl?: string
  sqlDraft?: string
  selectedDatabase?: string
}

export type ThemeMode = 'system' | 'light' | 'dark'

export interface WorkspaceState {
  tabs: WorkbenchTab[]
  activeLeftTabId: string | null
  activeRightTabId: string | null
  focusedPane: PaneId
  splitEnabled: boolean
  splitRatio: number
  sidebarCollapsed: boolean
  activeEnvFilter: string | null
  idleSleepMinutes: number
  themeMode: ThemeMode
}

export interface ExportTemplatePayload {
  format: 'omnidesk-template'
  version: 1
  exportedAt: string
  environments: Environment[]
  folders: Folder[]
  connections: Array<Omit<Connection, 'hasSecrets'>>
  savedQueries: SavedQuery[]
}

export interface ExportBackupPlainPayload {
  format: 'omnidesk-backup'
  version: 1
  exportedAt: string
  environments: Environment[]
  folders: Folder[]
  connections: Array<Omit<Connection, 'hasSecrets'> & { secrets?: ConnectionSecrets }>
  savedQueries: SavedQuery[]
}

export interface EncryptedBackupEnvelope {
  format: 'omnidesk-encrypted-backup'
  version: 1
  kdf: 'scrypt'
  cipher: 'aes-256-gcm'
  salt: string
  iv: string
  authTag: string
  ciphertext: string
}

export interface ImportResult {
  environmentsImported: number
  foldersImported: number
  connectionsImported: number
  savedQueriesImported: number
}

export interface AppInfo {
  name: string
  version: string
  platform: NodeJS.Platform
  userDataPath: string
  safeStorageAvailable: boolean
  shouldUseDarkColors: boolean
  isFullScreen: boolean
}
