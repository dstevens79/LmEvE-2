import { TypeIcon } from '@/components/ContainerContents';
import type { TabComponentProps } from '@/lib/types';
import { useAssignees } from '../manufacturing/useAssignees';
import { MonthPicker } from '../MonthlyReport';
import { IndustryJobs } from '@/components/manufacturing/IndustryJobs';
import { ArrowsClockwise, ClipboardText } from '@phosphor-icons/react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/lib/auth-provider';
import { useLMeveData } from '@/lib/LMeveDataContext';
import { toast } from 'sonner';

import { requestWork, type WorkResponse } from '@/lib/production-work';
export function Manufacturing({ assignmentItem, onOpenEsi }: TabComponentProps) {
  const { user, getRegisteredCorporations } = useAuth();
  const { reportCache, reportMonth, reportRange, manufacturingJobs, manufacturingError, loading, refreshManufacturing } = useLMeveData();
  const now=new Date();
  const from=new Date(now);
  if (reportRange==='1d'||reportRange==='1w') from.setUTCDate(now.getUTCDate()-(reportRange==='1d'?1:7));
  else if (reportRange) {
    from.setUTCDate(1);
    from.setUTCMonth(from.getUTCMonth()-(reportRange==='1y'?12:parseInt(reportRange)));
    from.setUTCDate(Math.min(now.getUTCDate(),new Date(Date.UTC(from.getUTCFullYear(),from.getUTCMonth()+1,0)).getUTCDate()));
  }
  const [history, setHistory] = useState(false);
  const [allMonths, setAllMonths] = useState(false);
  const managedCorp = getRegisteredCorporations().find(corp => corp.isActive && corp.corporationId === user?.corporationId);
  const [work, setWork] = useState<WorkResponse | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [reload, setReload] = useState(0);
  const lastReload=useRef(0);
  const [name, setName] = useState(assignmentItem || '');
  const [assignee, setAssignee] = useState('');
  const rows = work?.rows.filter(row => ['completed', 'cancelled'].includes(row.status) === history) || [];
  const [quantity, setQuantity] = useState('1');
  const custom=work?.customRoles??{};
  const titles=Object.keys(custom).filter(key=>key.startsWith('title:')).sort((a,b)=>custom[a].localeCompare(custom[b]));
  const {filters,change,candidates,status,unknown,requirements} = useAssignees(work?.roster ?? [],
    [name,...rows.filter(t=>t.status==='assigned'||t.status==='unassigned').map(t=>t.item_name)],
    'industry-filters:'+user?.id+':'+managedCorp?.corporationId,titles);
  const choices = candidates(name);
  const selected = choices.some(p=>String(p.character_id)===assignee) ? assignee : '';
  const restricted = filters.byRole || filters.skilled;
  const products = work?.products?.length ? work.products : [...new Set(manufacturingJobs.filter(j=>j.activityId===1).map(j=>j.productTypeName))].filter(Boolean).sort();
  const currentType=work?.productIds?.[products.findIndex(p=>p?.toLowerCase()===name.trim().toLowerCase())];
  const suggestions = products.filter(p=>p?.toLowerCase().includes(name.trim().toLowerCase())).slice(0,80);

  useEffect(() => {
    if (!managedCorp?.corporationId) return;
    const controller = new AbortController();
    setError('');
    const force=lastReload.current!==reload;
    lastReload.current=reload;
    const show=(value:WorkResponse)=>{if(!controller.signal.aborted)setWork(value)};
    void reportCache.read('assignments',()=>requestWork({action:'list'}),force,show).then(show).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load manufacturing work');
    });
    void refreshManufacturing();
    return () => controller.abort();
  }, [managedCorp?.corporationId, reload,reportCache]);

  // Estimate progress from saved EVE jobs. A job is allocated to the oldest
  // matching assignment once and never changes a pilot's manual task status.
  const progress=new Map<string,{started:number;delivered:number}>();
  for(const job of [...manufacturingJobs].sort((a,b)=>a.startDate.localeCompare(b.startDate))){
    if (job.activityId!==1 || !['active','ready','delivered','paused'].includes(job.status)) continue;
    let units=job.runs*(job.productQuantity||1);
    for(const task of [...(work?.rows??[])].reverse()){
      if (!units || task.status==='cancelled' || Number(task.assignee_character_id)!==Number(job.installerId) ||
        task.item_name.trim().toLowerCase()!==job.productTypeName?.toLowerCase() ||
        Date.parse(job.startDate)<Date.parse(task.created_at.replace(' ','T')+'Z')) continue;
      const p=progress.get(task.id)??{started:0,delivered:0};
      const used=Math.min(units,Number(task.quantity)-p.started);
      p.started+=used;
      if(job.status==='delivered') p.delivered+=used;
      progress.set(task.id,p);
      units-=used;
    }
  }

  async function update(body: object) {
    setPending(true);
    try {
      const updated = await requestWork(body);
      setWork(updated);
      reportCache.edited('assignments');
      setError('');
      return true;
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : 'Unable to update manufacturing work');
      return false;
    } finally {
      setPending(false);
    }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if ((restricted || assignee) && !selected) return;
    if (await update({ action: 'create', itemName: name, quantity: Number(quantity), characterId: selected || null })) {
      toast.success(assignee ? 'Job assigned' : 'Job posted for the corporation');
      setAssignee('');
      setHistory(false);
      setName('');
      setQuantity('1');
    }
  }

  if (!managedCorp) return <p className="text-muted-foreground">Your pilot is not in a corporation registered with LMeve.</p>;

  return (
    <div className="space-y-5">
      {user?.scopes?.includes('esi-skills.read_skills.v1') && <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <Button size="sm" variant="outline" disabled={pending} onClick={async()=>{
          if (await update({action:'syncSkills'})) toast.success('Manufacturing skills synced');
        }}>Sync my skills</Button>
        {work?.synced ? 'Last synced '+work.synced+' UTC' : 'Share your manufacturing eligibility with corporation managers.'}
      </div>}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base"><ClipboardText size={20} /> Production assignments</CardTitle>
          <div className="flex gap-1">
            <Button size="sm" variant={history ? 'ghost' : 'secondary'} onClick={() => setHistory(false)} aria-pressed={!history}>Open jobs</Button>
            <Button size="sm" variant={history ? 'secondary' : 'ghost'} onClick={() => setHistory(true)} aria-pressed={history}>History</Button>
            <Button size="sm" variant="ghost" aria-label="Reload assignments" disabled={pending}
              onClick={() => setReload(v => v+1)}><ArrowsClockwise /></Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && <div role="alert" className="flex items-center gap-3"><p className="text-destructive">{error}</p><Button variant="outline" onClick={() => setReload(value => value + 1)}>Retry</Button></div>}
          {!work && !error && <p role="status" className="text-muted-foreground">Loading work…</p>}
          {work && !work.canManage && <p className="text-sm text-muted-foreground">Claim open work or update your own assignments. Managers can post jobs.</p>}
          {work?.canManage && !history && (
            <form onSubmit={create} className="grid items-start gap-4 lg:grid-cols-2">
              <div className="flex flex-wrap items-end gap-3 rounded-md border p-3">
              <div className="min-w-48 flex-1 space-y-1">
                <Label htmlFor="manufacturing-item">Assign production jobs to pilots</Label>
                <datalist id="production-products">{suggestions.map(product=><option value={product} key={product}/>)}</datalist>
                <div className="flex items-center gap-2">{currentType && <TypeIcon id={currentType}/>}<Input id="manufacturing-item" list="production-products" placeholder="Product name" value={name} onChange={event => setName(event.target.value)} maxLength={255} required /></div>
              </div>
              <div className="w-28 space-y-1">
                <Label htmlFor="manufacturing-quantity">Quantity</Label>
                <Input id="manufacturing-quantity" type="number" min="1" max="1000000000" value={quantity}
                  onChange={event => setQuantity(event.target.value)} required />
              </div>
              </div><div className="min-w-0 space-y-3"><div className="flex w-full flex-wrap items-center gap-x-5 gap-y-2 rounded-md border bg-muted/20 px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-2"><input type="checkbox" disabled={!titles.length} checked={filters.byRole}
                    onChange={e=>{setAssignee(''); change({byRole:e.target.checked,role:filters.role||titles[0]||''})}}/>Filter by title</label>
                  <select aria-label="Corporation title" value={filters.role} disabled={!filters.byRole}
                    className="h-8 max-w-full rounded border bg-background px-2 disabled:opacity-50"
                    onChange={e=>{setAssignee(''); change({role:e.target.value})}}>
                    {!filters.role && <option value="" disabled>{titles.length?'Select title':'No titles synced'}</option>}
                    {titles.map(key=><option key={key} value={key}>{custom[key]}</option>)}
                  </select>
                  {work.titleAccess===false && <span className="text-xs text-muted-foreground">For custom EVE titles, renew Corporation ESI as CEO and sync Members.</span>}
                  {work.titleAccess && work.titlesSynced===false && <span className="text-xs text-muted-foreground">Sync Members to load corporation titles.</span>}
                </div>
                <label className="flex min-w-0 items-center gap-2"><input type="checkbox" checked={filters.skilled}
                  onChange={e=>{setAssignee(''); change({skilled:e.target.checked})}}/><span className="break-all">Can make {name.trim()||'selected item'}</span></label>
                {filters.skilled && <label className="flex items-center gap-2"><input type="checkbox" checked={filters.invent}
                  onChange={e=>{setAssignee('');change({invent:e.target.checked})}}/>Also require invention</label>}
                {filters.skilled && requirements(name) && <p className="w-full text-xs">{requirements(name)}</p>}
                <span role="status" className="text-xs text-muted-foreground">{status(name) || choices.length+' of '+work.roster.length+' pilots'}
                  {filters.skilled && unknown>0 && ' · '+unknown+' without a skill sync in the last 7 days'}
                  {filters.skilled && unknown>0 && <> · Pilots can sync <button type="button" className="text-primary underline" onClick={onOpenEsi}>here</button>.</>}</span>
              </div>
              <div className="flex flex-wrap items-end gap-3"><div className="min-w-44 flex-1 space-y-1">
                <Label htmlFor="manufacturing-assignee">Assign to</Label>
                <select id="manufacturing-assignee" className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                  disabled={!choices.length} value={selected} onChange={event => setAssignee(event.target.value)}>
                  <option value="">{restricted || assignee ? (choices.length?'Choose pilot':'No matching pilots') : 'Open to any member'}</option>
                  {choices.map(pilot => <option key={pilot.character_id} value={pilot.character_id}>{pilot.character_name}</option>)}
                </select>
              </div>
              <Button type="submit" disabled={pending || !name.trim() || (!!(restricted || assignee) && !selected)}>{restricted || selected || assignee ? 'Assign job' : 'Post job'}</Button>
            </div></div></form>
          )}
          {work && !rows.length && <p className="text-muted-foreground">{history ? 'No completed or cancelled assignments.' : 'No open assignments.'}</p>}
          {work && rows.length > 0 && (
            <ul className="divide-y rounded border">
              {rows.map(task => {
                const p=progress.get(task.id);
                const own = Number(task.assignee_character_id) === Number(user?.characterId);
                const assignable = task.status === 'unassigned' || task.status === 'assigned';
                const action = task.status === 'unassigned' ? 'claim' :
                  own && task.status === 'assigned' ? 'start' :
                  own && task.status === 'in_progress' ? 'complete' : null;
                return (
                  <li key={task.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                    <div className="flex items-center gap-3"><TypeIcon id={task.type_id}/><div>
                      <p className="font-medium">{task.item_name} · {Number(task.quantity).toLocaleString()}</p>
                      <p className="text-sm capitalize text-muted-foreground">
                        {task.status.replace('_', ' ')}{task.assignee_name ? ' · ' + task.assignee_name : ''}
                      </p>
                    </div></div>
                    <div className="space-y-1 text-sm">
                      <span className="text-emerald-500">{task.credited??0} units confirmed</span>
                      {work.canManage && task.deliveries?.map(d=><div key={d.jobId}>
                        <Button variant="outline" size="sm" disabled={pending} onClick={()=>{
                          if(confirm('Credit '+d.units+' units from job '+d.jobId+' to '+task.assignee_name+' for '+task.item_name+'? This confirmation is permanent.'))
                            void update({action:'credit',id:task.id,corporationId:managedCorp.corporationId,...d})
                        }}>Confirm {d.units} · #{d.jobId} · {d.delivered.slice(0,10)}</Button>
                      </div>)}
                    </div>
                    {p && <div className="min-w-44 text-xs" title="Estimated from matching EVE jobs started after assignment creation">
                      <div className="mb-1 flex justify-between gap-4"><span>~{p.started} started</span><span>~{p.delivered} delivered</span></div>
                      <div className="relative h-2 overflow-hidden rounded bg-muted">
                        <div className="absolute h-full bg-sky-400" style={{width:p.started*100/task.quantity+'%'}}/>
                        <div className="absolute h-full bg-emerald-400" style={{width:p.delivered*100/task.quantity+'%'}}/>
                      </div>
                    </div>}
                    <div className="flex flex-wrap items-center gap-2">
                      {work.canManage && assignable && work.roster.length > 0 && (
                        <select aria-label={'Assign ' + task.item_name} value="" title={status(task.item_name)} disabled={pending || !candidates(task.item_name).length}
                          className="rounded border bg-background px-2 py-1.5 text-sm"
                          onChange={event => void update({ action: 'assign', id: task.id, characterId: event.target.value })}>
                          <option value="">{candidates(task.item_name).length?'Assign pilot':'No matching pilots'}</option>
                          {candidates(task.item_name).map(pilot => (
                            <option key={pilot.character_id} value={pilot.character_id}>{pilot.character_name}</option>
                          ))}
                        </select>
                      )}
                      {action && <Button size="sm" disabled={pending} className="capitalize"
                        onClick={() => void update({ action, id: task.id })}>{action}</Button>}
                      {work.canManage && !task.credited && (assignable || task.status === 'in_progress') &&
                        <Button variant="outline" size="sm" disabled={pending}
                          onClick={() => void update({ action: 'cancel', id: task.id })}>Cancel</Button>}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
      <div className="flex flex-wrap items-center gap-3">
        {!allMonths && <MonthPicker />}
          <Button variant="outline" size="sm" disabled={loading.manufacturing} onClick={() => void refreshManufacturing(true)}>
            <ArrowsClockwise className={loading.manufacturing ? 'animate-spin' : ''} /> Refresh jobs
          </Button>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={allMonths}
          onChange={e=>setAllMonths(e.target.checked)} /> All months</label>
        {!allMonths && <span className="text-xs text-muted-foreground">{reportRange?'Rolling delivery window plus open jobs':'Delivery month in UTC, plus open jobs in the current month.'}</span>}
      </div>
      <IndustryJobs jobs={allMonths ? manufacturingJobs : manufacturingJobs.filter(job =>
        reportRange ? (['active','paused','ready'].includes(job.status) || (Date.parse(job.completedDate || job.endDate || job.startDate) >= from.getTime() && Date.parse(job.completedDate || job.endDate || job.startDate) <= now.getTime())) :
        ['active','paused','ready'].includes(job.status) ? reportMonth === new Date().toISOString().slice(0,7)
          : (job.completedDate || job.endDate || job.startDate || reportMonth).startsWith(reportMonth))} loading={loading.manufacturing} failed={manufacturingError} />
    </div>
  );
}
