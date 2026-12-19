import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  Copy,
  Layers,
  Play,
  Radio,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Wand2
} from 'lucide-react'
import type {
  Connection,
  Environment,
  KafkaConsumerGroupLag,
  KafkaConsumerGroupSummary,
  KafkaMessageRecord,
  KafkaPartitionOffset,
  KafkaTopicInfo,
  WorkbenchTab
} from '@shared/types'
import { useWorkbenchStore } from '@renderer/stores/useWorkbenchStore'

interface Props {
  tab: WorkbenchTab
  connection: Connection
  environment: Environment
}

type KafkaSubTab = 'messages' | 'lag' | 'produce'

function tryFormatJson(raw: string | null): { isJson: boolean; formatted: string } {
  if (!raw) return { isJson: false, formatted: '(null)' }
  try {
    const parsed = JSON.parse(raw)
    return { isJson: true, formatted: JSON.stringify(parsed, null, 2) }
  } catch {
    return { isJson: false, formatted: raw }
  }
}

export const KafkaViewer: React.FC<Props> = ({ connection, environment }) => {
  const { pushOverlay, popOverlay, notify } = useWorkbenchStore()

  const [topics, setTopics] = useState<KafkaTopicInfo[]>([])
  const [topicFilter, setTopicFilter] = useState('')
  const [selectedTopic, setSelectedTopic] = useState<string>('')
  const [loadingTopics, setLoadingTopics] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [subTab, setSubTab] = useState<KafkaSubTab>('messages')

  // Offsets & Consumer Group Lag
  const [offsets, setOffsets] = useState<KafkaPartitionOffset[]>([])
  const [groups, setGroups] = useState<KafkaConsumerGroupSummary[]>([])
  const [selectedGroup, setSelectedGroup] = useState('')
  const [groupLag, setGroupLag] = useState<KafkaConsumerGroupLag | null>(null)
  const [loadingLag, setLoadingLag] = useState(false)

  // Messages
  const [messages, setMessages] = useState<KafkaMessageRecord[]>([])
  const [selectedMessage, setSelectedMessage] = useState<KafkaMessageRecord | null>(null)
  const [fetchingMessages, setFetchingMessages] = useState(false)
  const [keyFilter, setKeyFilter] = useState('')
  const [valueFilter, setValueFilter] = useState('')
  const [fromTime, setFromTime] = useState('')
  const [limit, setLimit] = useState(50)

  // Producer
  const [prodKey, setProdKey] = useState('')
  const [prodPartition, setProdPartition] = useState('')
  const [prodValue, setProdValue] = useState('{\n  "event": "test",\n  "source": "omnidesk"\n}')
  const [producing, setProducing] = useState(false)
  const [pendingProdConfirm, setPendingProdConfirm] = useState<string | null>(null)

  const loadTopicsAndGroups = useCallback(async () => {
    setLoadingTopics(true)
    setError(null)
    try {
      const [topicList, groupList] = await Promise.all([
        window.omni.kafka.listTopics(connection.id),
        window.omni.kafka.listConsumerGroups(connection.id).catch(() => [])
      ])
      setTopics(topicList)
      setGroups(groupList)
      if (!selectedTopic && topicList.length > 0) {
        setSelectedTopic(topicList[0].name)
      }
      if (!selectedGroup && groupList.length > 0) {
        setSelectedGroup(groupList[0].groupId)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoadingTopics(false)
    }
  }, [connection.id, selectedGroup, selectedTopic])

  useEffect(() => {
    void loadTopicsAndGroups()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection.id])

  const loadOffsetsAndLag = useCallback(async () => {
    if (!selectedTopic) return
    setLoadingLag(true)
    try {
      const off = await window.omni.kafka.getTopicOffsets(connection.id, selectedTopic)
      setOffsets(off)
      if (selectedGroup) {
        const lag = await window.omni.kafka.getConsumerGroupLag(
          connection.id,
          selectedGroup,
          selectedTopic
        )
        setGroupLag(lag)
      } else {
        setGroupLag(null)
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setLoadingLag(false)
    }
  }, [connection.id, notify, selectedGroup, selectedTopic])

  useEffect(() => {
    if (selectedTopic && subTab === 'lag') {
      void loadOffsetsAndLag()
    }
  }, [loadOffsetsAndLag, selectedTopic, selectedGroup, subTab])

  const handleFetchMessages = async () => {
    if (!selectedTopic) return
    setFetchingMessages(true)
    setSelectedMessage(null)
    try {
      const fromTimestamp = fromTime ? new Date(fromTime).getTime() : undefined
      const records = await window.omni.kafka.fetchMessages({
        connectionId: connection.id,
        topic: selectedTopic,
        limit,
        keyFilter: keyFilter.trim() || undefined,
        valueFilter: valueFilter.trim() || undefined,
        fromTimestamp: fromTimestamp && Number.isFinite(fromTimestamp) ? fromTimestamp : undefined
      })
      setMessages(records)
      if (records.length > 0) setSelectedMessage(records[0])
      notify(`Fetched ${records.length} message(s) from ${selectedTopic}`, 'info')
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setFetchingMessages(false)
    }
  }

  const sendProduce = async (confirmedWrite: boolean) => {
    if (!selectedTopic) return
    setProducing(true)
    try {
      const res = await window.omni.kafka.produceMessage({
        connectionId: connection.id,
        topic: selectedTopic,
        key: prodKey.trim() || undefined,
        value: prodValue,
        partition: prodPartition !== '' ? Number(prodPartition) : undefined,
        confirmedWrite
      })
      if (res.needsConfirmation) {
        setPendingProdConfirm(
          res.reason || `Confirm sending message to ${selectedTopic} (${environment.name})?`
        )
        pushOverlay()
        return
      }
      notify(
        `Message sent to ${selectedTopic} (partition ${res.partition ?? 0}, offset ${res.baseOffset ?? '?'})`,
        'success'
      )
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setProducing(false)
    }
  }

  const filteredTopics = useMemo(() => {
    const q = topicFilter.trim().toLowerCase()
    if (!q) return topics
    return topics.filter((t) => t.name.toLowerCase().includes(q))
  }, [topics, topicFilter])

  const inspectedValue = useMemo(
    () => tryFormatJson(selectedMessage?.value ?? null),
    [selectedMessage]
  )

  return (
    <div className="flex h-full w-full overflow-hidden bg-surface-0">
      {/* Left Topics Sidebar */}
      <div className="w-[240px] shrink-0 border-r border-slate-800 bg-surface-1/60 flex flex-col">
        <div className="p-2 border-b border-slate-800 space-y-1.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <Radio className="w-3.5 h-3.5 text-amber-400" />
              <span>Topics ({topics.length})</span>
            </div>
            <button
              title="Refresh topics & consumer groups"
              onClick={() => void loadTopicsAndGroups()}
              className="p-1 rounded hover:bg-surface-2 text-slate-400 hover:text-slate-100"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingTopics ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="relative">
            <Search className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2" />
            <input
              value={topicFilter}
              onChange={(e) => setTopicFilter(e.target.value)}
              placeholder="Filter topics..."
              className="w-full bg-surface-0 border border-slate-800 rounded pl-6 pr-2 py-1 text-[11.5px] text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500/60"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
          {error ? (
            <div className="p-2.5 rounded bg-red-500/10 border border-red-500/30 text-[11px] text-red-300 space-y-2">
              <div className="font-semibold">Broker Connection Error</div>
              <div className="font-mono break-all text-red-200/80">{error}</div>
              <button
                onClick={() => void loadTopicsAndGroups()}
                className="px-2 py-1 rounded bg-red-500/20 text-red-200"
              >
                Retry
              </button>
            </div>
          ) : filteredTopics.length === 0 ? (
            <div className="p-4 text-center text-[11px] text-slate-500">
              {loadingTopics ? 'Loading topics...' : 'No topics found'}
            </div>
          ) : (
            filteredTopics.map((t) => (
              <div
                key={t.name}
                onClick={() => setSelectedTopic(t.name)}
                className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded cursor-pointer text-[12px] ${
                  selectedTopic === t.name
                    ? 'bg-amber-500/15 text-amber-200'
                    : 'text-slate-300 hover:bg-surface-2'
                }`}
              >
                <span className="truncate font-mono text-[11.5px]">{t.name}</span>
                <span className="text-[10px] font-mono px-1.5 rounded bg-surface-3 text-slate-400 shrink-0">
                  P:{t.partitions}
                </span>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Sub-Tab Header */}
        <div className="h-9 px-3 bg-surface-1 border-b border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-semibold text-amber-300 truncate max-w-[260px]">
              {selectedTopic || 'Select a topic'}
            </span>
            <div className="flex items-center gap-1 ml-2 border-l border-slate-800 pl-2">
              {(
                [
                  ['messages', 'Messages', Play],
                  ['lag', 'Partitions & Lag', Activity],
                  ['produce', 'Produce Test', Send]
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  onClick={() => setSubTab(id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                    subTab === id
                      ? 'bg-surface-3 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-surface-2'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          {environment.isProd && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-500/15 border border-red-500/30 text-[11px] font-semibold text-red-400">
              <ShieldAlert className="w-3 h-3" />
              PROD PRODUCE GUARD
            </span>
          )}
        </div>

        {/* Messages Inspector */}
        {subTab === 'messages' && (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {/* Filter Controls */}
            <div className="p-2.5 bg-surface-1/50 border-b border-slate-800 flex flex-wrap items-center gap-2 shrink-0">
              <input
                value={keyFilter}
                onChange={(e) => setKeyFilter(e.target.value)}
                placeholder="Filter by Key..."
                className="w-40 bg-surface-0 border border-slate-800 rounded px-2 py-1 text-xs font-mono text-slate-200"
              />
              <input
                value={valueFilter}
                onChange={(e) => setValueFilter(e.target.value)}
                placeholder="Filter by Value substring..."
                className="w-48 bg-surface-0 border border-slate-800 rounded px-2 py-1 text-xs font-mono text-slate-200"
              />
              <input
                type="datetime-local"
                value={fromTime}
                onChange={(e) => setFromTime(e.target.value)}
                title="Optional start timestamp"
                className="bg-surface-0 border border-slate-800 rounded px-2 py-1 text-xs font-mono text-slate-300"
              />
              <select
                value={limit}
                onChange={(e) => setLimit(Number(e.target.value))}
                className="bg-surface-0 border border-slate-800 rounded px-2 py-1 text-xs font-mono text-slate-200"
              >
                <option value={20}>20 msgs</option>
                <option value={50}>50 msgs</option>
                <option value={100}>100 msgs</option>
                <option value={200}>200 msgs</option>
              </select>
              <button
                disabled={!selectedTopic || fetchingMessages}
                onClick={() => void handleFetchMessages()}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white text-xs font-medium disabled:opacity-50"
              >
                <Play className="w-3 h-3 fill-current" />
                <span>{fetchingMessages ? 'Fetching...' : 'Fetch Messages'}</span>
              </button>
            </div>

            {/* Split List + JSON Viewer */}
            <div className="flex-1 flex min-h-0 overflow-hidden">
              {/* Message List */}
              <div className="w-[45%] border-r border-slate-800 overflow-y-auto divide-y divide-slate-800/60">
                {messages.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    Click &ldquo;Fetch Messages&rdquo; to inspect recent records
                  </div>
                ) : (
                  messages.map((m) => {
                    const active =
                      selectedMessage?.partition === m.partition &&
                      selectedMessage?.offset === m.offset
                    return (
                      <div
                        key={`${m.partition}_${m.offset}`}
                        onClick={() => setSelectedMessage(m)}
                        className={`px-3 py-2 cursor-pointer transition-colors ${
                          active ? 'bg-amber-500/15' : 'hover:bg-surface-1'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[10.5px] font-mono text-slate-400">
                          <span>
                            P:{m.partition} · Off:{m.offset}
                          </span>
                          <span>
                            {m.timestamp ? new Date(Number(m.timestamp)).toLocaleTimeString() : ''}
                          </span>
                        </div>
                        {m.key && (
                          <div className="text-[11px] font-mono text-sky-300 truncate mt-0.5">
                            key: {m.key}
                          </div>
                        )}
                        <div className="text-[11.5px] font-mono text-slate-300 truncate mt-0.5">
                          {m.value ?? '(null)'}
                        </div>
                      </div>
                    )
                  })
                )}
              </div>

              {/* Formatted JSON / Payload Viewer */}
              <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-surface-0">
                {!selectedMessage ? (
                  <div className="h-full flex items-center justify-center text-xs text-slate-500">
                    Select a message to inspect formatted payload & headers
                  </div>
                ) : (
                  <>
                    <div className="px-3 py-2 bg-surface-1 border-b border-slate-800 flex items-center justify-between text-[11px] font-mono">
                      <div className="text-slate-300 space-x-3">
                        <span>Partition: {selectedMessage.partition}</span>
                        <span>Offset: {selectedMessage.offset}</span>
                        <span>
                          Time:{' '}
                          {selectedMessage.timestamp
                            ? new Date(Number(selectedMessage.timestamp)).toLocaleString()
                            : '-'}
                        </span>
                      </div>
                      <button
                        onClick={() => {
                          void navigator.clipboard.writeText(inspectedValue.formatted)
                          notify('Payload copied', 'info')
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface-2 hover:bg-surface-3 text-slate-300"
                      >
                        <Copy className="w-3 h-3" /> Copy
                      </button>
                    </div>

                    <div className="flex-1 overflow-auto p-3 space-y-3">
                      {selectedMessage.key && (
                        <div>
                          <div className="text-[10.5px] uppercase text-slate-500 font-semibold mb-1">
                            Key
                          </div>
                          <div className="p-2 rounded bg-surface-1 border border-slate-800 font-mono text-xs text-sky-300 break-all">
                            {selectedMessage.key}
                          </div>
                        </div>
                      )}

                      {Object.keys(selectedMessage.headers).length > 0 && (
                        <div>
                          <div className="text-[10.5px] uppercase text-slate-500 font-semibold mb-1">
                            Headers
                          </div>
                          <div className="p-2 rounded bg-surface-1 border border-slate-800 font-mono text-xs space-y-0.5">
                            {Object.entries(selectedMessage.headers).map(([k, v]) => (
                              <div key={k}>
                                <span className="text-amber-300">{k}:</span>{' '}
                                <span className="text-slate-300">{v}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <span className="text-[10.5px] uppercase text-slate-500 font-semibold">
                            Payload
                          </span>
                          {inspectedValue.isJson && (
                            <span className="text-[9.5px] px-1.5 rounded bg-emerald-500/15 text-emerald-300 font-mono">
                              JSON
                            </span>
                          )}
                        </div>
                        <pre className="p-3 rounded-lg bg-surface-1 border border-slate-800 font-mono text-xs text-slate-200 whitespace-pre-wrap break-all">
                          {inspectedValue.formatted}
                        </pre>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Partitions & Consumer Group Lag */}
        {subTab === 'lag' && (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">Consumer Group:</span>
                <select
                  value={selectedGroup}
                  onChange={(e) => setSelectedGroup(e.target.value)}
                  className="bg-surface-1 border border-slate-700 rounded px-2.5 py-1 text-xs font-mono text-slate-100"
                >
                  <option value="">(None — Topic Offsets Only)</option>
                  {groups.map((g) => (
                    <option key={g.groupId} value={g.groupId}>
                      {g.groupId}
                    </option>
                  ))}
                </select>
              </div>
              <button
                onClick={() => void loadOffsetsAndLag()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-surface-2 hover:bg-surface-3 text-xs text-slate-200"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingLag ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              {groupLag && (
                <div className="ml-auto px-3 py-1 rounded-md bg-amber-500/15 border border-amber-500/30 text-xs font-mono text-amber-300">
                  Total Lag: <span className="font-bold">{groupLag.totalLag.toLocaleString()}</span>
                </div>
              )}
            </div>

            {groupLag ? (
              <div className="rounded-lg border border-slate-800 overflow-hidden">
                <table className="w-full text-left border-collapse text-xs font-mono">
                  <thead className="bg-surface-2 text-slate-400">
                    <tr>
                      <th className="px-3 py-2">Partition</th>
                      <th className="px-3 py-2">Current Offset</th>
                      <th className="px-3 py-2">Log End Offset</th>
                      <th className="px-3 py-2">Lag</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {groupLag.partitions.map((p) => (
                      <tr key={p.partition} className="hover:bg-surface-1">
                        <td className="px-3 py-1.5 text-slate-200">{p.partition}</td>
                        <td className="px-3 py-1.5 text-slate-300">{p.currentOffset}</td>
                        <td className="px-3 py-1.5 text-slate-300">{p.logEndOffset}</td>
                        <td
                          className={`px-3 py-1.5 font-semibold ${
                            p.lag > 0 ? 'text-amber-400' : 'text-emerald-400'
                          }`}
                        >
                          {p.lag.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-800 overflow-hidden">
                <table className="w-full text-left border-collapse text-xs font-mono">
                  <thead className="bg-surface-2 text-slate-400">
                    <tr>
                      <th className="px-3 py-2">Partition</th>
                      <th className="px-3 py-2">Low Watermark</th>
                      <th className="px-3 py-2">High Watermark</th>
                      <th className="px-3 py-2">Approx Messages</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {offsets.map((o) => (
                      <tr key={o.partition} className="hover:bg-surface-1">
                        <td className="px-3 py-1.5 text-slate-200 flex items-center gap-1.5">
                          <Layers className="w-3 h-3 text-slate-500" />
                          {o.partition}
                        </td>
                        <td className="px-3 py-1.5 text-slate-300">{o.low}</td>
                        <td className="px-3 py-1.5 text-slate-300">{o.high}</td>
                        <td className="px-3 py-1.5 text-sky-300">
                          {(BigInt(o.high) - BigInt(o.low)).toString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Produce Test Message */}
        {subTab === 'produce' && (
          <div className="flex-1 overflow-y-auto p-4 max-w-2xl space-y-3">
            <div className="grid grid-cols-12 gap-3">
              <div className="col-span-8">
                <label className="block text-xs text-slate-300 mb-1">Message Key (optional)</label>
                <input
                  value={prodKey}
                  onChange={(e) => setProdKey(e.target.value)}
                  placeholder="order-12345"
                  className="w-full bg-surface-1 border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
                />
              </div>
              <div className="col-span-4">
                <label className="block text-xs text-slate-300 mb-1">Partition (optional)</label>
                <input
                  type="number"
                  min={0}
                  value={prodPartition}
                  onChange={(e) => setProdPartition(e.target.value)}
                  placeholder="Auto"
                  className="w-full bg-surface-1 border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs text-slate-300">Message Value (JSON / Text)</label>
                <button
                  type="button"
                  onClick={() => {
                    const fmt = tryFormatJson(prodValue)
                    if (fmt.isJson) setProdValue(fmt.formatted)
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:text-sky-300"
                >
                  <Wand2 className="w-3 h-3" /> Format JSON
                </button>
              </div>
              <textarea
                rows={10}
                value={prodValue}
                onChange={(e) => setProdValue(e.target.value)}
                className="w-full bg-surface-1 border border-slate-700 rounded-lg p-3 text-xs font-mono text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </div>

            <button
              disabled={!selectedTopic || producing}
              onClick={() => void sendProduce(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{producing ? 'Sending...' : `Send Message to ${selectedTopic}`}</span>
            </button>
          </div>
        )}
      </div>

      {/* Production Produce Confirmation Modal */}
      {pendingProdConfirm && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => {
            setPendingProdConfirm(null)
            popOverlay()
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[460px] bg-surface-1 border border-red-500/50 rounded-xl shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 bg-red-500/15 border-b border-red-500/30 flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-red-400" />
              <h3 className="text-sm font-semibold text-red-200">
                Confirm Kafka Produce ({environment.name})
              </h3>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-xs text-slate-300">{pendingProdConfirm}</p>
              <pre className="p-2.5 rounded bg-surface-0 border border-slate-800 text-xs font-mono text-amber-200 max-h-40 overflow-auto">
                {prodValue}
              </pre>
            </div>
            <div className="px-4 py-3 border-t border-slate-800 bg-surface-0/60 flex justify-end gap-2">
              <button
                onClick={() => {
                  setPendingProdConfirm(null)
                  popOverlay()
                }}
                className="px-3 py-1.5 rounded text-xs text-slate-300 hover:bg-surface-3"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  setPendingProdConfirm(null)
                  popOverlay()
                  void sendProduce(true)
                }}
                className="px-3.5 py-1.5 rounded text-xs font-semibold bg-red-600 hover:bg-red-500 text-white"
              >
                Confirm & Produce
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
