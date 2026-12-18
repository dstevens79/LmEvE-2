import { TypeIcon } from '@/components/ContainerContents';
import { fetchAssets } from '@/lib/corp-data';
import React, { useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { useKV } from '@/lib/kv';
import { useAuth } from '@/lib/auth-provider';
import { useLMeveData } from '@/lib/LMeveDataContext';
import {
  Planet,
  Package,
  Truck,
  Plus,
  Trash,
  CurrencyDollar,
  TrendUp,
  CheckCircle,
  ArrowsClockwise,
  Gear,
  Users
} from '@phosphor-icons/react';

interface PIComponentTier {
  tier: number;
  name: string;
  components: PIComponent[];
}

interface PIComponent {
  typeId: number;
  name: string;
  tier: number;
  icon?: string;
}

interface PIAssignment {
  hourly?: number|null;
  checked?: string;
  id: string;
  pilotId: string;
  pilotName: string;
  characterId?: string;
  componentTypeId: number;
  componentName: string;
  componentTier: number;
  monthlyQuota: number;
  payoutPerUnit: number;
  assignedDate: string;
  status: 'active' | 'paused' | 'inactive';
}

interface PIDelivery {
  id: string;
  assignmentId: string;
  pilotId: string;
  pilotName: string;
  characterId?: string;
  componentTypeId: number;
  componentName: string;
  quantity: number;
  deliveryDate: string;
  verifiedByESI: boolean;
  payoutAmount: number;
  notes?: string;
  esiItemId?: number;
  hangarDivision?: number;
}

interface PlanetaryInteractionProps {
  isMobileView?: boolean;
}

const fmt=(n:number)=>n.toLocaleString(undefined,{maximumFractionDigits:1});

export function PlanetaryInteraction(_props: PlanetaryInteractionProps) {
  const { user, getRegisteredCorporations } = useAuth();
  const managedCorp = getRegisteredCorporations().find(c => c.isActive && c.corporationId === user?.corporationId);
  const storageScope = user?.corporationId ? "corp:" + user.corporationId : "pilot:" + (user?.id ?? "anonymous");
  const { members, refreshMembers, reportCache } = useLMeveData();
  
  const [legacy] = useKV<PIAssignment[]>(storageScope + ':pi-assignments', []);
  const [piAssignments,setRows]=useState<PIAssignment[]>([]);
  const [types,setTypes]=useState<PIComponent[]>([]);
  const [canManage,setManager]=useState(false);
  const [pending,setPending]=useState(false);
  const [piError,setError]=useState('');
  const PI_COMPONENT_TIERS:PIComponentTier[]=['Raw materials','Basic','Refined','Specialized','Advanced'].map((name,tier)=>({
    name:name+' · Tier '+tier,tier,components:types.filter(t=>t.tier===tier),
  }));
  const serial=React.useRef(0);
  const piRequest=async(action:string,payload:object={},force=false)=>{
    const current=++serial.current;
    setPending(true); setError('');
    try{
      const send=()=>fetch('/api/lmeve/pi-work.php',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action,...payload,corporationId:managedCorp?.corporationId}),signal:AbortSignal.timeout(action==='sync'?90000:15000)});
      const request=async()=>{
      let res=await send();
      if(action==='sync' && res.status===401){
        const refresh=await fetch('/api/auth/esi/refresh.php',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(18000)});
        if(refresh.ok) res=await send();
      }
      const data=await res.json();
      if(!res.ok||!data.ok) throw new Error(data.error||'Could not load PI assignments');
        return data as {rows:PIAssignment[];types:PIComponent[];canManage:boolean;deliveries:PIDelivery[];defaults:Record<number,{defaultRate:number}>;hangar:typeof deliveryHangarConfig};
      };
      const apply=(data:Awaited<ReturnType<typeof request>>)=>{
        if(serial.current===current){setRows(data.rows);setTypes(data.types);setManager(data.canManage);setPiDeliveries(data.deliveries ?? []);setPiPayoutRates(data.defaults ?? {});if(data.hangar)setDeliveryHangarConfig(data.hangar)}
      };
      if(action==='list') apply(await reportCache.read('pi',request,force,apply));
      else {apply(await request());reportCache.edited('pi')}
      if(action==='sync') toast.success('Saved colony output estimates');
      return true;
    }catch(e){setError(e instanceof Error?e.message:'PI request failed');return false;}
    finally{setPending(false);}
  };
  React.useEffect(()=>{
    if(managedCorp){ void piRequest('list'); void refreshMembers(); }
  },[managedCorp?.corporationId,reportCache]);
  const [oldDeliveries] = useKV<PIDelivery[]>(storageScope + ':pi-deliveries', []);
  const [piDeliveries,setPiDeliveries]=useState<PIDelivery[]>([]);
  const [hangarItems, setHangarItems] = useState<{ id: string; name: string; quantity: number }[] | null>(null);
  const [lastSyncTime, setLastSyncTime] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);
  const [deliveryHangarConfig, setDeliveryHangarConfig] = useState({
    hangarDivision: 2,
    hangarName: ''
  });
  const [divisionNames, setDivisionNames] = useState<Record<number, string>>({});
  const division = deliveryHangarConfig.hangarDivision;
  React.useEffect(() => {
    setHangarItems(null);
    setLastSyncTime('');
  }, [division]);
  const [piPayoutRates, setPiPayoutRates] = useState<Record<number,{defaultRate:number}>>({});
  const [activeTab, setActiveTab] = useState<'my-pi' | 'management' | 'administration'>('my-pi');
  const [showAssignDialog, setShowAssignDialog] = useState(false);
  const [showDeliveryDialog, setShowDeliveryDialog] = useState(false);
  
  const [newAssignment, setNewAssignment] = useState({
    pilotId: '',
    componentTypeId: 0,
    componentName: '',
    componentTier: 0,
    monthlyQuota: 0,
    payoutPerUnit: 0
  });
  
  const [newDelivery, setNewDelivery] = useState({
    assignmentId: '',
    quantity: 0,
    notes: ''
  });
  
  const [editingRates, setEditingRates] = useState<{[key: number]: number}>({});

  const demoAssignment = (id: string) => /^pi-00[1-3]$/.test(id);
  const localOnly=legacy.filter(a=>!demoAssignment(a.id)&&!piAssignments.some(b=>Number(a.pilotId)===Number(b.pilotId)&&a.componentName===b.componentName));
  const getUserAssignments = () => {
    return piAssignments.filter(assignment => 
      Number(assignment.characterId) === user?.characterId
    );
  };

  const getDeliveriesForAssignment = (assignmentId: string) => {
    return piDeliveries.filter(d => d.assignmentId === assignmentId);
  };

  const getDeliveriesThisMonth = (assignmentId: string) => {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    return piDeliveries.filter(d => 
      d.assignmentId === assignmentId && 
      new Date(d.deliveryDate) >= startOfMonth
    );
  };

  const getTotalDelivered = (assignmentId: string) => {
    return getDeliveriesForAssignment(assignmentId)
      .reduce((sum, d) => sum + d.quantity, 0);
  };

  const getMonthlyDelivered = (assignmentId: string) => {
    return getDeliveriesThisMonth(assignmentId)
      .reduce((sum, d) => sum + d.quantity, 0);
  };

  const getTotalPayout = (assignmentId: string) => {
    return getDeliveriesForAssignment(assignmentId)
      .reduce((sum, d) => sum + d.payoutAmount, 0);
  };

  const getMonthlyPayout = (assignmentId: string) => {
    return getDeliveriesThisMonth(assignmentId)
      .reduce((sum, d) => sum + d.payoutAmount, 0);
  };

  const formatISK = (amount: number) => {
    if (amount === undefined || amount === null || isNaN(amount)) return '0 ISK';
    if (amount >= 1000000000) {
      return `${(amount / 1000000000).toFixed(2)}B ISK`;
    } else if (amount >= 1000000) {
      return `${(amount / 1000000).toFixed(2)}M ISK`;
    } else if (amount >= 1000) {
      return `${(amount / 1000).toFixed(1)}K ISK`;
    }
    return `${amount.toLocaleString()} ISK`;
  };

  const formatNumber = (num: number) => {
    if (num === undefined || num === null || isNaN(num)) return '0';
    return num.toLocaleString();
  };

  const syncHangarDeliveries = async () => {
    if (!managedCorp) {
      toast.error('Authentication required to sync deliveries');
      return;
    }

    setIsSyncing(true);
    
    try {
      const deliveryAssets = await fetchAssets(managedCorp.corporationId, division);
      const name = deliveryAssets.find(a => a.hangar)?.hangar;
      if (name) setDivisionNames(prev => ({ ...prev, [division]: name }));
      toast.info(deliveryAssets.length
        ? `Loaded ${deliveryAssets.length} visible stacks from the delivery hangar`
        : 'No visible stock in the delivery hangar');
      setLastSyncTime(new Date().toISOString());
      setHangarItems(deliveryAssets.map(asset => ({
        id: asset.id,
        name: asset.typeName,
        quantity: asset.quantity,
      })));
    } catch (error) {
      console.error('❌ Error syncing hangar deliveries:', error);
      toast.error('Failed to sync deliveries. Check console for details.');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleCreateAssignment = async () => {
    if (!newAssignment.pilotId || !newAssignment.componentName || newAssignment.monthlyQuota <= 0) {
      toast.error('Please fill in all required fields');
      return;
    }

    const pilot = members?.find(m => String(m.characterId) === newAssignment.pilotId);
    
    const assignment: PIAssignment = {
      id: `pi-${Date.now()}`,
      pilotId: newAssignment.pilotId,
      pilotName: pilot?.characterName || 'Unknown Pilot',
      characterId: newAssignment.pilotId,
      componentTypeId: newAssignment.componentTypeId,
      componentName: newAssignment.componentName,
      componentTier: newAssignment.componentTier,
      monthlyQuota: newAssignment.monthlyQuota,
      payoutPerUnit: newAssignment.payoutPerUnit,
      assignedDate: new Date().toISOString(),
      status: 'active'
    };

    if(!await piRequest('create',assignment)) return;
    
    setNewAssignment({
      pilotId: '',
      componentTypeId: 0,
      componentName: '',
      componentTier: 0,
      monthlyQuota: 0,
      payoutPerUnit: 0
    });
    
    setShowAssignDialog(false);
    toast.success(`PI assignment created for ${pilot?.characterName}`);
  };

  const deliveryKey=React.useRef('');
  const handleRecordDelivery = async () => {
    if (!newDelivery.assignmentId || newDelivery.quantity <= 0) {
      toast.error('Please select an assignment and enter a valid quantity');
      return;
    }

    const assignment = piAssignments.find(a => a.id === newDelivery.assignmentId);
    if (!assignment) {
      toast.error('Assignment not found');
      return;
    }

    if (!deliveryKey.current) deliveryKey.current=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
    if (!await piRequest('deliver',{...newDelivery,id:assignment.id,requestId:deliveryKey.current})) return;
    deliveryKey.current='';
    setNewDelivery({
      assignmentId: '',
      quantity: 0,
      notes: ''
    });
    
    setShowDeliveryDialog(false);
    toast.success('Delivery recorded');
  };

  const handleDeleteAssignment = async (assignmentId: string) => {
    if (confirm('Are you sure you want to delete this assignment? Pause it instead if deliveries exist.')) {
      if (!await piRequest('delete',{id:assignmentId})) return;
      toast.success('Assignment deleted');
    }
  };

  const userAssignments = getUserAssignments();
  const today=new Date();
  const days=new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth()+1,0)).getUTCDate();

  const totalMonthlyPayout = piDeliveries
    .filter(d => {
      const now = new Date();
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      return new Date(d.deliveryDate) >= startOfMonth;
    })
    .reduce((sum, d) => sum + d.payoutAmount, 0);

  const totalAllTimePayout = piDeliveries.reduce((sum, d) => sum + d.payoutAmount, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          
        </div>
        
        <div className="flex flex-wrap gap-2">
          {managedCorp && (
            <Button 
              onClick={syncHangarDeliveries} 
              variant="outline"
              disabled={isSyncing}
              className="border-accent/30 hover:bg-accent/10"
            >
              <ArrowsClockwise size={16} className={`mr-2 ${isSyncing ? 'animate-spin' : ''}`} />
              {isSyncing ? 'Syncing...' : 'Refresh Hangar'}
            </Button>
          )}
          {canManage && (
            <Button onClick={() => setShowAssignDialog(true)} className="bg-accent hover:bg-accent/90">
              <Plus size={16} className="mr-2" />
              Assign PI
            </Button>
          )}
          {canManage && <Button onClick={() => setShowDeliveryDialog(true)} variant="outline">
            <Truck size={16} className="mr-2" />
            Manual Entry
          </Button>}
          {canManage && oldDeliveries.length>0 && <p>{oldDeliveries.length} earlier browser entries excluded from totals. Reconcile them before paying.</p>}
        </div>
      </div>

      {managedCorp && <section className="overflow-hidden rounded-lg border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm max-sm:text-xs max-sm:[&_td]:p-1.5 max-sm:[&_th]:p-1.5 max-sm:[&_img]:hidden max-sm:[&_small]:hidden">
            <thead className="bg-muted/40 text-muted-foreground">
              <tr><th className="p-3">Pilot</th><th className="p-3">Assigned PI</th>
                <th className="p-3 text-right">Est. units / mo</th><th className="p-3">Output</th></tr>
            </thead>
            <tbody className="divide-y">
              {piAssignments.map(a=>{
                const rate=a.status==='active'?a.hourly:null;
                const status=a.status!=='active'?a.status:rate==null?(a.checked?'Sync expired':'Awaiting pilot sync'):rate>0?'Matching output':'No matching output';
                return <tr key={a.id} className="hover:bg-muted/20">
                  <th scope="row" className="p-3 font-medium">{a.pilotName}</th>
                  <td className="p-3"><div className="flex items-center gap-2"><TypeIcon id={a.componentTypeId}/>{a.componentName}</div></td>
                  <td className="p-3 text-right tabular-nums font-medium">{rate==null?'—':Math.round(rate*24*days).toLocaleString()}</td>
                  <td className="p-3" title={a.checked?'Last pilot sync '+a.checked+' UTC':undefined}>
                    <span className={rate==null?'text-muted-foreground':rate>0?'text-emerald-400':'text-red-400'}>{status}</span>
                    {rate!=null && rate>0 && <small className="block text-muted-foreground">{fmt(rate)}/hr · {fmt(rate*24)}/day · {fmt(rate*168)}/week</small>}
                  </td>
                </tr>
              })}
            </tbody>
          </table>
        </div>
        {!piAssignments.length && !piError && <p className="p-4 text-sm text-muted-foreground">{pending?'Checking assignments…':'No PI assignments yet.'}</p>}
        <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2 text-xs text-muted-foreground">
          <span className="mr-auto">Projected over {days} days at the last routed rate. Snapshots expire after 24 hours.</span>
          <Button size="sm" variant="outline" disabled={pending} onClick={()=>void piRequest('list',{},true)}>Reload assignments</Button>
          {user?.scopes?.includes('esi-planets.manage_planets.v1') ?
            <Button size="sm" disabled={pending} onClick={()=>void piRequest('sync')}>Sync my planets</Button> :
            <span>Authorize PI in Personal ESI to share output.</span>}
        </div>
        {piError && <p role="alert" className="p-3 text-sm text-amber-400">{piError}</p>}
        {canManage && localOnly.map(a=><Button key={a.id} disabled={pending} variant="outline" onClick={()=>{
          const type=types.find(t=>t.name===a.componentName);
          if(type) void piRequest('create',{...a,componentTypeId:type.typeId});else setError('Choose a valid PI component.');
        }}>Import local assignment · {a.pilotName} · {a.componentName}</Button>)}
      </section>}
      {!managedCorp && <p className="text-muted-foreground">Sign in with a pilot in a registered corporation to see PI assignments.</p>}

      {hangarItems && (
        <Card>
          <CardHeader><CardTitle>Delivery Hangar Stock</CardTitle></CardHeader>
          <CardContent>
            {hangarItems.length === 0 ? (
              <p className="text-muted-foreground">No stock is visible in this division.</p>
            ) : (
              <ul className="max-h-64 space-y-1 overflow-y-auto">
                {hangarItems.map(item => <li key={item.id}>{item.name} · {item.quantity.toLocaleString()}</li>)}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {lastSyncTime && (
        <div className="text-sm text-muted-foreground">
          Hangar last checked: {new Date(lastSyncTime).toLocaleString()}
        </div>
      )}

      {managedCorp && <details className="rounded-lg border p-3">
        <summary className="cursor-pointer text-sm font-medium">{canManage?'Deliveries, payouts and assignment settings':'My deliveries and payouts'}</summary>
      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as any)}>
        <TabsList className="flex w-full mt-3">
          <TabsTrigger value="my-pi">My payouts</TabsTrigger>
          {canManage && <TabsTrigger value="management">Deliveries</TabsTrigger>}
          {canManage && <TabsTrigger value="administration">Administration</TabsTrigger>}
        </TabsList>

        <TabsContent value="my-pi" className="space-y-6 mt-6">
          {userAssignments.length === 0 ? (
            <Card>
              <CardContent className="p-12 text-center">
                <Planet size={48} className="mx-auto text-muted-foreground mb-4" />
                <h3 className="text-lg font-semibold mb-2">No PI Assignments</h3>
                <p className="text-muted-foreground">
                  You don't have any planetary interaction assignments yet.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-6">
              {userAssignments.map((assignment) => {
                const monthlyDelivered = getMonthlyDelivered(assignment.id);
                const totalDelivered = getTotalDelivered(assignment.id);
                const monthlyPayout = getMonthlyPayout(assignment.id);
                const totalPayout = getTotalPayout(assignment.id);
                const characterImageUrl = assignment.characterId 
                  ? `https://images.evetech.net/characters/${assignment.characterId}/portrait?size=128`
                  : null;

                return (
                  <Card key={assignment.id}>
                    <CardHeader>
                      <div className="flex items-center gap-4">
                        {characterImageUrl && (
                          <img 
                            src={characterImageUrl}
                            alt={assignment.pilotName}
                            className="w-16 h-16 rounded-full border-2 border-accent/30"
                            onError={(e) => {
                              (e.target as HTMLImageElement).style.display = 'none';
                            }}
                          />
                        )}
                        <div className="flex-1">
                          <CardTitle className="flex items-center gap-2">
                            <Package size={20} />
                            {assignment.componentName}
                            <Badge variant="secondary" className="ml-2">
                              Tier {assignment.componentTier}
                            </Badge>
                            {getDeliveriesForAssignment(assignment.id).some(d => d.verifiedByESI) && (
                              <Badge variant="secondary" className="ml-2 bg-green-400/20 text-green-400 border-green-400/30">
                                <CheckCircle size={12} className="mr-1" />
                                ESI Verified
                              </Badge>
                            )}
                          </CardTitle>
                          <CardDescription>
                            Assigned on {new Date(assignment.assignedDate).toLocaleDateString()}
                          </CardDescription>
                        </div>
                        <Badge 
                          className={
                            assignment.status === 'active' 
                              ? 'bg-green-400/20 text-green-400 border-green-400/30' 
                              : 'bg-gray-400/20 text-gray-400 border-gray-400/30'
                          }
                        >
                          {assignment.status.toUpperCase()}
                        </Badge>
                      </div>
                    </CardHeader>
                    <CardContent>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                        <div>
                          <p className="text-muted-foreground">This Month</p>
                          <p className="text-lg font-bold text-accent">{formatNumber(monthlyDelivered)}</p>
                          <p className="text-xs text-muted-foreground">
                            / {formatNumber(assignment.monthlyQuota)} quota
                          </p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">All Time</p>
                          <p className="text-lg font-bold">{formatNumber(totalDelivered)}</p>
                          <p className="text-xs text-muted-foreground">total delivered</p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">Monthly Income</p>
                          <p className="text-lg font-bold text-accent">{formatISK(monthlyPayout)}</p>
                          <p className="text-xs text-muted-foreground">
                            @ {formatISK(assignment.payoutPerUnit)}/unit
                          </p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">Total Income</p>
                          <p className="text-lg font-bold">{formatISK(totalPayout)}</p>
                          <p className="text-xs text-muted-foreground">all time</p>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>

        {canManage && (
          <TabsContent value="management" className="space-y-6 mt-6">
            <Card>
              <CardHeader>
                <CardTitle>Recent Deliveries</CardTitle>
                <CardDescription>
                  Latest PI deliveries from all pilots
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  {[...piDeliveries]
                    .sort((a, b) => new Date(b.deliveryDate).getTime() - new Date(a.deliveryDate).getTime())
                    .slice(0, 20)
                    .map((delivery) => {
                      const characterImageUrl = delivery.characterId 
                        ? `https://images.evetech.net/characters/${delivery.characterId}/portrait?size=32`
                        : null;

                      return (
                        <div key={delivery.id} className="flex items-center gap-3 p-3 border border-border rounded-lg hover:bg-muted/30 transition-colors">
                          {characterImageUrl && (
                            <img 
                              src={characterImageUrl}
                              alt={delivery.pilotName}
                              className="w-8 h-8 rounded-full border border-accent/30"
                              onError={(e) => {
                                (e.target as HTMLImageElement).style.display = 'none';
                              }}
                            />
                          )}
                          <div className="flex-1">
                            <div className="flex items-center gap-2">
                              <p className="font-medium">{delivery.pilotName}</p>
                              {delivery.verifiedByESI && (
                                <Badge variant="secondary" className="text-xs bg-green-400/20 text-green-400 border-green-400/30">
                                  <CheckCircle size={10} className="mr-1" />
                                  ESI
                                </Badge>
                              )}
                            </div>
                            <p className="text-sm text-muted-foreground">
                              {delivery.componentName} × {formatNumber(delivery.quantity)}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="font-bold text-accent">{formatISK(delivery.payoutAmount)}</p>
                            <p className="text-xs text-muted-foreground">
                              {new Date(delivery.deliveryDate).toLocaleDateString()}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  {piDeliveries.length === 0 && (
                    <div className="text-center py-8 text-muted-foreground">
                      No deliveries recorded yet
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        )}

        {canManage && (
          <TabsContent value="administration" className="space-y-6 mt-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Gear size={20} />
                  Delivery Hangar Configuration
                </CardTitle>
                <CardDescription>
                  Configure which corporation hangar division to monitor for PI deliveries
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <Label>Hangar Division</Label>
                    <Select 
                      disabled={isSyncing}
                      value={deliveryHangarConfig.hangarDivision.toString()}
                      onValueChange={(value) => setDeliveryHangarConfig(prev => ({
                        ...prev,
                        hangarName: '', hangarDivision: parseInt(value)
                      }))}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {[1, 2, 3, 4, 5, 6, 7].map(div => (
                          <SelectItem key={div} value={div.toString()}>
                            Division {div}{divisionNames[div] && ' · ' + divisionNames[div]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground mt-1">
                      Corporation hangar division number to monitor
                    </p>
                  </div>

                  <div>
                    <Label>Hangar Name</Label>
                    <Input
                      value={divisionNames[division] || deliveryHangarConfig.hangarName}
                      readOnly={!!divisionNames[division]}
                      onChange={(e) => setDeliveryHangarConfig(prev => ({
                        ...prev,
                        hangarName: e.target.value
                      }))}
                      placeholder="e.g., Industry Deliveries"
                    />
                    <p className="text-xs text-muted-foreground mt-1">
                      Display name for reference
                    </p>
                  </div>
                </div>

                <div className="p-4 bg-accent/5 border border-accent/30 rounded-lg">
                  <div className="flex items-start gap-3">
                    <CheckCircle size={20} className="text-accent mt-0.5" />
                    <div>
                      <p className="font-medium text-accent">Current Configuration</p>
                      <p className="text-sm text-muted-foreground mt-1">
                        Monitoring <strong>{divisionNames[division] || deliveryHangarConfig.hangarName || 'Division ' + division}</strong>{' '}
                        for PI component deliveries. Refresh Hangar shows the latest synced stock.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <Button 
                    onClick={async () => {
                      if(await piRequest('hangar',deliveryHangarConfig)) toast.success('Hangar configuration saved');
                    }}
                    className="bg-accent hover:bg-accent/90"
                  >
                    Save Configuration
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <CurrencyDollar size={20} />
                  PI Component Payout Rates
                </CardTitle>
                <CardDescription>
                  Set default payout rates per unit for PI components (can be overridden per assignment)
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {PI_COMPONENT_TIERS.map((tier) => (
                    <div key={tier.tier}>
                      <h4 className="font-semibold text-sm mb-3 text-muted-foreground">{tier.name}</h4>
                      <div className="grid gap-3">
                        {tier.components.map((component) => {
                          const existingRate = piPayoutRates[component.typeId];
                          const editingRate = editingRates[component.typeId] ?? (existingRate?.defaultRate || 0);
                          
                          return (
                            <div key={component.typeId} className="flex items-center gap-4 p-3 border border-border rounded-lg">
                              <div className="flex-1">
                                <p className="font-medium">{component.name}</p>
                                <p className="text-xs text-muted-foreground">Type ID: {component.typeId}</p>
                              </div>
                              
                              <div className="flex items-center gap-2">
                                <Input
                                  type="number"
                                  value={editingRate}
                                  onChange={(e) => setEditingRates(prev => ({
                                    ...prev,
                                    [component.typeId]: parseInt(e.target.value) || 0
                                  }))}
                                  placeholder="ISK per unit"
                                  className="w-32"
                                />
                                <span className="text-sm text-muted-foreground">ISK/unit</span>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={async () => {
                                    if(await piRequest('rate',{typeId:component.typeId,rate:editingRate})) toast.success(`Rate updated for ${component.name}`);
                                  }}
                                  disabled={editingRate === (existingRate?.defaultRate || 0)}
                                >
                                  Save
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Users size={20} />
                  Pilot Assignment Management
                </CardTitle>
                <CardDescription>
                  Assign PI components to corporation pilots for production and delivery tracking
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="flex justify-between items-center">
                    <p className="text-sm text-muted-foreground">
                      {piAssignments.filter(a => a.status === 'active').length} active assignments
                    </p>
                    <Button 
                      onClick={() => setShowAssignDialog(true)}
                      className="bg-accent hover:bg-accent/90"
                    >
                      <Plus size={16} className="mr-2" />
                      New Assignment
                    </Button>
                  </div>

                  <div className="space-y-3">
                    {piAssignments.length === 0 ? (
                      <div className="text-center py-12 text-muted-foreground">
                        <Package size={48} className="mx-auto mb-3 opacity-50" />
                        <p>No PI assignments created yet</p>
                        <p className="text-sm mt-1">Click "New Assignment" to assign PI components to pilots</p>
                      </div>
                    ) : (
                      piAssignments.map((assignment) => {
                        const monthlyDelivered = getMonthlyDelivered(assignment.id);
                        const monthlyProgress = assignment.monthlyQuota > 0 
                          ? (monthlyDelivered / assignment.monthlyQuota) * 100 
                          : 0;
                        const characterImageUrl = assignment.characterId 
                          ? `https://images.evetech.net/characters/${assignment.characterId}/portrait?size=64`
                          : null;

                        return (
                          <div key={assignment.id} className="p-4 border border-border rounded-lg">
                            <div className="flex items-start gap-4">
                              {characterImageUrl && (
                                <img 
                                  src={characterImageUrl}
                                  alt={assignment.pilotName}
                                  className="w-12 h-12 rounded-full border-2 border-accent/30"
                                  onError={(e) => {
                                    (e.target as HTMLImageElement).style.display = 'none';
                                  }}
                                />
                              )}
                              
                              <div className="flex-1">
                                <div className="flex items-center justify-between mb-2">
                                  <div>
                                    <p className="font-medium">{assignment.pilotName}</p>
                                    <p className="text-sm text-muted-foreground">
                                      {assignment.componentName} (Tier {assignment.componentTier})
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <Badge 
                                      className={
                                        assignment.status === 'active' 
                                          ? 'bg-green-400/20 text-green-400 border-green-400/30' 
                                          : 'bg-gray-400/20 text-gray-400 border-gray-400/30'
                                      }
                                    >
                                      {assignment.status.toUpperCase()}
                                    </Badge>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => {
                                        void piRequest(assignment.status==='active'?'pause':'activate',{id:assignment.id});
                                      }}
                                    >
                                      {assignment.status === 'active' ? 'Pause' : 'Activate'}
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => handleDeleteAssignment(assignment.id)}
                                    >
                                      <Trash size={14} />
                                    </Button>
                                  </div>
                                </div>

                                <div className="grid grid-cols-4 gap-4 mb-3">
                                  <div>
                                    <p className="text-xs text-muted-foreground">Monthly Quota</p>
                                    <p className="font-medium">{formatNumber(assignment.monthlyQuota)}</p>
                                  </div>
                                  <div>
                                    <p className="text-xs text-muted-foreground">Delivered</p>
                                    <p className="font-medium text-accent">{formatNumber(monthlyDelivered)}</p>
                                  </div>
                                  <div>
                                    <p className="text-xs text-muted-foreground">Rate</p>
                                    <p className="font-medium">{formatISK(assignment.payoutPerUnit)}/unit</p>
                                  </div>
                                  <div>
                                    <p className="text-xs text-muted-foreground">Monthly Payout</p>
                                    <p className="font-medium text-accent">{formatISK(getMonthlyPayout(assignment.id))}</p>
                                  </div>
                                </div>

                                <div className="space-y-1">
                                  <div className="flex justify-between text-xs text-muted-foreground">
                                    <span>Progress</span>
                                    <span>{monthlyProgress.toFixed(1)}%</span>
                                  </div>
                                  <div className="w-full bg-muted rounded-full h-2">
                                    <div 
                                      className={`h-2 rounded-full transition-all ${
                                        monthlyProgress >= 100 
                                          ? 'bg-green-400' 
                                          : monthlyProgress >= 75 
                                          ? 'bg-accent' 
                                          : 'bg-yellow-400'
                                      }`}
                                      style={{ width: `${Math.min(monthlyProgress, 100)}%` }}
                                    />
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <TrendUp size={20} />
                  PI Payout Summary
                </CardTitle>
                <CardDescription>
                  Payouts calculated from recorded PI deliveries
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <div className="p-4 bg-muted/50 rounded-lg">
                    <p className="text-xs text-muted-foreground">This Month</p>
                    <p className="text-2xl font-bold text-accent">{formatISK(totalMonthlyPayout)}</p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {piDeliveries.filter(d => {
                        const now = new Date();
                        const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
                        return new Date(d.deliveryDate) >= startOfMonth;
                      }).length} deliveries
                    </p>
                  </div>
                  
                  <div className="p-4 bg-muted/50 rounded-lg">
                    <p className="text-xs text-muted-foreground">All Time</p>
                    <p className="text-2xl font-bold">{formatISK(totalAllTimePayout)}</p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {piDeliveries.length} deliveries
                    </p>
                  </div>

                  <div className="p-4 bg-muted/50 rounded-lg">
                    <p className="text-xs text-muted-foreground">ESI Verified</p>
                    <p className="text-2xl font-bold text-green-400">
                      {piDeliveries.filter(d => d.verifiedByESI).length}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {((piDeliveries.filter(d => d.verifiedByESI).length / Math.max(piDeliveries.length, 1)) * 100).toFixed(0)}% verified
                    </p>
                  </div>

                  <div className="p-4 bg-muted/50 rounded-lg">
                    <p className="text-xs text-muted-foreground">Active Pilots</p>
                    <p className="text-2xl font-bold">{new Set(piAssignments.filter(a => a.status === 'active').map(a => a.pilotId)).size}</p>
                    <p className="text-xs text-muted-foreground mt-1">
                      producing PI
                    </p>
                  </div>
                </div>


              </CardContent>
            </Card>
          </TabsContent>
        )}
      </Tabs>
      </details>}

      <Dialog open={showAssignDialog} onOpenChange={setShowAssignDialog}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Assign PI Component</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Pilot</Label>
              <Select 
                value={newAssignment.pilotId} 
                onValueChange={(value) => setNewAssignment(prev => ({ ...prev, pilotId: value }))}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select pilot" />
                </SelectTrigger>
                <SelectContent>
                  {members?.map((member) => (
                    <SelectItem key={member.characterId} value={String(member.characterId)}>
                      {member.characterName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label>PI Component</Label>
              <Select 
                value={newAssignment.componentName ? newAssignment.componentTier+'|'+newAssignment.componentName : ''}
                onValueChange={(value) => {
                  const [tier, name] = value.split('|');
                  const component = PI_COMPONENT_TIERS
                    .find(t => t.tier === parseInt(tier))
                    ?.components.find(c => c.name === name);
                  
                  if (component) {
                    const defaultRate = piPayoutRates[component.typeId]?.defaultRate || 0;
                    setNewAssignment(prev => ({
                      ...prev,
                      componentTypeId: component.typeId,
                      componentName: component.name,
                      componentTier: component.tier,
                      payoutPerUnit: defaultRate
                    }));
                  }
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select component" />
                </SelectTrigger>
                <SelectContent>
                  {PI_COMPONENT_TIERS.map((tier) => (
                    <React.Fragment key={tier.tier}>
                      <div className="px-2 py-1.5 text-sm font-semibold text-muted-foreground">
                        {tier.name}
                      </div>
                      {tier.components.map((component) => (
                        <SelectItem 
                          key={component.typeId} 
                          value={`${tier.tier}|${component.name}`}
                        >
                          {component.name}
                          {piPayoutRates[component.typeId] && (
                            <span className="text-xs text-muted-foreground ml-2">
                              ({formatISK(piPayoutRates[component.typeId].defaultRate)}/unit)
                            </span>
                          )}
                        </SelectItem>
                      ))}
                    </React.Fragment>
                  ))}
                </SelectContent>
              </Select>
              {newAssignment.componentTypeId > 0 && piPayoutRates[newAssignment.componentTypeId] && (
                <p className="text-xs text-muted-foreground mt-1">
                  Default rate: {formatISK(piPayoutRates[newAssignment.componentTypeId].defaultRate)}/unit
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>Monthly Quota</Label>
                <Input
                  type="number"
                  value={newAssignment.monthlyQuota}
                  onChange={(e) => setNewAssignment(prev => ({ 
                    ...prev, 
                    monthlyQuota: parseInt(e.target.value) || 0 
                  }))}
                  placeholder="e.g., 10000"
                />
              </div>
              <div>
                <Label>Payout Per Unit (ISK)</Label>
                <Input
                  type="number"
                  value={newAssignment.payoutPerUnit}
                  onChange={(e) => setNewAssignment(prev => ({ 
                    ...prev, 
                    payoutPerUnit: parseInt(e.target.value) || 0 
                  }))}
                  placeholder="e.g., 45000"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-4">
              <Button variant="outline" onClick={() => setShowAssignDialog(false)}>
                Cancel
              </Button>
              <Button disabled={pending} onClick={handleCreateAssignment}>
                Create Assignment
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showDeliveryDialog} onOpenChange={setShowDeliveryDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Manual PI Delivery Entry</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="p-3 bg-muted/50 rounded-lg border border-border">
              <p className="text-xs text-muted-foreground">
                Select the pilot assignment and record the delivered quantity.
              </p>
            </div>
            <div>
              <Label>Assignment</Label>
              <Select 
                value={newDelivery.assignmentId}
                onValueChange={(value) => setNewDelivery(prev => ({ ...prev, assignmentId: value }))}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select assignment" />
                </SelectTrigger>
                <SelectContent>
                  {userAssignments.map((assignment) => (
                    <SelectItem key={assignment.id} value={assignment.id}>
                      {assignment.componentName} ({assignment.pilotName})
                    </SelectItem>
                  ))}
                  {canManage && piAssignments.filter(a => !userAssignments.find(u => u.id === a.id)).map((assignment) => (
                    <SelectItem key={assignment.id} value={assignment.id}>
                      {assignment.componentName} ({assignment.pilotName})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label>Quantity Delivered</Label>
              <Input
                type="number"
                value={newDelivery.quantity}
                onChange={(e) => setNewDelivery(prev => ({ 
                  ...prev, 
                  quantity: parseInt(e.target.value) || 0 
                }))}
                placeholder="e.g., 1000"
              />
            </div>

            <div>
              <Label>Notes (Optional)</Label>
              <Input
                value={newDelivery.notes}
                onChange={(e) => setNewDelivery(prev => ({ ...prev, notes: e.target.value }))}
                placeholder="Delivery notes..."
              />
            </div>

            {newDelivery.assignmentId && newDelivery.quantity > 0 && (
              <div className="p-4 bg-muted/50 rounded-lg">
                <p className="text-sm text-muted-foreground">Payout Preview</p>
                <p className="text-2xl font-bold text-accent">
                  {formatISK(
                    newDelivery.quantity * 
                    (piAssignments.find(a => a.id === newDelivery.assignmentId)?.payoutPerUnit || 0)
                  )}
                </p>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-4">
              <Button variant="outline" onClick={() => setShowDeliveryDialog(false)}>
                Cancel
              </Button>
              <Button disabled={pending} onClick={handleRecordDelivery}>
                Record Delivery
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
