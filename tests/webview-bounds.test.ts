import { describe, expect, it } from 'vitest'
import { resolveNativeWebViewBounds } from '@shared/utils/webview-bounds'

describe('WebContentsView native bounds conversion', () => {
  it('maps 1:1 at 100% zoom without overlapping the 268px sidebar', () => {
    const rect = resolveNativeWebViewBounds(
      { x: 268, y: 74, width: 1212, height: 822 },
      1,
      1480,
      920
    )
    expect(rect).toEqual({ x: 268, y: 74, width: 1212, height: 822 })
  })

  it('scales CSS bounds by renderer zoomFactor > 1 so WebView never overlaps sidebar', () => {
    // At 125% zoom, a 268px CSS sidebar occupies 335 DIP pixels on screen.
    const rect = resolveNativeWebViewBounds(
      { x: 268, y: 74, width: 916, height: 642 },
      1.25,
      1480,
      920
    )
    expect(rect.x).toBe(335)
    expect(rect.y).toBe(93)
    expect(rect.x + rect.width).toBeLessThanOrEqual(1480)
    expect(rect.y + rect.height).toBeLessThanOrEqual(920)
  })

  it('rounds x/y up and right/bottom down for fractional zoom factors and clamps to window', () => {
    const rect = resolveNativeWebViewBounds(
      { x: 268.1, y: 74.2, width: 1300, height: 900 },
      1.1,
      1480,
      920
    )
    expect(rect.x).toBe(Math.ceil(268.1 * 1.1))
    expect(rect.y).toBe(Math.ceil(74.2 * 1.1))
    expect(rect.x + rect.width).toBeLessThanOrEqual(1480)
    expect(rect.y + rect.height).toBeLessThanOrEqual(920)
  })
})
