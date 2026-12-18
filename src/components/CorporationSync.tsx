import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth-provider'
import { useLMeveData } from '@/lib/LMeveDataContext'
import { hasPermission } from '@/lib/roles'
import { isActiveJob, syncNames, syncProgress, syncRequest, type SyncReport } from '@/lib/corp-sync-service'

interface Monitor {
  report?: SyncReport
  error: string
  reload: () => void
  corporationId?: number
  corporationName?: string
  select: (id: number) => void
}

const Context = createContext<Monitor | null>(null)
export function useCorporationSync() {
  const context = useContext(Context)
  if (!context) throw new Error('Missing corporation sync provider')
  return context
}

export function CorporationSync({ children, open, viewingSync }: { children: ReactNode, open: () => void, viewingSync: boolean }) {
  const { user, getRegisteredCorporations } = useAuth()
  const data = useLMeveData()
  const latest = useRef(data)
  latest.current = data
  const [selected, select] = useState<number>()
  const corps = getRegisteredCorporations().filter(c => c.isActive)
  const corp = user?.authMethod === 'esi'
    ? corps.find(c => c.corporationId === user.corporationId)
    : corps.find(c => c.corporationId === selected) ?? corps[0]
  const corporationId = hasPermission(user, 'canManageCorp') || hasPermission(user, 'canManageSystem')
    ? corp?.corporationId : undefined
  const [snapshot, setSnapshot] = useState<SyncReport>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const reload = () => setRevision(x => x + 1)
  const report = snapshot?.corporationId === corporationId ? snapshot : undefined
  const previous = useRef<SyncReport | undefined>(undefined)
  useEffect(() => {
    setError('')
    if (!corporationId) return
    const controller = new AbortController()
    let timer: number
    const poll = async () => {
      let wait = 45000
      try {
        const next: SyncReport = await syncRequest('settings.php?corporationId=' + corporationId, undefined, controller.signal)
        if (controller.signal.aborted || next.corporationId !== corporationId) return
        const before = previous.current
        previous.current = next
        setSnapshot(next)
        setError('')
        const busy = next.jobs.some(isActiveJob)
        if (busy) wait = 2500
        else if (viewingSync) wait = 15000
        if (before?.corporationId === corporationId) {
          const changed = new Set(next.processes.filter(p => p.lastStatus === 'success' &&
            before.processes.find(q => q.processType === p.processType)?.lastRunAt !== p.lastRunAt
          ).map(p => p.serverSegment))
          const view = latest.current
          if (changed.size || (!busy && before.jobs.some(isActiveJob))) void view.reportCache.poll()
          if (!busy && before.jobs.some(isActiveJob)) {
            const failures = [...next.jobs, ...next.history].filter(j => j.status === 'failed' &&
              before.jobs.some(b => b.id === j.id))
            if (failures.length) toast.error('Some imports failed. Check Data Sync for details.')
            else toast.success('Corporation sync finished')
          }
        }
      } catch (cause) {
        if (controller.signal.aborted) return
        setError(cause instanceof Error ? cause.message : 'Sync status unavailable')
        wait = 10000
      }
      if (!controller.signal.aborted) timer = window.setTimeout(poll, wait)
    }
    void poll()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [corporationId, revision, viewingSync])

  const progress = report && syncProgress(report)
  return <Context.Provider value={{report, error, reload, corporationId, corporationName: corp?.corporationName, select}}>
    {children}
    {!viewingSync && !!progress?.active.length && <aside className="fixed right-4 top-20 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-primary/40 bg-card p-4 text-card-foreground shadow-xl">
      <button type="button" onClick={open} className="block w-full text-left" aria-label="Open Data Sync">
        <span className="flex items-center justify-between gap-2 text-sm font-semibold">
          {error ? 'Sync status unavailable' : progress.running ? 'Syncing corporation' : 'Corporation sync queued'}
          <span className="text-xs tabular-nums text-muted-foreground">{progress.done} / {progress.total}</span>
        </span>
        <span className="mt-1 block truncate text-xs text-muted-foreground">{corp?.corporationName}</span>
        <progress className="my-2 block h-1.5 w-full accent-primary" value={progress.done} max={progress.total} aria-label="Completed processes" />
        <span className="flex justify-between gap-2 text-xs" role="status">
          <span>{error ? 'Retrying…' : progress.running ? syncNames[progress.running.segment] : 'Waiting for worker'}
          {progress.failed > 0 && ` · ${progress.failed} failed`}</span>
          <span className="text-primary">View details →</span>
        </span>
      </button>
    </aside>}
  </Context.Provider>
}
