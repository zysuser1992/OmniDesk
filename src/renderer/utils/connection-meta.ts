import type { Connection, ConnectionType, DbConnectionConfig, KafkaConnectionConfig, WebViewConnectionConfig } from '@shared/types'

export const CONNECTION_META: Record<
  ConnectionType,
  {
    label: string
    shortLabel: string
    category: 'Database' | 'Messaging' | 'Web Console'
    defaultPort?: number
    badgeClass: string
  }
> = {
  mysql: {
    label: 'MySQL',
    shortLabel: 'MYSQL',
    category: 'Database',
    defaultPort: 3306,
    badgeClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30'
  },
  doris: {
    label: 'Apache Doris',
    shortLabel: 'DORIS',
    category: 'Database',
    defaultPort: 9030,
    badgeClass: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30'
  },
  postgres: {
    label: 'PostgreSQL',
    shortLabel: 'PG',
    category: 'Database',
    defaultPort: 5432,
    badgeClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30'
  },
  oracle: {
    label: 'Oracle (12c+ Thin)',
    shortLabel: 'ORA',
    category: 'Database',
    defaultPort: 1521,
    badgeClass: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30'
  },
  kafka: {
    label: 'Kafka (Native)',
    shortLabel: 'KAFKA',
    category: 'Messaging',
    defaultPort: 9092,
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
  },
  webview: {
    label: 'Web Console (WebView)',
    shortLabel: 'WEB',
    category: 'Web Console',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
  }
}

export function isNativeDbType(type: ConnectionType): boolean {
  return type === 'mysql' || type === 'doris' || type === 'postgres' || type === 'oracle'
}

export function getConnectionSubtitle(conn: Connection): string {
  if (conn.type === 'webview') {
    const cfg = conn.config as WebViewConnectionConfig
    return cfg.url || ''
  }
  if (conn.type === 'kafka') {
    const cfg = conn.config as KafkaConnectionConfig
    return (cfg.brokers || []).join(', ')
  }
  const cfg = conn.config as DbConnectionConfig
  const base = `${cfg.host}:${cfg.port}`
  return cfg.database || cfg.serviceName ? `${base}/${cfg.database || cfg.serviceName}` : base
}

export function formatShortcut(key: string, platform?: NodeJS.Platform): string {
  const isMac = platform ? platform === 'darwin' : navigator.platform.toLowerCase().includes('mac')
  return isMac ? `⌘${key}` : `Ctrl+${key}`
}

export const ENV_COLOR_PRESETS = [
  { label: 'Dev Green', value: '#22c55e' },
  { label: 'Test Amber', value: '#f59e0b' },
  { label: 'Prod Red', value: '#ef4444' },
  { label: 'Staging Blue', value: '#3b82f6' },
  { label: 'Sandbox Cyan', value: '#06b6d4' },
  { label: 'Gray Neutral', value: '#64748b' }
]
