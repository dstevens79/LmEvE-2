import { useEffect, useRef, useState } from 'react';
import { CaretLeft, CaretRight, ArrowClockwise } from '@phosphor-icons/react';
import { useLMeveData } from '@/lib/LMeveDataContext';
import { useAuth } from '@/lib/auth-provider';
import { Button } from '../ui/button';
import { Stat, isk } from '../MonthlyReport';

type Activity = {jobs:number;seconds:number;runs:number;base:number;bonus:number};
type Pilot = Activity & {
  id:string; name:string; carry:number; paid:number; balance:number; due:number;
  later:boolean; unrated:number; activities:Record<string,Activity>;
  receipts:{id:string;amount_cents:string;recorded_at:string;recorded_by:string;voided_at:string|null}[];
};
type Report = {effective?:string;rows:Pilot[];manage:boolean;all:boolean;month:string;current:string;launch:string;minimum:number};
const activities:Record<string,string>={'1':'Manufacturing','3':'Time research','4':'Material research','5':'Copying','8':'Invention','9':'Reaction','11':'Reaction'};
const money=(v:number)=>isk(v/100);
const hours=(v:number)=>(v/3600).toLocaleString('en-US',{maximumFractionDigits:2})+' h';
const table='w-full whitespace-nowrap text-right text-sm tabular-nums [&_th]:font-medium [&_th]:text-muted-foreground [&_tr]:border-b [&_td]:px-3 [&_th]:px-3 [&_td]:py-2 [&_th]:py-2 [&_td:first-child]:text-left [&_th:first-child]:text-left';

export function Payouts(){
  const {managedCorporationId:corp,reportMonth:month,setReportMonth:setMonth,reportCache,cacheStale}=useLMeveData();
  const {user}=useAuth();
  const key=[corp,user?.id,month].join('/');
  const [result,setResult]=useState<{key:string;data:Report}>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [reload,setReload]=useState(0);
  const lastReload=useRef(0);
  const data=result?.key===key ? result.data : undefined;
  const current=data?.current || new Date().toISOString().slice(0,7);
  const history=!!data && month<data.launch;
  const open=month===current;
  const move=(n:number)=>{
    const date=new Date(month+'-01T00:00Z');
    date.setUTCMonth(date.getUTCMonth()+n);
    setMonth(date.toISOString().slice(0,7));
  };
  async function load(body:object,signal?:AbortSignal){
    setBusy(true);
    setError('');
    try {
      const request=async()=>{
      const res=await fetch('/api/lmeve/payouts.php',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({corporationId:corp,month,...body}),
        signal:AbortSignal.timeout(15000)});
      const payload=await res.json();
      if(!res.ok || !payload.ok || !payload.launch) throw Error(payload.error||'Payroll unavailable for this corporation.');
        return payload as Report;
      };
      const apply=(data:Report)=>{if(!signal?.aborted)setResult({key,data})};
      if('action' in body){
        apply(await request());
        reportCache.edited('payouts:'+month);
      }else{
        const force=lastReload.current!==reload;
        lastReload.current=reload;
        apply(await reportCache.read('payouts:'+month,request,force,apply));
      }
    } catch(e) {
      if(!signal?.aborted) setError(e instanceof Error?e.message:'Reload to verify payment status.');
    } finally { if(!signal?.aborted) setBusy(false); }
  }
  useEffect(()=>{
    if(!corp) return;
    const controller=new AbortController();
    void load({},controller.signal);
    return ()=>controller.abort();
  },[key,reload,reportCache]);
  if(!corp) return <p>Sign in with a pilot from a registered corporation to view earnings.</p>;
  const rows=data?.rows||[];
  const sum=(fn:(p:Pilot)=>number)=>rows.reduce((total,p)=>total+fn(p),0);
  const status=(p:Pilot)=>history?'Historical':p.unrated?'Rate missing':p.balance<0?'Review':
    p.later?'Later payment':p.due?'Due':p.balance===0 && p.paid?'Recorded':open?'Accruing':p.balance?'Carried forward':'No balance';
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p className="text-sm text-muted-foreground">{data?.all?'Corporation timesheet':'My timesheet'} · {history?'Historical estimate':open?'Month in progress':'Closed month'} · UTC</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" aria-label="Previous month" disabled={busy||month<='2000-01'} onClick={()=>move(-1)}><CaretLeft/></Button>
        <input type="month" className="rounded border bg-background px-2 py-1 text-sm" aria-label="Payout month" disabled={busy} min="2000-01" max={current} value={month}
          onChange={e=>{if(e.target.validity.valid && e.target.value)setMonth(e.target.value)}}/>
        <Button size="sm" variant="outline" aria-label="Next month" disabled={busy||month>=current} onClick={()=>move(1)}><CaretRight/></Button>
        <Button size="sm" variant="outline" aria-label="Refresh payouts" disabled={busy} onClick={()=>setReload(v=>v+1)}><ArrowClockwise className={busy?'animate-spin':''}/></Button>
      </div>
    </div>
    {error && <p role="alert" className="text-destructive">{error} Refresh to verify the ledger.</p>}
    {!data && busy && <p role="status">Reading delivered jobs and recorded payments…</p>}
    {data && <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Delivered work" value={hours(sum(p=>p.seconds))} note={sum(p=>p.jobs)+' jobs · '+sum(p=>p.runs)+' runs'}/>
        <Stat label={history?'Estimated earnings':'Earned this month'} value={money(sum(p=>p.base+p.bonus))} note={money(sum(p=>p.bonus))+' in bonuses'}/>
        <Stat label="Payments recorded" value={money(sum(p=>p.paid))} note="Manual transfers in EVE"/>
        <Stat label={open?'Accrued balance':'Ready for payment'} value={money(sum(p=>open?p.balance:p.due))} note={history?'Outside payroll period':open?'Settles after month end':rows.filter(p=>p.due).length+' pilots due'}/>
      </div>
      <section className="rounded-lg border p-3 text-sm space-y-2">
        <strong>{data.effective?'Confirmed assignments only from '+data.effective:'All delivered jobs currently qualify'}</strong>
        <p>Confirm deliveries in Manufacturing. Partial credits earn a proportional share of job hours. Earlier months keep their original rules.</p>
        {data.manage&&!data.effective&&<div className="flex flex-wrap gap-2">{[0,1].map(offset=>{
          const date=new Date(data.current+'-01T00:00Z')
          date.setUTCMonth(date.getUTCMonth()+offset)
          const effective=date.toISOString().slice(0,7)
          return <Button key={effective} size="sm" disabled={busy} onClick={()=>{
            if(confirm('From '+effective+' onward, only confirmed assignment deliveries earn pay. This start month cannot be changed here.')) void load({action:'activate',effective})
          }}>Require confirmations from {effective}</Button>
        })}</div>}
      </section>
      <p className="text-sm text-muted-foreground">{history?'Tracking starts in '+data.launch+'. Earlier estimates are excluded from balances.':
        'Eligible deliveries earn their saved hourly rate and start-day bonus. Unpaid balances carry forward. Minimum payout '+money(data.minimum)+'.'}</p>
      {!!sum(p=>p.unrated) && <p role="alert">{sum(p=>p.unrated)} jobs lack rates. Affected balances need review.</p>}
      {!rows.length && <p className="rounded-lg border p-6 text-sm">No delivered work or unpaid balances for this month.</p>}
      {rows.map(p=><details key={key+p.id} className="overflow-hidden rounded-lg border bg-card" open={rows.length===1 || String(user?.characterId)===p.id}>
        <summary className="cursor-pointer px-4 py-3 hover:bg-muted/40">
          <span className="ml-2 font-semibold">{p.name}</span>
          <span className="ml-3 text-sm text-muted-foreground">{p.jobs} jobs · {hours(p.seconds)}</span>
          <span className="ml-3 inline-flex flex-wrap gap-3 text-sm sm:float-right"><strong>{money(p.balance)}</strong>
            <span className={p.due?'text-amber-500':p.paid?'text-emerald-500':'text-muted-foreground'}>{status(p)}</span></span>
        </summary>
        <div className="overflow-x-auto"><table className={table}><thead><tr>{['Activity','Jobs','Runs','Hours','Base ISK','Bonus ISK','Earned ISK'].map(s=><th key={s}>{s}</th>)}</tr></thead>
          <tbody>{Object.entries(p.activities).map(([id,a])=><tr key={id}><td>{activities[id]||'Other industry'}</td><td>{a.jobs}</td><td>{a.runs}</td><td>{hours(a.seconds)}</td>
            <td>{money(a.base)}</td><td>{money(a.bonus)}</td><td>{money(a.base+a.bonus)}</td></tr>)}
            <tr className="font-semibold"><td>Monthly total</td><td>{p.jobs}</td><td>{p.runs}</td><td>{hours(p.seconds)}</td><td>{money(p.base)}</td><td>{money(p.bonus)}</td><td>{money(p.base+p.bonus)}</td></tr>
          </tbody></table></div>
        {!history && <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 text-sm">
          <span>Prior balance {money(p.carry)}</span><span>Recorded {money(p.paid)}</span><strong>Balance {money(p.balance)}</strong>
          {!!p.unrated && <span>{p.unrated} unrated</span>}
          {data.manage && p.due>0 && <Button size="sm" disabled={busy||cacheStale||!!error} onClick={()=>{
            if(window.confirm('Have you already transferred '+money(p.due)+' to '+p.name+' in EVE for '+month+'? This only records the payment.'))
              void load({action:'record',pilot:p.id,amount:p.due});
          }}>Record payment</Button>}
        </div>}
        {p.receipts.map(r=><div key={r.id} className="flex flex-wrap items-center gap-3 px-4 pb-3 text-xs text-muted-foreground">
          {r.voided_at?'Voided':'Recorded'} · {money(Number(r.amount_cents))} · {r.recorded_at} UTC · Pilot #{r.recorded_by}
          {!r.voided_at && data.manage && !p.later && <Button size="sm" variant="outline" disabled={busy||cacheStale||!!error} onClick={()=>{
            if(window.confirm('Void this record and restore the balance? This cannot reverse an EVE transfer.')) void load({action:'void',pilot:p.id,receipt:r.id});
          }}>Void record</Button>}
        </div>)}
      </details>)}
      <p className="text-xs text-muted-foreground">Payments are made in EVE. Recording a payment here only updates LMeve. Review rates in Income before paying.</p>
    </>}
  </div>;
}
