export async function channelApi<T>(page:'discord'|'eve-mail',body:object):Promise<T>{
  const r=await fetch('/api/lmeve/'+page+'.php',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(40000)})
  const data=await r.json().catch(()=>null)
  if(!r.ok || !data?.ok)throw Error(data?.error||'Could not confirm the request. Check the last result before retrying.')
  return data
}
export const field='w-full rounded-md border border-input bg-background px-3 py-2 text-sm'
export const panel='rounded-lg border bg-card p-5 space-y-4'
