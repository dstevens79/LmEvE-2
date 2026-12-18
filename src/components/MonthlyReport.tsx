import { useEffect, useRef, useState } from 'react';
import { ArrowClockwise, CaretLeft, CaretRight } from '@phosphor-icons/react';
import { useLMeveData } from '@/lib/LMeveDataContext';
import { Button } from '@/components/ui/button';

export const isk = (v: number | null) => v == null ? '—' :
  v.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ISK';
export const short = (v: number) => new Intl.NumberFormat('en-US', {
  notation: 'compact', maximumFractionDigits: 2,
}).format(v);
export const ranges = ['1d','1w','3m','6m','1y'];
export const monthLabel = (month: string) => ranges.includes(month) ? 'Last '+month :
  month.length === 13 ? month.slice(-2)+':00' : month.length===10 ? month.slice(5) : new Date(month + '-01T00:00Z').toLocaleDateString('en-US', {
  month: 'short', year: '2-digit', timeZone: 'UTC',
});
export const chartTip = { background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 10 };

export function MonthPicker() {
  const { reportMonth, setReportMonth, reportRange, setReportRange } = useLMeveData();
  const now = new Date().toISOString().slice(0,7);
  function move(delta: number) {
    const date = new Date(reportMonth + '-01T00:00Z');
    date.setUTCMonth(date.getUTCMonth() + delta);
    setReportMonth(date.toISOString().slice(0,7));
  }
  return <div className="flex flex-wrap items-center gap-1">
    {['', ...ranges].map(r => <Button key={r} size="sm" variant={reportRange===r?'secondary':'ghost'}
      aria-pressed={reportRange===r} onClick={()=>setReportRange(r)}>{r || 'Month'}</Button>)}
    {!reportRange && <><Button variant="outline" size="sm" aria-label="Previous month"  disabled={reportMonth <= '2000-01'} onClick={() => move(-1)}><CaretLeft /></Button>
    <input type="month" aria-label="Report month in UTC" value={reportMonth} min="2000-01" max={now}
      className="h-8 w-40 rounded-md border bg-background px-2 text-sm [color-scheme:dark]"
      onChange={e => { if (e.target.validity.valid && e.target.value) setReportMonth(e.target.value); }} />
    <Button variant="outline" size="sm" aria-label="Next month" disabled={reportMonth >= now} onClick={() => move(1)}><CaretRight /></Button>
    {reportMonth !== now && <Button variant="ghost" size="sm" onClick={() => setReportMonth(now)}>Current</Button>}</>}
  </div>;
}

export function ReportHeader({title, busy, refresh}: {title: string; busy: boolean; refresh: () => void}) {
  return <div className="flex flex-wrap items-center justify-between gap-3">
    <h2 className="sr-only">{title}</h2>
    <div className="flex flex-wrap items-center gap-2">
      <MonthPicker />
      <Button size="sm" variant="outline" disabled={busy} onClick={refresh}>
        <ArrowClockwise className={busy ? 'animate-spin' : ''} /> Refresh
      </Button>
    </div>
  </div>;
}

export function useMonthlyReport<T>(key: string, reader: (id: number, month: string) => Promise<T>) {
  const { managedCorporationId: corp, reportMonth, reportRange, reportCache } = useLMeveData();
  const month = reportRange || reportMonth;
  const [result, setResult] = useState<{ month: string; data?: T; error?: string }>();
  const [busy, setBusy] = useState(true);
  const [reload, setReload] = useState(0);
  const lastReload=useRef(0);
  useEffect(() => {
    if (!corp) return;
    let live = true;
    setBusy(true);
    const force=reload!==lastReload.current;
    lastReload.current=reload;
    reportCache.read(key+':'+month, () => reader(corp, month), force, data=>{
      if(live){setResult({month,data});setBusy(false)}
    }).then(data => {
      if (live) setResult({ month, data });
    }).catch(cause => {
      if (live) setResult({ month, error: cause instanceof Error ? cause.message : 'Could not read the report' });
    }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [reportCache, corp, key, month, reader, reload]);
  const current = month === result?.month ? result : undefined;
  const data=current?.data ?? (corp && !current?.error ? reportCache.peek<T>(key+':'+month) : undefined);
  return { data, error: current?.error, busy:busy && !data, refresh: () => setReload(n => n + 1), month, corp };
}

export async function readReport(path: string, corporationId: number, month: string) {
  const res = await fetch('/api/lmeve/' + path, {
    method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ranges.includes(month) ? {corporationId,range:month} : {corporationId, month}),
  });
  const body = await res.json();
  if (!res.ok || !body?.ok) throw new Error(body?.error || 'Could not load the report');
  return body;
}

export function Stat({label, value, note}: {label: string; value: string; note: string}) {
  return <div className="min-w-0 rounded-xl border bg-card p-4">
    <p className="text-sm text-muted-foreground">{label}</p>
    <p className="my-1 break-words text-xl font-semibold tabular-nums">{value}</p>
    <p className="text-xs text-muted-foreground">{note}</p>
  </div>;
}
