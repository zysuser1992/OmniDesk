export interface KafkaTopicInfo {
  name: string
  partitions: number
  replicationFactor?: number
}

export interface KafkaPartitionOffset {
  partition: number
  high: string
  low: string
  offset: string
}

export interface KafkaConsumerGroupSummary {
  groupId: string
  protocolType: string
}

export interface KafkaPartitionLag {
  partition: number
  currentOffset: string
  logEndOffset: string
  lag: number
}

export interface KafkaConsumerGroupLag {
  groupId: string
  topic: string
  totalLag: number
  partitions: KafkaPartitionLag[]
}

export interface KafkaMessageRecord {
  topic: string
  partition: number
  offset: string
  timestamp: string
  key: string | null
  value: string | null
  headers: Record<string, string>
}

export interface KafkaConsumeRequest {
  connectionId: string
  topic: string
  limit?: number
  keyFilter?: string
  valueFilter?: string
  fromTimestamp?: number
  fromBeginning?: boolean
}

export interface KafkaProduceRequest {
  connectionId: string
  topic: string
  key?: string
  value: string
  partition?: number
  headers?: Record<string, string>
  confirmedWrite?: boolean
}

export interface KafkaProduceResult {
  ok: boolean
  needsConfirmation?: boolean
  reason?: string
  partition?: number
  baseOffset?: string
}
