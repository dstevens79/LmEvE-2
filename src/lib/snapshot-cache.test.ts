import { describe, it, expect, afterEach, vi } from 'vitest';
import { createSnapshotCache, snapshotStamp, endSnapshotSession } from './snapshot-cache';

const identity={account:'11',pilot:'12',corp:'13',scope:'test'};
const manifest=(assets='1',scope='test')=>new Response(JSON.stringify({...identity,scope,versions:{assets}}));

describe('browser snapshots',()=>{
  afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers()});
  it('tracks dependencies, report windows and UTC boundaries',()=>{
    const t=Date.UTC(2026,11,14,10);
    const v={assets:'1',wallet_divisions:'1'};
    const changed={...v,wallet_divisions:'2'};
    expect(snapshotStamp('Assets',v,t)).toBe(snapshotStamp('Assets',changed,t));
    for(const k of ['wallet:2026-12','dashboard','WalletDivisions'])
      expect(snapshotStamp(k,v,t)).not.toBe(snapshotStamp(k,changed,t));
    expect(snapshotStamp('income:1w',v,t)).not.toBe(snapshotStamp('income:1w',v,t+60000));
    expect(snapshotStamp('income:2026-11',v,t)).toBe(snapshotStamp('income:2026-11',v,t+60000));
    expect(snapshotStamp('dashboard',v,t)).not.toBe(snapshotStamp('dashboard',v,t+86400000));
    expect(snapshotStamp('pi',v,t)).not.toBe(snapshotStamp('pi',{...v,piWindow:'3'},t));
  });
  it('coalesces reads without IndexedDB, reuses empty results and honors refresh',async()=>{
    const request=vi.fn(async()=>manifest());
    vi.stubGlobal('fetch',request);
    const cache=createSnapshotCache(identity);
    const load=vi.fn(async()=>[]);
    await Promise.all([cache.read('Assets',load),cache.read('Assets',load)]);
    await cache.read('Assets',load);
    expect(load).toHaveBeenCalledTimes(1);
    await cache.read('Assets',load,true);
    expect(load).toHaveBeenCalledTimes(2);
  });
  it('paints the signed-in pilot’s wallet before the next revision arrives',async()=>{
    vi.useFakeTimers();
    let release!:(r:Response)=>void;
    vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(manifest()).mockImplementation(()=>new Promise(r=>{release=r})));
    const g={id:'example',key:'example'};
    const cache=createSnapshotCache({...identity,grants:{...identity,private:g,Members:g,Assets:g,market:g}});
    await cache.read('wallet:2026-12',async()=>[42]);
    expect(cache.peek('wallet:2026-12')).toEqual([42]);
    vi.advanceTimersByTime(2000);
    const paint=vi.fn();
    const update=cache.read('wallet:2026-12',async()=>[],false,paint);
    expect(paint).toHaveBeenCalledWith([42]);
    release(manifest());
    expect(await update).toEqual([42]);
  });
  it('paints the prior snapshot before a slow check and keeps it on network failure',async()=>{
    vi.useFakeTimers();
    let release!:(r:Response)=>void;
    vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(manifest()).mockImplementation(()=>new Promise(r=>{release=r})));
    const cache=createSnapshotCache(identity);
    await cache.read('Assets',async()=>[7]);
    vi.advanceTimersByTime(2000);
    const paint=vi.fn();
    const update=cache.read('Assets',async()=>{throw Error('offline')},false,paint);
    expect(paint).toHaveBeenCalledWith([7]);
    release(manifest('2'));
    expect(await update).toEqual([7]);
  });
  it('withholds dashboard variants without a grant while checking scope',async()=>{
    vi.useFakeTimers();
    let release!:(r:Response)=>void;
    vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(manifest()).mockImplementation(()=>new Promise(r=>{release=r})));
    const cache=createSnapshotCache(identity);
    await cache.read('dashboard:split',async()=>[42]);
    vi.advanceTimersByTime(2000);
    const paint=vi.fn();
    const update=cache.read('dashboard:split',async()=>[],false,paint);
    expect(paint).not.toHaveBeenCalled();
    release(manifest());
    expect(await update).toEqual([42]);
  });
  it('rejects writes after logout and revokes a changed permission scope',async()=>{
    const reload=vi.fn();
    vi.stubGlobal('window',{location:{reload}});
    vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(manifest('1','changed')).mockResolvedValueOnce(manifest()));
    const load=vi.fn(async()=>1);
    await expect(createSnapshotCache(identity).read('Assets',load)).rejects.toThrow();
    expect(load).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
    const current=createSnapshotCache(identity);
    await expect(current.read('Members',async()=>{endSnapshotSession();return 1})).rejects.toThrow();
  });
});
