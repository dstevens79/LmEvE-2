import { Buildings, Package } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import type { Asset } from '@/lib/types';

export function TypeIcon({id,blueprint=false,eager=false}:{id?:number;blueprint?:boolean;eager?:boolean}) {
  const [failed,setFailed]=useState<string>();
  const [retry,setRetry]=useState<number>();
  const frame="inline-block size-10 shrink-0 rounded bg-black/30 object-contain align-middle";
  if(id===27) return <Buildings size={36} aria-label="Office" className={frame}/>;
  const src=blueprint || retry===id ? '/api/type-icon.php?type='+id+(blueprint?'&variant=bp':'') : '/assets/type-icons/'+id+'.png';
  if(!id || failed===src) return <Package size={36} className={frame}/>;
  return <img src={src} alt="" width={40} height={40} loading={eager?'eager':'lazy'} className={frame}
    onError={()=>blueprint || retry===id ? setFailed(src) : setRetry(id)}/>;
}

export function useContainers<T extends Pick<Asset,'id'|'typeId'|'typeName'|'quantity'|'parentId'|'customName'>>(items:T[], inspect?:(item:T)=>void) {
  const [path,setPath]=useState<string[]>([]);
  const {byId,children}=useMemo(()=>{
    const byId=new Map(items.map(i=>[i.id,i]));
    const children=new Map<string,T[]>();
    for(const item of items) if(item.parentId && byId.has(item.parentId)) {
      const list=children.get(item.parentId)??[];
      list.push(item);
      children.set(item.parentId,list);
    }
    return {byId,children};
  },[items]);
  const canOpen=(item:T)=>children.has(item.id) ||
    (/container|freight crate|station vault|station warehouse/i.test(item.typeName)&&!/blueprint/i.test(item.typeName));
  const parent=byId.get(path[path.length-1]);
  const list=parent?children.get(parent.id)??[]:[];
  const close=()=>setPath([]);
  const events=(item:T,mobile=false)=>canOpen(item)?{
    title:'Double-click or press Enter to open',
    onDoubleClick:()=>setPath([item.id]),
    onClick:(event:React.MouseEvent)=>{if(mobile || event.detail===0 || window.matchMedia('(pointer: coarse)').matches) setPath([item.id])},
  }:{onClick:()=>inspect?.(item)};
  const label=(item:T)=>canOpen(item)?' ▸ '+(children.get(item.id)?.length??0):'';
  const overlay=<Dialog open={!!parent} onOpenChange={open=>{if(!open)close()}}>
    {parent && <DialogContent className="sm:max-w-xl">
      <DialogTitle className="flex items-center gap-3 pr-6"><TypeIcon id={parent.typeId}/>{parent.customName||parent.typeName}</DialogTitle>
      <DialogDescription>Contents · {list.length} stacks · #{parent.id}</DialogDescription>
      {path.length>1 && <button className="text-left text-sm text-primary" onClick={()=>setPath(path.slice(0,-1))}>← Back to parent</button>}
      <div key={parent.id} className="max-h-[55vh] overflow-auto divide-y rounded-md border">
        {!list.length && <p className="p-4 text-sm text-muted-foreground">No contents in the synced inventory.</p>}
        {list.map(item=><button key={item.id} className="flex items-center w-full gap-3 p-2 text-left text-sm enabled:hover:bg-muted"
          disabled={!canOpen(item)&&!inspect} onClick={()=>{
            if(canOpen(item)) setPath([...path,item.id]);
            else {close();inspect?.(item)}
          }}>
          <TypeIcon id={item.typeId}/><span className="flex-1">{item.customName||item.typeName}{label(item)}</span>
          <span className="tabular-nums">× {item.quantity.toLocaleString()}</span>
        </button>)}
      </div>
    </DialogContent>}
  </Dialog>;
  return {overlay,events,label,byId,close};
}
