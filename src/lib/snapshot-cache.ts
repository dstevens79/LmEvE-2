import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { clearResolvedNames } from './corp-data';
import { createPageCache } from './page-cache';

type Identity = {account:string; pilot:string; corp:string; scope?:string; grants?:Grants};
type Manifest = Identity & {scope:string;versions:Record<string,string>};
type Snapshot = {stamp:string;saved:number;value:unknown};
type Grant={id:string;key:string};
type Grants=Omit<Identity,'grants'> & {private:Grant; Members:Grant;Assets:Grant;IndustryJobs?:Grant;market:Grant};
type Stored={id:string;saved:number;nonce:Uint8Array;data:Uint8Array};
const grants=new WeakMap<object,Grants>();
export function bindSnapshots(user:object,value:Grants|null){
  if(value?.private)grants.set(user,value);
}
export function snapshotAccess(user:object){
  return grants.get(user);
}
function grantFor(keys:Grants|undefined,key:string){
  if(!keys)return;
  const dataset=key.split(':')[0];
  if(dataset==='Members'||dataset==='Assets')return keys[dataset];
  if(dataset==='IndustryJobs' && keys.IndustryJobs)return keys.IndustryJobs;
  if(['MarketOrders','MarketPrices','closed-orders'].includes(dataset))return keys.market;
  return keys.private;
}
const encode=new TextEncoder();
const decode=new TextDecoder();
function cipher(grant:Grant,id:string,nonce:Uint8Array){
  const key=Uint8Array.from(atob(grant.key),c=>c.charCodeAt(0));
  return xchacha20poly1305(key,nonce,encode.encode(id));
}
async function retain(grant:Grant,key:string,entry:Snapshot){
  // Keys live only in the authenticated page. Bind each record to its owner
  // and dataset so moving ciphertext between pages cannot change its meaning.
  try{
    const id=grant.id+'|'+key;
    const nonce=crypto.getRandomValues(new Uint8Array(24));
    const plain=encode.encode(JSON.stringify(entry));
    const data=cipher(grant,id,nonce).encrypt(plain);
    await disk(store=>store.put({id,saved:entry.saved,nonce,data}),true);
  }catch{ /* Quota, unsupported storage or unavailable encryption: use RAM. */ }
}
async function restore(grant:Grant,key:string):Promise<Snapshot|undefined>{
  const id=grant.id+'|'+key;
  const record=await disk<Stored>(s=>s.get(id),false);
  if(!record || record.id!==id)return;
  try{
    const plain=cipher(grant,id,record.nonce).decrypt(record.data);
    return JSON.parse(decode.decode(plain)) as Snapshot;
  }catch{ return undefined }
}

type Listener = (stale:boolean)=>void;
const dbName='lmeve-snapshots-v1';
const lifetime=7*86400000;
const group:Record<string,string[]> = {
  Members:['members','structures','corporation_location_names','sde'], Assets:['assets','corporation_asset_names','corporation_divisions','corporation_location_names','structures','market_prices','sde'],
  IndustryJobs:['industry_jobs','industry_job_basis','members','structures','corporation_location_names','sde'],
  WalletDivisions:['wallet_divisions','corporation_divisions'], MarketPrices:['market_prices','sde'],
  MarketOrders:['market_orders','structures','corporation_location_names','sde'], Contracts:['contracts','sde'],
  killmails:['corp_kill_feed','killGrant','sde'],
  assignments:['industry_jobs','industry_job_basis','assignments','assignmentRoles','corporation_title_catalog','members','skillWindow','sde'], personal:['personal','sde'], pi:['pi','piWindow','members','sde'],
  wallet:['wallet_divisions','wallet_journal','wallet_transactions','corporation_divisions','structures','corporation_location_names','sde'],
  income:['wallet_transactions','industry_jobs','industry_job_basis','members','sde'],
  payouts:['assignments','industry_jobs','industry_job_basis','members','payments','rates'],
  'closed-orders':['market_order_history','structures','corporation_location_names','sde'],
};
group.dashboard=[...new Set([...group.Assets,...group.IndustryJobs,...group.WalletDivisions,'payments','assignments'])];

export function snapshotStamp(key:string,v:Record<string,string>,now=Date.now()){
  const [dataset,period]=key.split(':');
  const clock=period && /^\d+[dwmy]$/.test(period) ? Math.floor(now/60000)
    : ['dashboard','payouts','wallet','income','closed-orders'].includes(dataset) ? new Date(now).toISOString().slice(0,10) : '';
  return JSON.stringify(['workflows-v2',clock,...(group[dataset]||[dataset]).map(name=>v[name]||'0')]);
}

let connection:Promise<IDBDatabase>|undefined;
let generation=0;
function open(){
  if (!connection) connection=new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open(dbName,1);
    req.onupgradeneeded=()=>{
      const store=req.result.createObjectStore('pages',{keyPath:'id'});
      store.createIndex('saved','saved');
    };
    req.onsuccess=()=>{
      req.result.onversionchange=()=>{req.result.close();connection=undefined};
      resolve(req.result);
    };
    req.onerror=req.onblocked=()=>reject(Error('Browser storage unavailable'));
  });
  return connection;
}
async function disk<T>(action:(store:IDBObjectStore)=>IDBRequest<T>,write=false):Promise<T|undefined>{
  try {
    const db=await open();
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction('pages',write?'readwrite':'readonly');
      const req=action(tx.objectStore('pages'));
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=tx.onerror=()=>reject(tx.error);
    });
  } catch {return undefined}
}
function trim(){
  void disk(store=>{
    let count=0;
    const req=store.index('saved').openKeyCursor(null,'prev');
    req.onsuccess=()=>{
      const c=req.result;
      if(!c)return;
      if(Number(c.key)<Date.now()-lifetime || ++count>96) store.delete(c.primaryKey);
      c.continue();
    };
    return req;
  },true);
}
export function endSnapshotSession(notify=false){
  generation++;
  clearResolvedNames();
  if(notify) try{localStorage.setItem('lmeve-signout',String(Date.now()))}catch{}
}

export function createSnapshotCache(identity:Identity|undefined){
  const fallback=createPageCache();
  const epoch=generation;
  const memory=new Map<string,Snapshot>();
  const pending=new Map<string,Promise<unknown>>();
  const missed=new Set<string>();
  const issued=identity?.grants;
  const keys=issued && identity && issued.account===identity.account &&
    issued.pilot===identity.pilot && issued.corp===identity.corp &&
    (!identity.scope || issued.scope===identity.scope) ? issued : undefined;
  let scope=identity?.scope??keys?.scope;
  let manifest:Manifest|undefined;
  let checking:Promise<Manifest|undefined>|undefined;
  let last=0,sequence=0,lastMinute=Math.floor(Date.now()/60000),lastDay=new Date().toISOString().slice(0,10);
  const writes=new Map<string,number>();
  const reads=new Map<string,number>();

  let changed=()=>{};
  let health:Listener=()=>{};
  let disposed=false,denied=false,offline=false;
  const active=()=>!disposed && !denied && epoch===generation;
  const status=()=>{if(active()) health(offline || missed.size>0)};
  function revoke(){
    if(!active())return;
    denied=true;
    memory.clear();
    endSnapshotSession();
    window.location.reload();
  }
  async function check(force=false):Promise<Manifest|undefined>{
    if(!identity || !active())return;
    if(checking)return checking;
    if(!force && Date.now()-last<1500)return manifest;
    checking=(async()=>{
      try{
        const res=await fetch('/api/lmeve/revisions.php',{cache:'no-store',signal:AbortSignal.timeout(5000)});
        if(!active())return;
        if(res.status===401 || res.status===403){revoke();return}
        const m:Manifest=await res.json();
        if(!active())return;
        if(!res.ok||!m.scope||!m.versions)throw Error();
        if(m.account!==identity.account||m.pilot!==identity.pilot||m.corp!==identity.corp||(scope&&scope!==m.scope)){
          revoke();return;
        }
        if(keys && !manifest)trim();
        if(manifest && manifest.versions.sde!==m.versions.sde)clearResolvedNames();
        scope=m.scope;manifest=m;offline=false;
        return m;
      }catch{offline=true;manifest=undefined;return undefined}
      finally{last=Date.now();checking=undefined;status()}
    })();
    return checking;
  }
  async function poll(force=true){
    if(!identity||!active()||document.hidden)return;
    const prior=manifest;
    const m=await check(force);
    const minute=Math.floor(Date.now()/60000);
    const today=new Date().toISOString().slice(0,10);
    const rolling=minute!==lastMinute && [...memory.keys()].some(key=>/:\d+[dwmy]$/.test(key));
    if(active() && m && (!prior || missed.size || rolling || today!==lastDay ||
        JSON.stringify(prior.versions)!==JSON.stringify(m.versions))) changed();
    lastMinute=minute;
    lastDay=today;
  }
  function connect(onChange:()=>void,onHealth:Listener){
    disposed=false;changed=onChange;health=onHealth;
    const visible=()=>{void poll()};

    const show=(e:PageTransitionEvent)=>{if(e.persisted)visible()};

    window.addEventListener('pageshow',show);
    window.addEventListener('focus',visible);
    document.addEventListener('visibilitychange',visible);
    const timer=setInterval(visible,60000);
    return ()=>{
      disposed=true;clearInterval(timer);
      document.removeEventListener('visibilitychange',visible);
      window.removeEventListener('focus',visible);
      window.removeEventListener('pageshow',show);

    };
  }
  async function read<T>(key:string,load:()=>Promise<T>,fresh=false,paint?:(value:T)=>void):Promise<T>{
    if(!identity)return fallback.read(key,load,fresh);
    const access=grantFor(keys,key);
    const sensitive=['wallet','income','payouts','WalletDivisions','dashboard'].includes(key.split(':')[0]);
    const ticket=sequence,write=writes.get(key);
    const valid=()=>active()&&ticket===sequence&&write===writes.get(key);
    const verify=check(fresh);
    let old=memory.get(key);
    if(!old && access){
      old=await Promise.race([restore(access,key),new Promise<undefined>(r=>setTimeout(r,400))]);
    }
    if(old && Date.now()-old.saved>lifetime)old=undefined;
    // The authenticated grant binds disk snapshots to this account, pilot,
    // corporation and permission set. Revalidate concurrently with display.
    if(old && valid() && !fresh && (!sensitive || (scope && access && !offline)))paint?.(old.value as T);
    const m=await verify;
    if(!valid())throw Error('Read superseded');
    if(sensitive && m && old && !fresh && !access)paint?.(old.value as T);
    const stamp=m?snapshotStamp(key,m.versions):'';
    if(!fresh && old && stamp && old.stamp===stamp && !missed.has(key)){
      if(memory.size>=40 && !memory.has(key))memory.delete(memory.keys().next().value!);
      memory.set(key,old);
      return old.value as T;
    }
    const id=[key,stamp,write].join('|');
    const inflight=pending.get(id);
    if(inflight)return inflight as Promise<T>;
    const serial=(reads.get(key)??0)+1;
    reads.set(key,serial);
    const request=(async()=>{
      try{
        const value=await load();
        if(!valid() || serial!==reads.get(key))throw Error('Read superseded');
        if(scope && m && stamp && !(value as {errors?:string[]})?.errors?.length){
          const entry={stamp,saved:Date.now(),value};
          if(memory.size>=40)memory.delete(memory.keys().next().value!);
          memory.set(key,entry);
          if(access) {
            // Let React render first. Skip obsolete writes after edits or logout.
            setTimeout(()=>{if(valid() && memory.get(key)===entry)void retain(access,key,entry)},0);
          }
        }
        missed.delete(key);status();
        return value;
      }catch(e){
        if(valid() && serial===reads.get(key)){
          missed.add(key);status();
          if(old && !fresh && (!sensitive||m))return old.value as T;
        }
        throw e;
      }finally{pending.delete(id)}
    })();
    pending.set(id,request);
    return request;
  }
  function clear(){
    fallback.clear();sequence++;pending.clear();memory.clear();last=0;
  }
  function edited(key:string){
    writes.set(key,(writes.get(key)??0)+1);
    memory.delete(key);
    const access=grantFor(keys,key);
    if(access)void disk(s=>s.delete(access.id+'|'+key),true);
    last=0;
    if(identity)void (async()=>{if(checking)await checking;await check(true);if(active())changed()})();
    else fallback.clear();
  }
  function peek<T>(key:string):T|undefined {
    const entry=memory.get(key);
    if(!active() || !grantFor(keys,key) || !entry || Date.now()-entry.saved>lifetime || offline)return;
    return entry.value as T;
  }
  return {read,peek,clear,connect,poll,edited};
}
