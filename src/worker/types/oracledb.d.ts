declare module 'oracledb' {
  export interface PoolAttributes {
    user?: string
    password?: string
    connectString?: string
    poolMin?: number
    poolMax?: number
    poolIncrement?: number
  }

  export interface ExecuteOptions {
    maxRows?: number
    autoCommit?: boolean
    outFormat?: number
  }

  export interface Metadata<T = unknown> {
    name: string
    dbTypeName?: string
    fetchType?: T
  }

  export interface Result<T = Record<string, unknown>> {
    rows?: T[]
    metaData?: Metadata[]
    rowsAffected?: number
  }

  export interface Connection {
    oracleServerVersionString?: string
    execute<T = Record<string, unknown>>(
      sql: string,
      bindParams?: Record<string, unknown> | unknown[],
      options?: ExecuteOptions
    ): Promise<Result<T>>
    close(): Promise<void>
  }

  export interface Pool {
    getConnection(): Promise<Connection>
    close(drainTime?: number): Promise<void>
  }

  const oracledb: {
    OUT_FORMAT_OBJECT: number
    outFormat: number
    createPool(config: PoolAttributes): Promise<Pool>
  }

  export default oracledb
}
