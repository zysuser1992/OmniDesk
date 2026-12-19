import crypto from 'crypto'
import type {
  ConnectionSecrets,
  EncryptedBackupEnvelope,
  ExportBackupPlainPayload
} from '@shared/types'

export interface KeychainAdapter {
  isAvailable(): boolean
  encrypt(plaintext: string): string
  decrypt(encoded: string): string
}

/**
 * Fallback obfuscator only used when OS keychain (Electron safeStorage) is unavailable
 * (e.g. headless CI / Linux without keyring / unit tests).
 */
const FALLBACK_PREFIX = 'plain-b64:'
const SAFE_PREFIX = 'safe-b64:'

export function createElectronKeychainAdapter(safeStorage?: {
  isEncryptionAvailable(): boolean
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
}): KeychainAdapter {
  return {
    isAvailable(): boolean {
      try {
        return Boolean(safeStorage && safeStorage.isEncryptionAvailable())
      } catch {
        return false
      }
    },
    encrypt(plaintext: string): string {
      if (safeStorage && safeStorage.isEncryptionAvailable()) {
        const buf = safeStorage.encryptString(plaintext)
        return `${SAFE_PREFIX}${buf.toString('base64')}`
      }
      return `${FALLBACK_PREFIX}${Buffer.from(plaintext, 'utf8').toString('base64')}`
    },
    decrypt(encoded: string): string {
      if (!encoded) return ''
      if (encoded.startsWith(SAFE_PREFIX)) {
        if (!safeStorage || !safeStorage.isEncryptionAvailable()) {
          throw new Error('OS Keychain (safeStorage) is unavailable to decrypt stored secrets')
        }
        const raw = Buffer.from(encoded.slice(SAFE_PREFIX.length), 'base64')
        return safeStorage.decryptString(raw)
      }
      if (encoded.startsWith(FALLBACK_PREFIX)) {
        return Buffer.from(encoded.slice(FALLBACK_PREFIX.length), 'base64').toString('utf8')
      }
      return encoded
    }
  }
}

export function encryptSecrets(
  secrets: ConnectionSecrets | undefined,
  keychain: KeychainAdapter
): string | null {
  if (!secrets) return null
  const cleaned: Record<string, string> = {}
  for (const [k, v] of Object.entries(secrets)) {
    if (typeof v === 'string' && v.length > 0) {
      cleaned[k] = v
    }
  }
  if (Object.keys(cleaned).length === 0) return null
  return keychain.encrypt(JSON.stringify(cleaned))
}

export function decryptSecrets(
  secretRef: string | null | undefined,
  keychain: KeychainAdapter
): ConnectionSecrets {
  if (!secretRef) return {}
  try {
    const json = keychain.decrypt(secretRef)
    const parsed = JSON.parse(json) as ConnectionSecrets
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * Full encrypted backup using scrypt key derivation + AES-256-GCM authenticated encryption.
 */
export function encryptBackupWithPassphrase(
  payload: ExportBackupPlainPayload,
  passphrase: string
): EncryptedBackupEnvelope {
  if (!passphrase || passphrase.length < 4) {
    throw new Error('Backup passphrase must be at least 4 characters')
  }
  const salt = crypto.randomBytes(16)
  const iv = crypto.randomBytes(12)
  const key = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 })
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8')
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const authTag = cipher.getAuthTag()

  return {
    format: 'omnidesk-encrypted-backup',
    version: 1,
    kdf: 'scrypt',
    cipher: 'aes-256-gcm',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: encrypted.toString('base64')
  }
}

export function decryptBackupWithPassphrase(
  envelope: EncryptedBackupEnvelope,
  passphrase: string
): ExportBackupPlainPayload {
  if (envelope?.format !== 'omnidesk-encrypted-backup' || envelope.version !== 1) {
    throw new Error('Invalid or unsupported OmniDesk encrypted backup file')
  }
  const salt = Buffer.from(envelope.salt, 'base64')
  const iv = Buffer.from(envelope.iv, 'base64')
  const authTag = Buffer.from(envelope.authTag, 'base64')
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64')
  const key = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 })

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(authTag)
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()])
    return JSON.parse(decrypted.toString('utf8')) as ExportBackupPlainPayload
  } catch {
    throw new Error('Decryption failed: incorrect passphrase or corrupted backup file')
  }
}
