import { TypeIcon } from '@/components/ContainerContents';
import { useEffect, useMemo, useState } from 'react';
import {
  Atom, Buildings, CaretDown, CheckCircle, Clock, Copy, Cube, Factory, Flask,
  MagnifyingGlass, MinusCircle, PauseCircle, Planet, Stack, UserCircle,
} from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { JOB_ACTIVITY_NAMES } from '@/lib/corp-data';
import { groupJobs, jobProgress, type FacilityJobs } from '@/lib/industry-jobs';
import type { ManufacturingJob } from '@/lib/types';
import './industry-jobs.css';

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit',
});
const activities: Record<number, typeof Factory> = {
  1: Factory, 3: Clock, 4: Flask, 5: Copy, 8: Flask, 9: Atom, 11: Atom,
};

function JobCard({ job, now }: { job: ManufacturingJob; now: number }) {
  const [imageFailed, setImageFailed] = useState(false);
  const activity = job.activityId ?? 0;
  const Icon = activities[activity] ?? Cube;
  const typeId = job.productTypeId || job.blueprintTypeId;
  const blueprint = typeId === job.blueprintTypeId;
  const name = job.productTypeName || job.blueprintName;
  const progress = jobProgress(job, now);
  const timestamp = job.completedDate || job.endDate;
  const Status = job.status === 'active' ? Clock : job.status === 'paused' ? PauseCircle :
    ['reverted', 'cancelled'].includes(job.status) ? MinusCircle : CheckCircle;
  const dateLabel = job.completedDate ? 'Completed' : 'End';
  return (
    <li className="industry-job" data-activity={activity}>
      <div className="flex items-center gap-3">
        <div className="job-art">
          {typeId && !imageFailed ?
            <img loading="lazy" alt="" width="52" height="52" referrerPolicy="no-referrer"
              src={`/api/type-icon.php?type=${typeId}&variant=${blueprint ? 'bp' : 'icon'}`}
              onError={() => setImageFailed(true)} /> :
            <Icon size={31} weight="duotone" />}
        </div>
        <div className="min-w-0">
          <div className="job-activity"><Icon size={14} weight="bold" />{JOB_ACTIVITY_NAMES[activity] || 'Industry'}</div>
          <h5 className="mt-1 text-base font-semibold leading-tight break-words">{name}</h5>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="flex min-w-0 items-center gap-1.5">
          <UserCircle size={17} className="shrink-0 text-muted-foreground" />
          <span className="truncate">{job.installerName || (job.installerId ? `Pilot ${job.installerId}` : 'Unknown pilot')}</span>
        </span>
        <span className="shrink-0 tabular-nums">{number.format(job.runs)} {job.runs === 1 ? 'run' : 'runs'}</span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs text-muted-foreground">
        <span title="EVE industry job ID">#{job.id}</span>
        <span className="tabular-nums">{job.costKnown === false ? 'Cost unavailable' : number.format(job.cost) + ' ISK'}</span>
      </div>
      {progress && <div>
        <div className="mb-1 flex justify-between text-xs"><span>{progress.remaining}</span><span>{progress.percent}%</span></div>
        <progress aria-label={`Estimated progress for ${name}`} value={progress.percent} max={100} />
      </div>}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs">
        <span className="job-status" data-status={job.status}><Status size={15} weight="bold" />{job.status}</span>
        {timestamp && <time className="text-muted-foreground tabular-nums" dateTime={timestamp}
          title={`${dateLabel} · ${timestamp}`}>{date.format(new Date(timestamp))} UTC</time>}
      </div>
    </li>
  );
}

function JobRows({jobs,now}:{jobs:ManufacturingJob[];now:number}) {
  return <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-sm tabular-nums">
    <thead className="bg-muted/40 text-xs text-muted-foreground"><tr>
      <th scope="col" className="w-16"><span className="sr-only">Item icon</span></th>
      {['Product / activity','Pilot','Runs','Completion','End · UTC','Cost · ISK'].map(label=><th key={label} className="px-4 py-2">{label}</th>)}
    </tr></thead>
    <tbody className="divide-y">{jobs.map(job=>{
      const progress=jobProgress(job,now);
      const activity=job.activityId??0;
      const Activity=activities[activity]??Cube;
      const done=job.status==='delivered';
      const ready=job.status==='ready';
      const stamp=job.completedDate||job.endDate;
      const pct=done||ready?100:progress?.percent??0;
      return <tr key={job.id} className="hover:bg-muted/30">
        <td className="sticky left-0 bg-card py-2 pl-3 pr-2">
          <div className="job-row-art" title={job.productTypeName||job.blueprintName}>
            <TypeIcon eager id={job.productTypeId || job.blueprintTypeId} blueprint={!job.productTypeId || job.productTypeId===job.blueprintTypeId}/>
          </div>
        </td>
        <td className="py-2 pl-1 pr-4">
          <p className="font-medium">{job.productTypeName||job.blueprintName}</p>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Activity size={15} weight="bold" className="text-accent" aria-hidden/>
            {JOB_ACTIVITY_NAMES[activity]||'Industry'} · #{job.id}
          </p>
        </td>
        <td className="px-4">{job.installerName||'Pilot '+job.installerId}</td>
        <td className="px-4">{number.format(job.runs)}</td>
        <td className="min-w-48 px-4"><div className="mb-1 flex justify-between gap-2 text-xs capitalize">
          <span>{job.status}</span><span>{progress?.remaining || (pct===100?'100%':'')}</span></div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className={done?'h-full bg-emerald-400':ready?'h-full bg-amber-400':'h-full bg-sky-400'} style={{width:pct+'%'}}/></div></td>
        <td className="px-4 text-xs">{stamp?date.format(new Date(stamp)):'—'}</td>
        <td className="px-4 text-right">{job.costKnown===false?'—':number.format(job.cost)}</td>
      </tr>
    })}</tbody>
  </table></div>
}

function Facility({ facility, open, toggle, now, cards }: {
  cards: boolean;
  facility: FacilityJobs; open: boolean; toggle: () => void; now: number;
}) {
  const count=cards?3:12;
  const [limit, setLimit] = useState(count);
  const { name, id, jobs } = facility;
  const pilots = new Set(jobs.map(j => j.installerId).filter(Boolean)).size;
  const running = jobs.filter(j => j.status === 'active').length;
  const ready = jobs.filter(j => j.status === 'ready').length;
  const remaining = jobs.length - limit;
  const Type = id >= 100000000 ? Buildings : Planet;
  return (
    <section className="industry-facility">
      <h4>
        <button className="facility-heading" aria-expanded={open} aria-controls={`jobs-${id}`} onClick={toggle}>
          <Type size={28} weight="duotone" className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold leading-snug break-words">{name}</span>
            <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>{jobs.length} {jobs.length === 1 ? 'job' : 'jobs'}</span>
              {pilots > 0 && <span>{pilots} {pilots === 1 ? 'pilot' : 'pilots'}</span>}
              {running > 0 && <span>{running} active</span>}
              {ready > 0 && <span>{ready} ready</span>}
            </span>
          </span>
          <CaretDown size={18} className={`shrink-0 transition-transform ${open ? '' : '-rotate-90'}`} />
        </button>
      </h4>
      <div id={`jobs-${id}`} hidden={!open}>
        {open && <>
          {cards ? <ul className="industry-grid">{jobs.slice(0, limit).map(job =>
            <JobCard key={job.id} job={job} now={now} />)}</ul> : <JobRows jobs={jobs.slice(0,limit)} now={now} />}
          {jobs.length > count && <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3 text-xs text-muted-foreground">
            <span>Showing {Math.min(limit, jobs.length)} of {jobs.length}</span>
            <div className="flex flex-wrap items-center gap-4">
              {limit > count && <button className="py-1 hover:text-foreground" onClick={() => setLimit(count)}>Show fewer</button>}
              {remaining > 6 && <button className="py-1 hover:text-foreground" onClick={() => setLimit(jobs.length)}>Show all</button>}
              {remaining > 0 && <button className="flex items-center gap-1 py-1 font-medium text-foreground hover:underline"
                onClick={() => setLimit(n => n + 6)}>Show {Math.min(remaining, 6)} more <CaretDown /></button>}
            </div>
          </div>}
        </>}
      </div>
    </section>
  );
}

type PilotGroups=Map<number,{name:string;count:number;items:Map<string,{job:ManufacturingJob;count:number;runs:number}>}>;
function PilotHistory({jobs}:{jobs:ManufacturingJob[]}) {
  const months=new Map<string,PilotGroups>();
  for(const job of jobs){
    if(!['delivered','completed'].includes(job.status))continue;
    const month=(job.completedDate||job.endDate||'').slice(0,7)||'Undated';
    const pilots=months.get(month)??new Map() as PilotGroups;
    months.set(month,pilots);
    const pilot=pilots.get(job.installerId)??{name:job.installerName||'Pilot '+job.installerId,count:0,items:new Map()};
    pilots.set(job.installerId,pilot);
    pilot.count++;
    const key=[job.activityId,job.productTypeId||job.blueprintTypeId||job.blueprintName].join('-');
    const item=pilot.items.get(key)??{job,count:0,runs:0};
    item.count++;item.runs+=Number(job.runs);
    pilot.items.set(key,item);
  }
  if(!months.size)return <p className="text-sm text-muted-foreground">No deliveries in this selection.</p>;
  return <>{[...months.keys()].sort().reverse().map(month=><section key={month} className="space-y-2">
    <h4 className="font-semibold">{month} · Deliveries by pilot</h4>
    {[...months.get(month)!].sort((a,b)=>b[1].count-a[1].count).map(([id,pilot])=>
      <details key={id} open className="rounded-lg border bg-card p-3">
        <summary className="cursor-pointer font-medium">{pilot.name} <span className="ml-2 text-sm text-muted-foreground">{pilot.count} jobs</span></summary>
        <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          {[...pilot.items].map(([key,{job,count,runs}])=><div className="flex min-w-0 items-center gap-3 rounded-md bg-muted/40 p-3" key={key}>
            <TypeIcon id={job.productTypeId||job.blueprintTypeId||0}/>
            <div className="min-w-0 text-sm"><div className="break-words font-medium">{job.productTypeName||job.blueprintName||'Unknown item'}</div>
            <div className="text-xs text-muted-foreground">{JOB_ACTIVITY_NAMES[job.activityId??0]||'Industry'} · {count} jobs · {number.format(runs)} runs</div></div>
          </div>)}
        </div>
      </details>)}
  </section>)}</>;
}

export function IndustryJobs({ jobs, loading, failed }: { jobs: ManufacturingJob[]; loading: boolean; failed: boolean }) {
  const [view,setView]=useState('Rows');
  const cards=view==='Cards';
  const [query, setQuery] = useState('');
  const [activity, setActivity] = useState('');
  const [status, setStatus] = useState('');
  const [closed, setClosed] = useState<Set<number>>(() => new Set());
  const [now, setNow] = useState(Date.now);
  const groups = useMemo(() => groupJobs(jobs, query, activity, status), [jobs, query, activity, status]);
  const total = groups.reduce((sum, group) => sum + group.jobs.length, 0);
  const expanded = groups.some(g => !closed.has(g.id));
  useEffect(() => {
    if (!jobs.some(j => j.status === 'active')) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, [jobs]);

  function toggle(ids: number[], collapse: boolean) {
    setClosed(previous => {
      const next = new Set(previous);
      for (const id of ids) {
        if (collapse) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  return (
    <section className="industry-board space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <Stack weight="duotone" size={22} /> Industry jobs
          <span className="text-sm font-normal text-muted-foreground">{total === jobs.length ? total : `${total} of ${jobs.length}`}</span>
        </h3>
        <div className="flex items-center gap-1">
          {['Rows','Cards','By pilot'].map(label=><Button key={label} size="sm" aria-pressed={view===label}
            variant={view===label?'secondary':'ghost'} onClick={()=>setView(label)}>{label}</Button>)}
        {view!=='By pilot' && groups.length > 0 && <Button variant="ghost" size="sm" onClick={() => toggle(groups.map(g => g.id), expanded)}>
          {expanded ? 'Collapse all' : 'Expand all'}
        </Button>}</div>
      </div>
      {jobs.length > 0 && <div className="industry-tools">
        <div className="relative min-w-0">
          <MagnifyingGlass size={17} className="pointer-events-none absolute left-3 top-2.5 text-muted-foreground" />
          <Input type="search" className="pl-9" placeholder="Search item, pilot, facility or job ID" aria-label="Search industry jobs"
            value={query} onChange={e => setQuery(e.target.value)} />
        </div>
        <select aria-label="Activity" value={activity} onChange={e => setActivity(e.target.value)}>
          <option value="">All activities</option>
          {Array.from(new Set(jobs.map(j => j.activityId ?? 0))).sort((a,b) => a-b).map(id =>
            <option key={id} value={id}>{JOB_ACTIVITY_NAMES[id] || 'Industry'}</option>)}
        </select>
        <select aria-label="Status" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {Array.from(new Set(jobs.map(j => j.status))).sort().map(s =>
            <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
        </select>
      </div>}
      {loading && jobs.length === 0 && <p role="status">Loading saved jobs…</p>}
      {failed && !loading && <p role="alert" className="text-destructive">
        Could not refresh industry jobs. {jobs.length > 0 && 'Showing the last loaded jobs.'} Try Refresh jobs again.
      </p>}
      {!loading && !failed && jobs.length === 0 && <p className="text-muted-foreground">No imported EVE jobs are available to this pilot.</p>}
      {jobs.length > 0 && groups.length === 0 && <div className="flex flex-wrap items-center gap-3 text-sm">
        No matching jobs.
        <Button variant="outline" size="sm" onClick={() => { setQuery(''); setActivity(''); setStatus(''); }}>Clear filters</Button>
      </div>}
      {view==='By pilot'?<PilotHistory jobs={groups.flatMap(g=>g.jobs)}/>:groups.map(g => <Facility cards={cards} key={g.id+'-'+cards} facility={g} open={!closed.has(g.id)}
        toggle={() => toggle([g.id], !closed.has(g.id))} now={now} />)}
    </section>
  );
}
