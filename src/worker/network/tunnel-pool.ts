import fs from 'fs'
import net from 'net'
import tls from 'tls'
import { Client as SshClient, type ConnectConfig } from 'ssh2'
import { SocksClient } from 'socks'
import type { ConnectionSecrets, ProxyConfig, SshTunnelConfig } from '@shared/types'

export interface LocalForwardHandle {
  localHost: string
  localPort: number
  close: () => Promise<void>
}

interface CachedSshEntry {
  client: SshClient
  ready: Promise<SshClient>
  refCount: number
}

export class TunnelPool {
  private sshClients = new Map<string, CachedSshEntry>()

  private makeKey(ssh: SshTunnelConfig, secrets: ConnectionSecrets): string {
    return [
      ssh.host,
      ssh.port,
      ssh.username,
      ssh.authType,
      ssh.privateKeyPath || '',
      secrets.sshPassword ? 'pw' : '',
      secrets.sshPrivateKey ? 'pk' : ''
    ].join('|')
  }

  private buildConnectConfig(ssh: SshTunnelConfig, secrets: ConnectionSecrets): ConnectConfig {
    const config: ConnectConfig = {
      host: ssh.host,
      port: ssh.port || 22,
      username: ssh.username,
      readyTimeout: 15_000,
      keepaliveInterval: 15_000
    }

    if (ssh.authType === 'privateKey') {
      let keyContent = secrets.sshPrivateKey
      if (!keyContent && ssh.privateKeyPath && fs.existsSync(ssh.privateKeyPath)) {
        keyContent = fs.readFileSync(ssh.privateKeyPath, 'utf8')
      }
      if (!keyContent) {
        throw new Error('SSH private key is missing (provide key content or valid key path)')
      }
      config.privateKey = keyContent
      if (secrets.sshPassphrase) {
        config.passphrase = secrets.sshPassphrase
      }
    } else {
      config.password = secrets.sshPassword
    }

    return config
  }

  async getSshClient(ssh: SshTunnelConfig, secrets: ConnectionSecrets): Promise<SshClient> {
    const key = this.makeKey(ssh, secrets)
    const existing = this.sshClients.get(key)
    if (existing) {
      existing.refCount++
      return existing.ready
    }

    const client = new SshClient()
    const ready = new Promise<SshClient>((resolve, reject) => {
      client.once('ready', () => resolve(client))
      client.once('error', (err) => {
        this.sshClients.delete(key)
        reject(err)
      })
      client.once('close', () => {
        this.sshClients.delete(key)
      })
      client.once('end', () => {
        this.sshClients.delete(key)
      })
      client.connect(this.buildConnectConfig(ssh, secrets))
    })

    this.sshClients.set(key, { client, ready, refCount: 1 })
    return ready
  }

  /**
   * Opens a local TCP forwarder 127.0.0.1:<ephemeral> -> targetHost:targetPort over SSH
   * or over a SOCKS5 proxy when configured.
   */
  async openLocalForward(options: {
    targetHost: string
    targetPort: number
    ssh?: SshTunnelConfig
    proxy?: ProxyConfig
    secrets: ConnectionSecrets
  }): Promise<LocalForwardHandle> {
    const { targetHost, targetPort, ssh, proxy, secrets } = options

    if (ssh?.enabled) {
      const sshClient = await this.getSshClient(ssh, secrets)
      return new Promise<LocalForwardHandle>((resolve, reject) => {
        const server = net.createServer((localSocket) => {
          sshClient.forwardOut(
            '127.0.0.1',
            localSocket.remotePort || 0,
            targetHost,
            targetPort,
            (err, stream) => {
              if (err) {
                localSocket.destroy(err)
                return
              }
              localSocket.pipe(stream).pipe(localSocket)
              localSocket.on('error', () => stream.destroy())
              stream.on('error', () => localSocket.destroy())
            }
          )
        })

        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address()
          if (!addr || typeof addr === 'string') {
            reject(new Error('Failed to bind local SSH tunnel port'))
            return
          }
          resolve({
            localHost: '127.0.0.1',
            localPort: addr.port,
            close: () =>
              new Promise<void>((res) => {
                server.close(() => res())
              })
          })
        })
      })
    }

    if (proxy?.enabled && proxy.type === 'socks5' && proxy.host && proxy.port) {
      return new Promise<LocalForwardHandle>((resolve, reject) => {
        const server = net.createServer((localSocket) => {
          SocksClient.createConnection({
            proxy: {
              host: proxy.host,
              port: proxy.port,
              type: 5,
              userId: proxy.username,
              password: secrets.proxyPassword
            },
            command: 'connect',
            destination: { host: targetHost, port: targetPort }
          })
            .then(({ socket: remoteSocket }) => {
              localSocket.pipe(remoteSocket).pipe(localSocket)
              localSocket.on('error', () => remoteSocket.destroy())
              remoteSocket.on('error', () => localSocket.destroy())
            })
            .catch((err) => {
              localSocket.destroy(err)
            })
        })

        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address()
          if (!addr || typeof addr === 'string') {
            reject(new Error('Failed to bind local SOCKS5 forwarder port'))
            return
          }
          resolve({
            localHost: '127.0.0.1',
            localPort: addr.port,
            close: () =>
              new Promise<void>((res) => {
                server.close(() => res())
              })
          })
        })
      })
    }

    throw new Error('Neither SSH tunnel nor SOCKS5 proxy is enabled')
  }

  /**
   * KafkaJS custom socketFactory that dynamically opens an SSH forwardOut channel
   * for EVERY broker host/port returned via advertised.listeners!
   */
  createKafkaSocketFactory(options: {
    ssh?: SshTunnelConfig
    proxy?: ProxyConfig
    secrets: ConnectionSecrets
  }) {
    const { ssh, proxy, secrets } = options

    if (!ssh?.enabled && !(proxy?.enabled && proxy.type === 'socks5')) {
      return undefined
    }

    return ({
      host,
      port,
      ssl,
      onConnect
    }: {
      host: string
      port: number
      ssl?: tls.ConnectionOptions
      onConnect: () => void
    }) => {
      const bridgeSocket = new net.Socket()

      const connectStream = async () => {
        if (ssh?.enabled) {
          const client = await this.getSshClient(ssh, secrets)
          return new Promise<net.Socket>((resolve, reject) => {
            client.forwardOut('127.0.0.1', 0, host, port, (err, channel) => {
              if (err) {
                reject(err)
                return
              }
              if (ssl) {
                const tlsSock = tls.connect({
                  ...(typeof ssl === 'object' ? ssl : {}),
                  socket: channel as unknown as net.Socket,
                  servername: host
                })
                tlsSock.once('secureConnect', () => resolve(tlsSock))
                tlsSock.once('error', reject)
              } else {
                resolve(channel as unknown as net.Socket)
              }
            })
          })
        }

        // SOCKS5 dynamic socket for Kafka brokers
        const { socket: socksSocket } = await SocksClient.createConnection({
          proxy: {
            host: proxy!.host,
            port: proxy!.port,
            type: 5,
            userId: proxy!.username,
            password: secrets.proxyPassword
          },
          command: 'connect',
          destination: { host, port }
        })
        if (ssl) {
          return new Promise<net.Socket>((resolve, reject) => {
            const tlsSock = tls.connect({
              ...(typeof ssl === 'object' ? ssl : {}),
              socket: socksSocket,
              servername: host
            })
            tlsSock.once('secureConnect', () => resolve(tlsSock))
            tlsSock.once('error', reject)
          })
        }
        return socksSocket
      }

      // Create a local loopback pair so KafkaJS receives a real net.Socket synchronously
      const server = net.createServer((accepted) => {
        server.close()
        connectStream()
          .then((remote) => {
            accepted.pipe(remote).pipe(accepted)
            accepted.on('error', () => remote.destroy())
            remote.on('error', () => accepted.destroy())
          })
          .catch((err) => {
            accepted.destroy(err)
          })
      })

      server.listen(0, '127.0.0.1', () => {
        const addr = server.address()
        if (!addr || typeof addr === 'string') {
          bridgeSocket.destroy(new Error('Failed to bind dynamic Kafka tunnel loopback'))
          return
        }
        bridgeSocket.connect({ host: '127.0.0.1', port: addr.port }, onConnect)
      })

      server.once('error', (err) => {
        bridgeSocket.destroy(err)
      })

      return bridgeSocket
    }
  }

  disposeAll(): void {
    for (const entry of this.sshClients.values()) {
      try {
        entry.client.end()
      } catch {
        // ignore
      }
    }
    this.sshClients.clear()
  }
}
