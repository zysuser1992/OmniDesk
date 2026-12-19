import type { WebViewBounds } from '../types/webview'

export interface NativeRect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Converts renderer CSS pixel bounds to native Electron contentView DIP bounds.
 * Uses ceil for x/y and floor for right/bottom so the native WebContentsView never
 * bleeds onto adjacent UI chrome (such as the left sidebar or top toolbar), even
 * under non-100% renderer zoomFactor or fractional scaling.
 */
export function resolveNativeWebViewBounds(
  bounds: WebViewBounds,
  zoomFactor: number,
  contentWidth: number,
  contentHeight: number
): NativeRect {
  const scale = Number.isFinite(zoomFactor) && zoomFactor > 0 ? zoomFactor : 1
  const maxW = Math.max(0, Math.floor(contentWidth))
  const maxH = Math.max(0, Math.floor(contentHeight))

  const x = Math.min(maxW, Math.max(0, Math.ceil(bounds.x * scale)))
  const y = Math.min(maxH, Math.max(0, Math.ceil(bounds.y * scale)))
  const right = Math.min(maxW, Math.max(x, Math.floor((bounds.x + bounds.width) * scale)))
  const bottom = Math.min(maxH, Math.max(y, Math.floor((bounds.y + bounds.height) * scale)))

  return {
    x,
    y,
    width: Math.max(0, right - x),
    height: Math.max(0, bottom - y)
  }
}
