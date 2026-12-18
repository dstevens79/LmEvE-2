import { useEffect, useRef, useState } from 'react';
import { ArrowClockwise, ArrowRight, Factory, Package, Users, Wallet, Clock } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { useLMeveData } from '@/lib/LMeveDataContext';
import { useAuth } from '@/lib/auth-provider';
import { canAccessTab } from '@/lib/roles';
import { isk, short } from '../MonthlyReport';

type Job = {assignment_id?:string|null;installer_id:string;job_id:string;activity_id:string;type_id:string;item:string;character_name:string;facility:string;
  status:string;start_date:string;end_date:string;runs:string};
type Day = {assigned_jobs:string|null;assigned_seconds:string|null;assigned_runs:string|null;day_key:string;activity_id:string;jobs:string;seconds:string;runs:string};
type Snapshot = {
  today:string;manager:boolean;errors:string[];
  days:Day[]|null;queue:Job[]|null;
  tasks:{id:string;created_at:string;item_name:string;status:string;quantity:string;character_name:string;assignee_character_id:string}[]|null;
  earnings:{jobs:number;cents:number|null}|null;members:{total:string;online?:string}|null;
  wallet:{balance:string|null;divisions:string}|null;assets:{total:string;estimated:string|null}|null;
};
const utc=(d:string)=>Date.parse(d.replace(' ','T')+'Z');
const number=(v:number|string)=>Number(v).toLocaleString('en-US');
const activity:Record<string,string>={1:'Manufacturing',3:'Time research',4:'Material research',5:'Copying',8:'Invention',9:'Reaction',11:'Reaction'};
const panel='min-w-0 rounded-xl border bg-card';
const subtle='text-xs text-muted-foreground';
const groups=[
  {label:'Manufacturing',color:'bg-sky-500'},
  {label:'Research',color:'bg-violet-400'},
  {label:'Other',color:'bg-amber-400'},
];
const bucket=(id:string)=>Number(id)===1?0:[3,4].includes(Number(id))?1:2;
const dateLabel=(v:string)=>new Date(v+'T00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});

function Deliveries({days,today}:{days:Day[];today:string}){
  const [span,setSpan]=useState(30);
  const [focus,setFocus]=useState('');
  const end=Date.parse(today+'T00:00Z');
  const bars=Array.from({length:span},(_,i)=>{
    const date=new Date(end-(span-i-1)*86400000).toISOString().slice(0,10);
    const rows=days.filter(d=>d.day_key===date);
    const values=[0,0,0];
    for(const r of rows) values[bucket(r.activity_id)]+=Number(r.jobs);
    return {date,rows,values,total:values.reduce((a,b)=>a+b,0)};
  });
  const max=Math.max(1,...bars.map(b=>b.total));
  const sum=bars.reduce((n,b)=>n+b.total,0);
  const selected=bars.find(b=>b.date===focus);
  return <section className={panel+' p-5'}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h3 className="font-semibold">Daily deliveries</h3>
        <p className={subtle}>{dateLabel(bars[0].date)} – {dateLabel(today)} · {number(sum)} jobs</p></div>
      <div className="flex gap-1 rounded-md bg-muted p-1">
        {[7,30].map(n=><button key={n} aria-pressed={span===n} className={'rounded px-2 py-1 text-xs '+(span===n?'bg-background shadow-sm':'text-muted-foreground')}
          onClick={()=>{setSpan(n);setFocus('')}}>{n} days</button>)}
      </div>
    </div>
    {sum>0 ? <div className="relative mt-5 mb-3 h-36">
      <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">{[0,1,2,3].map(i=><span key={i} className="border-t border-dashed border-border/80"/>)}</div>
      <div className="relative flex h-full gap-px sm:gap-1">
        {bars.map(b=><button key={b.date} aria-label={dateLabel(b.date)+', '+b.total+' deliveries'} aria-pressed={focus===b.date}
          className={'group flex h-full min-w-0 flex-1 flex-col-reverse items-center rounded-sm hover:bg-muted '+(focus===b.date?'bg-muted':'')}
          onClick={()=>setFocus(b.date)} onMouseEnter={()=>setFocus(b.date)} onFocus={()=>setFocus(b.date)}>
          {!b.total && <span className="h-[2px] w-1/2 bg-muted-foreground/40"/>}
          {b.values.map((count,i)=>count>0?<span key={i} style={{height:(count/max*93)+'%'}} className={'w-4/5 max-w-10 rounded-sm '+groups[i].color}/>:null)}
        </button>)}
      </div>
    </div> : <p className="my-6 rounded-lg bg-muted/40 p-6 text-center text-sm text-muted-foreground">No deliveries in the last {span} days.</p>}
    <div className={'flex flex-wrap justify-between gap-1 '+subtle}>{bars.filter((_,i)=>i===0||i===span-1||i===Math.floor(span/2)).map(b=><span key={b.date}>{dateLabel(b.date)}</span>)}</div>
    <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t pt-3 text-xs">
      {groups.map((g,i)=><span key={g.label} className="flex items-center gap-1.5"><span className={'size-2 rounded-sm '+g.color}/>{g.label}
        <b>{bars.reduce((n,b)=>n+b.values[i],0)}</b></span>)}
    </div>
    <p aria-live="polite" className={'mt-2 min-h-4 '+subtle}>{selected?dateLabel(selected.date)+' · '+(selected.rows.map(r=>(activity[r.activity_id]||'Industry')+' '+r.jobs).join(' · ')||'No deliveries'):sum?'Select a day for the activity breakdown.':' '}</p>
  </section>;
}

function QueueRow({job,now}:{job:Job;now:number}){
  const [failed,setFailed]=useState(false);
  const start=utc(job.start_date), end=utc(job.end_date);
  const progress=Math.max(0,Math.min(100,(now-start)/Math.max(1,end-start)*100));
  const mins=Math.ceil((end-now)/60000);
  const paused=job.status==='paused';
  const label=paused?'Paused':job.status==='ready'?'Ready to deliver':mins<=0?'Check delivery':
    mins>=1440?Math.floor(mins/1440)+'d '+Math.floor(mins%1440/60)+'h':Math.floor(mins/60)+'h '+mins%60+'m';
  return <li className="flex items-center gap-3 py-3">
    <span className="grid size-10 shrink-0 place-content-center rounded-md bg-muted text-muted-foreground">{!failed && job.type_id?<img className="size-10 rounded-md" alt="" referrerPolicy="no-referrer" loading="lazy"
      src={`/api/type-icon.php?type=${job.type_id}&variant=icon`} onError={()=>setFailed(true)}/>:<Factory size={22}/>}</span>
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
        <span className="truncate font-medium">{job.item||'Type '+job.type_id} · {number(job.runs)} {Number(job.runs)===1?'run':'runs'}</span>
        <span className={'text-xs tabular-nums '+(mins<=0||paused?'text-amber-500':'text-muted-foreground')} title={job.end_date+' UTC'}>{label}</span>
      </div>
      <p className={'truncate '+subtle}>{[activity[job.activity_id],job.character_name,job.facility].filter(Boolean).join(' · ')}</p>
      {!paused && <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-sky-500" style={{width:progress+'%'}}/></div>}
    </div>
  </li>;
}

export function Dashboard({onNavigate}:{onNavigate:(page:string)=>void}){
  const {user,registrationStatus,reloadRegistrations}=useAuth();
  const {managedCorporationId:corp,reportCache,setReportMonth,setReportRange}=useLMeveData();
  const [result,setResult]=useState<{corp:number;data:Snapshot}>();
  const [error,setError]=useState(false);
  const [busy,setBusy]=useState(false);
  const [reload,setReload]=useState(0);
  const lastReload=useRef(0);
  const [now,setNow]=useState(Date.now);
  const today=new Date(now).toISOString().slice(0,10);
  useEffect(()=>{
    const timer=setInterval(()=>setNow(Date.now()),30000);
    return ()=>clearInterval(timer);
  },[]);
  useEffect(()=>{
    if(!corp) return;
    let live=true;
    setBusy(true);setError(false);
    const force=lastReload.current!==reload;
    lastReload.current=reload;
    reportCache.read('dashboard:split',async()=>{
      const response=await fetch('/api/lmeve/dashboard.php',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({corporationId:corp}),signal:AbortSignal.timeout(15000)});
      const data=await response.json();
      if(!response.ok||!data.ok||!data.today) throw Error();
      return data as Snapshot;
    },force,data=>{if(live && data.today===today){setResult({corp,data});setBusy(false)}}).then(data=>{if(live)setResult({corp,data})}).catch(()=>{if(live)setError(true)}).finally(()=>{if(live)setBusy(false)});
    return ()=>{live=false};
  },[corp,reportCache,reload,today]);
  const data=result?.corp===corp?result?.data:reportCache.peek<Snapshot>('dashboard:split');
  const go=(page:string)=>{
    if(['manufacturing','payouts'].includes(page)){setReportMonth(today.slice(0,7));setReportRange('')}
    onNavigate(page);
  };
  const can=(tab:string)=>canAccessTab(user,tab);
  if(!corp) return <div className={panel+' mx-auto mt-6 max-w-xl space-y-4 p-6'}>
    <h2 className="text-xl font-semibold">{user?.characterName||'Welcome to LMeve'}</h2>
    {registrationStatus==='error'?<><p>Could not check corporation registration.</p><Button onClick={()=>void reloadRegistrations()}>Retry</Button></>:
      registrationStatus==='loading'?<p role="status">Checking corporation registration…</p>:
      user?.authMethod==='manual'?<><p>Link an EVE pilot to see your industry work.</p>{can('settings')&&<Button onClick={()=>go('settings')}>Open settings</Button>}</>:
      <><p>Your corporation is not registered here. Its CEO can register it through ESI.</p><Button onClick={()=>go('corporations')}>Open ESI</Button></>}
  </div>;
  const month=(data?.today||today).slice(0,7);
  const delivered=data?.days?.filter(d=>d.day_key.startsWith(month));
  const queue=data?.queue;
  const tasks=data?.tasks??[];
  const assigned=tasks.filter(t=>t.status!=='unassigned');
  const open=tasks.filter(t=>t.status==='unassigned');
  const matches=new Map<string,Job[]>();
  for(const job of queue??[]){
    if(job.assignment_id!=null){
      const id=String(job.assignment_id);
      matches.set(id,[...(matches.get(id)??[]),job]);
    }
  }
  const sum=(key:'jobs'|'runs'|'seconds')=>{
    if(!delivered || delivered.some(d=>d.assigned_jobs==null))return ['—','—'];
    const linked=delivered.reduce((n,d)=>n+Number(d[`assigned_${key}`]),0);
    const total=delivered.reduce((n,d)=>n+Number(d[key]),0);
    return [linked,total-linked].map(n=>number(key==='seconds'?Math.round(n/360)/10:n));
  };
  const linked=queue?.filter(j=>j.assignment_id!=null).length??0;
  const stats=[
    ['Open jobs',...(queue && queue.every(j=>j.item)?[number(linked),number(queue.length-linked)]:['—','—'])],
    ['Delivered',...sum('jobs')],['Job hours',...sum('seconds')],['Runs',...sum('runs')]
  ];
  const links=[
    {tab:'manufacturing',label:'Manufacturing',icon:Factory},
    {tab:'payouts',label:'Payouts',icon:Clock},
    {tab:'income',label:'Income',icon:ArrowRight},
    {tab:'wallet',label:'Wallet',icon:Wallet},
    {tab:'assets',label:'Assets',icon:Package},
    {tab:'members',label:'Members',icon:Users}
  ].filter(({tab})=>can(tab));
  return <div className="space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>        <p className="text-sm text-muted-foreground">{data?.manager?'Corporation industry':'My industry'} · {new Date(month+'-01T00:00Z').toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'})} · UTC</p></div>
      <Button size="sm" variant="outline" disabled={busy} onClick={()=>setReload(n=>n+1)}><ArrowClockwise className={busy?'animate-spin':''}/>Refresh</Button>
    </header>
    {error && <p role="alert" className="text-sm text-destructive">Could not refresh the dashboard. {data?'Showing the previous snapshot.':'Try refreshing again.'}</p>}
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <details open className={panel+' p-4'}>
        <summary className="cursor-pointer font-semibold">Assigned work <strong className="ml-2 text-2xl tabular-nums text-emerald-500">{data?.tasks?assigned.length:'—'}</strong></summary>
        {can('payouts') && <p className="border-b py-2 text-sm text-muted-foreground">My pay this month · {data?.earnings?.cents==null?'—':isk(data.earnings.cents/100)}</p>}
        <ul className="max-h-96 divide-y overflow-y-auto">{[...assigned,...open].map(t=><li key={t.id} className="py-3 text-sm">
          <div className="flex justify-between gap-2"><strong>{t.item_name}</strong><span>×{number(t.quantity)}</span></div>
          <p className={subtle}>{t.status==='unassigned'?'Open to claim':(String(user?.characterId)===String(t.assignee_character_id)?'You':t.character_name||'Pilot '+t.assignee_character_id)+' · '+t.status.replace('_',' ')}</p>
          {matches.has(String(t.id))&&<ul aria-label="Likely matching jobs">{matches.get(String(t.id))!.map(job=><QueueRow key={job.job_id} job={job} now={now}/>)}</ul>}
        </li>)}</ul>
        {data?.tasks&&!tasks.length&&<p className="py-4 text-sm text-muted-foreground">No open assignments</p>}
        {!!matches.size&&<p className={subtle}>Likely matches by pilot, product and start time. Confirm completion in Manufacturing.</p>}
      </details>
      <nav aria-label="Quick navigation" className={panel+' space-y-3 p-4'}>
        <h3 className="font-semibold">Quick navigation</h3>
        <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">
          {links.map(({tab,label,icon:Icon})=><Button variant="outline" key={tab} className="h-11 min-w-0 gap-2 px-2 text-xs sm:text-sm" onClick={()=>go(tab)}>
            <Icon size={18}/>{label}
          </Button>)}
        </div>
      </nav>
    </div>
    {data && <>
      {!!data.errors.length && <p role="alert" className="text-sm text-amber-500">Unavailable — {data.errors.join(', ')}. Refresh to retry.</p>}
      <section className={panel+' grid grid-cols-2 overflow-hidden bg-gradient-to-r from-sky-500/10 to-transparent lg:grid-cols-4'}>
        {stats.map(([label,a,b])=><button key={label} disabled={!can('manufacturing')} onClick={()=>go('manufacturing')}
          className="min-w-0 border-b border-r p-4 text-left enabled:hover:bg-muted/50 lg:border-b-0 lg:p-5 last:border-r-0">
          <span className="text-sm font-medium">{label}</span>
          <span className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
            <span className="text-emerald-700 dark:text-emerald-400"><strong className="block text-xl tabular-nums sm:text-2xl">{a}</strong><span className="text-xs">Assigned</span></span>
            <span className="text-yellow-700 dark:text-yellow-400"><strong className="block text-xl tabular-nums sm:text-2xl">{b}</strong><span className="text-xs">{data.manager?'Other corp':'Other'}</span></span>
          </span>
        </button>)}
      </section>
      <p className="text-xs text-muted-foreground">Open jobs are current. Deliveries, hours and runs cover this month. Assignment matches are estimated from pilot, product and job start time.</p>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-5">
          {data.days && <Deliveries days={data.days} today={data.today}/>}
        </div>
        <div className="min-w-0 space-y-5">
          {((data.earnings && can('payouts')) || (data.members && can('members')) || (data.assets && can('assets')) || (data.wallet && can('wallet'))) && <section className={panel+' p-5'}><h3 className="font-semibold">Overview</h3>
            <div className="mt-2 divide-y">
              {[
                {tab:'payouts',icon:Clock,label:'My pay this month',value:data.earnings?.cents==null?'Rate unavailable':isk(data.earnings.cents/100),show:!!data.earnings},
                {tab:'members',icon:Users,label:'Members',value:data.members?number(data.members.total)+(data.members.online!=null?' · '+data.members.online+' online at sync':''):'',show:!!data.members},
                {tab:'assets',icon:Package,label:'Asset stacks',value:data.assets?number(data.assets.total)+(data.assets.estimated?' · '+short(Number(data.assets.estimated))+' ISK':''):'',show:!!data.assets},
                {tab:'wallet',icon:Wallet,label:'Wallet · '+data.wallet?.divisions+' divisions',value:data.wallet?.balance!=null?short(Number(data.wallet.balance))+' ISK':'No balances',show:!!data.wallet},
              ].filter(r=>r.show && can(r.tab)).map(({tab,icon:Icon,label,value})=><button key={tab} onClick={()=>go(tab)} className="flex w-full flex-wrap items-center gap-2 py-3 text-left text-sm hover:text-sky-500">
                <Icon size={17}/>{label}<strong className="ml-auto font-medium tabular-nums">{value}</strong></button>)}
            </div>
          </section>}
          {user?.authMethod==='esi'&&!user.scopes?.includes('esi-skills.read_skills.v1')&&<div className={panel+' p-5'}>
            <h3 className="text-sm font-semibold">Get matched to production jobs</h3>
            <p className={'my-2 '+subtle}>Select Manufacturing skills in ESI to share which jobs you can build.</p>
            <Button variant="outline" size="sm" onClick={()=>go('corporations')}>Open ESI <ArrowRight/></Button>
          </div>}
        </div>
      </div>
    </>}
  </div>;
}
