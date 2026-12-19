import type { NativeDbType } from '@shared/types'
import { TunnelPool } from '../network/tunnel-pool'
import { MySqlDorisAdapter } from './mysql-doris'
import { PostgresAdapter } from './postgres'
import { OracleThinAdapter } from './oracle'
import { KafkaAdapter } from './kafka'
import type { DatabaseAdapter } from './types'

export class AdapterRegistry {
  readonly tunnelPool = new TunnelPool()
  private dbAdapters = new Map<NativeDbType, DatabaseAdapter>()
  readonly kafkaAdapter: KafkaAdapter

  constructor() {
    this.registerDbAdapter(new MySqlDorisAdapter('mysql', this.tunnelPool))
    this.registerDbAdapter(new MySqlDorisAdapter('doris', this.tunnelPool))
    this.registerDbAdapter(new PostgresAdapter(this.tunnelPool))
    this.registerDbAdapter(new OracleThinAdapter(this.tunnelPool))
    this.kafkaAdapter = new KafkaAdapter(this.tunnelPool)
  }

  registerDbAdapter(adapter: DatabaseAdapter): void {
    this.dbAdapters.set(adapter.type, adapter)
  }

  getDbAdapter(type: string): DatabaseAdapter {
    const adapter = this.dbAdapters.get(type as NativeDbType)
    if (!adapter) {
      throw new Error(`No native database adapter registered for type "${type}"`)
    }
    return adapter
  }

  async disposeConnection(connectionId: string): Promise<void> {
    await Promise.all(
      [...this.dbAdapters.values()].map((adapter) => adapter.disposeConnection(connectionId))
    )
    this.kafkaAdapter.disposeConnection(connectionId)
  }
}
