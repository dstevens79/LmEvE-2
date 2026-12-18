import {useEffect,useState} from 'react'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {Tabs,TabsContent,TabsList,TabsTrigger} from '@/components/ui/tabs'
import {TypeIcon} from '../ContainerContents'
import {isk} from '../MonthlyReport'
import {toast} from 'sonner'
import {useAuth} from '@/lib/auth-provider'

type Settings={recipient:string;source:string;hub:string;percent_rate:number}
type Quote={recipient:string;total:number;value:number;missing:string[];items:{
  id:number;name:string;qty:number;price:number;rate:number;excluded:boolean;source:string;captured?:string;amount:number
}[]}
type Offer={quote:Quote;digest:string;request:string}
const stages={new:'New',waiting_on_pilot:'Waiting on pilot',awaiting_payment:'Awaiting payment',completed:'Completed'}
type Order={reference:string;pilot_name:string;quote:Quote;status:keyof typeof stages;created:string;changed:string}
type State={corp:number;admin:boolean;canSubmit:boolean;settings:Settings;orders:Order[];hubs:string[];more:boolean}
type Item={id:string;name:string;excluded:string;manual_price:string;percent_rate:string;price:string;captured:string;average_price:string;last_updated:string}
const panel='rounded-xl border bg-card p-4 space-y-3 min-w-0'
const select='h-9 rounded-md border bg-background px-2 text-sm'
const money=(cents:number)=>isk(cents/100)

async function api<T>(action:string,body:object={}):Promise<T>{
  const res=await fetch('/api/lmeve/buyback.php',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...body}),signal:AbortSignal.timeout(action==='refresh'?65000:20000)})
  const result=await res.json()
  if(!res.ok||!result.ok)throw Error(result.error||'Buyback unavailable')
  return result
}

function Lines({quote}:{quote:Quote}){
  return <div className="divide-y">{quote.items.map((item,i)=><div key={i} className="flex flex-wrap items-center gap-3 py-2 text-sm">
    <TypeIcon id={item.id}/><div className="flex-1 min-w-36"><strong>{item.name} × {item.qty.toLocaleString()}</strong>
      <p className="text-xs text-muted-foreground">{item.source} {item.captured&&'· '+item.captured+' UTC'} · {isk(item.price)} × {item.rate}%</p></div>
    <span className="tabular-nums">{item.excluded?'Excluded':item.price?money(item.amount):'Price missing'}</span>
  </div>)}</div>
}

function LegacyContracts({corp}:{corp:number}){
  const {user}=useAuth()
  let count=0
  try{const rows=JSON.parse(localStorage.getItem('corp:'+corp+':buyback-contracts')||'[]')
    if(Array.isArray(rows))count=rows.filter(r=>r.characterName===user?.characterName).length
  }catch{ /* No accessible legacy data. */ }
  if(!count)return null
  return <p className="text-sm text-amber-500">{count} older contracts for this name remain in this browser. Reconcile them manually before resubmitting. Their old price mappings may be wrong.</p>
}

export function Buyback(){
  const [state,setState]=useState<State>()
  const [tab,setTab]=useState('calculator')
  const [text,setText]=useState('')
  const [offer,setOffer]=useState<Offer>()
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [offset,setOffset]=useState(0)
  const [query,setQuery]=useState('')
  const [items,setItems]=useState<Item[]>([])
  const corp=state?.corp
  const cfg=state?.settings
  async function run(work:()=>Promise<void>){
    if(busy)return
    setBusy(true);setError('')
    try{await work()}catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  async function reload(skip=0){
    const data=await api<State>('list',{offset:skip})
    setState(data);setOffset(skip)
  }
  useEffect(()=>{void run(()=>reload())},[])
  function change(value:string){setText(value);setOffer(undefined)}
  async function search(){setItems((await api<{items:Item[]}>('search',{corp,query})).items)}
  const orders=state?.orders??[]
  const q=offer?.quote
  return <Tabs value={state?.admin?tab:tab==='admin'?'calculator':tab} onValueChange={setTab} className="space-y-4">
    <div className="flex flex-wrap gap-2 justify-between">
      <TabsList><TabsTrigger value="calculator">Calculator</TabsTrigger><TabsTrigger value="contracts">Contracts</TabsTrigger>
        {state?.admin&&<TabsTrigger value="admin">Admin</TabsTrigger>}</TabsList>
      <Button variant="outline" disabled={busy} onClick={()=>run(()=>reload(offset))}>Refresh</Button>
    </div>
    {error&&<p className="text-amber-500" role="alert">{error}</p>}
    {tab!=='admin'&&state?.corp?<div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
      {Object.entries(stages).map(([stage,label])=>{
        const rows=orders.filter(o=>o.status===stage)
        return <button key={stage} className="rounded-lg border bg-card p-3 text-left" onClick={()=>setTab('contracts')}>
          <span className="text-sm text-muted-foreground">{label}</span><div className="font-semibold">{rows.length} · {money(rows.reduce((n,r)=>n+r.quote.total,0))}</div>
        </button>})}
      {(offset>0||state.more)&&<small className="col-span-full">Totals for the visible contracts page.</small>}
    </div>:null}
    <TabsContent value="calculator" className="grid gap-4 lg:grid-cols-[2fr_3fr] items-start">
      <section className={panel}><h3 className="font-semibold">Paste items</h3>
        <textarea aria-label="Items and quantities" className="w-full rounded-md border bg-background p-3 font-mono text-sm" rows={10}
          value={text} disabled={busy} onChange={e=>change(e.target.value)} placeholder={'Tritanium\t10000\nPyerite\t2500'}
          onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();change(e.dataTransfer.getData('text/plain'))}}/>
        <div className="flex gap-2"><Button disabled={busy||!text.trim()} onClick={()=>run(async()=>{
          setOffer(undefined);setOffer(await api<Offer>('quote',{text,corp}))
        })}>Calculate</Button><Button variant="ghost" disabled={busy} onClick={()=>change('')}>Clear</Button></div>
        <p className="text-sm text-muted-foreground">Use tab-separated inventory rows or one item and quantity per line.</p>
      </section>
      <section className={panel}><h3 className="font-semibold">Your payout</h3>
        <div className="text-2xl font-semibold text-emerald-500">{q?money(q.total):'—'}</div>
        {cfg&&<p className="text-sm">{cfg.source==='average'?'EVE average':cfg.hub+' '+cfg.source} · {cfg.percent_rate}% default · {cfg.recipient||'No recipient configured'}</p>}
        {q&&<><p className="text-muted-foreground text-sm">Item value {money(q.value)}</p><Lines quote={q}/>
          {!!q.missing.length&&<p>Refresh missing prices before submitting.</p>}
          <Button disabled={busy||!q.recipient||!q.total||!!q.missing.length||!state?.canSubmit} onClick={()=>run(async()=>{
            const result=await api<State>('create',{corp,text,digest:offer?.digest,request:offer?.request})
            setState(result);setOffset(0);change('');setTab('contracts');toast.success('Request saved. Use its reference in your EVE contract.')
          })}>Submit to corporation</Button></>}
        {state&&!state.canSubmit&&<p className="text-xs">The calculator is available to all signed-in users. Submitting requires a pilot in a registered corporation.</p>}
      </section>
    </TabsContent>
    <TabsContent value="contracts" className="space-y-3">
      {corp?<LegacyContracts corp={corp}/>:null}
      <p className="text-sm">Send the item exchange in EVE to the recipient shown. Include the reference in the description. Payments happen in EVE.</p>
      {!orders.length&&<p>No saved requests.</p>}
      {orders.map(o=><details key={o.reference} className={panel}>
        <summary className="cursor-pointer">{stages[o.status]} · {o.pilot_name} · {money(o.quote.total)} · {o.created} UTC</summary>
        <p>Recipient <strong>{o.quote.recipient}</strong></p>
        <code className="break-all">{o.reference}</code>
        <Button variant="ghost" onClick={()=>run(async()=>{if(!navigator.clipboard)throw Error('Select the reference and copy it manually.');await navigator.clipboard.writeText(o.reference);toast.success('Copied')})}>Copy</Button>
        <Lines quote={o.quote}/>
        {state?.admin&&o.status!=='completed'&&<Button disabled={busy} onClick={()=>run(async()=>{
          if(o.status==='awaiting_payment'&&!confirm('Have you already transferred '+money(o.quote.total)+' in EVE?'))return
          setState(await api<State>('advance',{corp,reference:o.reference,from:o.status}));setOffset(0)
        })}>{o.status==='new'?'Request items':o.status==='waiting_on_pilot'?'Mark items received':'Record payment'}</Button>}
      </details>)}
      <Button disabled={busy||!offset} onClick={()=>run(()=>reload(offset-50))}>Previous</Button>
      <Button disabled={busy||!state?.more} onClick={()=>run(()=>reload(offset+50))}>Next</Button>
    </TabsContent>
    {state?.admin&&cfg&&<TabsContent value="admin" className="space-y-4">
      <form key={JSON.stringify(cfg)} className={panel} onSubmit={e=>{
        e.preventDefault();const fields=Object.fromEntries(new FormData(e.currentTarget))
        void run(async()=>{await api('settings',{corp,...fields});setOffer(undefined);setItems([]);await reload();toast.success('Corporation settings saved')})
      }}>
        <h3 className="font-semibold">Buyback settings</h3>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 text-sm">
          <label>Contract recipient<Input name="recipient" required defaultValue={cfg.recipient}/></label>
          <label>Default %<Input name="percent_rate" type="number" min="0" max="100" step=".01" required defaultValue={cfg.percent_rate}/></label>
          <label>Price source<select className={select+' w-full'} name="source" defaultValue={cfg.source}><option value="average">EVE average</option><option value="buy">Highest buy</option><option value="sell">Lowest sell</option></select></label>
          <label>Trade hub<select className={select+' w-full'} name="hub" defaultValue={cfg.hub}>{state.hubs.map(h=><option key={h}>{h}</option>)}</select></label>
        </div><Button disabled={busy}>Save settings</Button>
      </form>
      <section className={panel}>
        <h3 className="font-semibold">Item pricing</h3>
        <p className="text-sm text-muted-foreground">EVE averages use Pricing sync. Refresh hub quotes per item. Blank overrides use saved defaults.</p>
        <form className="flex gap-2" onSubmit={e=>{e.preventDefault();void run(search)}}><Input placeholder="Search the SDE" value={query} onChange={e=>setQuery(e.target.value)}/><Button disabled={busy}>Search</Button></form>
        {items.map(item=><form key={JSON.stringify(item)} className="flex flex-wrap items-end gap-3 border-t pt-3 text-sm" onSubmit={e=>{
          e.preventDefault();const fields=new FormData(e.currentTarget)
          void run(async()=>{await api('item',{corp,id:item.id,price:fields.get('price')||null,rate:fields.get('rate')||null,excluded:fields.has('excluded')});setOffer(undefined);await search();toast.success('Item saved')})
        }}>
          <TypeIcon id={Number(item.id)}/><div className="flex-1 min-w-44">{item.name}<div className="text-xs text-muted-foreground">{cfg.source==='average'?(item.average_price??'—')+' · '+(item.last_updated??'No average'):(item.price??'—')+' · '+(item.captured??'No saved order')}</div></div>
          <label>Unit ISK<Input className="w-32" type="number" name="price" min=".0001" step=".0001" defaultValue={item.manual_price??''}/></label>
          <label>Rate %<Input className="w-24" name="rate" type="number" min="0" max="100" step=".01" defaultValue={item.percent_rate??''}/></label>
          <label><input type="checkbox" name="excluded" defaultChecked={!!Number(item.excluded)}/> Exclude</label>
          <Button disabled={busy}>Save</Button>
          {cfg.source!=='average'&&<Button variant="outline" type="button" disabled={busy} onClick={()=>run(async()=>{await api('refresh',{corp,id:item.id});await search()})}>Refresh hub</Button>}
        </form>)}
      </section>
    </TabsContent>}
  </Tabs>
}
