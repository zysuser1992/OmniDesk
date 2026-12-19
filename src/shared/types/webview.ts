export interface WebViewBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface WebViewAttachPayload {
  tabId: string
  connectionId: string
  envId: string
  url: string
  bounds: WebViewBounds
  pinned: boolean
}

export interface WebViewState {
  tabId: string
  connectionId: string
  url: string
  title: string
  canGoBack: boolean
  canGoForward: boolean
  isLoading: boolean
  sleeping: boolean
  snapshotDataUrl?: string
  lastError?: string
  findMatches?: {
    activeMatchOrdinal: number
    matches: number
  }
}
