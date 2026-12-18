import { useState } from 'react'
import { ArrowClockwise, Play } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useAuth } from '@/lib/auth-provider'
import { useCorporationSync } from '@/components/CorporationSync'
import { syncNames, syncProgress, syncRequest, type SyncProcess } from '@/lib/corp-sync-service'

function local(date: string | null) {
  return date ? new Date(date.replace(' ', 'T') + 'Z').toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit',
  }) : 'Never run'
}
function duration(ms: number | null) {
  if (ms == null) return ''
  return ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s'
}

export function DataSyncSettings({ onOpenEsi }: { isMobileView?: boolean; onOpenEsi?: () => void }) {
  const { user, getRegisteredCorporations } = useAuth()
  const { report, error, reload, corporationId, corporationName, select } = useCorporationSync()
  const [pending, setPending] = useState(false)
  const corps = getRegisteredCorporations().filter(c => c.isActive)
  if (!corporationId) return <p>No registered corporation is available for sync management.</p>
  const submit = async (processType: string, change?: Partial<SyncProcess>) => {
    setPending(true)
    try {
      if (change) {
        await syncRequest('settings.php', {corporationId, updates: [{processType, ...change}]})
        toast.success('Schedule saved')
      } else {
        await syncRequest('run.php', {corporationId, processType})
        toast.success('Queued for background sync')
      }
      reload()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Sync request failed')
    } finally { setPending(false) }
  }
  const progress = report && syncProgress(report)
  const failed = report?.processes.filter(p => p.lastStatus === 'error').length
  const enabled = report?.processes.filter(p => p.enabled).length
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 className="text-xl font-semibold">Data Sync</h3>
        {user?.authMethod === 'manual' && corps.length > 1
          ? <select className="rounded border bg-card p-1 text-sm" value={corporationId} onChange={e => select(Number(e.target.value))} aria-label="Corporation">
              {corps.map(c => <option key={c.corporationId} value={c.corporationId}>{c.corporationName}</option>)}
            </select>
          : <p className="text-sm text-muted-foreground">{corporationName}</p>}
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={reload} aria-label="Refresh sync status"><ArrowClockwise size={16}/></Button>
        <Button size="sm" onClick={() => submit('all')} disabled={pending || !enabled || !!progress?.active.length}>
          <Play size={14} /> Run all enabled
        </Button>
      </div>
    </div>
    {error && <p role="alert" className="text-amber-400">{error}. Retrying automatically.</p>}
    {!report && !error && <p>Checking the sync queue…</p>}
    {report && progress && <>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[
          ['Worker', progress.running ? syncNames[progress.running.segment] : progress.active.length ? 'Queued' : 'Idle', progress.active.length + ' active or queued'],
          ['Latest results', report.processes.filter(p => p.lastStatus === 'success').length + ' successful', failed + ' failed · ' + report.processes.filter(p => !p.lastStatus).length + ' unrun'],
          ['EVE authorization', !report.hasGrant ? 'Missing grant' : report.missingScopes.length ? 'Partial access' : 'Grant stored', report.hasGrant ? 'Token expiry ' + local(report.tokenExpiry) : 'CEO consent required'],
          ['Last import', local(report.lastSync), enabled + ' scheduled processes'],
        ].map(([label, value, note]) => <article key={label} className="rounded-lg border bg-card p-4">
          <h4 className="text-xs uppercase tracking-wide text-muted-foreground">{label}</h4>
          <div className="my-1 font-semibold">{value}</div>
          <p className="text-xs text-muted-foreground">{note}</p>
        </article>)}
      </div>
      {!!progress.active.length && <div role="status" className="rounded-lg border border-primary/40 bg-card p-4 text-sm">
        <div className="mb-2 flex justify-between gap-4">
          <span>{progress.running ? 'Importing ' + syncNames[progress.running.segment] : 'Waiting for the worker'}</span>
          <span className="tabular-nums">{progress.done} / {progress.total} complete{progress.failed > 0 && ' · ' + progress.failed + ' failed'}</span>
        </div>
        <progress className="block h-2 w-full accent-primary" value={progress.done} max={progress.total} aria-label="Background import progress" />
      </div>}
      {report.missingScopes.length > 0 && <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
        <strong>CEO authorization needed</strong>
        <p>Use ESI → Renew Corporation ESI to enable the missing data.</p>
        {user?.corporationId === corporationId && <Button onClick={onOpenEsi} size="sm" variant="outline" className="my-2">Review ESI access</Button>}
        <div className="mt-1 break-words text-xs text-muted-foreground">{report.missingScopes.join(' · ')}</div>
      </div>}
      <div className="overflow-hidden rounded-xl border bg-card">
        <div className="border-b p-4">
          <h4 className="font-semibold">Import schedule</h4>
          <p className="text-xs text-muted-foreground">The server checks every five minutes. Jobs keep running after you leave. Times are local.</p>
        </div>
        {report.processes.map(p => {
          const name = syncNames[p.serverSegment]
          const active = progress.active.find(j => j.segment === p.serverSegment)
          const latest = report.history.find(j => j.segment === p.serverSegment)
          const failure = latest?.status === 'failed' ? latest.error_message : p.lastError
          return <div key={corporationId + p.processType} className="grid items-center gap-3 border-b p-4 last:border-b-0 lg:grid-cols-[minmax(12rem,1fr)_minmax(10rem,1fr)_auto]">
            <div>
              <div className="text-sm font-medium">{name}</div>
              <div className="text-xs text-muted-foreground">{local(p.lastRunAt)}</div>
            </div>
            <div className="text-xs">
              <span className={active ? 'text-sky-400' : failure ? 'text-amber-400' : p.lastStatus ? 'text-emerald-400' : 'text-muted-foreground'}>
                {active?.status === 'running' ? 'Running' : active ? 'Queued' : failure ? 'Failed' : p.lastStatus ? 'Succeeded' : 'Waiting for first run'}
              </span>
              {p.lastItems != null && <span className="text-muted-foreground"> · {active && 'Last run · '}{p.lastItems.toLocaleString()} rows · {duration(p.tookMs)}</span>}
              {failure && <p className="mt-1 break-words text-amber-400">{failure}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Switch aria-label={'Schedule ' + name} checked={p.enabled} disabled={pending} onCheckedChange={enabled => submit(p.processType, {enabled})} />
              <label className="flex items-center gap-1 text-xs text-muted-foreground">
                <input aria-label={name + ' interval in minutes'} type="number" min={5} max={43200} disabled={!p.enabled || pending}
                  className="w-20 rounded border bg-background px-2 py-1 text-foreground" key={p.intervalMinutes}
                  defaultValue={p.intervalMinutes} onKeyDown={e => {if (e.key === 'Enter') e.currentTarget.blur()}}
                  onBlur={e => {
                    const minutes = e.currentTarget.valueAsNumber
                    e.currentTarget.value = String(p.intervalMinutes)
                    if (Number.isInteger(minutes) && minutes >= 5 && minutes <= 43200 && minutes !== p.intervalMinutes)
                      void submit(p.processType, {intervalMinutes: minutes})
                  }}/> min
              </label>
              <Button size="sm" variant="outline" disabled={pending || !!active} onClick={() => submit(p.processType)} aria-label={'Run ' + name}>Run</Button>
            </div>
          </div>
        })}
      </div>
      <details className="rounded-lg border p-4 text-sm">
        <summary className="cursor-pointer font-semibold">Recent jobs ({report.history.length})</summary>
        {report.history.map(job => <div key={job.id} className="mt-3 flex flex-wrap justify-between gap-2 border-t pt-2 text-xs">
          <span>{syncNames[job.segment] ?? job.segment} · {job.request_source}</span>
          <span className="text-muted-foreground">{local(job.finished_at || job.started_at || job.created_at)}</span>
          <span>{job.status} {job.error_message}</span>
        </div>)}
      </details>
      <p className="text-xs text-muted-foreground">Personal assets and planetary data require individual pilot authorization and are separate from corporation imports.</p>
    </>}
  </section>
}
