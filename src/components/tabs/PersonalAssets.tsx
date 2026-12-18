import { TypeIcon, useContainers } from '@/components/ContainerContents';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useLMeveData } from '@/lib/LMeveDataContext';
import { useAuth } from '@/lib/auth-provider';
import { fetchPersonalAssets, syncPersonalAssets } from '@/lib/corp-data';
import { startEsiLogin } from '@/lib/start-esi-login';
import type { Asset } from '@/lib/types';

export function PersonalAssets() {
  const {reportCache}=useLMeveData();
  const { user, loginWithESI } = useAuth();
  const [rows, setRows] = useState<Asset[]>([]);
  const boxes=useContainers(rows);
  const [location, setLocation] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const sync = async () => {
    if (!user?.characterId || syncing) return;
    setSyncing(true);
    setError('');
    try {
      await syncPersonalAssets(user.characterId);
      reportCache.edited('personal');
      const data = await reportCache.read('personal',fetchPersonalAssets,true);
      setRows(data.rows);
      setSyncedAt(data.syncedAt);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not sync personal assets');
    } finally {
      setSyncing(false);
    }
  };
  const authorized = user?.authMethod === 'esi' && user.scopes?.includes('esi-assets.read_assets.v1');

  useEffect(() => {
    if (!authorized) return;
    let active = true;
    setError('');
    setLoading(true);
    void reportCache.read('personal',fetchPersonalAssets,false,data=>{
      if(active){setRows(data.rows);setSyncedAt(data.syncedAt);setLoading(false)}
    }).then(data => {
      if (active) { setRows(data.rows); setSyncedAt(data.syncedAt); }
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : 'Could not load personal assets');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [authorized, user?.characterId, reportCache]);

  if (!authorized) {
    return <section className="space-y-3">
      <h2 className="text-2xl font-bold">Personal Assets</h2>
      <p className="text-muted-foreground">Authorize EVE to share the inventory of your signed-in pilot.</p>
      <Button onClick={() => void startEsiLogin(loginWithESI, { scopeType: 'personal-assets' }).catch(() => {})}>
        Authorize Personal Assets
      </Button>
    </section>;
  }

  const locations = new Map<number, string>();
  for (const row of rows) {
    if (row.locationId && (row.locationName || !locations.has(row.locationId))) {
      locations.set(row.locationId, row.locationName || `Location ${row.locationId}`);
    }
  }
  const visible = rows.filter(row => (!location || String(row.locationId) === location)
    && (query.trim() || !row.parentId || !boxes.byId.has(row.parentId))
    && row.typeName.toLowerCase().includes(query.trim().toLowerCase()));

  return <section className="space-y-4">
    <h2 className="text-2xl font-bold">Personal Assets</h2>
    {!user?.scopes?.includes('esi-universe.read_structures.v1') && [...locations.values()].some(name=>/^Structure \d{13}$/.test(name)) &&
      <p className="text-sm text-muted-foreground">For private location names, authorize “Personal assets + structure names” under ESI and sync your assets again.</p>}
    <div className="flex flex-wrap items-center gap-3">
      <select aria-label="Personal asset location" className="rounded-md border bg-background px-3 py-2"
        value={location} onChange={event => setLocation(event.target.value)}>
        <option value="">All locations</option>
        {[...locations].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) =>
          <option key={id} value={id}>{name}</option>)}
      </select>
      <Input aria-label="Search personal assets" placeholder="Search items" className="max-w-xs"
        value={query} onChange={event => setQuery(event.target.value)} />
      <Button variant="outline" disabled={loading || syncing} onClick={() => void sync()}>
        {syncing ? 'Syncing from EVE…' : 'Sync from EVE'}
      </Button>
    </div>
    {loading && <p role="status">Loading saved personal assets…</p>}
    {!loading && syncedAt && <p className="text-sm text-muted-foreground">Last synced {new Date(syncedAt).toLocaleString()}</p>}
    {!loading && !syncedAt && !error && !syncing && <p>Choose Sync from EVE to import your pilot’s inventory.</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {syncedAt && !loading && !error && visible.length === 0 && <p>No personal assets match this view.</p>}
    {visible.some(row=>boxes.label(row)) && <p className="text-xs text-muted-foreground">Double-click or tap a container to see its contents.</p>}
    {visible.length > 0 && <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-sm">
        <thead><tr className="text-left"><th className="p-3">Item</th><th className="p-3">Quantity</th><th className="p-3">Location</th></tr></thead>
        <tbody>{visible.map(row => <tr key={row.id} className="border-t">
          <td className="p-3"><button {...boxes.events(row)} disabled={!boxes.label(row)} className="text-left enabled:hover:text-primary"><TypeIcon id={row.typeId}/> {row.customName||row.typeName}{boxes.label(row)}</button></td><td className="p-3">{row.quantity.toLocaleString()}</td>
          <td className="p-3">{row.locationId ? locations.get(row.locationId) : 'Unknown'}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {boxes.overlay}
  </section>;
}

