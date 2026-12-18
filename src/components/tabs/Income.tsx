import { useEffect, useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth-provider';
import { resolveTypeNames } from '@/lib/corp-data';
import { isLocalSiteAdmin } from '@/lib/roles';
import { requestSettingsReload, type IncomeSettings } from '@/lib/persistenceService';
import type { TabComponentProps } from '@/lib/types';
import { ReportHeader, Stat, chartTip, isk, monthLabel, readReport, short, useMonthlyReport } from '../MonthlyReport';

type Snapshot = {
  month: string; monthUnsold: number; made: number; sold: number; units: number; unpriced: number;
  sales: number; cost: number; profit: number | null; projected: number;
};
type Pilot = {
  id: number; name: string; jobs: number; runs: number; hours: number; units: number;
  base: number; bonus: number; unrated: number; activities: Record<string,number>;
};
type Product = { type: number; made: number; sold: number; sales: number; remaining: number; projected: number | null };
type Job = { job: string; type: number; pilot: string; date: string; activity: string; quantity: number; runs: number; hours: number; pay: number|null };
type Match = { trade: string; job: string; date: string; division: number; pilot: string; type: number; quantity: number; sales: number; profit: number|null };
type Report = {
  totals?: Snapshot; trend: Snapshot[]; products: Product[]; pilots: Pilot[]; work: Job[]; matches: Match[];
  excluded: number; unknown: number; oldest: string|null; captured: string|null;
};

export async function readIncome(corp: number, month: string) {
  const rows: Report = await readReport('get-income.php',corp,month);
  if (!Array.isArray(rows.trend)) throw new Error('Monthly income report unavailable');
  const names = await resolveTypeNames([...rows.products,...rows.work,...rows.matches].map(r => r.type)).catch(()=>new Map<number,string>());
  return { ...rows, names:Object.fromEntries(names) };
}

function RateSettings() {
  const [rates,setRates] = useState<IncomeSettings>();
  const [message,setMessage] = useState('');
  const [pending,setPending] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/settings.php',{signal:controller.signal, cache:'no-store'}).then(r=>r.json()).then(data=>{
      if (!data.ok || !data.settings?.income?.hourlyRates) throw new Error();
      setRates(data.settings.income);
    }).catch(()=>{if(!controller.signal.aborted) setMessage('Could not read the saved income settings.');});
    return ()=>controller.abort();
  },[]);
  if (!rates) return <p>{message || 'Reading rates…'}</p>;
  return <form className="space-y-4" onSubmit={async e=>{
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const hourlyRates = Object.fromEntries(Object.keys(rates.hourlyRates).map(key=>[key,Number(form.get(key))]));
    setPending(true);
    try {
      const res = await fetch('/api/settings.php',{method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({income:{hourlyRates,bonusRates:{weekendMultiplier:Number(form.get('weekend'))},
          paymentSettings:{...(!('firstPayoutMonth' in (rates.paymentSettings??{})) ? {firstPayoutMonth:new Date().toISOString().slice(0,7)} : {}),paymentSchedule:'monthly', minimumPayout:Number(form.get('minimumPayout'))}}})});
      if (!res.ok || !(await res.json()).ok) throw new Error();
      requestSettingsReload();
      setMessage('Monthly settings saved. Existing job estimates are unchanged.');
    } catch { setMessage('Settings could not be saved.'); }
    finally { setPending(false); }
  }}>
    <p className="text-sm text-muted-foreground">Site rates in ISK per job hour. Changes apply to newly recorded deliveries. Saving sets the payout schedule to monthly.</p>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {Object.entries(rates.hourlyRates).map(([key,rate])=><label className="text-sm capitalize" key={key}>{key}
        <Input required name={key} type="number" min="0" step=".01" defaultValue={rate} /></label>)}
      <label className="text-sm">Weekend multiplier<Input required name="weekend" type="number" step=".01" min="1" defaultValue={rates.bonusRates?.weekendMultiplier ?? 1} /></label>
      <label className="text-sm">Minimum payout (ISK)<Input name="minimumPayout" type="number" step=".01" min="0" required defaultValue={rates.paymentSettings?.minimumPayout ?? 0} /></label>
    </div>
    <Button disabled={pending} type="submit">Save monthly rates</Button>
    <div role="status" className="text-sm">{message}</div>
  </form>;
}

const table = 'w-full whitespace-nowrap text-right text-sm tabular-nums [&_th]:font-medium [&_th]:text-muted-foreground [&_tr]:border-b [&_td]:px-3 [&_th]:px-3 [&_td]:py-3 [&_th]:py-2 [&_td:first-child]:text-left [&_th:first-child]:text-left';
const tabs = ['Products','Pilot productivity','Job history','Matched sales'];
export function Income({ initialTab = 'Products' }: TabComponentProps & {initialTab?: string}) {
  const {user} = useAuth();
  const report = useMonthlyReport('income',readIncome);
  const {month,corp} = report;
  const data=report.data??{trend:[],products:[],pilots:[],work:[],matches:[],names:{},excluded:0,unknown:0,oldest:null,captured:null,totals:undefined};
  const [tab,setTab] = useState(initialTab);
  const [view,setView] = useState(6);
  const [carry,setCarry] = useState(false);
  const head = <ReportHeader title="Industry income" {...report} />;
  const totals = data.totals ?? data.trend[data.trend.length-1] ?? {unpriced:0};
  const estimates = data.pilots.reduce((sum,p)=>sum+p.base+p.bonus,0);
  const chart = data.trend.slice(data.totals ? 0 : -view).map(row => ({
    ...row, label: monthLabel(row.month),
    sales: !row.sales && (!data.oldest || row.month<data.oldest.slice(0,row.month.length)) ? null : row.sales,
    profit: !row.sales && (!data.oldest || row.month<data.oldest.slice(0,row.month.length)) ? null : row.profit,
  }));
  return <div className="space-y-4">
    {head}
    {report.error && <p role="alert" className="text-amber-500">{report.error}</p>}
    {!corp && <p>No registered corporation is available.</p>}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {!data.totals && !data.trend.length ? ['Matched sales','Estimated profit on sales','Projected unsold value','Produced in period'].map(label=><Stat key={label} label={label} value="—" note={report.busy&&corp?'Updating…':'No data'}/>) : <>
      <Stat label="Matched sales"  value={isk(totals.sales)} note={totals.sold.toLocaleString()+' produced units sold'} />
      <Stat label="Estimated profit on sales" value={isk(totals.profit)}
        note={totals.profit==null ? 'Incomplete cost basis' : 'Less materials and installation'} />
      <Stat label="Projected unsold value" value={isk(carry ? totals.projected : totals.monthUnsold)} note={carry ? totals.units.toLocaleString()+' unmatched units at period end' : 'New output still unmatched at period end'} />
      <Stat label="Produced in period" value={totals.made.toLocaleString()+' units'} note={data.work.length+' delivered jobs · '+data.pilots.length+(data.pilots.length===1?' pilot':' pilots')} />
      </>}
    </div>
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Sales and unsold production</h3>
        {!data.totals && <div>{[3,6,12].map(n=><Button key={n} size="sm" variant={view===n?'secondary':'ghost'} onClick={()=>setView(n)}>{n}m</Button>)}</div>}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={carry} onChange={e=>setCarry(e.target.checked)} />
        Include unsold production carried forward
      </label>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
        <span className="text-amber-400">◆ Projected unsold value</span>
        <span className="text-sky-400">■ Matched sales</span>
        <span className="text-emerald-400">■ Estimated profit</span>
      </div>
      <div className="h-60">{!chart.length ? <div className="grid h-full place-items-center rounded-lg border border-dashed text-sm text-muted-foreground">{report.busy&&corp?"Updating production and sales…":"No production or sales for this period"}</div> : <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={chart} margin={{top:12,right:8}}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="label" fontSize={11} /><YAxis tickFormatter={short} width={60} fontSize={11} />
          <Tooltip contentStyle={chartTip} cursor={{fill:'var(--muted)'}} formatter={v=>isk(Number(v))} />
          <Bar dataKey="sales" name="Matched sales" fill="#46acee" maxBarSize={34} isAnimationActive={false} />
          <Bar dataKey="profit" name="Estimated profit" fill="#35c399" maxBarSize={34} isAnimationActive={false} />
          <Line dataKey={carry ? "projected" : "monthUnsold"} name="Projected unsold value" stroke="#f8b84b" strokeWidth={2.5} dot={{r:3}} isAnimationActive={false} />
        </ComposedChart></ResponsiveContainer>}</div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Sales count when sold. {carry ? 'The line includes unmatched output from earlier months.' : 'The line shows each interval’s production left unmatched at its close.'} Unsold goods may have been stockpiled, consumed or distributed.
        {data.oldest && ' Saved wallet history begins '+data.oldest.slice(0,10)+' UTC. Earlier sales may be missing.'}
        {!data.oldest && ' No journal coverage is available.'}
      </p>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer text-foreground">How matching and costs work</summary>
        <p className="mt-2 leading-relaxed">Only corporation market sales can match earlier deliveries of the same type. Oldest units match first across months, up to the quantity produced. EVE does not link a sale to a job. Resales of the same item can be indistinguishable. {data.excluded.toLocaleString()} sold units had no match this period.</p>
        <p className="mt-2 leading-relaxed">Estimates use the first available market prices and standard blueprint material quantities, plus recorded job installation costs. Actual material purchases, efficiency savings, taxes, broker fees and payouts are excluded. {data.captured && 'Valuation snapshots start '+data.captured.slice(0,10)+' UTC. Earlier jobs use backfilled prices.'}</p>
      </details>
      {(data.unknown>0 || totals.unpriced>0) && <p className="text-sm text-amber-500">{data.unknown} jobs with unknown output and {totals.unpriced} unpriced units are excluded from projections.</p>}
    </section>
    <section className="space-y-4 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap gap-1">{[...tabs,...(isLocalSiteAdmin(user)?['Rates']:[])].map(label=>
        <Button key={label} size="sm" aria-pressed={tab===label} variant={tab===label?'secondary':'ghost'} onClick={()=>setTab(label)}>{label}</Button>)}</div>
      {tab==='Products' && <>
        <p className="text-sm text-muted-foreground">Made and sold in {monthLabel(month)} · Unmatched quantities include earlier deliveries.</p>
        {!data.products.length && !report.busy && <p>No production recorded through this period.</p>}<div className="overflow-x-auto"><table className={table}>
          <thead><tr><th>Product</th><th>Made</th><th>Sold</th><th>Sales</th><th>Unmatched</th><th>Projected value</th></tr></thead>
          <tbody>{[...data.products].sort((a,b)=>b.made-a.made||b.sold-a.sold||b.remaining-a.remaining).map(r=>
            <tr key={r.type}><td>{data.names[r.type] || 'Type '+ r.type}</td><td>{r.made.toLocaleString()}</td><td>{r.sold.toLocaleString()}</td>
              <td>{isk(r.sales)}</td><td>{r.remaining.toLocaleString()}</td><td>{isk(r.projected)}</td></tr>)}</tbody>
        </table></div>
      </>}
      {tab==='Pilot productivity' && <>
        <h3 className="font-semibold">Monthly work estimate · {isk(estimates)}</h3>
        <p className="text-sm text-muted-foreground">Ranked by delivered job hours, including research and copying. Each job counts once on delivery. Weekend bonuses use the UTC start day. Holiday and shift rules are not applied. These are job hours, not time online. Amounts are estimates before payout thresholds. Nothing is paid automatically.</p>
        <div className="overflow-x-auto"><table className={table}><thead><tr><th>Pilot</th><th>Jobs</th><th>Runs</th><th>Units</th><th>Hours</th><th>Base</th><th>Bonus</th><th>Estimated pay</th></tr></thead>
          <tbody>{data.pilots.map(p=><tr key={p.id}><td>{p.name}
            <div className="text-xs text-muted-foreground">{Object.entries(p.activities).map(([key,n])=>n+' '+key).join(' · ')}</div></td>
            <td>{p.jobs}</td><td>{p.runs}</td><td>{p.units.toLocaleString()}</td><td>{p.hours.toFixed(1)}</td>
            <td>{isk(p.base)}</td><td>{isk(p.bonus)}</td><td>{p.unrated ? p.unrated+' unrated jobs' : isk(p.base+p.bonus)}</td></tr>)}</tbody>
        </table></div>
        {!data.pilots.length && <p>No delivered jobs this period.</p>}
      </>}
      {tab==='Job history' && <div className="overflow-x-auto"><table className={table}><thead><tr><th>Item</th><th>Delivered UTC</th><th>Pilot</th><th>Runs</th><th>Units</th><th>Hours</th><th>Est. pay</th></tr></thead>
        <tbody>{data.work.map(j=><tr key={j.job}><td>{data.names[j.type] || 'Type '+ j.type}<div className="text-xs text-muted-foreground">{j.activity} · #{j.job}</div></td>
          <td>{j.date.slice(0,16)}</td><td>{j.pilot}</td><td>{j.runs}</td><td>{j.quantity || '—'}</td><td>{j.hours.toFixed(2)}</td><td>{isk(j.pay)}</td></tr>)}</tbody>
      </table>{!data.work.length && <p>No delivered jobs this period.</p>}</div>}
      {tab==='Matched sales' && (!data.matches.length ? <p>No corporation sales matched delivered production this period.</p> :
        <div className="overflow-x-auto"><table className={table}><thead><tr><th>Sale / job</th><th>Sold UTC</th><th>Division</th><th>Producer</th><th>Units</th><th>Sales</th><th>Est. profit</th></tr></thead>
          <tbody>{data.matches.map(r=><tr key={r.trade+'-'+r.job}><td>{data.names[r.type] || 'Type '+ r.type}<div className="text-xs text-muted-foreground">#{r.trade} · Job #{r.job}</div></td>
            <td>{r.date.slice(0,16)}</td><td>{r.division}</td><td>{r.pilot}</td><td>{r.quantity}</td><td>{isk(r.sales)}</td><td>{isk(r.profit)}</td></tr>)}</tbody>
        </table></div>)}
      {tab==='Rates' && isLocalSiteAdmin(user) && <RateSettings />}
    </section>
  </div>;
}
