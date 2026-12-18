import { TypeIcon, useContainers } from '@/components/ContainerContents';
import { PersonalAssets } from './PersonalAssets';
import React, { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { LoginPrompt } from '@/components/LoginPrompt';
import { 
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { 
  MagnifyingGlass,
  Building,
  Cube,
  X,
  Database,
  Blueprint,
  Rocket,
  Target,
  Robot,
  Stack,
  ArrowsClockwise,
  SpinnerGap
} from '@phosphor-icons/react';
import { useAuth } from '@/lib/auth-provider';
import { TabComponentProps } from '@/lib/types';
import { useKV } from '@/lib/kv';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { hasPermission } from '@/lib/roles';
import { useLMeveData } from '@/lib/LMeveDataContext';
import { toast } from 'sonner';

interface Station {
  id: number;
  name: string;
  system?: string;
  region?: string;
  hasOffice?: boolean;
}

interface CorpHangar {
  division: number;
  name: string;
  itemCount: number;
  totalVolume: number;
  totalValue: number;
}

interface AssetItem {
  id: string;
  typeId: number;
  typeName: string;
  quantity: number;
  locationId: number;
  locationFlag?: string;
  hangar?: string;
  parentId?: string;
  customName?: string;
  containedIn?: string;
  productName?: string;
  isSingleton?: boolean;
  volume?: number;
  estimatedValue: number;
  category: string;
  group?: string;
}

interface FilterOption {
  id: string;
  label: string;
  categories: string[];
  groups?: string[];
  active: boolean;
}

// A fitted slot or cargo flag is not a corporation hangar.
function divisionFor(flag?: string) {
  if (flag === 'CorpDeliveries') return 8;
  return Number(/^CorpSAG([1-7])$/.exec(flag || '')?.[1] ?? 0);
}

function categorizeItem(typeName: string): string {
  const name = typeName.toLowerCase();
  
  if (name.includes('tritanium') || name.includes('pyerite') || name.includes('mexallon') || 
      name.includes('isogen') || name.includes('nocxium') || name.includes('zydrine') || 
      name.includes('megacyte')) return 'Mineral';
  
  if (name.includes('ore') || name.includes('veldspar') || name.includes('scordite') || 
      name.includes('pyroxeres') || name.includes('plagioclase')) return 'Ore';
  
  if (name.includes('blueprint')) return 'Blueprint';
  
  if (name.includes('frigate') || name.includes('destroyer') || name.includes('cruiser') || 
      name.includes('battlecruiser') || name.includes('battleship') || name.includes('carrier') || 
      name.includes('dreadnought')) return 'Ship';
  
  if (name.includes('ammo') || name.includes('charge') || name.includes('missile')) return 'Ammo';
  
  if (name.includes('drone')) return 'Drone';
  
  if (name.includes('component') || name.includes('parts')) return 'Component';
  
  return 'Other';
}

export function Assets(props: TabComponentProps) {
  const { user } = useAuth();
  const [scope, setScope] = useKV<'corporation' | 'personal'>('assets-inventory-scope', 'corporation');
  if (!user) return <CorporationAssets {...props} />;
  return <div className="space-y-4">
    <div className="flex gap-2" aria-label="Asset inventory">
      <Button variant={scope === 'corporation' ? 'default' : 'outline'} aria-pressed={scope === 'corporation'}
        onClick={() => setScope('corporation')}>Corporation</Button>
      <Button variant={scope === 'personal' ? 'default' : 'outline'} aria-pressed={scope === 'personal'}
        onClick={() => setScope('personal')}>Personal</Button>
    </div>
    {scope === 'corporation' ? <CorporationAssets {...props} /> : <PersonalAssets key={user.id} />}
  </div>;
}

function CorporationAssets({ onLoginClick, isMobileView, onAssignJob, onOpenEsi }: TabComponentProps) {
  const { user, getRegisteredCorporations } = useAuth();
  const registered = getRegisteredCorporations().find(c => c.isActive && c.corporationId === user?.corporationId);
  const storageScope = user?.corporationId ? "corp:" + user.corporationId : "pilot:" + (user?.id ?? "anonymous");
  const { assets, assetsError, loading, reportCache, refreshAssets } = useLMeveData();
  const [selectedStation, setSelectedStation] = useKV<number | null>(storageScope + ':assets-selected-station', null);
  const [selectedHangar, setSelectedHangar] = useKV<number | null>(storageScope + ':assets-selected-hangar', null);
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(0);
  const [activeFilters, setActiveFilters] = useKV<string[]>('assets-active-filters', []);
  const [selectedItem, setSelectedItem] = useState<AssetItem | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  // Per-user base station selection (persisted via site-data with local fallback)
  const [baseStationId, setBaseStationId] = useState<number | null>(user?.userBaseStationId ?? null);
  const SITE_DATA_FALLBACK_PREFIX = 'lmeve-site-data-fallback:';
  const baseKey = React.useMemo(() => {
    const uid = user?.characterId ? `char:${user.characterId}` : (user?.id ? `user:${user.id}` : 'anon');
    return `user-base-station:${uid}`;
  }, [user?.characterId, user?.id]);
  const loadSiteData = async (key: string) => {
    try {
      const resp = await fetch(`/api/site-data.php?key=${encodeURIComponent(key)}`);
      if (resp.ok) {
        const json = await resp.json();
        return json?.value ?? null;
      }
      try { console.warn('site-data load (assets) non-OK', await resp.json()); } catch {}
    } catch {}
    try { const raw = localStorage.getItem(`${SITE_DATA_FALLBACK_PREFIX}${key}`); return raw ? JSON.parse(raw) : null; } catch { return null; }
  };
  const saveSiteData = async (key: string, value: any) => {
    try {
      const resp = await fetch('/api/site-data.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, value }) });
      if (resp.ok) return;
      try { console.warn('site-data save (assets) non-OK', await resp.json()); } catch {}
    } catch {}
    try { localStorage.setItem(`${SITE_DATA_FALLBACK_PREFIX}${key}`, JSON.stringify(value)); } catch {}
  };
  // Hydrate base station id on mount
  useEffect(() => {
    (async () => {
      if (!user) return;
      const v = await loadSiteData(baseKey);
      if (typeof v === 'number') setBaseStationId(v);
    })();
  }, [user, baseKey]);

  const [officesOnly, setOfficesOnly] = useState(false);
  const officeIds = useMemo(() => new Set(assets.filter(asset => asset.corporationOffice).map(asset => asset.locationId)), [assets]);
  const stations = useMemo<Station[]>(() => {
    const locationMap = new Map<number, Station>();
    
    for (const asset of assets) {
      if (!asset.locationId || (officesOnly && !officeIds.has(asset.locationId))) continue;
      const name = asset.locationName || asset.location;
      if (name || !locationMap.has(asset.locationId)) {
        locationMap.set(asset.locationId, {
          id: asset.locationId,
          name: name || `Location ${asset.locationId}`,
        });
      }
    }

    return Array.from(locationMap.values()).sort((stationA, stationB) => Number(officeIds.has(stationB.id)) - Number(officeIds.has(stationA.id)) || stationA.name.localeCompare(stationB.name));
  }, [assets, officesOnly, officeIds]);

  const hangars = useMemo<CorpHangar[]>(() => {
    if (!selectedStation) return [];
    
    const hangarMap = new Map<number, AssetItem[]>();
    
    const stationAssets = assets.filter(a => a.locationId === selectedStation);
    
    stationAssets.forEach(asset => {
      const division = divisionFor(asset.locationFlag);
      if (!hangarMap.has(division)) {
        hangarMap.set(division, []);
      }
      hangarMap.get(division)!.push({
        id: asset.id,
        typeId: asset.typeId,
        typeName: asset.typeName || `Item ${asset.typeId}`,
        quantity: asset.quantity,
        locationId: selectedStation,
        locationFlag: asset.locationFlag,
        hangar: asset.hangar,
        parentId: asset.parentId,
        customName: asset.customName,
        containedIn: asset.containedIn,
        productName: asset.productName,
        isSingleton: asset.isSingleton,
        volume: (asset.volume || 1) * asset.quantity,
        estimatedValue: asset.estimatedValue,
        category: categorizeItem(asset.typeName || ''),
        group: asset.category
      });
    });
    
    return Array.from(hangarMap.entries())
      .map(([division, items]) => {
      const totalVolume = items.reduce((sum, i) => sum + (i.volume || 0), 0);
      const totalValue = items.reduce((sum, i) => sum + i.estimatedValue, 0);
      
      return {
        division,
        name: division === 0 ? 'Other contents' : division === 8 ? 'Deliveries' : items.find(item => item.hangar)?.hangar || `Hangar ${division}`,
        itemCount: items.length,
        totalVolume,
        totalValue
      };
    }).sort((a, b) => a.division - b.division);
  }, [assets, selectedStation]);

  const hangarItems = useMemo<AssetItem[]>(() => {
    if (!selectedStation || selectedHangar === null) return [];
    return assets
      .filter(a => a.locationId === selectedStation && divisionFor(a.locationFlag) === selectedHangar)
      .map(asset => ({
        id: asset.id,
        typeId: asset.typeId,
        typeName: asset.typeName || `Item ${asset.typeId}`,
        quantity: asset.quantity,
        locationId: selectedStation,
        locationFlag: asset.locationFlag,
        hangar: asset.hangar,
        parentId: asset.parentId,
        customName: asset.customName,
        containedIn: asset.containedIn,
        productName: asset.productName,
        isSingleton: asset.isSingleton,
        volume: (asset.volume || 1) * asset.quantity,
        estimatedValue: asset.estimatedValue,
        category: categorizeItem(asset.typeName || ''),
        group: asset.category
      }));
  }, [assets, selectedStation, selectedHangar]);

  useEffect(() => {
    if (assets.length && (stations.length > 0 || selectedStation !== null) && !stations.some(station => station.id === selectedStation)) {
      setSelectedStation(stations[0]?.id ?? null);
      setSelectedHangar(null);
    }
  }, [stations, selectedStation, setSelectedStation, setSelectedHangar]);

  useEffect(() => {
    if (hangars.length && !hangars.some(h => h.division === selectedHangar)) {
      setSelectedHangar(hangars[0].division);
    }
  }, [hangars, selectedHangar, setSelectedHangar]);

  useEffect(() => {
    if (registered) void refreshAssets();
  }, [registered?.corporationId,reportCache]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      if (await refreshAssets(true)) toast.success('Saved inventory reloaded');
    } catch {
      toast.error('Failed to refresh assets');
    } finally {
      setIsRefreshing(false);
    }
  };

  const filterOptions: FilterOption[] = [
    { 
      id: 'materials', 
      label: 'Materials', 
      categories: ['Mineral', 'Processed Materials', 'Ice Products', 'Ore', 'Compressed Ore', 'Moon Ore'],
      active: false 
    },
    { 
      id: 'blueprints', 
      label: 'Blueprints', 
      categories: ['Blueprint', 'Blueprint Copy'],
      active: false 
    },
    { 
      id: 'ships', 
      label: 'Ships', 
      categories: ['Ship', 'Frigate', 'Destroyer', 'Cruiser', 'Battlecruiser', 'Battleship', 'Capital', 'Freighter'],
      active: false 
    },
    { 
      id: 'ammo', 
      label: 'Ammo', 
      categories: ['Ammo', 'Projectile Ammo', 'Hybrid Ammo', 'Missiles', 'Bombs', 'Charges'],
      active: false 
    },
    { 
      id: 'drones', 
      label: 'Drones', 
      categories: ['Drone', 'Combat Drone', 'Mining Drone', 'Salvage Drone', 'Logistics Drone'],
      active: false 
    },
    { 
      id: 'components', 
      label: 'Components', 
      categories: ['Component', 'Ship Components', 'Structure Components', 'Advanced Components'],
      active: false 
    },
  ];

  const currentStation = stations.find(s => s.id === selectedStation) || stations[0];

  const toggleFilter = (filterId: string) => {
    setActiveFilters((current) => {
      if (current.includes(filterId)) {
        return current.filter(id => id !== filterId);
      } else {
        return [...current, filterId];
      }
    });
  };

  const clearAllFilters = () => {
    setActiveFilters([]);
  };

  const boxes=useContainers<AssetItem>(hangarItems,setSelectedItem);
  const [sort,setSort]=useState<{field:'typeName'|'quantity'|'volume'|'estimatedValue'|'category';direction:number}>({field:'typeName',direction:1});
  const sortedFields = [['typeName','Item Name'],['quantity','Quantity'],['volume','Volume'],['estimatedValue','Est. Value'],['category','Category']] as const;
  useEffect(()=>boxes.close(),[selectedHangar,selectedStation]);
  const getFilteredItems = (): AssetItem[] => {
    let filtered = activeFilters.length || searchQuery.trim() ? hangarItems :
      hangarItems.filter(i=>!i.parentId || !boxes.byId.has(i.parentId));

    if (activeFilters.length > 0) {
      const activeFilterCategories = filterOptions
        .filter(f => activeFilters.includes(f.id))
        .flatMap(f => f.categories);
      
      filtered = filtered.filter(item => 
        activeFilterCategories.includes(item.category) || 
        activeFilterCategories.includes(item.group || '')
      );
    }

    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(item => 
        item.typeName.toLowerCase().includes(query) ||
        item.customName?.toLowerCase().includes(query) ||
        item.containedIn?.toLowerCase().includes(query) ||
        item.category.toLowerCase().includes(query) ||
        (item.group || '').toLowerCase().includes(query)
      );
    }

    return [...filtered].sort((a,b)=>{
      const x=sort.field==='typeName'?a.customName||a.typeName:a[sort.field]??0;
      const y=sort.field==='typeName'?b.customName||b.typeName:b[sort.field]??0;
      return sort.direction*(typeof x==='number' && typeof y==='number'?x-y:String(x).localeCompare(String(y),undefined,{numeric:true}));
    });
  };

  const filteredItems = getFilteredItems();
  const perPage = 100;
  const pages = Math.ceil(filteredItems.length / perPage);
  const currentPage = Math.min(page, Math.max(0, pages - 1));
  const start = currentPage * perPage;
  useEffect(() => setPage(0), [selectedStation, selectedHangar, searchQuery, activeFilters, sort]);

  const formatNumber = (num: number) => {
    if (num === undefined || num === null || isNaN(num)) return '0';
    return new Intl.NumberFormat('en-US').format(Math.floor(num));
  };

  const formatISK = (num: number) => {
    if (num === undefined || num === null || isNaN(num)) return '0 ISK';
    if (num >= 1000000000) return `${(num / 1000000000).toFixed(2)}B ISK`;
    if (num >= 1000000) return `${(num / 1000000).toFixed(2)}M ISK`;
    if (num >= 1000) return `${(num / 1000).toFixed(2)}K ISK`;
    return `${num.toFixed(2)} ISK`;
  };

  const formatVolume = (num: number) => {
    if (num === undefined || num === null || isNaN(num)) return '0 m³';
    if (num >= 1000000) return `${(num / 1000000).toFixed(2)}M m³`;
    if (num >= 1000) return `${(num / 1000).toFixed(2)}K m³`;
    return `${num.toFixed(2)} m³`;
  };

  if (!user && onLoginClick) {
    return (
      <LoginPrompt 
        onLoginClick={onLoginClick}
        title="Corporation Assets"
        description="Sign in to view and manage your corporation's assets across all hangars"
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-52 flex-1">
          
          <p className="text-muted-foreground text-sm">
            {loading.assets && !assets.length ? 'Updating inventory…' :
             assets.length > 0 ? `${assets.length} items across ${stations.length} locations` :
             'No visible corporation assets in the last import'}
          </p>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          <Button 
            variant="outline" 
            size="sm"
            onClick={handleRefresh}
            disabled={isRefreshing || loading.assets}
          >
            {isRefreshing || loading.assets ? (
              <>
                <SpinnerGap size={16} className="mr-2 animate-spin" />
                Refreshing...
              </>
            ) : (
              <>
                <ArrowsClockwise size={16} className="mr-2" />
                Reload inventory
              </>
            )}
          </Button>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={officesOnly} onChange={event => setOfficesOnly(event.target.checked)} />
            Corporation offices only
          </label>
          {stations.length > 0 && (
            <div className="w-96 max-w-full">
              <Select 
                value={selectedStation?.toString() || ''} 
                onValueChange={(value) => {
                  setSelectedStation(parseInt(value));
                  setSelectedHangar(null);
                }}
              >
                <SelectTrigger className="w-full min-w-0">
                  <SelectValue placeholder="Select a station">
                    {currentStation && (
                      <div className="flex items-center gap-2">
                        <Building size={16} className="shrink-0" />
                        <div className="text-left truncate">
                          <div className="font-medium text-sm truncate">{currentStation.name}</div>
                        </div>
                      </div>
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {stations.map(station => (
                    <SelectItem key={station.id} value={station.id.toString()}>
                      <div className="flex items-start gap-2 py-1">
                        <Building size={16} className="mt-0.5 shrink-0" />
                        <div>
                          <div className="font-medium text-sm">{station.name}</div>
                          {station.system && station.region && (
                            <div className="text-xs text-muted-foreground">
                              {station.system} • {station.region}
                            </div>
                          )}
                        </div>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {selectedStation && (
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                setBaseStationId(selectedStation);
                await saveSiteData(baseKey, selectedStation);
                toast.success('Set as your Base station');
              }}
              disabled={baseStationId===selectedStation}
              title="Set selected station as my Base"
            >
              {baseStationId===selectedStation?'My Base':'Set as My Base'}
            </Button>
          )}
        </div>
      </div>

      {registered && !registered.registeredScopes.includes('esi-universe.read_structures.v1') &&
        stations.some(s=>/^Structure \d{13}$/.test(s.name)) &&
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
          Some structure names need the CEO to enable “Resolve accessible third-party structures” in ESI, renew access and sync structures.
          {user?.eveRoles?.some(r=>/^(ceo|director)$/i.test(r)) && <Button size="sm" variant="outline" onClick={onOpenEsi}>Review ESI access</Button>}
        </div>}
      {assetsError && <p role="alert" className="text-sm text-destructive">{assetsError}</p>}
      {registered && !registered.registeredScopes.includes('esi-corporations.read_divisions.v1') &&
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
          Hangar names need division access. The CEO can renew corporation permissions in ESI.
          <Button size="sm" variant="outline" onClick={onOpenEsi}>Review ESI access</Button>
        </div>}
      {loading.assets && assets.length === 0 ? (
        <Card>
          <CardContent className="flex items-center justify-center h-96">
            <div className="text-center space-y-3">
              <SpinnerGap size={48} className="mx-auto text-accent animate-spin" />
              <div>
                <h3 className="text-lg font-semibold mb-1">Loading Assets</h3>
                <p className="text-sm text-muted-foreground">
                  Loading the last import from the database…
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      ) : stations.length === 0 ? (
        <Card>
          <CardContent className="flex items-center justify-center h-96">
            <div className="text-center space-y-3">
              <Database size={48} className="mx-auto text-muted-foreground" />
              <div>
                <h3 className="text-lg font-semibold mb-1">No Assets Found</h3>
                <p className="text-sm text-muted-foreground mb-4">
                  Check your hangar permissions and the latest Assets import in Data Sync.
                </p>
                <Button onClick={handleRefresh} disabled={isRefreshing}>
                  <ArrowsClockwise size={16} className="mr-2" />
                  Reload inventory
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      ) : (
        <>

      <div className={`grid ${isMobileView ? 'grid-cols-1 gap-4' : 'grid-cols-12 gap-4'}`}>
        {/* Left Side - Hangar List */}
        <Card className={isMobileView ? '' : 'col-span-3'}>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Database size={18} />
              Hangars ({hangars.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y divide-border">
              {hangars.length === 0 ? (
                <div className="px-4 py-3 text-sm text-muted-foreground">
                  {user ? 'No visible items at this location.' : 'No hangars found.'}
                </div>
              ) : hangars.map((hangar) => {
                const isSelected = selectedHangar === hangar.division;
                return (
                  <button
                    key={hangar.division}
                    onClick={() => setSelectedHangar(hangar.division)}
                    className={`w-full text-left px-4 py-3 transition-colors ${
                      isSelected 
                        ? 'bg-accent text-accent-foreground' 
                        : 'hover:bg-muted/50'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div className={`mt-1 w-2 h-2 rounded-full flex-shrink-0 ${
                        isSelected ? 'bg-accent-foreground' : 'bg-accent'
                      }`} />
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-sm mb-1 truncate">
                          {hangar.name}
                        </div>
                        <div className="text-xs text-muted-foreground truncate">
                          {hangar.itemCount} items • {formatVolume(hangar.totalVolume)} • {formatISK(hangar.totalValue)}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </CardContent>
        </Card>

        {/* Right Side - Hangar Contents */}
        <div className={isMobileView ? 'space-y-4' : 'col-span-9 space-y-4'}>
          {selectedHangar === null ? (
            <Card className="h-full">
              <CardContent className="flex items-center justify-center h-96">
                <div className="text-center space-y-3">
                  <Database size={48} className="mx-auto text-muted-foreground" />
                  <div>
                    <h3 className="text-lg font-semibold mb-1">Select a Hangar</h3>
                    <p className="text-sm text-muted-foreground">
                      Choose a hangar from the list to view its contents
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          ) : (
            <>
              {/* Filter Bar - Search Inline with Buttons */}
              <Card>
                <CardContent className="p-0 px-2 py-0.5">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center gap-1.5">
                    {/* Search Input - Left Side */}
                    <div className="relative w-full sm:w-64">
                      <MagnifyingGlass size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        placeholder="Search items..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="pl-7 h-6 text-xs"
                      />
                    </div>
                    
                    {/* Filter Buttons - Right Side */}
                    <div className="flex flex-wrap items-center gap-1.5 flex-1">
                      {filterOptions.map((filter) => {
                        const isActive = activeFilters.includes(filter.id);
                        const Icon = 
                          filter.id === 'materials' ? Stack :
                          filter.id === 'blueprints' ? Blueprint :
                          filter.id === 'ships' ? Rocket :
                          filter.id === 'ammo' ? Target :
                          filter.id === 'drones' ? Robot :
                          Cube;
                        
                        return (
                          <Button
                            key={filter.id}
                            variant={isActive ? 'default' : 'outline'}
                            size="sm"
                            onClick={() => toggleFilter(filter.id)}
                            className={`h-6 text-xs px-2 ${isActive ? 'bg-accent text-accent-foreground' : ''}`}
                          >
                            <Icon size={12} className="mr-1" />
                            {filter.label}
                          </Button>
                        );
                      })}
                      
                      {activeFilters.length > 0 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={clearAllFilters}
                          className="h-6 text-xs px-2 ml-auto"
                        >
                          <X size={12} className="mr-1" />
                          Clear All
                        </Button>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>

              <p className="text-xs text-muted-foreground">{isMobileView?'Tap':'Double-click'} a container to open it. Search includes stored items.</p>
              {/* Items List */}
              <Card>
                <CardContent className="p-0">
                  {pages > 1 && <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                    <span>{formatNumber(start + 1)}–{formatNumber(Math.min(start + perPage, filteredItems.length))} of {formatNumber(filteredItems.length)}</span>
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="outline" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Previous</Button>
                      <Button size="sm" variant="outline" disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}>Next</Button>
                    </div>
                  </div>}
                  <div className="border-t border-border">
                    <div className="flex flex-wrap items-center gap-3 border-b bg-muted/30 px-4 py-2 text-xs font-medium text-muted-foreground">
                      {sortedFields.map(([field,label])=><button key={field} type="button"
                        className={isMobileView?'':field==='typeName'?'w-64 text-left':field==='category'?'w-24 text-left':'w-24 text-right'}
                        onClick={()=>setSort({field,direction:sort.field===field?-sort.direction:1})}>
                        {label}{sort.field===field?(sort.direction===1?' ↑':' ↓'):''}</button>)}
                    </div>
                    <div key={[selectedStation, selectedHangar, currentPage, sort.field,sort.direction, searchQuery].join('-')} className="max-h-[500px] overflow-y-auto">
                      {filteredItems.length === 0 ? (
                        <div className="flex items-center justify-center py-12">
                          <div className="text-center space-y-2">
                            <Cube size={32} className="mx-auto text-muted-foreground" />
                            <p className="text-sm text-muted-foreground">
                              {searchQuery || activeFilters.length > 0 
                                ? 'No items match your filters' 
                                : 'This hangar is empty'}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div className="divide-y divide-border/50">
                          {filteredItems.slice(start, start + perPage).map((item) => {
                            if (isMobileView) {
                              return (
                                <button 
                                  key={item.id} 
                                  {...boxes.events(item,!!isMobileView)}
                                  className="w-full text-left px-4 py-3 hover:bg-muted/30 transition-colors cursor-pointer"
                                >
                                  <div className="flex items-start justify-between mb-2">
                                    <div className="flex items-start gap-2 flex-1">
                                      <TypeIcon id={item.typeId}/>
                                      <div>
                                        <div className="font-medium text-sm">{item.customName || item.typeName}{boxes.label(item)}</div>{item.customName && <small>{item.typeName} </small>}{item.containedIn && <small>In {item.containedIn}</small>}
                                        <Badge variant="secondary" className="text-xs mt-1">
                                          {item.category}
                                        </Badge>
                                      </div>
                                    </div>
                                  </div>
                                  <div className="grid grid-cols-3 gap-2 text-xs">
                                    <div>
                                      <div className="text-muted-foreground">Qty</div>
                                      <div className="font-medium">{formatNumber(item.quantity)}</div>
                                    </div>
                                    <div>
                                      <div className="text-muted-foreground">Volume</div>
                                      <div className="font-medium">{formatVolume(item.volume || 0)}</div>
                                    </div>
                                    <div>
                                      <div className="text-muted-foreground">Value</div>
                                      <div className="font-medium text-accent">{formatISK(item.estimatedValue)}</div>
                                    </div>
                                  </div>
                                </button>
                              );
                            }

                            return (
                              <button 
                                key={item.id} 
                                {...boxes.events(item,!!isMobileView)}
                                className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-muted/30 text-sm transition-colors cursor-pointer"
                              >
                                <div className="flex items-center gap-2 w-64">
                                  <TypeIcon id={item.typeId}/>
                                  <span className="min-w-0 text-left"><span className="block truncate font-medium">{item.customName || item.typeName}{boxes.label(item)}</span>
                                    {item.customName && <small>{item.typeName} </small>}{item.containedIn && <small className="block truncate text-muted-foreground">In {item.containedIn}</small>}</span>
                                </div>
                                <span className="w-24 text-right text-muted-foreground">
                                  {formatNumber(item.quantity)}
                                </span>
                                <span className="w-24 text-right text-muted-foreground">
                                  {formatVolume(item.volume || 0)}
                                </span>
                                <span className="w-24 text-right text-accent">
                                  {formatISK(item.estimatedValue)}
                                </span>
                                <div className="w-24">
                                  <Badge variant="secondary" className="text-xs">
                                    {item.category}
                                  </Badge>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </>
          )}
        </div>
      </div>

        </>
      )}
      {boxes.overlay}
      <Dialog open={!!selectedItem} onOpenChange={open => { if (!open) setSelectedItem(null); }}>
        {selectedItem && <DialogContent>
          <DialogTitle className="flex items-center gap-2"><TypeIcon id={selectedItem.typeId}/>{selectedItem.typeName}</DialogTitle>
          <DialogDescription>{currentStation?.name} · {hangars.find(h => h.division === selectedHangar)?.name}
            {selectedItem.containedIn && ' · In ' + selectedItem.containedIn}</DialogDescription>
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>Quantity<br />{formatNumber(selectedItem.quantity)}</div>
            <div>Estimated value<br />{formatISK(selectedItem.estimatedValue)}</div>
            <div>Volume<br />{formatVolume(selectedItem.volume || 0)}</div>
            <div>Type ID<br />{selectedItem.typeId}</div>
          </div>
          {selectedItem.productName && <p className="text-sm">Produces {selectedItem.productName}</p>}
          {onAssignJob && user && (hasPermission(user, 'canManageManufacturing') ||
            user.eveRoles?.some(role => ['ceo','director','factorymanager'].includes(role.toLowerCase()))) &&
            <Button onClick={() => onAssignJob(selectedItem.productName || selectedItem.typeName.replace(/ Blueprint$/i, ''))}>
              Assign manufacturing job
            </Button>}
        </DialogContent>}
      </Dialog>
    </div>
  );
}
