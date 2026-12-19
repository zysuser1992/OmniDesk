import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createElectronKeychainAdapter,
  decryptBackupWithPassphrase,
  encryptBackupWithPassphrase
} from '../src/main/storage/crypto'
import { OmniStore } from '../src/main/storage/database'

const tmpDirs: string[] = []

function makeTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-test-'))
  tmpDirs.push(dir)
  return path.join(dir, 'test.sqlite')
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('OmniStore SQLite Vault & Dual-Mode Export/Import', () => {
  it('seeds default environments and encrypts/preserves connection secrets', async () => {
    const dbPath = makeTempDbPath()
    const keychain = createElectronKeychainAdapter(undefined)
    const store = new OmniStore(dbPath, keychain)
    await store.init()

    const envs = store.listEnvironments()
    expect(envs.map((e) => e.name)).toEqual(['DEV', 'TEST', 'PROD'])
    expect(envs.find((e) => e.name === 'PROD')?.isProd).toBe(true)

    const saved = store.saveConnection({
      envId: 'env_prod',
      folderId: null,
      type: 'postgres',
      name: 'Orders PG',
      tags: ['orders'],
      config: { host: '10.0.0.10', port: 5432, username: 'reader', database: 'orders' },
      secrets: { password: 'super-secret-password' }
    })

    expect(saved.hasSecrets).toBe(true)
    expect((saved as unknown as Record<string, unknown>).secrets).toBeUndefined()

    // Editing without supplying a new password preserves existing secret
    store.saveConnection({
      id: saved.id,
      envId: 'env_prod',
      folderId: null,
      type: 'postgres',
      name: 'Orders PG Renamed',
      tags: ['orders', 'prod'],
      config: { host: '10.0.0.10', port: 5432, username: 'reader', database: 'orders' }
    })

    const internal = store.getConnectionWithSecrets(saved.id)
    expect(internal?.connection.name).toBe('Orders PG Renamed')
    expect(internal?.secrets.password).toBe('super-secret-password')

    store.close()
  })

  it('exports desensitized template without leaking secrets and restores encrypted backup with secrets', async () => {
    const srcStore = new OmniStore(makeTempDbPath(), createElectronKeychainAdapter(undefined))
    await srcStore.init()

    const conn = srcStore.saveConnection({
      envId: 'env_dev',
      folderId: null,
      type: 'mysql',
      name: 'Billing MySQL',
      tags: ['billing'],
      config: { host: '10.1.2.3', port: 3306, username: 'devuser', database: 'billing' },
      secrets: { password: 'my-secret-db-password', sshPassword: 'my-ssh-password' }
    })

    // 1. Desensitized Template Export
    const template = srcStore.exportTemplate()
    const templateJson = JSON.stringify(template)
    expect(templateJson).not.toContain('my-secret-db-password')
    expect(templateJson).not.toContain('my-ssh-password')
    expect(template.connections.some((c) => c.name === 'Billing MySQL')).toBe(true)

    // 2. Encrypted Full Backup Export & Restore
    const envelope = srcStore.exportEncryptedBackup('correct-horse-passphrase')
    expect(envelope.format).toBe('omnidesk-encrypted-backup')
    expect(envelope.ciphertext).not.toContain('my-secret-db-password')

    // Wrong passphrase must fail
    expect(() => decryptBackupWithPassphrase(envelope, 'wrong-passphrase')).toThrow()

    // Correct passphrase restores full credentials into a brand new store
    const dstStore = new OmniStore(makeTempDbPath(), createElectronKeychainAdapter(undefined))
    await dstStore.init()
    const result = dstStore.importEncryptedBackup(envelope, 'correct-horse-passphrase')
    expect(result.connectionsImported).toBeGreaterThanOrEqual(1)

    const restored = dstStore.getConnectionWithSecrets(conn.id)
    expect(restored?.secrets.password).toBe('my-secret-db-password')
    expect(restored?.secrets.sshPassword).toBe('my-ssh-password')

    // Also verify raw encryptBackupWithPassphrase rejects short passphrases
    expect(() =>
      encryptBackupWithPassphrase(
        {
          format: 'omnidesk-backup',
          version: 1,
          exportedAt: new Date().toISOString(),
          environments: [],
          folders: [],
          connections: [],
          savedQueries: []
        },
        '12'
      )
    ).toThrow()

    srcStore.close()
    dstStore.close()
  })

  it('preserves child connections and folders when renaming folders or updating environments', async () => {
    const store = new OmniStore(makeTempDbPath(), createElectronKeychainAdapter(undefined))
    await store.init()

    const folder = store.saveFolder({ envId: 'env_dev', name: 'Original Folder', sortOrder: 3 })
    const conn = store.saveConnection({
      envId: 'env_dev',
      folderId: folder.id,
      type: 'mysql',
      name: 'Folder DB',
      tags: [],
      config: { host: '127.0.0.1', port: 3306, username: 'root' }
    })

    // Rename folder (must NOT fire ON DELETE SET NULL on connections.folder_id)
    const renamed = store.saveFolder({ id: folder.id, envId: 'env_dev', name: 'Renamed Folder' })
    expect(renamed.name).toBe('Renamed Folder')
    expect(renamed.sortOrder).toBe(3)

    const connAfterFolderRename = store.listConnections().find((c) => c.id === conn.id)
    expect(connAfterFolderRename?.folderId).toBe(folder.id)

    // Edit environment (must NOT fire ON DELETE CASCADE on folders or connections)
    store.saveEnvironment({ id: 'env_dev', name: 'DEV-Updated', color: '#10b981' })
    expect(store.listFolders().some((f) => f.id === folder.id && f.name === 'Renamed Folder')).toBe(
      true
    )
    expect(store.listConnections().find((c) => c.id === conn.id)?.folderId).toBe(folder.id)

    store.close()
  })
})
