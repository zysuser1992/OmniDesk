import React, { useMemo, useState } from 'react'
import { CheckCircle2, FolderOpen, Plus, Trash2, X, XCircle } from 'lucide-react'
import type {
  Connection,
  ConnectionSecrets,
  ConnectionType,
  DbConnectionConfig,
  KafkaConnectionConfig,
  SshTunnelConfig,
  WebViewConnectionConfig,
  WebViewQuickLink
} from '@shared/types'
import { useWorkbenchStore } from '@renderer/stores/useWorkbenchStore'
import { CONNECTION_META, isNativeDbType } from '@renderer/utils/connection-meta'

interface Props {
  envId?: string
  folderId?: string | null
  editing?: Connection
}

const ALL_TYPES: ConnectionType[] = ['mysql', 'doris', 'postgres', 'oracle', 'kafka', 'webview']

export const ConnectionModal: React.FC<Props> = ({ envId, folderId, editing }) => {
  const { environments, folders, saveConnection, closeModal, openConnectionTab } =
    useWorkbenchStore()

  const initialType: ConnectionType = editing?.type ?? 'mysql'
  const [type, setType] = useState<ConnectionType>(initialType)
  const [selectedEnvId, setSelectedEnvId] = useState(
    editing?.envId ?? envId ?? environments[0]?.id ?? ''
  )
  const [selectedFolderId, setSelectedFolderId] = useState<string>(
    editing?.folderId ?? folderId ?? ''
  )
  const [name, setName] = useState(editing?.name ?? '')
  const [tagsRaw, setTagsRaw] = useState((editing?.tags ?? []).join(', '))

  // DB Fields
  const dbInit =
    editing && isNativeDbType(editing.type) ? (editing.config as DbConnectionConfig) : undefined
  const [host, setHost] = useState(dbInit?.host ?? '127.0.0.1')
  const [port, setPort] = useState(
    String(dbInit?.port ?? CONNECTION_META[initialType].defaultPort ?? 3306)
  )
  const [database, setDatabase] = useState(dbInit?.database ?? '')
  const [serviceName, setServiceName] = useState(dbInit?.serviceName ?? 'ORCL')
  const [username, setUsername] = useState(dbInit?.username ?? 'root')
  const [password, setPassword] = useState('')
  const [ssl, setSsl] = useState(dbInit?.ssl ?? false)
  const [readOnlyOverride, setReadOnlyOverride] = useState<'inherit' | 'readonly' | 'writable'>(
    dbInit?.readOnlyOverride === true
      ? 'readonly'
      : dbInit?.readOnlyOverride === false
        ? 'writable'
        : 'inherit'
  )

  // Kafka Fields
  const kafkaInit =
    editing?.type === 'kafka' ? (editing.config as KafkaConnectionConfig) : undefined
  const [brokersRaw, setBrokersRaw] = useState((kafkaInit?.brokers ?? ['127.0.0.1:9092']).join(', '))
  const [clientId, setClientId] = useState(kafkaInit?.clientId ?? 'omnidesk-client')
  const [kafkaSsl, setKafkaSsl] = useState(kafkaInit?.ssl ?? false)
  const [saslMechanism, setSaslMechanism] = useState<
    'none' | 'plain' | 'scram-sha-256' | 'scram-sha-512'
  >(kafkaInit?.saslMechanism ?? 'none')
  const [saslUsername, setSaslUsername] = useState(kafkaInit?.saslUsername ?? '')
  const [saslPassword, setSaslPassword] = useState('')

  // Shared SSH Tunnel Fields (DB + Kafka)
  const sshInit: SshTunnelConfig | undefined =
    editing && editing.type !== 'webview'
      ? (editing.config as DbConnectionConfig | KafkaConnectionConfig).ssh
      : undefined
  const [sshEnabled, setSshEnabled] = useState(sshInit?.enabled ?? false)
  const [sshHost, setSshHost] = useState(sshInit?.host ?? '')
  const [sshPort, setSshPort] = useState(String(sshInit?.port ?? 22))
  const [sshUser, setSshUser] = useState(sshInit?.username ?? 'root')
  const [sshAuthType, setSshAuthType] = useState<'password' | 'privateKey'>(
    sshInit?.authType ?? 'privateKey'
  )
  const [sshKeyPath, setSshKeyPath] = useState(sshInit?.privateKeyPath ?? '')
  const [sshPassword, setSshPassword] = useState('')
  const [sshPassphrase, setSshPassphrase] = useState('')

  // WebView Fields
  const webInit =
    editing?.type === 'webview' ? (editing.config as WebViewConnectionConfig) : undefined
  const [url, setUrl] = useState(webInit?.url ?? 'https://')
  const [isolationMode, setIsolationMode] = useState<'env' | 'connection'>(
    webInit?.isolationMode ?? 'env'
  )
  const [trustSelfSignedCert, setTrustSelfSignedCert] = useState(
    webInit?.trustSelfSignedCert ?? true
  )
  const [idleSleepMinutes, setIdleSleepMinutes] = useState(String(webInit?.idleSleepMinutes ?? 15))
  const [quickLinks, setQuickLinks] = useState<WebViewQuickLink[]>(webInit?.quickLinks ?? [])

  const [saving, setSaving] = useState(false)
  const [testState, setTestState] = useState<{
    running: boolean
    ok?: boolean
    message?: string
  }>({ running: false })

  const envFolders = useMemo(
    () => folders.filter((f) => f.envId === selectedEnvId),
    [folders, selectedEnvId]
  )

  const handleTypeChange = (nextType: ConnectionType) => {
    setType(nextType)
    if (!editing && CONNECTION_META[nextType].defaultPort) {
      setPort(String(CONNECTION_META[nextType].defaultPort))
    }
  }

  const buildPayload = () => {
    const tags = tagsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)

    const ssh: SshTunnelConfig | undefined = sshEnabled
      ? {
          enabled: true,
          host: sshHost.trim(),
          port: Number(sshPort) || 22,
          username: sshUser.trim(),
          authType: sshAuthType,
          privateKeyPath: sshKeyPath.trim() || undefined
        }
      : undefined

    const secrets: ConnectionSecrets = {}
    if (password) secrets.password = password
    if (saslPassword) secrets.saslPassword = saslPassword
    if (sshPassword) secrets.sshPassword = sshPassword
    if (sshPassphrase) secrets.sshPassphrase = sshPassphrase

    if (type === 'webview') {
      const config: WebViewConnectionConfig = {
        url: url.trim(),
        isolationMode,
        trustSelfSignedCert,
        idleSleepMinutes: Math.max(0, Number(idleSleepMinutes) || 0),
        quickLinks: quickLinks.filter((q) => q.label.trim() && q.url.trim())
      }
      return { config, secrets, tags }
    }

    if (type === 'kafka') {
      const config: KafkaConnectionConfig = {
        brokers: brokersRaw
          .split(',')
          .map((b) => b.trim())
          .filter(Boolean),
        clientId: clientId.trim() || undefined,
        ssl: kafkaSsl,
        saslMechanism,
        saslUsername: saslUsername.trim() || undefined,
        ssh
      }
      return { config, secrets, tags }
    }

    const config: DbConnectionConfig = {
      host: host.trim(),
      port: Number(port) || CONNECTION_META[type].defaultPort || 3306,
      database: database.trim() || undefined,
      serviceName: type === 'oracle' ? serviceName.trim() || undefined : undefined,
      username: username.trim(),
      ssl,
      readOnlyOverride:
        readOnlyOverride === 'readonly'
          ? true
          : readOnlyOverride === 'writable'
            ? false
            : null,
      ssh
    }
    return { config, secrets, tags }
  }

  const handleSave = async (e: React.FormEvent, openAfter = false) => {
    e.preventDefault()
    if (!name.trim() || !selectedEnvId) return
    setSaving(true)
    try {
      const { config, secrets, tags } = buildPayload()
      const saved = await saveConnection({
        id: editing?.id,
        envId: selectedEnvId,
        folderId: selectedFolderId || null,
        type,
        name: name.trim(),
        tags,
        config,
        secrets: Object.keys(secrets).length > 0 ? secrets : undefined
      })
      closeModal()
      if (openAfter) {
        openConnectionTab(saved.id)
      }
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    if (!name.trim() || !selectedEnvId || type === 'webview') return
    setTestState({ running: true })
    try {
      const { config, secrets, tags } = buildPayload()
      const saved = await saveConnection({
        id: editing?.id,
        envId: selectedEnvId,
        folderId: selectedFolderId || null,
        type,
        name: name.trim(),
        tags,
        config,
        secrets: Object.keys(secrets).length > 0 ? secrets : undefined
      })
      const res =
        type === 'kafka'
          ? await window.omni.kafka.testConnection(saved.id)
          : await window.omni.db.testConnection(saved.id)
      setTestState({
        running: false,
        ok: res.ok,
        message: `${res.message} (${res.latencyMs}ms)`
      })
    } catch (err) {
      setTestState({
        running: false,
        ok: false,
        message: err instanceof Error ? err.message : String(err)
      })
    }
  }

  const addQuickLink = () => {
    setQuickLinks((prev) => [
      ...prev,
      { id: `ql_${Date.now()}`, label: '', url: url || 'https://' }
    ])
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
      onClick={closeModal}
    >
      <form
        onSubmit={(e) => void handleSave(e, false)}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[620px] max-h-[88vh] flex flex-col bg-surface-1 border border-slate-700/90 rounded-xl shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 shrink-0">
          <h2 className="text-sm font-semibold text-slate-100">
            {editing ? `Edit Connection: ${editing.name}` : 'New Connection'}
          </h2>
          <button
            type="button"
            onClick={closeModal}
            className="p-1 rounded hover:bg-surface-3 text-slate-400 hover:text-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto space-y-4">
          {/* Type Selector */}
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">System Type</label>
            <div className="grid grid-cols-3 gap-1.5">
              {ALL_TYPES.map((t) => {
                const meta = CONNECTION_META[t]
                const active = type === t
                return (
                  <button
                    key={t}
                    type="button"
                    disabled={Boolean(editing)}
                    onClick={() => handleTypeChange(t)}
                    className={`px-2.5 py-2 rounded-lg border text-left transition-colors ${
                      active
                        ? 'bg-sky-500/15 border-sky-500/60 text-slate-100'
                        : 'bg-surface-0 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    } ${editing && !active ? 'opacity-40 cursor-not-allowed' : ''}`}
                  >
                    <div className="text-xs font-semibold">{meta.label}</div>
                    <div className="text-[10px] text-slate-500">{meta.category}</div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Core Identity */}
          <div className="grid grid-cols-12 gap-3">
            <div className="col-span-6">
              <label className="block text-xs text-slate-300 mb-1">Display Name</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Order MySQL, Apollo Portal"
                className="w-full bg-surface-0 border border-slate-700 rounded-md px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </div>
            <div className="col-span-3">
              <label className="block text-xs text-slate-300 mb-1">Environment</label>
              <select
                value={selectedEnvId}
                onChange={(e) => {
                  setSelectedEnvId(e.target.value)
                  setSelectedFolderId('')
                }}
                className="w-full bg-surface-0 border border-slate-700 rounded-md px-2 py-1.5 text-xs text-slate-100"
              >
                {environments.map((env) => (
                  <option key={env.id} value={env.id}>
                    {env.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-span-3">
              <label className="block text-xs text-slate-300 mb-1">Folder</label>
              <select
                value={selectedFolderId}
                onChange={(e) => setSelectedFolderId(e.target.value)}
                className="w-full bg-surface-0 border border-slate-700 rounded-md px-2 py-1.5 text-xs text-slate-100"
              >
                <option value="">(Root)</option>
                {envFolders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-span-12">
              <label className="block text-xs text-slate-400 mb-1">
                Tags (comma-separated, searchable in Cmd+K)
              </label>
              <input
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                placeholder="e.g. billing, apollo, core"
                className="w-full bg-surface-0 border border-slate-800 rounded-md px-2.5 py-1.5 text-xs text-slate-200 font-mono focus:outline-none focus:border-sky-500"
              />
            </div>
          </div>

          {/* Native DB Config */}
          {isNativeDbType(type) && (
            <div className="space-y-3 rounded-lg bg-surface-0/70 border border-slate-800 p-3">
              <div className="grid grid-cols-12 gap-2.5">
                <div className="col-span-8">
                  <label className="block text-xs text-slate-300 mb-1">Host</label>
                  <input
                    required
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    className="w-full bg-surface-1 border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
                  />
                </div>
                <div className="col-span-4">
                  <label className="block text-xs text-slate-300 mb-1">Port</label>
                  <input
                    required
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    className="w-full bg-surface-1 border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
                  />
                </div>

                {type === 'oracle' ? (
                  <div className="col-span-6">
                    <label className="block text-xs text-slate-300 mb-1">
                      Service Name / SID (Thin 12c+)
                    </label>
                    <input
                      value={serviceName}
                      onChange={(e) => setServiceName(e.target.value)}
                      placeholder="ORCL / XEPDB1"
                      className="w-full bg-surface-1 border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
                    />
                  </div>
                ) : (
                  <div className="col-span-6">
                    <label className="block text-xs text-slate-300 mb-1">
                      Default Database (optional)
                    </label>
                    <input
                      value={database}
                      onChange={(e) => setDatabase(e.target.value)}
                      placeholder={type === 'postgres' ? 'postgres' : 'default_db'}
                      className="w-full bg-surface-1 border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
                    />
                  </div>
                )}

                <div className="col-span-6">
                  <label className="block text-xs text-slate-300 mb-1">Write Guard Policy</label>
                  <select
                    value={readOnlyOverride}
                    onChange={(e) =>
                      setReadOnlyOverride(e.target.value as 'inherit' | 'readonly' | 'writable')
                    }
                    className="w-full bg-surface-1 border border-slate-700 rounded px-2 py-1.5 text-xs text-slate-100"
                  >
                    <option value="inherit">Inherit Environment</option>
                    <option value="readonly">Force Read-Only Confirmation</option>
                    <option value="writable">Allow Direct Writes (Non-Prod)</option>
                  </select>
                </div>

                <div className="col-span-6">
                  <label className="block text-xs text-slate-300 mb-1">Username</label>
                  <input
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full bg-surface-1 border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
                  />
                </div>
                <div className="col-span-6">
                  <label className="block text-xs text-slate-300 mb-1">
                    Password {editing?.hasSecrets ? '(leave blank to keep saved)' : ''}
                  </label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={editing?.hasSecrets ? '••••••••' : 'Stored in OS Keychain'}
                    className="w-full bg-surface-1 border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ssl}
                  onChange={(e) => setSsl(e.target.checked)}
                />
                Enable TLS / SSL
              </label>
            </div>
          )}

          {/* Kafka Config */}
          {type === 'kafka' && (
            <div className="space-y-3 rounded-lg bg-surface-0/70 border border-slate-800 p-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Bootstrap Brokers (comma-separated)
                </label>
                <input
                  required
                  value={brokersRaw}
                  onChange={(e) => setBrokersRaw(e.target.value)}
                  placeholder="10.0.1.11:9092, 10.0.1.12:9092"
                  className="w-full bg-surface-1 border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
                />
              </div>

              <div className="grid grid-cols-12 gap-2.5">
                <div className="col-span-6">
                  <label className="block text-xs text-slate-300 mb-1">Client ID</label>
                  <input
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    className="w-full bg-surface-1 border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
                  />
                </div>
                <div className="col-span-6">
                  <label className="block text-xs text-slate-300 mb-1">SASL Mechanism</label>
                  <select
                    value={saslMechanism}
                    onChange={(e) =>
                      setSaslMechanism(
                        e.target.value as 'none' | 'plain' | 'scram-sha-256' | 'scram-sha-512'
                      )
                    }
                    className="w-full bg-surface-1 border border-slate-700 rounded px-2 py-1.5 text-xs text-slate-100"
                  >
                    <option value="none">PLAINTEXT (No SASL)</option>
                    <option value="plain">SASL / PLAIN</option>
                    <option value="scram-sha-256">SASL / SCRAM-SHA-256</option>
                    <option value="scram-sha-512">SASL / SCRAM-SHA-512</option>
                  </select>
                </div>

                {saslMechanism !== 'none' && (
                  <>
                    <div className="col-span-6">
                      <label className="block text-xs text-slate-300 mb-1">SASL Username</label>
                      <input
                        value={saslUsername}
                        onChange={(e) => setSaslUsername(e.target.value)}
                        className="w-full bg-surface-1 border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
                      />
                    </div>
                    <div className="col-span-6">
                      <label className="block text-xs text-slate-300 mb-1">SASL Password</label>
                      <input
                        type="password"
                        value={saslPassword}
                        onChange={(e) => setSaslPassword(e.target.value)}
                        placeholder={editing?.hasSecrets ? '••••••••' : ''}
                        className="w-full bg-surface-1 border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
                      />
                    </div>
                  </>
                )}
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={kafkaSsl}
                  onChange={(e) => setKafkaSsl(e.target.checked)}
                />
                Enable TLS
              </label>
            </div>
          )}

          {/* SSH Tunnel Section (DB & Kafka) */}
          {type !== 'webview' && (
            <div className="space-y-2.5 rounded-lg bg-surface-0/70 border border-slate-800 p-3">
              <label className="flex items-center justify-between cursor-pointer">
                <div>
                  <span className="text-xs font-medium text-slate-200">
                    SSH Bastion Tunnel
                  </span>
                  {type === 'kafka' && (
                    <span className="ml-2 text-[10.5px] text-amber-400">
                      (Dynamic multi-broker socketFactory supported)
                    </span>
                  )}
                </div>
                <input
                  type="checkbox"
                  checked={sshEnabled}
                  onChange={(e) => setSshEnabled(e.target.checked)}
                />
              </label>

              {sshEnabled && (
                <div className="grid grid-cols-12 gap-2.5 pt-1">
                  <div className="col-span-6">
                    <label className="block text-[11px] text-slate-400 mb-1">SSH Host</label>
                    <input
                      value={sshHost}
                      onChange={(e) => setSshHost(e.target.value)}
                      placeholder="bastion.internal"
                      className="w-full bg-surface-1 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[11px] text-slate-400 mb-1">Port</label>
                    <input
                      value={sshPort}
                      onChange={(e) => setSshPort(e.target.value)}
                      className="w-full bg-surface-1 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100"
                    />
                  </div>
                  <div className="col-span-4">
                    <label className="block text-[11px] text-slate-400 mb-1">SSH User</label>
                    <input
                      value={sshUser}
                      onChange={(e) => setSshUser(e.target.value)}
                      className="w-full bg-surface-1 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100"
                    />
                  </div>
                  <div className="col-span-4">
                    <label className="block text-[11px] text-slate-400 mb-1">Auth Method</label>
                    <select
                      value={sshAuthType}
                      onChange={(e) => setSshAuthType(e.target.value as 'password' | 'privateKey')}
                      className="w-full bg-surface-1 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100"
                    >
                      <option value="privateKey">Private Key</option>
                      <option value="password">Password</option>
                    </select>
                  </div>

                  {sshAuthType === 'privateKey' ? (
                    <>
                      <div className="col-span-5">
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Private Key Path
                        </label>
                        <div className="flex gap-1">
                          <input
                            value={sshKeyPath}
                            onChange={(e) => setSshKeyPath(e.target.value)}
                            placeholder="~/.ssh/id_rsa"
                            className="flex-1 bg-surface-1 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              const picked = await window.omni.app.pickFile('Select SSH Private Key')
                              if (picked) setSshKeyPath(picked)
                            }}
                            className="px-2 rounded bg-surface-2 hover:bg-surface-3 border border-slate-700 text-slate-300"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="col-span-3">
                        <label className="block text-[11px] text-slate-400 mb-1">Passphrase</label>
                        <input
                          type="password"
                          value={sshPassphrase}
                          onChange={(e) => setSshPassphrase(e.target.value)}
                          placeholder="Optional"
                          className="w-full bg-surface-1 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100"
                        />
                      </div>
                    </>
                  ) : (
                    <div className="col-span-8">
                      <label className="block text-[11px] text-slate-400 mb-1">SSH Password</label>
                      <input
                        type="password"
                        value={sshPassword}
                        onChange={(e) => setSshPassword(e.target.value)}
                        placeholder={editing?.hasSecrets ? '••••••••' : ''}
                        className="w-full bg-surface-1 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* WebView Config */}
          {type === 'webview' && (
            <div className="space-y-3 rounded-lg bg-surface-0/70 border border-slate-800 p-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Web Console URL (Apollo, Consul, Grafana, Kafka-UI, etc.)
                </label>
                <input
                  required
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://apollo-prod.internal.company.com"
                  className="w-full bg-surface-1 border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
                />
              </div>

              <div className="grid grid-cols-12 gap-2.5">
                <div className="col-span-7">
                  <label className="block text-xs text-slate-300 mb-1">Cookie / SSO Isolation</label>
                  <select
                    value={isolationMode}
                    onChange={(e) => setIsolationMode(e.target.value as 'env' | 'connection')}
                    className="w-full bg-surface-1 border border-slate-700 rounded px-2 py-1.5 text-xs text-slate-100"
                  >
                    <option value="env">Environment-Shared (Share SSO within same env)</option>
                    <option value="connection">Dedicated Per-Connection Partition</option>
                  </select>
                </div>
                <div className="col-span-5">
                  <label className="block text-xs text-slate-300 mb-1">
                    Idle Auto-Sleep (mins, 0=off)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={idleSleepMinutes}
                    onChange={(e) => setIdleSleepMinutes(e.target.value)}
                    className="w-full bg-surface-1 border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={trustSelfSignedCert}
                  onChange={(e) => setTrustSelfSignedCert(e.target.checked)}
                />
                Trust Self-Signed Internal HTTPS Certificates
              </label>

              {/* Quick Sub-Links (e.g. Apollo AppId shortcuts) */}
              <div className="pt-2 border-t border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-300">
                    Quick Sub-Links (e.g. Apollo AppId / Consul DC)
                  </span>
                  <button
                    type="button"
                    onClick={addQuickLink}
                    className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:text-sky-300"
                  >
                    <Plus className="w-3 h-3" /> Add Link
                  </button>
                </div>
                {quickLinks.map((ql, idx) => (
                  <div key={ql.id} className="grid grid-cols-12 gap-1.5 items-center">
                    <input
                      value={ql.label}
                      onChange={(e) =>
                        setQuickLinks((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, label: e.target.value } : item
                          )
                        )
                      }
                      placeholder="Label (e.g. order-svc)"
                      className="col-span-4 bg-surface-1 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100"
                    />
                    <input
                      value={ql.url}
                      onChange={(e) =>
                        setQuickLinks((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, url: e.target.value } : item
                          )
                        )
                      }
                      placeholder="Full URL"
                      className="col-span-7 bg-surface-1 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-200"
                    />
                    <button
                      type="button"
                      onClick={() => setQuickLinks((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 p-1 text-slate-500 hover:text-red-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Test Connection Result */}
          {testState.message && (
            <div
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs border ${
                testState.ok
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-red-500/10 border-red-500/30 text-red-300'
              }`}
            >
              {testState.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0" />
              )}
              <span className="break-all">{testState.message}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-800 bg-surface-0/60 flex items-center justify-between shrink-0">
          {type !== 'webview' ? (
            <button
              type="button"
              disabled={testState.running || !name.trim()}
              onClick={() => void handleTest()}
              className="px-3 py-1.5 rounded-md text-xs font-medium bg-surface-2 hover:bg-surface-3 border border-slate-700 text-slate-200 disabled:opacity-50"
            >
              {testState.running ? 'Testing...' : 'Save & Test Connection'}
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={closeModal}
              className="px-3 py-1.5 rounded-md text-xs text-slate-300 hover:bg-surface-3"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="px-3 py-1.5 rounded-md text-xs font-medium bg-surface-3 hover:bg-surface-4 text-slate-100 disabled:opacity-50"
            >
              Save
            </button>
            <button
              type="button"
              disabled={saving || !name.trim()}
              onClick={(e) => void handleSave(e, true)}
              className="px-3.5 py-1.5 rounded-md text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50"
            >
              Save & Open
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
