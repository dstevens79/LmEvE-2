import { describe, expect, it, vi, afterEach } from 'vitest';
import { groupAssetLocations } from './asset-locations';
import { fetchAssets, resolveTypeNames } from './corp-data';

afterEach(() => vi.unstubAllGlobals());

describe('saved inventory', () => {
  it('inherits the facility and official division across multiple nested levels', () => {
    const root = { item_id: '9007199254740992', location_id: '1039479389173', location_flag: 'CorpSAG3',
      corporation_office: '1', hangar_name: 'Components', structure_name: 'Factory' };
    const parent = { item_id: '9007199254740993', location_id: root.item_id, item_type_name: 'Cargo crate' };
    const child = { item_id: '2', location_flag: 'Cargo', location_id: parent.item_id };
    const [item] = groupAssetLocations([child, parent, root]);
    expect(item).toMatchObject({ item_id:'2', contained_in:'Cargo crate', location_id:root.location_id,
      hangar_name:'Components', location_flag:'CorpSAG3', corporation_office:'1', structure_name:'Factory' });
    expect(child.location_flag).toBe('Cargo');
  });

  it('never follows cycles or looks outside the authorized inventory', () => {
    const rows = [{ item_id:1, location_id:2 }, { item_id:2, location_id:1 }, { item_id:3, location_id:4 }];
    expect(groupAssetLocations(rows)).toEqual(rows);
  });

  it('uses only local database requests for inventory and public stations', async () => {
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      requests.push(url);
      return Response.json({ ok:true, names:{ 60000001:'Test station' }, rows:[
        { item_id:'1', item_type_name:'Probe Blueprint', product_name:'Probe', type_id:'42', location_id:'60000001' },
      ] });
    });
    expect((await fetchAssets(17))[0]).toMatchObject({ locationName:'Test station', productName:'Probe' });
    expect(requests).toEqual(['/api/lmeve/get-assets.php','/api/lmeve/get-names.php']);
  });

  it('resolves distinct type batches even when several pages ask together', async () => {
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const ids = JSON.parse(String(init.body)).typeIds;
      return Response.json({ok:true, rows:ids.map((id: number) => ({typeID:id,typeName:'Item '+id}))});
    });
    const ids = [93201,93202,93203];
    const results = await Promise.all(ids.map(id => resolveTypeNames([id])));
    ids.forEach((id,i) => expect(results[i].get(id)).toBe('Item '+id));
  });
});
