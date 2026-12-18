import type { Pilot } from '@/components/manufacturing/useAssignees';
interface Task {
  id: string;
  item_name: string;
  type_id?:number;
  credited?:number;
  deliveries?:{jobId:string;units:number;delivered:string}[];
  created_at: string;
  quantity: number;
  status: 'unassigned' | 'assigned' | 'in_progress' | 'completed' | 'cancelled';
  assignee_character_id: string | null;
  assignee_name: string | null;
}

export interface WorkResponse {
  ok: boolean;
  error?: string;
  rows: Task[];
  canManage: boolean;
  roster: Pilot[];
  products?: string[];
  productIds?: number[];
  customRoles?:Record<string,string>;
  titleAccess?:boolean;
  titlesSynced?:boolean;
  synced?: string;
}

export async function requestWork(body: object, signal?: AbortSignal): Promise<WorkResponse> {
  const response = await fetch('/api/lmeve/manufacturing-tasks.php', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout('action' in body && body.action==='syncSkills'?45000:15000),
  });
  if (response.status===401 && 'action' in body && body.action==='syncSkills' && !('retry' in body)) {
    const refresh=await fetch('/api/auth/esi/refresh.php',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(18000)});
    if (refresh.ok) return requestWork({...body,retry:true});
  }
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.error || 'Manufacturing request failed');
  return result;
}

