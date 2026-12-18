import { createSnapshotCache, snapshotAccess } from './snapshot-cache';
// Enhanced data service that integrates authentication, ESI API, and database
// Phase 1: Unified Data Service Implementation
import React, { createContext, useContext, useEffect, useState } from 'react';
import { useAuth } from './auth-provider';
import {
  fetchMembers,
  fetchAssets,
  fetchIndustryJobs,
  fetchWalletDivisions,
  fetchMarketOrders,
  fetchContracts,
  fetchMarketPrices,
} from './corp-data';
import type { ContractRow } from './corp-data';
import type { 
  Member, 
  Asset, 
  ManufacturingJob, 
  MarketPrice,
  WalletDivision,
  MarketOrder,
} from './types';

interface LMeveDataContextType {
  clearPageCache: () => void;
  reportMonth: string;
  reportRange: string;
  setReportRange: (range: string) => void;
  setReportMonth: (month: string) => void;
  reportCache: ReturnType<typeof createSnapshotCache>;
  cacheStale: boolean;
  managedCorporationId?: number;

  members: Member[];
  assets: Asset[];
  manufacturingJobs: ManufacturingJob[];
  manufacturingError: boolean;
  walletDivisions: WalletDivision[];
  marketOrders: MarketOrder[];
  marketPrices: MarketPrice[];
  contracts: ContractRow[];

  // Data source tracking
  dataSource: {
    members: string;
    assets: string;
    manufacturing: string;
    wallet: string;
    market: string;
  };
  
  // Data loading states
  loading: {
    members: boolean;
    assets: boolean;
    manufacturing: boolean;
    wallet: boolean;
    mining: boolean;
    market: boolean;
    contracts: boolean;
  };
  
  // Data refresh functions
  refreshMembers: (fresh?: boolean) => Promise<void>;
  assetsError: string;
  refreshAssets: (fresh?: boolean) => Promise<boolean>;
  refreshManufacturing: (fresh?: boolean) => Promise<void>;
  refreshWalletDivisions: (fresh?: boolean) => Promise<void>;
  refreshMarketOrders: (fresh?: boolean) => Promise<void>;
  refreshMarket: (fresh?: boolean) => Promise<void>;
  refreshContracts: (fresh?: boolean) => Promise<void>;
}

const LMeveDataContext = createContext<LMeveDataContextType | null>(null);

export function LMeveDataProvider({ children }: { children: React.ReactNode }) {
  const { user, isAuthenticated } = useAuth();
  const identity = isAuthenticated && user ? `${user.id}:${user.corporationId ?? 0}` : 'signed-out';
  return <CorporationDataProvider key={identity}>{children}</CorporationDataProvider>;
}

function CorporationDataProvider({ children }: { children: React.ReactNode }) {
  const { user, getRegisteredCorporations } = useAuth();
  const pilotCorporationId = user?.corporationId;
  const managedCorporationId = getRegisteredCorporations().some(corp =>
    corp.isActive && corp.corporationId === pilotCorporationId
  ) ? pilotCorporationId : undefined;

  const page = React.useMemo(()=>createSnapshotCache(
    managedCorporationId && user?.authMethod==='esi' && user.characterId
      ? {account:String(user.id),pilot:String(user.characterId),corp:String(managedCorporationId),scope:user.cacheScope,grants:snapshotAccess(user)}
      : undefined
  ), [user,managedCorporationId]);

  const [currentMonth, setCurrentMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [selectedMonth, setSelectedMonth] = useState('');
  const [reportRange,setReportRange] = useState('');
  const reportMonth = selectedMonth || currentMonth;
  const [revision, setRevision] = useState(0);
  const [cacheStale,setCacheStale]=useState(false);
  const reportCache = React.useMemo(()=>({...page}),[page,revision]);
  useEffect(()=>page.connect(()=>setRevision(n=>n+1),setCacheStale),[page]);
  useEffect(() => {
    const timer = window.setInterval(() => setCurrentMonth(new Date().toISOString().slice(0, 7)), 30000);
    return () => window.clearInterval(timer);
  }, []);

  // Cached data
  const [members, setMembers] = useState<Member[]>([]);
  const [assetsError, setAssetsError] = useState('');
  const [assets, setAssets] = useState<Asset[]>([]);
  const [manufacturingError, setManufacturingError] = useState(false);
  const [manufacturingJobs, setManufacturingJobs] = useState<ManufacturingJob[]>([]);
  const [walletDivisions, setWalletDivisions] = useState<WalletDivision[]>([]);
  const [marketOrders, setMarketOrders] = useState<MarketOrder[]>([]);
  const [marketPrices, setMarketPrices] = useState<MarketPrice[]>([]);
  const [contracts, setContracts] = useState<ContractRow[]>([]);
  
  // Data source tracking
  const [dataSource, setDataSource] = useState({
    members: 'none',
    assets: 'none',
    manufacturing: 'none',
    wallet: 'none',
    market: 'none'
  });
  
  // Loading states
  const [loading, setLoading] = useState({
    members: false,
    assets: false,
    manufacturing: false,
    wallet: false,
    mining: false,
    market: false,
    contracts: false
  });

  // All reads go to the server DB via corp-data (rows cached by cron/manual sync).
  const refreshMembers = async (fresh = false) => {
    if (!managedCorporationId) return;

    setLoading(prev => ({ ...prev, members: true }));
    try {
      const data = await page.read('Members', () => fetchMembers(managedCorporationId), fresh, cached=>{
        setMembers(cached);
        setLoading(prev=>({...prev,members:false}));
      });
      setMembers(data);
      setDataSource(prev => ({ ...prev, members: 'database' }));
      console.log(`📊 Members loaded from database: ${data.length} members`);
    } catch (error) {
      console.error('Failed to refresh members:', error);
    } finally {
      setLoading(prev => ({ ...prev, members: false }));
    }
  };

  const refreshAssets = async (fresh = false) => {
    if (!managedCorporationId) return false;
    setLoading(prev => ({ ...prev, assets: true }));
    setAssetsError('');
    try {
      const data = await page.read('Assets', () => fetchAssets(managedCorporationId), fresh, cached=>{
        setAssets(cached);
        setLoading(prev=>({...prev,assets:false}));
      });
      setAssets(data);
      setDataSource(prev => ({ ...prev, assets: 'database' }));
      return true;
    } catch {
      setAssetsError('Could not read the saved inventory. Reload to try again.');
      return false;
    } finally {
      setLoading(prev => ({ ...prev, assets: false }));
    }
  };

  const refreshManufacturing = async (fresh = false) => {
    if (!managedCorporationId) return;

    setLoading(prev => ({ ...prev, manufacturing: true }));
    try {
      const data = await page.read('IndustryJobs', () => fetchIndustryJobs(managedCorporationId), fresh, cached=>{
        setManufacturingJobs(cached);
        setLoading(prev=>({...prev,manufacturing:false}));
      });
      setManufacturingError(false);
      setManufacturingJobs(data);
      setDataSource(prev => ({ ...prev, manufacturing: 'database' }));
      console.log(`📊 Manufacturing jobs loaded from database: ${data.length} jobs`);
    } catch (error) {
      setManufacturingError(true);
      console.error('Failed to refresh manufacturing:', error);
    } finally {
      setLoading(prev => ({ ...prev, manufacturing: false }));
    }
  };

  const refreshMarket = async (fresh = false) => {
    // Market prices are populated by the server 'pricing' segment (/markets/prices).
    setLoading(prev => ({ ...prev, market: true }));
    try {
      const data = await page.read('MarketPrices', () => fetchMarketPrices(), fresh, cached=>{
        setMarketPrices(cached);
        setLoading(prev=>({...prev,market:false}));
      });
      setMarketPrices(data);
      setDataSource(prev => ({ ...prev, market: 'database' }));
      console.log(`📊 Market prices loaded from database: ${data.length} types`);
    } catch (error) {
      console.error('Failed to refresh market:', error);
    } finally {
      setLoading(prev => ({ ...prev, market: false }));
    }
  };

  const refreshContracts = async (fresh = false) => {
    if (!managedCorporationId) return;

    setLoading(prev => ({ ...prev, contracts: true }));
    try {
      const data = await page.read('Contracts', () => fetchContracts(managedCorporationId), fresh, cached=>{
        setContracts(cached);
        setLoading(prev=>({...prev,contracts:false}));
      });
      setContracts(data);
      console.log(`📊 Contracts loaded from database: ${data.length} contracts`);
    } catch (error) {
      console.error('Failed to refresh contracts:', error);
    } finally {
      setLoading(prev => ({ ...prev, contracts: false }));
    }
  };

  const refreshWalletDivisions = async (fresh = false) => {
    if (!managedCorporationId) return;

    setLoading(prev => ({ ...prev, wallet: true }));
    try {
      const data = await page.read('WalletDivisions', () => fetchWalletDivisions(managedCorporationId), fresh, cached=>{
        setWalletDivisions(cached);
        setLoading(prev=>({...prev,wallet:false}));
      });
      setWalletDivisions(data);
      setDataSource(prev => ({ ...prev, wallet: 'database' }));
      console.log(`📊 Wallet divisions loaded from database: ${data.length} divisions`);
    } catch (error) {
      console.error('Failed to refresh wallet divisions:', error);
    } finally {
      setLoading(prev => ({ ...prev, wallet: false }));
    }
  };

  const refreshMarketOrders = async (fresh = false) => {
    if (!managedCorporationId) return;

    setLoading(prev => ({ ...prev, market: true }));
    try {
      const data = await page.read('MarketOrders', () => fetchMarketOrders(managedCorporationId), fresh, cached=>{
        setMarketOrders(cached);
        setLoading(prev=>({...prev,market:false}));
      });
      setMarketOrders(data);
      setDataSource(prev => ({ ...prev, market: 'database' }));
      console.log(`📊 Market orders loaded from database: ${data.length} orders`);
    } catch (error) {
      console.error('Failed to refresh market orders:', error);
    } finally {
      setLoading(prev => ({ ...prev, market: false }));
    }
  };

  const contextValue: LMeveDataContextType = {
    clearPageCache: () => { page.clear(); setRevision(n => n + 1); },
    reportMonth, reportCache, cacheStale, reportRange, setReportRange,
    setReportMonth: month => setSelectedMonth(month === currentMonth ? '' : month),
    managedCorporationId,
    members,
    assets,
    manufacturingJobs,
    manufacturingError,
    walletDivisions,
    marketOrders,
    marketPrices,
    contracts,
    dataSource,
    loading,
    refreshMembers,
    assetsError,
    refreshAssets,
    refreshManufacturing,
    refreshWalletDivisions,
    refreshMarketOrders,
    refreshMarket,
    refreshContracts,
  };

  return (
    <LMeveDataContext.Provider value={contextValue}>
      {children}
    </LMeveDataContext.Provider>
  );
}

export function useLMeveData() {
  const context = useContext(LMeveDataContext);
  if (!context) {
    throw new Error('useLMeveData must be used within a LMeveDataProvider');
  }
  return context;
}
export function CacheHealth(){
  const {cacheStale}=useLMeveData();
  return cacheStale ? <p role="status" className="text-xs text-amber-500">Refresh incomplete. Saved data may be out of date.</p> : null;
}
