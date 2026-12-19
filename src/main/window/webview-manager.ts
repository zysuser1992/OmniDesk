import {
  app,
  BrowserWindow,
  WebContentsView,
  shell
} from 'electron'
import { IPC_CHANNELS } from '@shared/ipc-channels'
import type {
  Environment,
  WebViewAttachPayload,
  WebViewBounds,
  WebViewConnectionConfig,
  WebViewState
} from '@shared/types'
import type { OmniStore } from '../storage/database'
import type { SessionManager } from '../session/session-manager'
import { resolveNativeWebViewBounds } from '@shared/utils/webview-bounds'

interface ManagedWebView {
  tabId: string
  connectionId: string
  envId: string
  view: WebContentsView | null
  bounds: WebViewBounds
  visible: boolean
  pinned: boolean
  lastActiveAt: number
  idleSleepMinutes: number
  state: WebViewState
  env: Environment
  config: WebViewConnectionConfig
}

const PROD_BANNER_ID = '__omnidesk_prod_banner__'

export class WebViewManager {
  private mainWindow: BrowserWindow
  private store: OmniStore
  private sessionManager: SessionManager
  private views = new Map<string, ManagedWebView>()
  private overlayDepth = 0
  private idleTimer: NodeJS.Timeout | null = null
  private handleWindowLayoutChange: () => void

  constructor(mainWindow: BrowserWindow, store: OmniStore, sessionManager: SessionManager) {
    this.mainWindow = mainWindow
    this.store = store
    this.sessionManager = sessionManager

    this.handleWindowLayoutChange = () => {
      if (this.mainWindow.isDestroyed()) return
      for (const entry of this.views.values()) {
        if (entry.view && entry.visible) {
          this.applyVisibilityAndBounds(entry)
        }
      }
    }

    this.mainWindow.on('resize', this.handleWindowLayoutChange)
    this.mainWindow.on('enter-full-screen', this.handleWindowLayoutChange)
    this.mainWindow.on('leave-full-screen', this.handleWindowLayoutChange)
    this.mainWindow.webContents.on('zoom-changed', this.handleWindowLayoutChange)

    // Idle sleep reaper runs every 60s
    this.idleTimer = setInterval(() => {
      void this.reapIdleViews()
    }, 60_000)
  }

  dispose(): void {
    if (this.idleTimer) {
      clearInterval(this.idleTimer)
      this.idleTimer = null
    }
    if (!this.mainWindow.isDestroyed()) {
      this.mainWindow.removeListener('resize', this.handleWindowLayoutChange)
      this.mainWindow.removeListener('enter-full-screen', this.handleWindowLayoutChange)
      this.mainWindow.removeListener('leave-full-screen', this.handleWindowLayoutChange)
      if (!this.mainWindow.webContents.isDestroyed()) {
        this.mainWindow.webContents.removeListener('zoom-changed', this.handleWindowLayoutChange)
      }
    }
    for (const tabId of [...this.views.keys()]) {
      this.destroy(tabId)
    }
  }

  private emitState(state: WebViewState): void {
    if (this.mainWindow.isDestroyed()) return
    this.mainWindow.webContents.send(IPC_CHANNELS.WEBVIEW_STATE_EVENT, state)
  }

  private async injectProdBanner(entry: ManagedWebView): Promise<void> {
    if (!entry.view || entry.view.webContents.isDestroyed() || !entry.env.isProd) return

    const envLabel = JSON.stringify(`${entry.env.name.toUpperCase()} — PRODUCTION ENVIRONMENT`)
    const color = JSON.stringify(entry.env.color || '#ef4444')
    const script = `
      (() => {
        if (document.getElementById('${PROD_BANNER_ID}')) return;
        const bar = document.createElement('div');
        bar.id = '${PROD_BANNER_ID}';
        bar.textContent = '⚠ ' + ${envLabel} + ' (OmniDesk Guard Active)';
        Object.assign(bar.style, {
          position: 'fixed',
          top: '0',
          left: '0',
          right: '0',
          height: '24px',
          lineHeight: '24px',
          background: ${color},
          color: '#ffffff',
          fontSize: '11px',
          fontWeight: '700',
          fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
          textAlign: 'center',
          letterSpacing: '0.06em',
          zIndex: '2147483647',
          boxShadow: '0 2px 6px rgba(0,0,0,0.35)',
          pointerEvents: 'none',
          userSelect: 'none'
        });
        document.documentElement.style.scrollPaddingTop = '24px';
        if (document.body) {
          document.body.style.paddingTop = '24px';
          document.body.appendChild(bar);
        } else {
          document.documentElement.appendChild(bar);
        }
      })();
    `
    try {
      await entry.view.webContents.executeJavaScript(script, true)
    } catch {
      // Ignore pages where script execution is restricted (e.g. error pages)
    }
  }

  private async createViewInstance(entry: ManagedWebView): Promise<WebContentsView> {
    const ses = await this.sessionManager.ensureSession(
      entry.env,
      entry.connectionId,
      entry.config
    )

    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })

    if (entry.config.customUserAgent) {
      view.webContents.setUserAgent(entry.config.customUserAgent)
    } else {
      const cleanedUa = view.webContents
        .getUserAgent()
        .replace(/\s+Electron\/\S+/gi, '')
        .replace(/\s+omnidesk\/\S+/gi, '')
        .trim()
      view.webContents.setUserAgent(`${cleanedUa} OmniDesk/${app.getVersion()}`)
    }

    const wc = view.webContents

    wc.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('http://') || url.startsWith('https://')) {
        void wc.loadURL(url)
      } else {
        void shell.openExternal(url)
      }
      return { action: 'deny' }
    })

    const syncNavState = () => {
      if (wc.isDestroyed()) return
      entry.state = {
        ...entry.state,
        url: wc.getURL() || entry.state.url,
        title: wc.getTitle() || entry.state.title,
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward(),
        isLoading: wc.isLoading(),
        sleeping: false
      }
      this.emitState(entry.state)
    }

    wc.on('did-start-loading', () => {
      entry.state.isLoading = true
      entry.state.lastError = undefined
      this.emitState(entry.state)
    })

    wc.on('did-stop-loading', () => {
      syncNavState()
    })

    wc.on('did-finish-load', () => {
      syncNavState()
      void this.injectProdBanner(entry)
    })

    wc.on('did-navigate', () => {
      syncNavState()
      void this.injectProdBanner(entry)
    })

    wc.on('did-navigate-in-page', () => {
      syncNavState()
      void this.injectProdBanner(entry)
    })

    wc.on('page-title-updated', (_e, title) => {
      entry.state.title = title
      this.emitState(entry.state)
    })

    wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL) => {
      // Ignore ERR_ABORTED (-3) caused by rapid navigation
      if (errorCode === -3) return
      entry.state.isLoading = false
      entry.state.lastError = `${errorDescription} (${errorCode}) — ${validatedURL}`
      this.emitState(entry.state)
    })

    wc.on('found-in-page', (_e, result) => {
      entry.state.findMatches = {
        activeMatchOrdinal: result.activeMatchOrdinal,
        matches: result.matches
      }
      this.emitState(entry.state)
    })

    view.setVisible(false)
    this.mainWindow.contentView.addChildView(view)
    entry.view = view
    entry.state.sleeping = false
    entry.state.snapshotDataUrl = undefined
    this.applyVisibilityAndBounds(entry)

    if (entry.state.url) {
      void wc.loadURL(entry.state.url)
    }

    return view
  }

  private applyVisibilityAndBounds(entry: ManagedWebView): void {
    if (!entry.view || this.mainWindow.isDestroyed()) return
    const [contentW, contentH] = this.mainWindow.getContentSize()
    const zoom = this.mainWindow.webContents.isDestroyed()
      ? 1
      : this.mainWindow.webContents.getZoomFactor() || 1
    const nativeBounds = resolveNativeWebViewBounds(entry.bounds, zoom, contentW, contentH)

    const shouldShow =
      entry.visible &&
      this.overlayDepth === 0 &&
      nativeBounds.width > 0 &&
      nativeBounds.height > 0

    if (shouldShow) {
      entry.view.setBounds(nativeBounds)
      entry.view.setVisible(true)
    } else {
      entry.view.setVisible(false)
    }
  }

  async attach(payload: WebViewAttachPayload): Promise<WebViewState> {
    const record = this.store.getConnectionWithSecrets(payload.connectionId)
    if (!record || record.connection.type !== 'webview') {
      throw new Error(`WebView connection not found: ${payload.connectionId}`)
    }
    const config = record.connection.config as WebViewConnectionConfig
    const workspace = this.store.getWorkspaceState()
    const idleSleepMinutes = config.idleSleepMinutes ?? workspace.idleSleepMinutes ?? 15

    let entry = this.views.get(payload.tabId)
    if (!entry) {
      entry = {
        tabId: payload.tabId,
        connectionId: payload.connectionId,
        envId: payload.envId,
        view: null,
        bounds: payload.bounds,
        visible: true,
        pinned: payload.pinned,
        lastActiveAt: Date.now(),
        idleSleepMinutes,
        env: record.environment,
        config,
        state: {
          tabId: payload.tabId,
          connectionId: payload.connectionId,
          url: payload.url || config.url,
          title: record.connection.name,
          canGoBack: false,
          canGoForward: false,
          isLoading: false,
          sleeping: false
        }
      }
      this.views.set(payload.tabId, entry)
    } else {
      entry.bounds = payload.bounds
      entry.visible = true
      entry.pinned = payload.pinned
      entry.lastActiveAt = Date.now()
      entry.env = record.environment
      entry.config = config
      entry.idleSleepMinutes = idleSleepMinutes
    }

    if (!entry.view) {
      await this.createViewInstance(entry)
    } else {
      this.applyVisibilityAndBounds(entry)
    }

    this.emitState(entry.state)
    return entry.state
  }

  syncBounds(tabId: string, bounds: WebViewBounds): void {
    const entry = this.views.get(tabId)
    if (!entry) return
    entry.bounds = bounds
    if (bounds.width > 0 && bounds.height > 0) {
      entry.visible = true
      entry.lastActiveAt = Date.now()
    } else {
      entry.visible = false
    }
    this.applyVisibilityAndBounds(entry)
  }

  hide(tabId: string): void {
    const entry = this.views.get(tabId)
    if (!entry) return
    entry.visible = false
    this.applyVisibilityAndBounds(entry)
  }

  setPinned(tabId: string, pinned: boolean): void {
    const entry = this.views.get(tabId)
    if (!entry) return
    entry.pinned = pinned
  }

  async navigate(tabId: string, url: string): Promise<void> {
    const entry = this.views.get(tabId)
    if (!entry) return
    entry.state.url = url
    entry.lastActiveAt = Date.now()
    if (!entry.view) {
      await this.createViewInstance(entry)
      return
    }
    await entry.view.webContents.loadURL(url)
  }

  reload(tabId: string): void {
    const entry = this.views.get(tabId)
    if (!entry) return
    entry.lastActiveAt = Date.now()
    if (!entry.view) {
      void this.createViewInstance(entry)
      return
    }
    entry.view.webContents.reload()
  }

  goBack(tabId: string): void {
    const entry = this.views.get(tabId)
    if (entry?.view?.webContents.navigationHistory.canGoBack()) {
      entry.view.webContents.navigationHistory.goBack()
    }
  }

  goForward(tabId: string): void {
    const entry = this.views.get(tabId)
    if (entry?.view?.webContents.navigationHistory.canGoForward()) {
      entry.view.webContents.navigationHistory.goForward()
    }
  }

  findInPage(tabId: string, text: string, forward = true, findNext = false): void {
    const entry = this.views.get(tabId)
    if (!entry?.view || !text) return
    entry.view.webContents.findInPage(text, { forward, findNext })
  }

  stopFindInPage(tabId: string): void {
    const entry = this.views.get(tabId)
    if (!entry?.view) return
    entry.view.webContents.stopFindInPage('clearSelection')
    entry.state.findMatches = undefined
    this.emitState(entry.state)
  }

  openDevTools(tabId: string): void {
    const entry = this.views.get(tabId)
    if (!entry?.view) return
    entry.view.webContents.openDevTools({ mode: 'detach' })
  }

  async clearSession(tabId: string): Promise<void> {
    const entry = this.views.get(tabId)
    if (!entry) return
    const partitionId = this.sessionManager.resolvePartitionId(
      entry.env,
      entry.connectionId,
      entry.config
    )
    await this.sessionManager.clearPartition(partitionId)
    entry.view?.webContents.reload()
  }

  /**
   * Captures live snapshots of visible WebContentsViews and hides them while modals/menus
   * are open (solving Electron WebContentsView z-index occlusion cleanly).
   */
  async setOverlayDepth(depth: number): Promise<void> {
    const prevDepth = this.overlayDepth
    this.overlayDepth = Math.max(0, depth)

    if (prevDepth === 0 && this.overlayDepth > 0) {
      for (const entry of this.views.values()) {
        if (entry.visible && entry.view && !entry.view.webContents.isDestroyed()) {
          try {
            const img = await entry.view.webContents.capturePage()
            entry.state.snapshotDataUrl = img.toDataURL()
            this.emitState(entry.state)
          } catch {
            // Best-effort snapshot
          }
          if (this.overlayDepth > 0 && entry.view && !entry.view.webContents.isDestroyed()) {
            entry.view.setVisible(false)
          }
        }
      }
    } else if (prevDepth > 0 && this.overlayDepth === 0) {
      for (const entry of this.views.values()) {
        if (entry.state.snapshotDataUrl && !entry.state.sleeping) {
          entry.state.snapshotDataUrl = undefined
          this.emitState(entry.state)
        }
        this.applyVisibilityAndBounds(entry)
      }
    }
  }

  async sleep(tabId: string): Promise<void> {
    const entry = this.views.get(tabId)
    if (!entry || !entry.view) return

    try {
      const img = await entry.view.webContents.capturePage()
      entry.state.snapshotDataUrl = img.toDataURL()
    } catch {
      // Ignore capture error if hidden
    }

    if (!this.mainWindow.isDestroyed()) {
      this.mainWindow.contentView.removeChildView(entry.view)
    }
    if (!entry.view.webContents.isDestroyed()) {
      entry.view.webContents.close()
    }
    entry.view = null
    entry.state.sleeping = true
    entry.state.isLoading = false
    this.emitState(entry.state)
  }

  async wake(tabId: string): Promise<void> {
    const entry = this.views.get(tabId)
    if (!entry) return
    entry.lastActiveAt = Date.now()
    if (!entry.view) {
      await this.createViewInstance(entry)
    } else {
      this.applyVisibilityAndBounds(entry)
    }
  }

  destroy(tabId: string): void {
    const entry = this.views.get(tabId)
    if (!entry) return
    if (entry.view) {
      if (!this.mainWindow.isDestroyed()) {
        this.mainWindow.contentView.removeChildView(entry.view)
      }
      if (!entry.view.webContents.isDestroyed()) {
        entry.view.webContents.close()
      }
    }
    this.views.delete(tabId)
  }

  private async reapIdleViews(): Promise<void> {
    const now = Date.now()
    for (const entry of this.views.values()) {
      if (!entry.view || entry.visible || entry.pinned) continue
      if (entry.idleSleepMinutes <= 0) continue
      const idleMs = now - entry.lastActiveAt
      if (idleMs >= entry.idleSleepMinutes * 60_000) {
        await this.sleep(entry.tabId)
      }
    }
  }
}
