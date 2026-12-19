import crypto from 'crypto'
import path from 'path'
import { utilityProcess, type UtilityProcess } from 'electron'
import type {
  WorkerMethod,
  WorkerRequestMessage,
  WorkerResponseMessage
} from '@shared/worker-protocol'

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout
}

export class WorkerBridge {
  private proc: UtilityProcess | null = null
  private pending = new Map<string, PendingRequest>()
  private disposed = false

  private ensureProcess(): UtilityProcess {
    if (this.proc) return this.proc
    const workerPath = path.join(__dirname, 'worker.js')
    const proc = utilityProcess.fork(workerPath, [], {
      serviceName: 'OmniDesk-Driver-Engine'
    })

    proc.on('message', (msg: WorkerResponseMessage) => {
      if (!msg || !msg.id) return
      const req = this.pending.get(msg.id)
      if (!req) return
      clearTimeout(req.timer)
      this.pending.delete(msg.id)
      if (msg.ok) {
        req.resolve(msg.data)
      } else {
        req.reject(new Error(msg.error || 'Driver engine error'))
      }
    })

    proc.on('exit', (code) => {
      this.proc = null
      for (const [id, req] of this.pending.entries()) {
        clearTimeout(req.timer)
        req.reject(new Error(`Driver engine exited unexpectedly (code ${code})`))
        this.pending.delete(id)
      }
    })

    this.proc = proc
    return proc
  }

  call<T = unknown>(method: WorkerMethod, payload: unknown, timeoutMs = 120_000): Promise<T> {
    if (this.disposed) {
      return Promise.reject(new Error('WorkerBridge has been disposed'))
    }
    const proc = this.ensureProcess()
    const id = crypto.randomUUID()

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`Driver operation '${method}' timed out after ${timeoutMs}ms`))
      }, timeoutMs)

      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer
      })

      const request: WorkerRequestMessage = { id, method, payload }
      proc.postMessage(request)
    })
  }

  dispose(): void {
    this.disposed = true
    for (const req of this.pending.values()) {
      clearTimeout(req.timer)
      req.reject(new Error('Application shutting down'))
    }
    this.pending.clear()
    if (this.proc) {
      this.proc.kill()
      this.proc = null
    }
  }
}
