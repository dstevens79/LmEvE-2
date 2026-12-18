import { useEffect, useState } from 'react';

export interface Pilot {
  character_id: string;
  character_name: string;
  roles?: string[];
  checked?: boolean;
}

export function useAssignees(roster: Pilot[], products: string[], storageKey: string, titles: string[]) {
  const [filters, setFilters] = useState<{role: string; byRole: boolean; skilled: boolean; invent:boolean}>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) || '{}');
      const role = typeof saved.role==='string' && saved.role.startsWith('title:') ? saved.role : '';
      return { role, byRole: !!role && !!saved.byRole, skilled: !!saved.skilled, invent:!!saved.invent };
    } catch { return {role:'',byRole:false,skilled:false,invent:false}; }
  });
  function change(update: Partial<typeof filters>) {
    const next = {...filters,...update};
    setFilters(next);
    try { sessionStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* private browsing */ }
  }
  const title = titles.includes(filters.role) ? filters.role : '';
  const active = !!title && filters.byRole;
  const byRole = active ? roster.filter(p => p.roles?.includes(filters.role)) : roster;
  const items=[...new Set(products.map(s=>s.trim()).filter(Boolean))];
  const query = filters.skilled && items.length && roster.length
    ? JSON.stringify({action:'matches',products:items,invent:filters.invent}) : '';
  const [result, setResult] = useState<{query:string; ids?:Map<string,Set<string>>; labels?:Map<string,string>}>();
  useEffect(()=>{
    if (!query || query==='[]') return;
    const controller = new AbortController();
    const timer = setTimeout(async ()=>{
      try {
        const res = await fetch('/api/lmeve/manufacturing-tasks.php',{
          method:'POST',headers:{'Content-Type':'application/json'},
          body:query,
          signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])
        });
        const data = await res.json();
        if (!res.ok || !data.ok || !data.matches) throw Error();
        const ids = new Map<string,Set<string>>();
        for (const [name,matches] of Object.entries(data.matches as Record<string,string[]>))
          ids.set(name.toLowerCase(), new Set(matches.map(String)));
        if (!controller.signal.aborted) setResult({query,ids,labels:new Map(Object.entries(data.requirements||{}).map(([k,v])=>[k.toLowerCase(),String(v)]))});
      } catch { if (!controller.signal.aborted) setResult({query}); }
    },250);
    return ()=>{ clearTimeout(timer); controller.abort(); };
  },[query,roster]);
  const matches = (item:string) => result?.query===query ? result.ids?.get(item.trim().toLowerCase()) : undefined;
  function candidates(item:string) {
    if (!filters.skilled) return byRole;
    const eligible = matches(item);
    return byRole.filter(p=>p.checked && eligible?.has(String(p.character_id)));
  }
  function status(item:string) {
    if (!filters.skilled) return '';
    if (!item.trim()) return 'Choose a product to check skills.';
    if (!roster.some(p=>p.checked)) return 'No recent skill syncs.';
    if (result?.query!==query) return 'Checking skills…';
    if (!result.ids) return 'Skill check failed. Reload assignments to retry.';
    if (!matches(item)) return filters.invent?'No invention path found for this product.':'No matching manufacturing requirements. Check the product name.';
    return '';
  }
  const requirements = (item:string)=>result?.query===query ? result.labels?.get(item.trim().toLowerCase()) : undefined;
  return {filters:{...filters,role:title,byRole:active}, requirements, change, candidates, status, unknown:byRole.filter(p=>!p.checked).length};
}
