import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS } from '@shared/ipc-channels'
import type {
  AppInfo,
  Connection,
  ConnectionInput,
  ConnectionTestResult,
  DbExportRequest,
  DbQueryRequest,
  DbQueryResult,
  DbRowUpdateRequest,
  DbTableDetail,
  DbTableSummary,
  Environment,
  Folder,
  ImportResult,
  KafkaConsumeRequest,
  KafkaConsumerGroupLag,
  KafkaConsumerGroupSummary,
  KafkaMessageRecord,
  KafkaPartitionOffset,
  KafkaProduceRequest,
  KafkaProduceResult,
  KafkaTopicInfo,
  QueryHistoryItem,
  SavedQuery,
  SqlAnalysisResult,
  ThemeMode,
  WebViewAttachPayload,
  WebViewBounds,
  WebViewState,
  WorkspaceState
} from '@shared/types'

export interface BootstrapResponse {
  environments: Environment[]
  folders: Folder[]
  connections: Connection[]
  savedQueries: SavedQuery[]
  workspaceState: WorkspaceState
}

export const omniApi = {
  store: {
    getBootstrap: (): Promise<BootstrapResponse> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_GET_BOOTSTRAP),
    saveEnvironment: (input: Partial<Environment> & { name: string }): Promise<Environment> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_SAVE_ENVIRONMENT, input),
    deleteEnvironment: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_DELETE_ENVIRONMENT, id),
    saveFolder: (input: Partial<Folder> & { envId: string; name: string }): Promise<Folder> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_SAVE_FOLDER, input),
    deleteFolder: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_DELETE_FOLDER, id),
    saveConnection: (input: ConnectionInput): Promise<Connection> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_SAVE_CONNECTION, input),
    deleteConnection: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_DELETE_CONNECTION, id),
    saveQuery: (input: Partial<SavedQuery> & { title: string; sqlText: string }): Promise<SavedQuery> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_SAVE_QUERY, input),
    deleteQuery: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_DELETE_QUERY, id),
    listHistory: (connectionId?: string, limit?: number): Promise<QueryHistoryItem[]> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_LIST_HISTORY, connectionId, limit),
    clearHistory: (connectionId?: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_CLEAR_HISTORY, connectionId),
    saveWorkspace: (state: WorkspaceState): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_SAVE_WORKSPACE, state),
    exportTemplate: (): Promise<{ canceled: boolean; filePath?: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_EXPORT_TEMPLATE),
    importTemplate: (): Promise<{ canceled: boolean; summary?: ImportResult }> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_IMPORT_TEMPLATE),
    exportBackup: (passphrase: string): Promise<{ canceled: boolean; filePath?: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_EXPORT_BACKUP, passphrase),
    importBackup: (passphrase: string): Promise<{ canceled: boolean; summary?: ImportResult }> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_IMPORT_BACKUP, passphrase)
  },

  webview: {
    attach: (payload: WebViewAttachPayload): Promise<WebViewState> =>
      ipcRenderer.invoke(IPC_CHANNELS.WEBVIEW_ATTACH, payload),
    syncBounds: (tabId: string, bounds: WebViewBounds): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.WEBVIEW_SYNC_BOUNDS, tabId, bounds),
    hide: (tabId: string): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.WEBVIEW_HIDE, tabId),
    destroy: (tabId: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.WEBVIEW_DESTROY, tabId),
    navigate: (tabId: string, url: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.WEBVIEW_NAVIGATE, tabId, url),
    reload: (tabId: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.WEBVIEW_RELOAD, tabId),
    goBack: (tabId: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.WEBVIEW_GO_BACK, tabId),
    goForward: (tabId: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.WEBVIEW_GO_FORWARD, tabId),
    sleep: (tabId: string): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.WEBVIEW_SLEEP, tabId),
    wake: (tabId: string): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.WEBVIEW_WAKE, tabId),
    setPinned: (tabId: string, pinned: boolean): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.WEBVIEW_SET_PINNED, tabId, pinned),
    setOverlayDepth: (depth: number): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.WEBVIEW_SET_OVERLAY_DEPTH, depth),
    findInPage: (tabId: string, text: string, forward = true, findNext = false): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.WEBVIEW_FIND_IN_PAGE, tabId, text, forward, findNext),
    stopFindInPage: (tabId: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.WEBVIEW_STOP_FIND, tabId),
    openDevTools: (tabId: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.WEBVIEW_OPEN_DEVTOOLS, tabId),
    clearSession: (tabId: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.WEBVIEW_CLEAR_SESSION, tabId),
    onStateChange: (callback: (state: WebViewState) => void): (() => void) => {
      const handler = (_event: Electron.IpcRendererEvent, state: WebViewState) => callback(state)
      ipcRenderer.on(IPC_CHANNELS.WEBVIEW_STATE_EVENT, handler)
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.WEBVIEW_STATE_EVENT, handler)
      }
    }
  },

  db: {
    testConnection: (connectionId: string): Promise<ConnectionTestResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.DB_TEST_CONNECTION, connectionId),
    listDatabases: (connectionId: string): Promise<string[]> =>
      ipcRenderer.invoke(IPC_CHANNELS.DB_LIST_DATABASES, connectionId),
    listTables: (connectionId: string, database: string): Promise<DbTableSummary[]> =>
      ipcRenderer.invoke(IPC_CHANNELS.DB_LIST_TABLES, connectionId, database),
    describeTable: (connectionId: string, database: string, table: string): Promise<DbTableDetail> =>
      ipcRenderer.invoke(IPC_CHANNELS.DB_DESCRIBE_TABLE, connectionId, database, table),
    analyzeSql: (connectionId: string, sql: string): Promise<SqlAnalysisResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.DB_ANALYZE_SQL, connectionId, sql),
    executeQuery: (request: DbQueryRequest): Promise<DbQueryResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.DB_EXECUTE_QUERY, request),
    cancelQuery: (queryId: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.DB_CANCEL_QUERY, queryId),
    updateRow: (request: DbRowUpdateRequest): Promise<{ ok: boolean; needsConfirmation?: boolean; reason?: string; affectedRows?: number }> =>
      ipcRenderer.invoke(IPC_CHANNELS.DB_UPDATE_ROW, request),
    exportResult: (request: DbExportRequest): Promise<{ canceled: boolean; filePath?: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.DB_EXPORT_RESULT, request)
  },

  kafka: {
    testConnection: (connectionId: string): Promise<ConnectionTestResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.KAFKA_TEST_CONNECTION, connectionId),
    listTopics: (connectionId: string): Promise<KafkaTopicInfo[]> =>
      ipcRenderer.invoke(IPC_CHANNELS.KAFKA_LIST_TOPICS, connectionId),
    getTopicOffsets: (connectionId: string, topic: string): Promise<KafkaPartitionOffset[]> =>
      ipcRenderer.invoke(IPC_CHANNELS.KAFKA_GET_TOPIC_OFFSETS, connectionId, topic),
    listConsumerGroups: (connectionId: string): Promise<KafkaConsumerGroupSummary[]> =>
      ipcRenderer.invoke(IPC_CHANNELS.KAFKA_LIST_CONSUMER_GROUPS, connectionId),
    getConsumerGroupLag: (
      connectionId: string,
      groupId: string,
      topic: string
    ): Promise<KafkaConsumerGroupLag> =>
      ipcRenderer.invoke(IPC_CHANNELS.KAFKA_GET_GROUP_LAG, connectionId, groupId, topic),
    fetchMessages: (request: KafkaConsumeRequest): Promise<KafkaMessageRecord[]> =>
      ipcRenderer.invoke(IPC_CHANNELS.KAFKA_FETCH_MESSAGES, request),
    produceMessage: (request: KafkaProduceRequest): Promise<KafkaProduceResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.KAFKA_PRODUCE_MESSAGE, request)
  },

  app: {
    getInfo: (): Promise<AppInfo> => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_INFO),
    setTheme: (
      mode: ThemeMode
    ): Promise<{ themeSource: ThemeMode; shouldUseDarkColors: boolean }> =>
      ipcRenderer.invoke(IPC_CHANNELS.APP_SET_THEME, mode),
    onThemeChange: (
      callback: (info: { themeSource: ThemeMode; shouldUseDarkColors: boolean }) => void
    ): (() => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        info: { themeSource: ThemeMode; shouldUseDarkColors: boolean }
      ) => callback(info)
      ipcRenderer.on(IPC_CHANNELS.APP_THEME_CHANGED, handler)
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.APP_THEME_CHANGED, handler)
      }
    },
    toggleMaximize: (): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.APP_TOGGLE_MAXIMIZE),
    onFullScreenChange: (callback: (info: { isFullScreen: boolean }) => void): (() => void) => {
      const handler = (_event: Electron.IpcRendererEvent, info: { isFullScreen: boolean }) =>
        callback(info)
      ipcRenderer.on(IPC_CHANNELS.APP_FULLSCREEN_CHANGED, handler)
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.APP_FULLSCREEN_CHANGED, handler)
      }
    },
    pickFile: (title?: string): Promise<string | null> =>
      ipcRenderer.invoke(IPC_CHANNELS.APP_PICK_FILE, title),
    openExternal: (url: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.APP_OPEN_EXTERNAL, url)
  }
}

contextBridge.exposeInMainWorld('omni', omniApi)

export type OmniApi = typeof omniApi
