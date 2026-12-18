import {useEffect,useState} from 'react'
import {Envelope} from '@phosphor-icons/react'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {useAuth} from '@/lib/auth-provider'
import {startEsiLogin} from '@/lib/start-esi-login'
import {channelApi,field,panel} from './channel-api'

type Template={subject:string;body:string}
type Member={character_id:string;character_name:string}
type MailData={
  sender?:Member&{last_result?:string;last_attempt?:string};templates:Record<string,Template>
  members:Member[];jobs:{id:string;item_name:string;assignee_character_id:string;character_name:string;quantity:number;status:string}[]
  activity:{pilot:string;assigned:number;completed:number;units:number}[];month:string;status?:string
}
const labels={assignment:'New assignment',completion:'Job completed',activity:'Monthly pilot activity',custom:'Custom message'}
export function MailSettings(){
  const {loginWithESI}=useAuth()
  const [data,setData]=useState<MailData>()
  const [key,choose]=useState('assignment')
  const [draft,edit]=useState<Template>({subject:'',body:''})
  const [jobId,setJob]=useState('')
  const [kind,select]=useState('character')
  const [to,address]=useState('')
  const [busy,setBusy]=useState(false)
  const [notice,show]=useState('')
  const jobs=data?.jobs.filter(j=>key==='completion'?j.status==='completed':['assigned','in_progress'].includes(j.status))??[]
  const job=jobs.find(j=>String(j.id)===jobId)
  const recipient=kind==='character'?data?.members.find(m=>String(m.character_id)===to)?.character_name:to?'Mailing list #'+to:''
  const report=data?.activity.map(a=>a.pilot+' · '+a.assigned+' assigned · '+a.completed+' completed · '+a.units+' units').join('\n')||'No assignments recorded this month.'
  const tags:Record<string,string>={pilot:job?.character_name||recipient||'',item:job?.item_name||'',quantity:String(job?.quantity??''),job:jobId,month:data?.month||'',report}
  const render=(text:string)=>text.replace(/\{(pilot|item|quantity|job|month|report)\}/g,(match,t)=>tags[t]||match)
  const body=render(draft.body), subject=render(draft.subject)
  const missing=/\{(pilot|item|quantity|job|month|report)\}/.test(body+subject)
  async function request(action:string,values:object={}){
    show('');setBusy(true)
    try{
      const response=await channelApi<MailData>('eve-mail',{action,month:data?.month,...values})
      setData(response)
      if(!data)edit(response.templates[key])
      show(response.status||(action==='save'?'Template saved.':''))
    }catch(e){show((e as Error).message)}finally{setBusy(false)}
  }
  useEffect(()=>{void request('list')},[])
  const sender=data?.sender
  return <section className="space-y-4">
    <div className="flex items-center flex-wrap gap-3 justify-between">
      <h2 className="flex items-center gap-2 text-xl font-semibold"><Envelope size={24}/>EVE Mail</h2>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {sender&&<strong>{sender.character_name}</strong>}
        <Button variant="outline" disabled={busy||!data} onClick={()=>{if(!sender||confirm('Replace the corporation’s EVE Mail sender?'))void startEsiLogin(loginWithESI,{scopeType:'mail-sender'}).catch(e=>show(e.message))}}>{sender?'Change or renew sender':'Authorize sender'}</Button>
        {sender&&<Button variant="ghost" disabled={busy} onClick={()=>confirm('Remove this sender from LMeve?')&&void request('disconnect')}>Disconnect</Button>}
      </div>
    </div>
    <p className="text-sm text-muted-foreground">Choose the sending character in EVE. This grants corporation directors and the CEO permission to send from that character. Your login stays the same. No automatic mail is sent.</p>
    {notice&&<p role="status">{notice}</p>}
    {!data&&!busy&&<Button onClick={()=>void request('list')}>Retry</Button>}
    {data&&<div className="grid gap-4 xl:grid-cols-2">
      <div className={panel}>
        <h3 className="font-medium">Message template</h3>
        <select aria-label="Message template" className={field} value={key} onChange={e=>{choose(e.target.value);edit(data.templates[e.target.value]);setJob('');address('')}}>
          {Object.entries(labels).map(([k,label])=><option key={k} value={k}>{label}</option>)}
        </select>
        {key!=='custom'&&<input aria-label="Activity month" className={field} type="month" value={data.month} disabled={busy} onChange={e=>{if(e.target.value){setJob('');void request('list',{month:e.target.value})}}}/>}
        {['assignment','completion'].includes(key)&&<select aria-label="Production job" className={field} value={jobId} onChange={e=>{
          setJob(e.target.value)
          if(key==='assignment'){select('character');address(String(jobs.find(j=>String(j.id)===e.target.value)?.assignee_character_id??''))}
        }}><option value="">{jobs.length?'Choose a production job':'No matching production assignments'}</option>
          {jobs.map(j=><option key={j.id} value={j.id}>#{j.id} · {j.character_name} · {j.quantity} × {j.item_name}</option>)}</select>}
        <Input aria-label="Mail subject" value={draft.subject} maxLength={200} onChange={e=>edit({...draft,subject:e.target.value})}/>
        <textarea aria-label="Mail body" className={field} rows={6} value={draft.body} maxLength={9500} onChange={e=>edit({...draft,body:e.target.value})}/>
        <p className="text-xs text-muted-foreground">{'{pilot} · {job} · {item} · {quantity} · {month} · {report}'}</p>
        <Button variant="outline" disabled={busy||!draft.body.trim()||!draft.subject.trim()} onClick={()=>void request('save',{template:key,...draft})}>Save template</Button>
      </div>
      <div className={panel}>
        <h3 className="font-medium">Recipient and preview</h3>
        <select className={field} aria-label="Recipient type" value={kind} onChange={e=>{select(e.target.value);address('')}}>
          <option value="character">Corporation pilot</option><option value="mailing_list">EVE mailing list</option>
        </select>
        {kind==='character'?<select className={field} aria-label="Recipient" value={to} onChange={e=>address(e.target.value)}>
          <option value="">Choose pilot</option>{data.members.map(m=><option key={m.character_id} value={m.character_id}>{m.character_name}</option>)}
        </select>:<Input placeholder="EVE mailing list ID" inputMode="numeric" value={to} onChange={e=>address(e.target.value.replace(/\D/g,''))}/>}
        <article className="rounded-md bg-muted/40 p-4 text-sm break-words">
          <strong>{subject}</strong><p className="whitespace-pre-wrap mt-3 max-h-72 overflow-auto">{body}</p>
        </article>
        {missing&&<p className="text-xs text-muted-foreground">Choose a job or fill the remaining placeholders before sending.</p>}
        <Button disabled={busy||!sender||!recipient||missing||!subject.trim()||!body.trim()} onClick={()=>{
          if(confirm('Send “'+subject+'” from '+sender?.character_name+' to '+recipient+'?'))void request('send',{type:kind,to,sender:sender?.character_id,subject,body})
        }}>Send EVE Mail</Button>
        {sender?.last_result&&<p className="text-xs text-muted-foreground">{sender.last_result} · {sender.last_attempt} UTC</p>}
      </div>
    </div>}
  </section>
}
