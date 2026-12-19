import crypto from 'crypto'
import { Kafka, logLevel, type SASLOptions } from 'kafkajs'
import type {
  ConnectionTestResult,
  KafkaConnectionConfig,
  KafkaConsumeRequest,
  KafkaConsumerGroupLag,
  KafkaConsumerGroupSummary,
  KafkaMessageRecord,
  KafkaPartitionOffset,
  KafkaProduceRequest,
  KafkaProduceResult,
  KafkaTopicInfo
} from '@shared/types'
import type { WorkerConnectionContext } from '@shared/worker-protocol'
import type { TunnelPool } from '../../network/tunnel-pool'

export class KafkaAdapter {
  private tunnelPool: TunnelPool
  private clients = new Map<string, Kafka>()

  constructor(tunnelPool: TunnelPool) {
    this.tunnelPool = tunnelPool
  }

  private getClient(ctx: WorkerConnectionContext): Kafka {
    const existing = this.clients.get(ctx.connection.id)
    if (existing) return existing

    const cfg = ctx.connection.config as KafkaConnectionConfig
    let sasl: SASLOptions | undefined
    if (cfg.saslMechanism && cfg.saslMechanism !== 'none' && cfg.saslUsername) {
      sasl = {
        mechanism: cfg.saslMechanism,
        username: cfg.saslUsername,
        password: ctx.secrets.saslPassword || ''
      } as SASLOptions
    }

    const socketFactory = this.tunnelPool.createKafkaSocketFactory({
      ssh: cfg.ssh,
      proxy: ctx.environment.proxyConfig,
      secrets: ctx.secrets
    })

    const client = new Kafka({
      clientId: cfg.clientId || `omnidesk-${ctx.connection.id.slice(0, 8)}`,
      brokers: cfg.brokers.filter((b) => b.trim().length > 0),
      ssl: cfg.ssl ? { rejectUnauthorized: cfg.sslRejectUnauthorized ?? false } : undefined,
      sasl,
      connectionTimeout: 12_000,
      requestTimeout: 25_000,
      logLevel: logLevel.NOTHING,
      socketFactory: socketFactory as never
    })

    this.clients.set(ctx.connection.id, client)
    return client
  }

  async testConnection(ctx: WorkerConnectionContext): Promise<ConnectionTestResult> {
    const start = Date.now()
    const admin = this.getClient(ctx).admin()
    try {
      await admin.connect()
      const cluster = await admin.describeCluster()
      return {
        ok: true,
        latencyMs: Date.now() - start,
        serverVersion: `Cluster ${cluster.clusterId || 'connected'} (${cluster.brokers.length} brokers)`,
        message: `Connected to Kafka cluster (${cluster.brokers.length} broker(s))`
      }
    } catch (err) {
      this.clients.delete(ctx.connection.id)
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : String(err)
      }
    } finally {
      await admin.disconnect().catch(() => {})
    }
  }

  async listTopics(ctx: WorkerConnectionContext): Promise<KafkaTopicInfo[]> {
    const admin = this.getClient(ctx).admin()
    await admin.connect()
    try {
      const names = await admin.listTopics()
      if (names.length === 0) return []
      const meta = await admin.fetchTopicMetadata({ topics: names })
      return meta.topics
        .map((t) => ({
          name: t.name,
          partitions: t.partitions.length,
          replicationFactor: t.partitions[0]?.replicas.length
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
    } finally {
      await admin.disconnect().catch(() => {})
    }
  }

  async getTopicOffsets(
    ctx: WorkerConnectionContext,
    topic: string
  ): Promise<KafkaPartitionOffset[]> {
    const admin = this.getClient(ctx).admin()
    await admin.connect()
    try {
      const offsets = await admin.fetchTopicOffsets(topic)
      return offsets
        .map((o) => ({
          partition: o.partition,
          high: o.high,
          low: o.low,
          offset: o.offset
        }))
        .sort((a, b) => a.partition - b.partition)
    } finally {
      await admin.disconnect().catch(() => {})
    }
  }

  async listConsumerGroups(ctx: WorkerConnectionContext): Promise<KafkaConsumerGroupSummary[]> {
    const admin = this.getClient(ctx).admin()
    await admin.connect()
    try {
      const res = await admin.listGroups()
      return res.groups
        .map((g) => ({
          groupId: g.groupId,
          protocolType: g.protocolType
        }))
        .sort((a, b) => a.groupId.localeCompare(b.groupId))
    } finally {
      await admin.disconnect().catch(() => {})
    }
  }

  async getConsumerGroupLag(
    ctx: WorkerConnectionContext,
    groupId: string,
    topic: string
  ): Promise<KafkaConsumerGroupLag> {
    const admin = this.getClient(ctx).admin()
    await admin.connect()
    try {
      const [topicOffsets, groupOffsetsList] = await Promise.all([
        admin.fetchTopicOffsets(topic),
        admin.fetchOffsets({ groupId, topics: [topic] })
      ])

      const groupPartitions = groupOffsetsList[0]?.partitions ?? []
      const groupByPart = new Map(groupPartitions.map((p) => [p.partition, p.offset]))

      let totalLag = 0
      const partitions = topicOffsets
        .map((o) => {
          const end = BigInt(o.high || '0')
          const curStr = groupByPart.get(o.partition) ?? '-1'
          const cur = BigInt(curStr)
          const lag = cur < 0n ? Number(end - BigInt(o.low || '0')) : Number(end > cur ? end - cur : 0n)
          totalLag += Math.max(0, lag)
          return {
            partition: o.partition,
            currentOffset: curStr,
            logEndOffset: o.high,
            lag: Math.max(0, lag)
          }
        })
        .sort((a, b) => a.partition - b.partition)

      return {
        groupId,
        topic,
        totalLag,
        partitions
      }
    } finally {
      await admin.disconnect().catch(() => {})
    }
  }

  async fetchMessages(
    ctx: WorkerConnectionContext,
    request: KafkaConsumeRequest
  ): Promise<KafkaMessageRecord[]> {
    const limit = Math.min(Math.max(request.limit ?? 50, 1), 500)
    const kafka = this.getClient(ctx)
    const admin = kafka.admin()
    await admin.connect()

    let targetOffsets: Array<{ partition: number; offset: string; high: string }> = []
    try {
      const highOffsets = await admin.fetchTopicOffsets(request.topic)
      if (request.fromTimestamp) {
        const tsOffsets = await admin.fetchTopicOffsetsByTimestamp(
          request.topic,
          request.fromTimestamp
        )
        const highMap = new Map(highOffsets.map((o) => [o.partition, o.high]))
        targetOffsets = tsOffsets
          .filter((o) => o.offset !== '-1')
          .map((o) => ({
            partition: o.partition,
            offset: o.offset,
            high: highMap.get(o.partition) ?? '0'
          }))
      } else {
        targetOffsets = highOffsets
          .filter((o) => BigInt(o.high) > BigInt(o.low))
          .map((o) => {
            const high = BigInt(o.high)
            const low = BigInt(o.low)
            const start = request.fromBeginning
              ? low
              : high - BigInt(limit) > low
                ? high - BigInt(limit)
                : low
            return {
              partition: o.partition,
              offset: start.toString(),
              high: o.high
            }
          })
      }
    } finally {
      await admin.disconnect().catch(() => {})
    }

    if (targetOffsets.length === 0) return []

    const groupId = `omnidesk-inspect-${crypto.randomUUID().slice(0, 8)}`
    const consumer = kafka.consumer({ groupId })
    const collected: KafkaMessageRecord[] = []
    const keyFilterLower = request.keyFilter?.trim().toLowerCase()
    const valFilterLower = request.valueFilter?.trim().toLowerCase()

    await consumer.connect()
    try {
      await consumer.subscribe({ topic: request.topic, fromBeginning: false })

      await new Promise<void>((resolve, reject) => {
        let settled = false
        const finish = () => {
          if (settled) return
          settled = true
          clearTimeout(maxWaitTimer)
          clearTimeout(idleTimer)
          resolve()
        }

        const maxWaitTimer = setTimeout(finish, 12_000)
        let idleTimer = setTimeout(finish, 3_500)
        const bumpIdle = () => {
          clearTimeout(idleTimer)
          idleTimer = setTimeout(finish, 1_500)
        }

        const partitionEndMap = new Map(targetOffsets.map((o) => [o.partition, BigInt(o.high)]))
        const donePartitions = new Set<number>()

        consumer
          .run({
            autoCommit: false,
            eachMessage: async ({ topic, partition, message }) => {
              bumpIdle()
              const key = message.key ? message.key.toString('utf8') : null
              const value = message.value ? message.value.toString('utf8') : null

              const headers: Record<string, string> = {}
              if (message.headers) {
                for (const [hk, hv] of Object.entries(message.headers)) {
                  headers[hk] = Buffer.isBuffer(hv) ? hv.toString('utf8') : String(hv ?? '')
                }
              }

              const keyOk = !keyFilterLower || (key ?? '').toLowerCase().includes(keyFilterLower)
              const valOk = !valFilterLower || (value ?? '').toLowerCase().includes(valFilterLower)

              if (keyOk && valOk && collected.length < limit) {
                collected.push({
                  topic,
                  partition,
                  offset: message.offset,
                  timestamp: message.timestamp,
                  key,
                  value,
                  headers
                })
              }

              const targetHigh = partitionEndMap.get(partition)
              if (targetHigh !== undefined && BigInt(message.offset) + 1n >= targetHigh) {
                donePartitions.add(partition)
              }

              if (collected.length >= limit || donePartitions.size >= partitionEndMap.size) {
                finish()
              }
            }
          })
          .catch((err) => {
            if (!settled) {
              settled = true
              clearTimeout(maxWaitTimer)
              clearTimeout(idleTimer)
              reject(err)
            }
          })

        // Seek each partition after group join starts
        setTimeout(() => {
          for (const t of targetOffsets) {
            try {
              consumer.seek({ topic: request.topic, partition: t.partition, offset: t.offset })
            } catch {
              // ignore if consumer already stopped
            }
          }
        }, 300)
      })
    } finally {
      await consumer.stop().catch(() => {})
      await consumer.disconnect().catch(() => {})
    }

    return collected.sort((a, b) => Number(b.timestamp) - Number(a.timestamp))
  }

  async produceMessage(
    ctx: WorkerConnectionContext,
    request: KafkaProduceRequest
  ): Promise<KafkaProduceResult> {
    if ((ctx.environment.isProd || ctx.environment.defaultReadOnly) && !request.confirmedWrite) {
      return {
        ok: false,
        needsConfirmation: true,
        reason: `Sending a Kafka message to topic "${request.topic}" in ${ctx.environment.name} requires explicit confirmation.`
      }
    }

    const producer = this.getClient(ctx).producer()
    await producer.connect()
    try {
      const metadata = await producer.send({
        topic: request.topic,
        messages: [
          {
            key: request.key || undefined,
            value: request.value,
            partition: request.partition,
            headers: request.headers
          }
        ]
      })
      const first = metadata[0]
      return {
        ok: true,
        partition: first?.partition,
        baseOffset: first?.baseOffset
      }
    } finally {
      await producer.disconnect().catch(() => {})
    }
  }

  disposeConnection(connectionId: string): void {
    this.clients.delete(connectionId)
  }
}
