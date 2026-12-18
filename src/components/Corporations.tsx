import {useEffect,useState} from 'react'
import {Button} from '@/components/ui/button'
import {Building,UserCheck,CheckCircle,Key} from '@phosphor-icons/react'
import {useAuth} from '@/lib/auth-provider'
import {useLMeveData} from '@/lib/LMeveDataContext'
import {isLocalSiteAdmin} from '@/lib/roles'
import {requestWork} from '@/lib/production-work'
import {toast} from 'sonner'

const skills='esi-skills.read_skills.v1'
const personal=[
  [skills,'Manufacturing skills','Sync eligibility for production and invention with your corporation.'],
  ['esi-planets.manage_planets.v1','Planetary interaction','Read colony layouts to estimate production.'],
  ['esi-assets.read_assets.v1','Personal assets','Import your inventory.'],
  ['esi-universe.read_structures.v1','Structure names','Resolve private locations your pilot can access.'],
  ['esi-industry.read_character_jobs.v1','Industry jobs','Read your personal jobs.'],
  ['esi-characters.read_blueprints.v1','Blueprints','Read your blueprint collection.'],
  ['esi-wallet.read_character_wallet.v1','Personal wallet','Read your wallet balance and history.']
]
const required=[
  ['esi-corporations.read_corporation_membership.v1','Members and roles'],
  ['esi-corporations.read_titles.v1','Corporation titles'],
  ['esi-corporations.track_members.v1','Member tracking'],
  ['esi-corporations.read_divisions.v1','Hangar and wallet divisions'],
  ['esi-corporations.read_structures.v1','Corporation structures'],
  ['esi-universe.read_structures.v1','Accessible structure names'],
  ['esi-assets.read_corporation_assets.v1','Corporation assets'],
  ['esi-industry.read_corporation_jobs.v1','Industry jobs'],
  ['esi-industry.read_corporation_mining.v1','Mining ledger'],
  ['esi-markets.read_corporation_orders.v1','Market orders'],
  ['esi-wallet.read_corporation_wallets.v1','Corporation wallets'],
  ['esi-contracts.read_corporation_contracts.v1','Contracts'],
  ['esi-killmails.read_corporation_killmails.v1','Killmails']
]
const panel='rounded-lg border bg-card overflow-hidden'
const heading='flex items-center gap-2 text-lg font-semibold'
export function Corporations(){
  const {user,getRegisteredCorporations,registrationStatus,reloadRegistrations,loginWithESI,setCorporationActive,deleteCorporation}=useAuth()
  const {reportCache}=useLMeveData()
  const corps=getRegisteredCorporations()
  const corp=corps.find(c=>c.corporationId===user?.corporationId)
  const pilot=user?.authMethod==='esi'
  const admin=isLocalSiteAdmin(user)
  const ceo=pilot && (user.eveRoles?.some(r=>/^ceo$/i.test(r)) || (!!user.characterId && user.characterId===corp?.ceoId))
  const granted=user?.scopes??[]
  const [picks,setPicks]=useState<Record<string,boolean>>({})
  const picked=(scope:string)=>picks[scope]??granted.includes(scope)
  const [sync,setSync]=useState('')
  const missing=required.filter(([scope])=>!corp?.registeredScopes.includes(scope))
  async function syncSkills(){
    setSync('Syncing skills…')
    try{
      const data=await requestWork({action:'syncSkills'})
      if(!data.synced)throw Error('No skill snapshot saved. Check corporation registration.')
      reportCache.edited('assignments')
      setSync('Skills synced '+data.synced+' UTC')
    }catch(e){setSync((e as Error).message)}
  }
  useEffect(()=>{
    if(!user?.characterId || !granted.includes(skills) || !corp?.isActive)return
    if(sessionStorage.getItem('lmeve-sync-skills')===String(user.characterId)){
      sessionStorage.removeItem('lmeve-sync-skills')
      void syncSkills()
    }
  },[user?.characterId,corp?.isActive,granted.includes(skills)])
  const grantButton=(kind:'selection'|'corporation')=>
    <form method="post" action="/api/auth/esi/start.php">
      <input type="hidden" name="grant" value={kind}/>
      {kind==='selection' && personal.filter(([scope])=>picked(scope)).map(([scope])=>
        <input type="hidden" key={scope} name="permissions[]" value={scope.split('.')[1]}/>)}
      <Button type="submit" className="w-full"><Key/>{kind==='selection'?'Authorize scopes':'Authorize corporation'}</Button>
    </form>
  return <div className="space-y-4">
    <h1 className="sr-only">EVE permissions</h1>
    <div className={ceo?'grid gap-5 xl:grid-cols-2 items-start':'max-w-3xl'}>
      <section className={panel}>
        <header className="p-4 space-y-1">
          <h2 className={heading}><UserCheck size={22}/>Personal ESI</h2>
          <p className="text-sm text-muted-foreground">{pilot?user.characterName+' · Select the access you want to keep.':'Sign in with a pilot to choose personal permissions.'}</p>
        </header>
        {pilot?<><div className="divide-y border-y">
          {personal.map(([scope,label,description])=><label key={scope} title={scope} className="flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-muted/40">
            <input type="checkbox" className="size-4 shrink-0 accent-primary" aria-label={label} checked={picked(scope)}
              onChange={e=>setPicks({...picks,[scope]:e.target.checked})}/>
            <span className="flex-1 text-sm font-medium">{label}<small className="block text-muted-foreground font-normal">{description}</small></span>
            <small className={picked(scope)!==granted.includes(scope)?'text-amber-400':picked(scope)?'text-emerald-400':'text-muted-foreground'}>
              {picked(scope)!==granted.includes(scope)?picked(scope)?'Add':'Remove':picked(scope)?'Granted':'Off'}
            </small>
          </label>)}
        </div>
        <footer className="p-4 space-y-3">
          {granted.includes(skills)&&corp?.isActive&&<div className="flex items-center gap-2 text-xs text-muted-foreground">
            <button type="button" disabled={sync==='Syncing skills…'} className="underline text-primary" onClick={()=>void syncSkills()}>Sync my skills</button>
            <span role="status">{sync}</span></div>}
          {grantButton('selection')}
        </footer></>:<Button className="m-4" onClick={()=>void loginWithESI('basic').then(url=>window.location.assign(url)).catch(e=>toast.error(e.message))}>Sign in with EVE</Button>}
      </section>
      {ceo&&<section className={panel}>
        <header className="p-4 space-y-1">
          <h2 className={heading}><Building size={22}/>Corporation ESI</h2>
          <p className="text-sm text-muted-foreground">{user?.corporationName} · All permissions below are required.</p>
          {corp?.authorizedAt&&<p className="text-xs text-muted-foreground">Last CEO approval saved {corp.authorizedAt} UTC</p>}
        </header>
        {registrationStatus==='error'?<Button variant="outline" className="m-4" onClick={reloadRegistrations}>Retry permission check</Button>:registrationStatus!=='ready'?<p className="p-4">Checking permissions…</p>:<>
        <div className="divide-y border-y">{required.map(([scope,label])=>{
          const ok=corp?.hasVaultedToken && corp.registeredScopes.includes(scope)
          return <div key={scope} title={scope} className="flex items-center justify-between gap-2 px-4 py-2 text-sm">
            {label}{ok?<small className="flex items-center gap-1 text-emerald-400"><CheckCircle/>Granted</small>:<small className="text-amber-400">Required</small>}
          </div>
        })}</div>
        <footer className="p-4 space-y-2">
          <p className="text-xs text-muted-foreground">{corp?.hasVaultedToken?(missing.length?missing.length+' permissions missing.':'All required permissions saved.'):'Approve as CEO to start corporation imports.'}</p>
          {grantButton('corporation')}
        </footer></>}
      </section>}
    </div>
    {admin&&corps.length>0&&<details className="rounded-lg border p-4"><summary className="cursor-pointer text-sm">Manage registered corporations</summary>
      {corps.map(c=><div key={c.corporationId} className="flex flex-wrap items-center gap-3 pt-3 text-sm">
        <span className="mr-auto">{c.corporationName} · {c.memberCount||0} members · {c.last_sync||'Never synced'}</span>
        <Button size="sm" variant="outline" onClick={()=>void setCorporationActive(c.corporationId,!c.isActive).catch(e=>toast.error(e.message))}>{c.isActive?'Disable':'Enable'}</Button>
        <Button size="sm" variant="ghost" onClick={()=>{if(confirm('Remove '+c.corporationName+'?'))void deleteCorporation(c.corporationId).catch(e=>toast.error(e.message))}}>Remove</Button>
      </div>)}
    </details>}
  </div>
}
