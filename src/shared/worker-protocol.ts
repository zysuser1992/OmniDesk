import type {
  Connection,
  ConnectionSecrets,
  Environment
} from './types'

export interface WorkerConnectionContext {
  connection: Connection
  secrets: ConnectionSecrets
  environment: Environment
}

export type WorkerMethod =
  | 'db.testConnection'
  | 'db.listDatabases'
  | 'db.listTables'
  | 'db.describeTable'
  | 'db.analyzeSql'
  | 'db.executeQuery'
  | 'db.cancelQuery'
  | 'db.updateRow'
  | 'db.exportResult'
  | 'kafka.testConnection'
  | 'kafka.listTopics'
  | 'kafka.getTopicOffsets'
  | 'kafka.listConsumerGroups'
  | 'kafka.getConsumerGroupLag'
  | 'kafka.fetchMessages'
  | 'kafka.produceMessage'
  | 'worker.disposeConnection'

export interface WorkerRequestMessage {
  id: string
  method: WorkerMethod
  payload: unknown
}

export interface WorkerResponseMessage {
  id: string
  ok: boolean
  data?: unknown
  error?: string
}
