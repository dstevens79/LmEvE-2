import { useMemo, useState } from 'react';
import { Bank, Download, MagnifyingGlass } from '@phosphor-icons/react';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { fetchWalletDivisions, resolveTypeNames } from '@/lib/corp-data';
import { ReportHeader, Stat, chartTip, isk, monthLabel, readReport, short, useMonthlyReport } from '../MonthlyReport';
import type { TabComponentProps } from '@/lib/types';

const colors = ['#fc7747','#47a5ef','#5fc797','#b293ff','#ee6688','#32c8cb','#e9ad52'];
const pick = 'rounded-md border bg-background px-2 py-1.5 text-sm max-w-full';
type Entry = {
  id: string; date: string; division: number; label: string; detail: string;
  amount: number | null; balance: number | null; search: string;
};
type Trend = {month: string; division: string; incoming: string; outgoing: string};
type Row = Record<string, string>;

async function readWallet(corp: number, month: string) {
  const [divisions, result] = await Promise.all([
    fetchWalletDivisions(corp), readReport('get-wallet-transactions.php',corp,month),
  ]);
  const types = await resolveTypeNames(result.rows.map((r: Row) => Number(r.type_id)));
  const journal: Entry[] = (result.journal ?? []).map((r: Row) => ({
    id: r.ref_id, date: r.date, division: Number(r.division),
    label: r.ref_type.replace(/_/g,' ').replace(/^./, c => c.toUpperCase()),
    detail: [r.first_name || r.second_name,r.description,r.reason].filter(v => v && v !== '-').join(' · '),
    amount: r.amount == null ? null : Number(r.amount), balance: r.balance == null ? null : Number(r.balance),
    search: [r.first_party_id,r.second_party_id,r.ref_type].join(' '),
  }));
  const trades: Entry[] = result.rows.map((r: Row) => ({
    id: r.transaction_id, date: r.date, division: Number(r.division),
    label: (Number(r.is_buy) ? 'Bought ' : 'Sold ') + (types.get(Number(r.type_id)) || r.type_name || 'Type ' + r.type_id),
    detail: Number(r.quantity).toLocaleString() + ' × ' + isk(Number(r.unit_price)) + ' · ' + (r.client_name || 'Client ' + r.client_id) + (r.location_name?' · '+r.location_name:''),
    amount: Number(r.quantity)*Number(r.unit_price)*(Number(r.is_buy) ? -1 : 1),
    balance: null, search: [r.journal_ref_id,r.location_id,r.type_id].join(' '),
  }));
  return { divisions, journal, trades, trend: (result.trend ?? []) as Trend[],
    allowed: result.historyAllowed !== false, oldest: result.coverage?.oldest as string | null };
}

function saveCsv(rows: Entry[], name: string) {
  const csv = [['Date UTC','Division','ID','Activity','Detail','Amount ISK','Balance ISK'],
    ...rows.map(r => [r.date,r.division,r.id,r.label,r.detail,r.amount,r.balance])].map(row =>
      row.map(value => {
        const safe = typeof value === 'string' && /^\s*[=+@-]/.test(value) ? "'" + value : String(value ?? '');
        return '"' + safe.replace(/"/g,'""') + '"';
      }).join(',')).join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8'}));
  link.download = name + '.csv';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function Wallet(_props: TabComponentProps) {
  const report = useMonthlyReport('wallet',readWallet);
  const {data, month, corp} = report;
  const [division, setDivision] = useState(0);
  const [showBalances,setShowBalances] = useState(false);
  const [period, setPeriod] = useState(6);
  const [market, setMarket] = useState(false);
  const [search, setSearch] = useState('');
  const [direction, setDirection] = useState('');
  const [limit,setLimit] = useState(30);
  const divisions = data?.divisions ?? [];
  const selected = divisions.find(d => d.divisionId === division);
  const balance = divisions.reduce((n,d) => n + d.balance,0);
  const select = (id: number) => { setDivision(id); setLimit(30); };
  const scope = (r: Entry) => !division || r.division === division;
  const journal = data?.journal.filter(scope) ?? [];
  const trades = data?.trades.filter(scope) ?? [];
  const entries = (market ? trades : journal).filter(r => {
    if (direction && (direction === 'in' ? (r.amount ?? 0) <= 0 : (r.amount ?? 0) >= 0)) return false;
    return [r.label,r.detail,r.search,r.id].join(' ').toLowerCase().includes(search.toLowerCase().trim());
  });
  const rolling = !month.includes('-');
  const trend = useMemo(() => (rolling ? [...new Set(data?.trend.map(r=>r.month) ?? [])] : Array.from({length:period},()=>'' )).map((bucket, i) => {
    const d = new Date(month + '-01T00:00Z');
    d.setUTCMonth(d.getUTCMonth() + i - period + 1);
    const key = bucket || d.toISOString().slice(0,7);
    const rows = data?.trend.filter(r => r.month === key && (!division || Number(r.division) === division)) ?? [];
    if (!rows.length && (!data?.oldest || data?.oldest.slice(0,7)>key)) {
      return { month: monthLabel(key), incoming: null, outgoing: null };
    }
    return { month: monthLabel(key), incoming: rows.reduce((s,r)=>s+Number(r.incoming),0),
      outgoing: rows.reduce((s,r)=>s+Number(r.outgoing),0) };
  }), [data, period, division, month]);
  const incoming=journal.reduce((sum,e)=>sum+Math.max(0,e.amount??0),0);
  const outgoing=journal.reduce((sum,e)=>sum-Math.min(0,e.amount??0),0);
  const hasHistory = Boolean(data?.allowed && journal.length);
  const missing = !data?'—':data?.allowed ? 'No journal entries' : 'Balance access only';
  if (!corp) return <p>No registered corporation wallet is available.</p>;
  return <div className="space-y-4">
    <ReportHeader title="Corporation Wallet" {...report} />
    {report.error && <p role="alert" className="text-destructive">{report.error}</p>}

    {data && !divisions.length && <p>No wallet divisions are available to this pilot.</p>}
    {<div className="grid items-start gap-5 xl:grid-cols-[18rem_minmax(0,1fr)]">
      <aside className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-1">
        <button onClick={() => select(0)} aria-pressed={!division}
          className="rounded-xl border border-accent/30 bg-gradient-to-br from-accent/10 to-accent/5 p-4 text-left">
          <span className="flex items-center gap-2 text-sm font-medium"><Bank size={18} />Total Corporation Balance</span>
          <strong className="my-1 block break-words text-xl tabular-nums text-accent">{divisions.length?isk(balance):"—"}</strong>
          <span className="text-xs text-muted-foreground">Latest sync · {divisions.length} divisions</span>
        </button>
        <Button className="xl:hidden" size="sm" variant="outline" aria-expanded={showBalances}
          onClick={()=>setShowBalances(v=>!v)}>{showBalances?'Hide':'Show'} division balances</Button>
        <div className={showBalances ? 'contents' : 'hidden xl:contents'}>
        {divisions.map(d => {
          const color = colors[d.divisionId-1];
          const percent = balance > 0 ? 100*d.balance/balance : 0;
          return <button key={d.divisionId} aria-pressed={division===d.divisionId} onClick={() => select(d.divisionId)}
            className="flex min-w-0 items-center gap-3 rounded-xl border bg-card p-3 text-left transition-colors hover:bg-muted aria-pressed:border-accent aria-pressed:bg-accent/5">
            <span className="grid size-8 shrink-0 place-items-center rounded-full text-sm font-semibold" style={{color, background:color+'1a'}}>{d.divisionId}</span>
            <span className="grid min-w-0 flex-1 gap-1">
              <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="truncate font-medium text-foreground">{d.divisionName}</span>{percent.toFixed(1)}%
              </span>
              <span className="break-words text-sm font-semibold tabular-nums">{isk(d.balance)}</span>
              <span className="h-1 rounded bg-muted"><span className="block h-full rounded" style={{background:color,width:Math.max(0,Math.min(100,percent))+'%'}} /></span>
            </span>
          </button>;
        })}
        </div>
      </aside>
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Wallet overview · {monthLabel(month)} UTC</h3>
          <select className={pick} aria-label="Wallet division" value={division} onChange={e=>select(Number(e.target.value))}>
            <option value={0}>All divisions</option>
            {divisions.map(d=><option key={d.divisionId} value={d.divisionId}>{d.divisionName}</option>)}
          </select>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <Stat label="Received" value={hasHistory ? isk(incoming) : '—'} note={hasHistory ? 'Journal credits' : missing} />
          <Stat label="Spent" value={hasHistory ? isk(outgoing) : '—'} note={hasHistory ? 'Journal debits' : missing} />
          <Stat label="Net cash flow" value={hasHistory ? isk((incoming ?? 0)-(outgoing ?? 0)) : '—'} note={selected?.divisionName ?? 'All visible divisions'} />
        </div>
        {data?.allowed && <div className="rounded-xl border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-3"><span className="text-emerald-400">● Received</span><span className="text-orange-400">● Spent</span></span>
            {!rolling && <div>{[3,6,12].map(n=><Button key={n} variant={n===period?'secondary':'ghost'} size="sm" onClick={()=>setPeriod(n)}>{n}m</Button>)}</div>}
          </div>
          <div className="mt-2 flex items-center">
            {!selected && balance>0 && <div className="hidden h-44 w-1/4 sm:block">
              <ResponsiveContainer width="100%" height="100%"><PieChart>
                <Pie data={divisions} nameKey="divisionName" dataKey="balance" innerRadius="60%" outerRadius="95%" isAnimationActive={false}>
                  {divisions.map(d=><Cell key={d.divisionId} fill={colors[d.divisionId-1]} stroke="var(--card)" />)}
                </Pie>
                <Tooltip contentStyle={chartTip} formatter={v=>isk(Number(v))}/>
              </PieChart></ResponsiveContainer>
            </div>}
            <div className="h-44 min-w-0 flex-1"><ResponsiveContainer width="100%" height="100%">
              <BarChart data={trend}><CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis dataKey="month" fontSize={11} /><YAxis tickFormatter={short} fontSize={11} width={54} />
                <Tooltip contentStyle={chartTip} cursor={{fill:'var(--muted)'}} formatter={v=>isk(Number(v))} />
                <Bar dataKey="incoming" name="Received" fill="#34c89c" radius={[4,4,0,0]} isAnimationActive={false} />
                <Bar dataKey="outgoing" name="Spent" fill="#fb9256" radius={[4,4,0,0]} isAnimationActive={false} />
              </BarChart></ResponsiveContainer></div>
          </div>
          <p className="text-xs text-muted-foreground">Balances are current. Cash flow uses saved journal entries only.
            {data?.oldest && ' Oldest entry ' + data?.oldest.slice(0,10) + ' UTC. Earlier history may be incomplete.'}</p>
        </div>}
        {(!data || data.allowed) ? <section className="space-y-3 rounded-xl border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">Transactions</h3>
            <Button size="sm" variant="outline" disabled={!entries.length} onClick={()=>saveCsv(entries,`wallet-${division || 'all'}-${month}-${market?'trades':'journal'}`)}><Download /> Export</Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={market?'outline':'secondary'} aria-pressed={!market} onClick={()=>{setMarket(false);setLimit(30)}}>Journal ({journal.length})</Button>
            <Button size="sm" variant={market?'secondary':'outline'} aria-pressed={market} onClick={()=>{setMarket(true);setLimit(30)}}>Market trades ({trades.length})</Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-36 flex-1"><MagnifyingGlass className="absolute left-3 top-2.5 text-muted-foreground"/>
              <Input type="search" aria-label="Search transactions" placeholder="Search activity, item, party or ID" className="pl-9"
                value={search} onChange={e=>{setSearch(e.target.value);setLimit(30)}} /></div>
            <select className={pick} aria-label="Direction" value={direction} onChange={e=>{setDirection(e.target.value);setLimit(30)}}>
              <option value="">All activity</option><option value="in">{market?'Sales':'Credits'}</option><option value="out">{market?'Purchases':'Debits'}</option>
            </select>
          </div>
          {!entries.length && <p className="text-sm text-muted-foreground">
            {search||direction ? 'No matching transactions.' : market ? 'No corporation market trades were imported for this selection.' : 'No journal entries were imported for this selection.'}
          </p>}
          <ul className="divide-y">{entries.slice(0,limit).map(r=><li key={r.division+'-'+r.id}
            className="flex flex-wrap items-center gap-3 py-3 text-sm">
            <span className="grid size-7 place-items-center rounded-full bg-muted font-medium" style={{color:colors[r.division-1]}} title={'Division '+r.division}>{r.division}</span>
            <div className="min-w-40 flex-1 break-words">
              <div className="font-medium">{r.label}</div>
              {r.detail && <div className="text-xs text-muted-foreground">{r.detail}</div>}
              <div className="mt-1 text-xs text-muted-foreground">{r.date.slice(0,16)} UTC · #{r.id}</div>
            </div>
            <div className="ml-auto text-right tabular-nums">
              <p className={r.amount == null ? '' : r.amount >=0?'text-emerald-400':'text-red-400'}>{(r.amount??0)>0?'+':''}{isk(r.amount)}</p>
              {r.balance != null && <p className="text-xs text-muted-foreground">Balance {isk(r.balance)}</p>}
            </div>
          </li>)}</ul>
          {entries.length>limit && <Button variant="outline" onClick={()=>setLimit(n=>n+30)}>Show more · {entries.length-limit} remaining</Button>}
        </section> : <p>These roles allow balance access only. Wallet history requires accounting permissions.</p>}
      </div>
    </div>}
  </div>;
}
