import {useState,useEffect} from 'react'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {DiscordLogo} from '@phosphor-icons/react'
import {channelApi,field,panel} from './channel-api'

type Hook={id:string;name:string;format_text:string;last_result?:string;last_attempt?:string}
const blank={id:'',name:'',url:'',format:'**LMeve** · {message}'}
export function DiscordSettings(){
  const [hooks,setHooks]=useState<Hook[]>([])
  const [draft,edit]=useState(blank)
  const [selected,select]=useState('')
  const [message,compose]=useState('Test message from LMeve')
  const [notice,show]=useState('')
  const [busy,setBusy]=useState(false)
  const target=hooks.find(h=>String(h.id)===selected)
  const preview=target?.format_text.replace('{message}',()=>message.trim())
  async function request(action:string,values:object={}){
    setBusy(true);show('')
    try{
      const data=await channelApi<{hooks:Hook[];status?:string}>('discord',{action,...values})
      setHooks(data.hooks)
      if(action==='save'){select(String(data.hooks.find(h=>h.name===draft.name.trim())?.id??''));edit(blank)}
      if(action==='delete'){select('');edit(blank)}
      show(data.status||(action==='list'?'':'Webhook list updated.'))
    }catch(e){show((e as Error).message)}finally{setBusy(false)}
  }
  useEffect(()=>{void request('list')},[])
  return <section className="space-y-4">
    <h2 className="flex items-center gap-2 font-semibold text-xl"><DiscordLogo size={24}/>Discord webhooks</h2>
    <p className="text-sm text-muted-foreground">Save a named destination for each channel. Pings are manual. Mentions are suppressed.</p>
    {notice&&<p role="status" className="text-sm">{notice}</p>}
    <div className="grid gap-4 xl:grid-cols-2">
      <div className={panel}>
        <h3 className="font-medium">Destinations</h3>
        {!hooks.length&&!busy&&<p className="text-sm text-muted-foreground">No webhooks saved.</p>}
        {hooks.map(h=><div key={h.id} className="flex flex-wrap gap-2 items-center border-b pb-3">
          <button className="text-left flex-1" onClick={()=>select(String(h.id))}>{h.name}
            <small className="block text-muted-foreground">{h.last_result?h.last_result+' · '+h.last_attempt+' UTC':'No sends yet'}</small></button>
          <Button size="sm" variant="outline" onClick={()=>edit({id:h.id,name:h.name,url:'',format:h.format_text})}>Edit</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={()=>confirm('Remove '+h.name+' from LMeve?')&&void request('delete',{id:h.id})}>Remove</Button>
        </div>)}
        <h3 className="font-medium">{draft.id?'Edit webhook':'Add webhook'}</h3>
        <label className="block text-sm space-y-1">Name<Input placeholder="Industry pings" value={draft.name} maxLength={80} onChange={e=>edit({...draft,name:e.target.value})}/></label>
        <label className="block text-sm space-y-1">Webhook URL<Input type="password" autoComplete="new-password" placeholder={draft.id?'Leave blank to keep current URL':'https://discord.com/api/webhooks/…'} value={draft.url} onChange={e=>edit({...draft,url:e.target.value})}/></label>
        {location.protocol!=='https:'&&<p className="text-xs text-amber-400">This connection uses HTTP. Use a trusted network to enter webhook secrets.</p>}
        <label className="block text-sm space-y-1">Format · include {'{message}'}<Input maxLength={500} value={draft.format} onChange={e=>edit({...draft,format:e.target.value})}/></label>
        <div className="flex gap-2"><Button disabled={busy||!draft.name.trim()||(!draft.id&&!draft.url)} onClick={()=>void request('save',draft)}>Save webhook</Button>
        {draft.id&&<Button variant="ghost" onClick={()=>edit(blank)}>Cancel</Button>}</div>
      </div>
      <div className={panel}>
        <h3 className="font-medium">Send a ping</h3>
        <select className={field} aria-label="Destination" value={selected} onChange={e=>select(e.target.value)}>
          <option value="">Choose a destination</option>{hooks.map(h=><option key={h.id} value={h.id}>{h.name}</option>)}
        </select>
        <textarea aria-label="Ping message" className={field} rows={5} maxLength={1500} value={message} onChange={e=>compose(e.target.value)}/>
        <div className="border-l-2 border-indigo-400 bg-muted/40 rounded p-4 whitespace-pre-wrap break-words text-sm">{preview||'Select a webhook to preview the formatted text.'}</div>
        <Button disabled={!target||busy||!message.trim()} onClick={()=>confirm('Send this ping to '+target?.name+' on Discord?')&&void request('send',{id:selected,message})}>Send ping</Button>
      </div>
    </div>
  </section>
}
