import {useEffect,useState} from 'react'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {TypeIcon} from '@/components/ContainerContents'
import {useLMeveData} from '@/lib/LMeveDataContext'
import {useAuth} from '@/lib/auth-provider'
import {ArrowsClockwise} from '@phosphor-icons/react'

type Kill={killmail_id:string;killmail_time:string;victim_ship_type_id:string;loss:string;system_name:string;victim:string;ship:string;final_blow:string;attacker_count:string;victim_damage_taken:string;total_value:string|null}
type History={rows:Kill[];authorized?:boolean}
const isk=new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:2})
export function Killmails(){
  const {reportCache}=useLMeveData()
  const {user}=useAuth()
  const corp=user?.corporationId
  const [history,setHistory]=useState<History>({rows:[]})
  const [query,search]=useState('')
  const [filter,select]=useState('All')
  const [refresh,update]=useState(0)
  const [error,fail]=useState('')
  const [busy,load]=useState(false)
  useEffect(()=>{
    if(!corp)return
    let active=true
    const paint=(v:History)=>{if(active)setHistory(v)}
    load(true);fail('')
    void reportCache.read('killmails',async()=>{
      const response=await fetch('/api/lmeve/get-killmails.php',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({corporationId:corp}),signal:AbortSignal.timeout(15000)})
      const data=await response.json()
      if(!response.ok || !data.ok)throw Error(data.error||'Could not load killmails')
      return data as History
    },refresh>0,paint).then(paint).catch(e=>{if(active)fail(e.message)}).finally(()=>{if(active)load(false)})
    return ()=>{active=false}
  },[reportCache,corp,refresh])
  const losses=history.rows.filter(k=>Number(k.loss)).length
  const rows=history.rows.filter(k=>(filter==='All'||filter===(Number(k.loss)?'Losses':'Kills'))&&
    [k.ship,k.system_name,k.victim,k.final_blow,k.killmail_id].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <section className="space-y-4">
    <header className="flex flex-wrap gap-3 items-center justify-between">
      
      <Button variant="outline" disabled={busy||!corp} onClick={()=>update(refresh+1)}><ArrowsClockwise/>Reload history</Button>
    </header>
    <div className="flex items-center gap-2 flex-wrap">
      {['All','Kills','Losses'].map((label,i)=><Button key={label} size="sm" variant={filter===label?'default':'outline'} aria-pressed={filter===label} onClick={()=>select(label)}>{label} · {[history.rows.length,history.rows.length-losses,losses][i]}</Button>)}
      <Input className="sm:ml-auto max-w-sm" placeholder="Search ships, pilots or systems" value={query} onChange={e=>search(e.target.value)}/>
    </div>
    {error&&<p role="alert">{error}</p>}
    {history.authorized===false&&<p className="text-sm text-amber-400">The CEO needs to renew Corporation ESI to import killmails.</p>}
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full text-sm text-left whitespace-nowrap">
        <thead className="bg-muted/40 text-xs text-muted-foreground"><tr>{['Date · UTC','Result','Ship / victim','System','Final blow','Attackers','Damage','Est. ISK'].map(h=><th key={h} className="p-3">{h}</th>)}</tr></thead>
        <tbody className="divide-y">{rows.map(k=><tr key={k.killmail_id} className="hover:bg-muted/30 [&_td]:p-3">
          <td><a className="hover:underline" href={'https://zkillboard.com/kill/'+k.killmail_id+'/'} rel="noreferrer" target="_blank">{k.killmail_time.slice(0,16)} ↗</a></td>
          <td className={Number(k.loss)?'text-red-400':'text-emerald-400'}>{Number(k.loss)?'Loss':'Kill'}</td>
          <td><div className="flex items-center gap-2"><TypeIcon id={Number(k.victim_ship_type_id)}/><div>{k.ship}<small className="block text-muted-foreground">{k.victim}</small></div></div></td>
          <td>{k.system_name}</td><td>{k.final_blow}</td><td>{k.attacker_count}</td><td>{Number(k.victim_damage_taken).toLocaleString()}</td>
          <td>{k.total_value?isk.format(Number(k.total_value)):'—'}</td></tr>)}</tbody>
      </table>
      {!rows.length&&!error&&<p className="p-6 text-center text-muted-foreground">{history.rows.length?'No matches.':busy?'Checking saved history…':'No saved killmails. Import them in Settings → Data Sync.'}</p>}
    </div>
    <p className="text-xs text-muted-foreground">Latest 500 records · Estimates use available market prices for the hull, fittings and cargo at import. Links open public reports on zKillboard when available.</p>
  </section>
}
