export const syncNames: Record<string, string> = {
  members: 'Members & roles', industry: 'Industry jobs', market: 'Market orders',
  assets: 'Corporation assets', wallets: 'Wallet divisions & transactions',
  killmails:'Killmails', mining: 'Mining ledger', contracts: 'Contracts', structures: 'Structures', pricing: 'Market prices',
}

export interface SyncProcess {
  processType: string
  serverSegment: string
  enabled: boolean
  intervalMinutes: number
  lastRunAt: string | null
  lastStatus: 'success' | 'error' | null
  lastItems: number | null
  lastError: string | null
  tookMs: number | null
}

export interface SyncJob {
  id: string
  segment: string
  status: 'queued' | 'running' | 'succeeded' | 'failed'
  request_source: string
  error_message: string | null
  created_at: string
  started_at: string | null
  finished_at: string | null
}

export interface SyncReport {
  corporationId: number
  lastSync: string | null
  hasGrant: boolean
  tokenExpiry: string | null
  missingScopes: string[]
  processes: SyncProcess[]
  batchIds: number[]
  jobs: SyncJob[]
  history: SyncJob[]
}

export const isActiveJob = (j: SyncJob) => j.status === 'running' || j.status === 'queued'

export function syncProgress(report: SyncReport) {
  const active = report.jobs.filter(isActiveJob)
  const batch = report.jobs.filter(job => report.batchIds.includes(Number(job.id)))
  const group = batch.some(isActiveJob) ? batch : active
  return {
    active, total: group.length, done: group.filter(j => !isActiveJob(j)).length,
    failed: group.filter(j => j.status === 'failed').length,
    running: active.find(j => j.status === 'running'),
  }
}

export async function syncRequest(path: string, body?: object, signal?: AbortSignal) {
  const response = await fetch('/api/lmeve/esi/sync-' + path, {
    credentials: 'same-origin', cache: 'no-store',
    ...(body ? {method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)} : {}),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
  })
  const json = await response.json().catch(() => null)
  if (!response.ok || !json?.ok) throw new Error(json?.error || 'Could not reach the sync worker')
  return json
}
