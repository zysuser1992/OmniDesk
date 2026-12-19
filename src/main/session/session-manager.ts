import { session, type Session } from 'electron'
import type { Environment, WebViewConnectionConfig } from '@shared/types'

export class SessionManager {
  private trustedPartitions = new Set<string>()
  private configuredPartitions = new Set<string>()

  resolvePartitionId(env: Environment, connectionId: string, config: WebViewConnectionConfig): string {
    if (config.isolationMode === 'connection') {
      return `persist:conn-${connectionId}`
    }
    return env.webviewPartitionId || `persist:env-${env.id}`
  }

  async ensureSession(
    env: Environment,
    connectionId: string,
    config: WebViewConnectionConfig
  ): Promise<Session> {
    const partitionId = this.resolvePartitionId(env, connectionId, config)
    const ses = session.fromPartition(partitionId)

    // Configure per-environment proxy
    if (env.proxyConfig?.enabled && env.proxyConfig.host && env.proxyConfig.port) {
      const scheme = env.proxyConfig.type === 'socks5' ? 'socks5' : 'http'
      const proxyRules = `${scheme}://${env.proxyConfig.host}:${env.proxyConfig.port}`
      await ses.setProxy({
        proxyRules,
        proxyBypassRules: env.proxyConfig.bypassRules || '<local>,localhost,127.0.0.1'
      })
    } else if (this.configuredPartitions.has(partitionId)) {
      await ses.setProxy({ mode: 'system' })
    }

    // Configure self-signed HTTPS certificate trust
    if (config.trustSelfSignedCert) {
      this.trustedPartitions.add(partitionId)
      ses.setCertificateVerifyProc((_request, callback) => {
        callback(0) // 0 = trust certificate
      })
    } else if (!this.trustedPartitions.has(partitionId)) {
      ses.setCertificateVerifyProc((_request, callback) => {
        callback(-3) // -3 = use Chromium default verification
      })
    }

    this.configuredPartitions.add(partitionId)
    return ses
  }

  async clearPartition(partitionId: string): Promise<void> {
    const ses = session.fromPartition(partitionId)
    await ses.clearStorageData()
    await ses.clearCache()
  }
}
