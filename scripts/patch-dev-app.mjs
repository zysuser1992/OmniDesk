import fs from 'fs'
import path from 'path'
import { createRequire } from 'module'

const APP_NAME = 'OmniDesk'

if (process.platform !== 'darwin') {
  process.exit(0)
}

const require = createRequire(import.meta.url)

let electronDir
try {
  electronDir = path.dirname(require.resolve('electron/package.json'))
} catch {
  process.exit(0)
}

const distDir = path.join(electronDir, 'dist')
const defaultApp = path.join(distDir, 'Electron.app')
const targetApp = path.join(distDir, `${APP_NAME}.app`)
const pathTxt = path.join(electronDir, 'path.txt')

// 1. Rename Electron.app -> OmniDesk.app so macOS Dock hover & Cmd+Tab show OmniDesk
if (fs.existsSync(defaultApp) && !fs.existsSync(targetApp)) {
  fs.renameSync(defaultApp, targetApp)
}

if (!fs.existsSync(targetApp)) {
  process.exit(0)
}

// 2. Point node_modules/electron/path.txt to OmniDesk.app/Contents/MacOS/Electron
const expectedRelPath = `${APP_NAME}.app/Contents/MacOS/Electron`
const currentRelPath = fs.existsSync(pathTxt) ? fs.readFileSync(pathTxt, 'utf8').trim() : ''
if (currentRelPath !== expectedRelPath) {
  if (fs.existsSync(pathTxt)) fs.unlinkSync(pathTxt)
  fs.writeFileSync(pathTxt, expectedRelPath, 'utf8')
}

// 3. Patch CFBundleName & CFBundleDisplayName in Info.plist so the macOS menu bar shows OmniDesk
const plistPath = path.join(targetApp, 'Contents', 'Info.plist')
if (fs.existsSync(plistPath)) {
  const original = fs.readFileSync(plistPath, 'utf8')
  const updated = original
    .replace(
      /(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*(<\/string>)/,
      `$1${APP_NAME}$2`
    )
    .replace(
      /(<key>CFBundleName<\/key>\s*<string>)[^<]*(<\/string>)/,
      `$1${APP_NAME}$2`
    )

  if (updated !== original) {
    // Unlink before writing to ensure we never mutate a hardlinked store copy
    fs.unlinkSync(plistPath)
    fs.writeFileSync(plistPath, updated, 'utf8')
    // Touch bundle mtime so macOS LaunchServices refreshes cached display name
    const now = new Date()
    fs.utimesSync(targetApp, now, now)
  }
}
