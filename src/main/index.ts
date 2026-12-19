import fs from 'fs'
import path from 'path'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  type MenuItemConstructorOptions,
  nativeTheme,
  safeStorage,
  screen,
  shell
} from 'electron'
import { IPC_CHANNELS } from '@shared/ipc-channels'
import type {
  AppInfo,
  ConnectionInput,
  DbExportRequest,
  DbQueryRequest,
  DbQueryResult,
  DbRowUpdateRequest,
  EncryptedBackupEnvelope,
  Environment,
  ExportTemplatePayload,
  Folder,
  KafkaConsumeRequest,
  KafkaProduceRequest,
  SavedQuery,
  ThemeMode,
  WebViewAttachPayload,
  WebViewBounds,
  WorkspaceState
} from '@shared/types'
import { createElectronKeychainAdapter } from './storage/crypto'
import { OmniStore } from './storage/database'
import { SessionManager } from './session/session-manager'
import { WebViewManager } from './window/webview-manager'
import { WorkerBridge } from './worker-bridge'

app.setName('OmniDesk')
if (process.platform === 'win32') {
  app.setAppUserModelId('com.omnidesk.workbench')
}

let mainWindow: BrowserWindow | null = null
let lastNormalBounds: Electron.Rectangle | null = null
let store: OmniStore
let sessionManager: SessionManager
let webViewManager: WebViewManager | null = null
let workerBridge: WorkerBridge

function getWindowBgColor(): string {
  return nativeTheme.shouldUseDarkColors ? '#0b0e14' : '#f8fafc'
}

function resolveAppIconPath(): string | undefined {
  const candidates = [
    path.join(__dirname, '../../build/icon.png'),
    path.join(process.resourcesPath, 'icon.png')
  ]
  return candidates.find((p) => fs.existsSync(p))
}

function computeDefaultNormalBounds(workArea: Electron.Rectangle): Electron.Rectangle {
  const width = Math.min(workArea.width, Math.max(1024, Math.round(workArea.width * 0.9)))
  const height = Math.min(workArea.height, Math.max(680, Math.round(workArea.height * 0.88)))
  const x = workArea.x + Math.round((workArea.width - width) / 2)
  const y = workArea.y + Math.round((workArea.height - height) / 2)
  return { x, y, width, height }
}

function isWindowFittedToWorkArea(win: BrowserWindow, workArea: Electron.Rectangle): boolean {
  if (win.isMaximized()) return true
  const b = win.getBounds()
  return (
    Math.abs(b.x - workArea.x) <= 4 &&
    Math.abs(b.y - workArea.y) <= 4 &&
    Math.abs(b.width - workArea.width) <= 8 &&
    Math.abs(b.height - workArea.height) <= 8
  )
}

function createMainWindow(): BrowserWindow {
  const iconPath = resolveAppIconPath()
  if (process.platform === 'darwin' && iconPath && app.dock) {
    app.dock.setIcon(iconPath)
  }

  const { workArea } = screen.getPrimaryDisplay()
  const normalBounds = computeDefaultNormalBounds(workArea)
  lastNormalBounds = normalBounds

  const win = new BrowserWindow({
    x: normalBounds.x,
    y: normalBounds.y,
    width: normalBounds.width,
    height: normalBounds.height,
    minWidth: Math.min(960, workArea.width),
    minHeight: Math.min(620, workArea.height),
    backgroundColor: getWindowBgColor(),
    icon: iconPath,
    title: 'OmniDesk',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: process.platform === 'darwin' ? { x: 14, y: 14 } : undefined,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  win.once('ready-to-show', () => {
    // Fit the screen work area cleanly on launch across all display sizes
    win.setBounds(workArea, false)
    win.show()
  })

  const emitFullScreen = () => {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.APP_FULLSCREEN_CHANGED, {
        isFullScreen: win.isFullScreen()
      })
    }
  }
  win.on('enter-full-screen', emitFullScreen)
  win.on('leave-full-screen', emitFullScreen)

  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  return win
}

function requireConnectionContext(connectionId: string) {
  const ctx = store.getConnectionWithSecrets(connectionId)
  if (!ctx) {
    throw new Error(`Connection not found: ${connectionId}`)
  }
  return ctx
}

function registerIpcHandlers(): void {
  // ---- Store & Vault ----
  ipcMain.handle(IPC_CHANNELS.STORE_GET_BOOTSTRAP, () => store.getBootstrap())

  ipcMain.handle(
    IPC_CHANNELS.STORE_SAVE_ENVIRONMENT,
    (_e, input: Partial<Environment> & { name: string }) => store.saveEnvironment(input)
  )

  ipcMain.handle(IPC_CHANNELS.STORE_DELETE_ENVIRONMENT, (_e, id: string) => {
    store.deleteEnvironment(id)
  })

  ipcMain.handle(
    IPC_CHANNELS.STORE_SAVE_FOLDER,
    (_e, input: Partial<Folder> & { envId: string; name: string }) => store.saveFolder(input)
  )

  ipcMain.handle(IPC_CHANNELS.STORE_DELETE_FOLDER, (_e, id: string) => {
    store.deleteFolder(id)
  })

  ipcMain.handle(IPC_CHANNELS.STORE_SAVE_CONNECTION, (_e, input: ConnectionInput) => {
    const saved = store.saveConnection(input)
    // Dispose any cached driver pool so new settings take effect immediately
    void workerBridge.call('worker.disposeConnection', { connectionId: saved.id }).catch(() => {})
    return saved
  })

  ipcMain.handle(IPC_CHANNELS.STORE_DELETE_CONNECTION, (_e, id: string) => {
    void workerBridge.call('worker.disposeConnection', { connectionId: id }).catch(() => {})
    store.deleteConnection(id)
  })

  ipcMain.handle(
    IPC_CHANNELS.STORE_SAVE_QUERY,
    (_e, input: Partial<SavedQuery> & { title: string; sqlText: string }) => store.saveQuery(input)
  )

  ipcMain.handle(IPC_CHANNELS.STORE_DELETE_QUERY, (_e, id: string) => {
    store.deleteQuery(id)
  })

  ipcMain.handle(
    IPC_CHANNELS.STORE_LIST_HISTORY,
    (_e, connectionId?: string, limit?: number) => store.listQueryHistory(connectionId, limit)
  )

  ipcMain.handle(IPC_CHANNELS.STORE_CLEAR_HISTORY, (_e, connectionId?: string) => {
    store.clearQueryHistory(connectionId)
  })

  ipcMain.handle(IPC_CHANNELS.STORE_SAVE_WORKSPACE, (_e, state: WorkspaceState) => {
    store.saveWorkspaceState(state)
  })

  ipcMain.handle(IPC_CHANNELS.STORE_EXPORT_TEMPLATE, async () => {
    const payload = store.exportTemplate()
    const res = await dialog.showSaveDialog(mainWindow!, {
      title: 'Export Desensitized Topology Template',
      defaultPath: `omnidesk-topology-${new Date().toISOString().slice(0, 10)}.omni-template.json`,
      filters: [{ name: 'OmniDesk Template', extensions: ['json'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    fs.writeFileSync(res.filePath, JSON.stringify(payload, null, 2), 'utf8')
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle(IPC_CHANNELS.STORE_IMPORT_TEMPLATE, async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: 'Import Desensitized Topology Template',
      filters: [{ name: 'OmniDesk Template', extensions: ['json'] }],
      properties: ['openFile']
    })
    if (res.canceled || !res.filePaths[0]) return { canceled: true }
    const raw = fs.readFileSync(res.filePaths[0], 'utf8')
    const parsed = JSON.parse(raw) as ExportTemplatePayload
    const summary = store.importTemplate(parsed)
    return { canceled: false, summary }
  })

  ipcMain.handle(IPC_CHANNELS.STORE_EXPORT_BACKUP, async (_e, passphrase: string) => {
    const envelope = store.exportEncryptedBackup(passphrase)
    const res = await dialog.showSaveDialog(mainWindow!, {
      title: 'Export Encrypted Full Backup',
      defaultPath: `omnidesk-backup-${new Date().toISOString().slice(0, 10)}.omni-backup.enc`,
      filters: [{ name: 'OmniDesk Encrypted Backup', extensions: ['enc', 'json'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    fs.writeFileSync(res.filePath, JSON.stringify(envelope, null, 2), 'utf8')
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle(IPC_CHANNELS.STORE_IMPORT_BACKUP, async (_e, passphrase: string) => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: 'Import Encrypted Full Backup',
      filters: [{ name: 'OmniDesk Encrypted Backup', extensions: ['enc', 'json'] }],
      properties: ['openFile']
    })
    if (res.canceled || !res.filePaths[0]) return { canceled: true }
    const raw = fs.readFileSync(res.filePaths[0], 'utf8')
    const envelope = JSON.parse(raw) as EncryptedBackupEnvelope
    const summary = store.importEncryptedBackup(envelope, passphrase)
    return { canceled: false, summary }
  })

  // ---- WebContentsView Manager ----
  ipcMain.handle(IPC_CHANNELS.WEBVIEW_ATTACH, (_e, payload: WebViewAttachPayload) =>
    webViewManager?.attach(payload)
  )
  ipcMain.handle(IPC_CHANNELS.WEBVIEW_SYNC_BOUNDS, (_e, tabId: string, bounds: WebViewBounds) => {
    webViewManager?.syncBounds(tabId, bounds)
  })
  ipcMain.handle(IPC_CHANNELS.WEBVIEW_HIDE, (_e, tabId: string) => {
    webViewManager?.hide(tabId)
  })
  ipcMain.handle(IPC_CHANNELS.WEBVIEW_DESTROY, (_e, tabId: string) => {
    webViewManager?.destroy(tabId)
  })
  ipcMain.handle(IPC_CHANNELS.WEBVIEW_NAVIGATE, (_e, tabId: string, url: string) =>
    webViewManager?.navigate(tabId, url)
  )
  ipcMain.handle(IPC_CHANNELS.WEBVIEW_RELOAD, (_e, tabId: string) => {
    webViewManager?.reload(tabId)
  })
  ipcMain.handle(IPC_CHANNELS.WEBVIEW_GO_BACK, (_e, tabId: string) => {
    webViewManager?.goBack(tabId)
  })
  ipcMain.handle(IPC_CHANNELS.WEBVIEW_GO_FORWARD, (_e, tabId: string) => {
    webViewManager?.goForward(tabId)
  })
  ipcMain.handle(IPC_CHANNELS.WEBVIEW_SLEEP, (_e, tabId: string) => webViewManager?.sleep(tabId))
  ipcMain.handle(IPC_CHANNELS.WEBVIEW_WAKE, (_e, tabId: string) => webViewManager?.wake(tabId))
  ipcMain.handle(IPC_CHANNELS.WEBVIEW_SET_PINNED, (_e, tabId: string, pinned: boolean) => {
    webViewManager?.setPinned(tabId, pinned)
  })
  ipcMain.handle(IPC_CHANNELS.WEBVIEW_SET_OVERLAY_DEPTH, (_e, depth: number) =>
    webViewManager?.setOverlayDepth(depth)
  )
  ipcMain.handle(
    IPC_CHANNELS.WEBVIEW_FIND_IN_PAGE,
    (_e, tabId: string, text: string, forward?: boolean, findNext?: boolean) => {
      webViewManager?.findInPage(tabId, text, forward, findNext)
    }
  )
  ipcMain.handle(IPC_CHANNELS.WEBVIEW_STOP_FIND, (_e, tabId: string) => {
    webViewManager?.stopFindInPage(tabId)
  })
  ipcMain.handle(IPC_CHANNELS.WEBVIEW_OPEN_DEVTOOLS, (_e, tabId: string) => {
    webViewManager?.openDevTools(tabId)
  })
  ipcMain.handle(IPC_CHANNELS.WEBVIEW_CLEAR_SESSION, (_e, tabId: string) =>
    webViewManager?.clearSession(tabId)
  )

  // ---- Native DB Driver ----
  ipcMain.handle(IPC_CHANNELS.DB_TEST_CONNECTION, (_e, connectionId: string) =>
    workerBridge.call('db.testConnection', { ctx: requireConnectionContext(connectionId) })
  )

  ipcMain.handle(IPC_CHANNELS.DB_LIST_DATABASES, (_e, connectionId: string) =>
    workerBridge.call('db.listDatabases', { ctx: requireConnectionContext(connectionId) })
  )

  ipcMain.handle(IPC_CHANNELS.DB_LIST_TABLES, (_e, connectionId: string, database: string) =>
    workerBridge.call('db.listTables', {
      ctx: requireConnectionContext(connectionId),
      database
    })
  )

  ipcMain.handle(
    IPC_CHANNELS.DB_DESCRIBE_TABLE,
    (_e, connectionId: string, database: string, table: string) =>
      workerBridge.call('db.describeTable', {
        ctx: requireConnectionContext(connectionId),
        database,
        table
      })
  )

  ipcMain.handle(IPC_CHANNELS.DB_ANALYZE_SQL, (_e, connectionId: string, sql: string) =>
    workerBridge.call('db.analyzeSql', {
      ctx: requireConnectionContext(connectionId),
      sql
    })
  )

  ipcMain.handle(IPC_CHANNELS.DB_EXECUTE_QUERY, async (_e, request: DbQueryRequest) => {
    const ctx = requireConnectionContext(request.connectionId)
    const startedAt = Date.now()
    try {
      const result = await workerBridge.call<DbQueryResult>('db.executeQuery', {
        ctx,
        request
      })

      if (!result.needsConfirmation) {
        const failedStmt = result.results?.find((r) => r.status === 'error')
        store.appendQueryHistory({
          connectionId: request.connectionId,
          sqlText: request.sql,
          durationMs: result.durationMs,
          rowCount: result.rowCount,
          status: result.blocked ? 'blocked' : failedStmt ? 'error' : 'success',
          errorMsg: result.blocked
            ? result.analysis.reason
            : failedStmt
              ? `Statement #${failedStmt.index + 1}: ${failedStmt.error ?? 'Execution failed'}`
              : undefined,
          executedAt: startedAt
        })
      }
      return result
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      store.appendQueryHistory({
        connectionId: request.connectionId,
        sqlText: request.sql,
        durationMs: Date.now() - startedAt,
        rowCount: 0,
        status: 'error',
        errorMsg: message,
        executedAt: startedAt
      })
      throw err
    }
  })

  ipcMain.handle(IPC_CHANNELS.DB_CANCEL_QUERY, (_e, queryId: string) =>
    workerBridge.call('db.cancelQuery', { queryId })
  )

  ipcMain.handle(IPC_CHANNELS.DB_UPDATE_ROW, (_e, request: DbRowUpdateRequest) =>
    workerBridge.call('db.updateRow', {
      ctx: requireConnectionContext(request.connectionId),
      request
    })
  )

  ipcMain.handle(IPC_CHANNELS.DB_EXPORT_RESULT, async (_e, request: DbExportRequest) => {
    const ctx = requireConnectionContext(request.connectionId)
    const content = await workerBridge.call<string>('db.exportResult', { ctx, request })
    const ext = request.format
    const res = await dialog.showSaveDialog(mainWindow!, {
      title: `Export Query Result (${ext.toUpperCase()})`,
      defaultPath: `query-export-${Date.now()}.${ext}`,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    fs.writeFileSync(res.filePath, content, 'utf8')
    return { canceled: false, filePath: res.filePath }
  })

  // ---- Native Kafka Driver ----
  ipcMain.handle(IPC_CHANNELS.KAFKA_TEST_CONNECTION, (_e, connectionId: string) =>
    workerBridge.call('kafka.testConnection', { ctx: requireConnectionContext(connectionId) })
  )

  ipcMain.handle(IPC_CHANNELS.KAFKA_LIST_TOPICS, (_e, connectionId: string) =>
    workerBridge.call('kafka.listTopics', { ctx: requireConnectionContext(connectionId) })
  )

  ipcMain.handle(IPC_CHANNELS.KAFKA_GET_TOPIC_OFFSETS, (_e, connectionId: string, topic: string) =>
    workerBridge.call('kafka.getTopicOffsets', {
      ctx: requireConnectionContext(connectionId),
      topic
    })
  )

  ipcMain.handle(IPC_CHANNELS.KAFKA_LIST_CONSUMER_GROUPS, (_e, connectionId: string) =>
    workerBridge.call('kafka.listConsumerGroups', { ctx: requireConnectionContext(connectionId) })
  )

  ipcMain.handle(
    IPC_CHANNELS.KAFKA_GET_GROUP_LAG,
    (_e, connectionId: string, groupId: string, topic: string) =>
      workerBridge.call('kafka.getConsumerGroupLag', {
        ctx: requireConnectionContext(connectionId),
        groupId,
        topic
      })
  )

  ipcMain.handle(IPC_CHANNELS.KAFKA_FETCH_MESSAGES, (_e, request: KafkaConsumeRequest) =>
    workerBridge.call('kafka.fetchMessages', {
      ctx: requireConnectionContext(request.connectionId),
      request
    })
  )

  ipcMain.handle(IPC_CHANNELS.KAFKA_PRODUCE_MESSAGE, (_e, request: KafkaProduceRequest) =>
    workerBridge.call('kafka.produceMessage', {
      ctx: requireConnectionContext(request.connectionId),
      request
    })
  )

  // ---- App & OS Helpers ----
  ipcMain.handle(IPC_CHANNELS.APP_GET_INFO, (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    userDataPath: app.getPath('userData'),
    safeStorageAvailable: safeStorage.isEncryptionAvailable(),
    shouldUseDarkColors: nativeTheme.shouldUseDarkColors,
    isFullScreen: mainWindow && !mainWindow.isDestroyed() ? mainWindow.isFullScreen() : false
  }))

  ipcMain.handle(IPC_CHANNELS.APP_TOGGLE_MAXIMIZE, () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isFullScreen()) return
    const display = screen.getDisplayMatching(mainWindow.getBounds())
    const { workArea } = display

    if (isWindowFittedToWorkArea(mainWindow, workArea)) {
      if (mainWindow.isMaximized()) {
        mainWindow.unmaximize()
      }
      const target = lastNormalBounds ?? computeDefaultNormalBounds(workArea)
      mainWindow.setBounds(target, true)
    } else {
      lastNormalBounds = mainWindow.getBounds()
      mainWindow.setBounds(workArea, true)
    }
  })

  ipcMain.handle(IPC_CHANNELS.APP_SET_THEME, (_e, mode: ThemeMode) => {
    nativeTheme.themeSource = mode
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(getWindowBgColor())
    }
    return {
      themeSource: nativeTheme.themeSource,
      shouldUseDarkColors: nativeTheme.shouldUseDarkColors
    }
  })

  ipcMain.handle(IPC_CHANNELS.APP_PICK_FILE, async (_e, title?: string) => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: title || 'Select File',
      properties: ['openFile']
    })
    return res.canceled ? null : res.filePaths[0] ?? null
  })

  ipcMain.handle(IPC_CHANNELS.APP_OPEN_EXTERNAL, (_e, url: string) => shell.openExternal(url))
}

function setupApplicationMenu(iconPath?: string): void {
  const appName = 'OmniDesk'
  app.setAboutPanelOptions({
    applicationName: appName,
    applicationVersion: app.getVersion(),
    version: '',
    copyright: '© OmniDesk',
    iconPath
  })

  const isMac = process.platform === 'darwin'
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: appName,
            submenu: [
              { role: 'about' as const, label: `About ${appName}` },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const, label: `Hide ${appName}` },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const, label: `Quit ${appName}` }
            ]
          }
        ]
      : []),
    {
      label: 'File',
      submenu: [isMac ? { role: 'close' } : { role: 'quit', label: `Quit ${appName}` }]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        ...(isMac
          ? [{ role: 'pasteAndMatchStyle' as const }, { role: 'delete' as const }, { role: 'selectAll' as const }]
          : [{ role: 'delete' as const }, { type: 'separator' as const }, { role: 'selectAll' as const }])
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac
          ? [{ type: 'separator' as const }, { role: 'front' as const }]
          : [{ role: 'close' as const }])
      ]
    }
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

app.whenReady().then(async () => {
  app.setName('OmniDesk')
  setupApplicationMenu(resolveAppIconPath())

  const dbPath = path.join(app.getPath('userData'), 'omnidesk.sqlite')
  const keychain = createElectronKeychainAdapter(safeStorage)
  store = new OmniStore(dbPath, keychain)
  await store.init()

  const initialWs = store.getWorkspaceState()
  nativeTheme.themeSource = initialWs.themeMode || 'system'

  sessionManager = new SessionManager()
  workerBridge = new WorkerBridge()

  registerIpcHandlers()

  mainWindow = createMainWindow()
  webViewManager = new WebViewManager(mainWindow, store, sessionManager)

  nativeTheme.on('updated', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(getWindowBgColor())
      mainWindow.webContents.send(IPC_CHANNELS.APP_THEME_CHANGED, {
        themeSource: nativeTheme.themeSource,
        shouldUseDarkColors: nativeTheme.shouldUseDarkColors
      })
    }
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow()
      webViewManager = new WebViewManager(mainWindow, store, sessionManager)
    }
  })
})

app.on('before-quit', () => {
  webViewManager?.dispose()
  workerBridge?.dispose()
  store?.close()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
