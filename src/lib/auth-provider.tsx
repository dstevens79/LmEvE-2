import { endSnapshotSession, bindSnapshots } from './snapshot-cache';
import { unknownServiceStatus, type ServiceStatus } from './service-status';
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { clearSettingsRead, requestSettingsReload } from '@/lib/persistenceService';
import { LMeveUser, CorporationConfig } from './types';
import { createUserWithRole, getRoleLabel, getRolePermissions, isLocalSiteAdmin, normalizeUserRole, registerResolvedRoles, resolveRolePermissions } from './roles';
import type { LoginWithEsiFn } from './start-esi-login';

interface AuthContextType {
  // Current user state
  user: LMeveUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  eveSsoReady: boolean;
  serviceStatus: ServiceStatus;
  refreshServiceStatus: () => Promise<void>;
  
  // Authentication methods
  loginWithCredentials: (username: string, password: string) => Promise<void>;
  loginWithESI: LoginWithEsiFn;
  sessionReady: boolean;
  sessionError: string | null;
  logout: () => void;
  
  // Corporation management
  setCorporationActive: (corporationId: number, active: boolean) => Promise<void>;
  deleteCorporation: (corporationId: number) => Promise<void>;
  getRegisteredCorporations: () => CorporationConfig[];
  registrationStatus: 'loading' | 'error' | 'ready';
  reloadRegistrations: () => void;
  
  // Configuration
  updateESIConfig: (clientId: string, clientSecret?: string) => Promise<void>;
  // Server session hydration (HTTP-friendly auth)
  hydrateSessionFromServer: () => Promise<boolean | undefined>;
}

const AuthContext = createContext<AuthContextType | null>(null);

interface AuthProviderProps {
  children: React.ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [registrationStatus, setRegistrationStatus] = useState<'loading' | 'error' | 'ready'>('loading');
  const [registrationVersion, setRegistrationVersion] = useState(0);
  const reloadRegistrations = useCallback(() => setRegistrationVersion(v => v + 1), []);
  const [registeredCorporations, setRegisteredCorporations] = useState<CorporationConfig[]>([]);
  // Local state
  const [isLoading, setIsLoading] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  // Bumped on login/logout so an in-flight boot hydrate cannot wipe a fresh login.
  const authEpochRef = useRef(0);

  // Map server session/login payloads into the client LMeveUser shape.
  // Server is the source of truth for role / is_admin / bootstrap (api_finalize_public_user).
  const mapServerUser = useCallback((row: any, fallbackAuth: 'manual' | 'esi' = 'manual'): LMeveUser => {
    const authMethod = (row?.auth_method === 'esi' || row?.authMethod === 'esi')
      ? 'esi'
      : (row?.auth_method === 'manual' || row?.authMethod === 'manual')
        ? 'manual'
        : fallbackAuth;
    const scopes: string[] = Array.isArray(row?.scopes)
      ? row.scopes.filter((s: any) => !!s).map(String)
      : (typeof row?.scopes === 'string' ? row.scopes.split(/\s+/).filter(Boolean) : []);

    const sessionExpiry = row?.session_expiry || row?.sessionExpiry || new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
    const username = row?.username ? String(row.username) : undefined;
    const characterName = row?.character_name || row?.characterName || username || (authMethod === 'manual' ? 'Local Administrator' : 'EVE Character');
    const id = String(row?.id ?? `user_${Date.now()}`);
    const idLower = id.toLowerCase();
    const bootstrap =
      row?.bootstrap === true ||
      row?.bootstrap === 1 ||
      row?.bootstrap === '1' ||
      idLower === 'bootstrap-admin' ||
      idLower.startsWith('bootstrap');

    // Prefer explicit server capability flags over id heuristics.
    const serverSaysAdmin =
      row?.is_admin === true ||
      row?.is_admin === 1 ||
      row?.is_admin === '1' ||
      row?.isAdmin === true ||
      row?.isAdmin === 1 ||
      idLower === 'bootstrap-admin' ||
      (typeof row?.role === 'string' && normalizeUserRole(row.role) === 'super_admin');

    // Keep custom (data-defined) role keys verbatim — normalizeUserRole only maps built-ins/aliases.
    const serverRoleRaw = typeof row?.role === 'string' && row.role !== '' ? row.role.trim() : '';
    let roleFromServer: import('./types').RoleKey;
    if (serverSaysAdmin) {
      roleFromServer = 'super_admin';
    } else if (serverRoleRaw !== '') {
      const knownBuiltins = ['super_admin', 'corp_admin', 'corp_director', 'corp_manager', 'corp_member', 'guest'];
      roleFromServer = knownBuiltins.includes(serverRoleRaw) ? normalizeUserRole(serverRoleRaw) : serverRoleRaw;
    } else {
      roleFromServer = normalizeUserRole(row?.role || 'corp_member');
    }

    // Register server-resolved role data (custom roles + edited built-in sets) so that
    // permission resolution honors the DB instead of only the static built-in table.
    if (row?.role_permissions && typeof row.role_permissions === 'object') {
      registerResolvedRoles([
        { key: String(roleFromServer), name: typeof row.role_label === 'string' && row.role_label !== '' ? row.role_label : getRoleLabel(String(roleFromServer)), permissions: row.role_permissions },
      ]);
    } else if (row?.role_label && typeof row.role_label === 'string') {
      registerResolvedRoles([{ key: String(roleFromServer), name: row.role_label, permissions: roleFromServer === 'super_admin' ? getRolePermissions('super_admin') : resolveRolePermissions(String(roleFromServer)) }]);
    }

    const userData: Partial<LMeveUser> & { bootstrap?: boolean } = {
      id,
      cacheScope: row?.cache_scope,
      username,
      characterId: row?.character_id ?? row?.characterId ?? undefined,
      characterName,
      corporationId: row?.corporation_id ?? row?.corporationId ?? undefined,
      corporationName: row?.corporation_name ?? row?.corporationName ?? undefined,
      eveRoles: [...(row?.eve_role_groups?.roles ?? []), ...(row?.eve_is_ceo ? ['ceo'] : [])],
      eveRolesAtHQ: row?.eve_role_groups?.roles_at_hq ?? [],
      eveRolesAtBase: row?.eve_role_groups?.roles_at_base ?? [],
      eveRolesAtOther: row?.eve_role_groups?.roles_at_other ?? [],
      corpHomeStationId: row?.corp_home_station_id || undefined,
      allianceId: row?.alliance_id ?? row?.allianceId ?? undefined,
      allianceName: row?.alliance_name ?? row?.allianceName ?? undefined,
      authMethod,
      scopes,
      lastLogin: row?.last_login || row?.lastLogin || new Date().toISOString(),
      sessionExpiry,
      // Expiry only — never hydrate access/refresh tokens from the server session payload.
      tokenExpiry: row?.token_expiry || row?.tokenExpiry || undefined,
      isActive: row?.is_active === undefined && row?.isActive === undefined ? true : !!(row.is_active || row.isActive),
      isAdmin: serverSaysAdmin || roleFromServer === 'super_admin',
      bootstrap: bootstrap || undefined,
    };

    const full = createUserWithRole(userData, roleFromServer);
    if (bootstrap) {
      (full as LMeveUser & { bootstrap?: boolean }).bootstrap = true;
    }
    // Site-admin free-pass only when server/capability says so — not every offline account.
    if (isLocalSiteAdmin(full) || full.isAdmin || roleFromServer === 'super_admin') {
      full.isAdmin = true;
      full.role = 'super_admin';
      full.permissions = createUserWithRole({ ...full, role: 'super_admin' }, 'super_admin').permissions;
    }

    return full;
  }, []);

  // The PHP landing page has already confirmed the browser cookie. A
  // regular reload without this envelope still checks the server once.
  const [arrival] = useState(() => {
    const source = document.getElementById('lmeve-session')?.textContent;
    if (!source) return null;
    try {
      const { user } = JSON.parse(source);
      return { user: user ? mapServerUser(user) : null };
    } catch {
      return null;
    }
  });
  const [currentUser, setCurrentUser] = useState<LMeveUser | null>(arrival?.user ?? null);
  const [sessionReady, setSessionReady] = useState(!!arrival);

  // A password establishes a browser session only. Linking a pilot is a
  // separate, explicit action with a new proof of EVE ownership.
  const loginWithCredentials = useCallback(async (username: string, password: string) => {
    if (isLoading) return;
    setIsLoading(true);
    try {
      const response = await fetch('/api/auth/manual-login.php', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }), signal: AbortSignal.timeout(15000),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok || !json.user) throw new Error(json?.error || 'Could not sign in');
      authEpochRef.current += 1;
      const account = mapServerUser(json.user, 'manual');
      setRegisteredCorporations([]);
      setCurrentUser(account);
      setSessionError(null);
      setSessionReady(true);
      requestSettingsReload();
      window.dispatchEvent(new CustomEvent('lmeve-login-success'));
    } finally {
      setIsLoading(false);
    }
  }, [isLoading, mapServerUser]);

  const [serviceStatus, setServiceStatus] = useState(unknownServiceStatus);
  const statusRequest = useRef<AbortController | undefined>(undefined);
  const refreshServiceStatus = useCallback(async () => {
    statusRequest.current?.abort();
    const request = new AbortController();
    statusRequest.current = request;
    const timeout = window.setTimeout(() => request.abort(), 6000);
    try {
      const response = await fetch('/api/auth/esi/readiness.php', {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: request.signal,
      });
      if (!response.ok) throw new Error('Service status unavailable');
      const status: ServiceStatus = await response.json();
      if (statusRequest.current === request) setServiceStatus(status);
    } catch {
      if (statusRequest.current === request) setServiceStatus(unknownServiceStatus);
    } finally {
      window.clearTimeout(timeout);
    }
  }, []);

  useEffect(() => {
    const check = () => { void refreshServiceStatus(); };
    const onVisible = () => { if (!document.hidden) check(); };
    check();
    const timer = window.setInterval(onVisible, 30000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('lmeve-settings-reload', check);
    window.addEventListener('lmeve-db-connected', check);
    return () => {
      const request = statusRequest.current;
      statusRequest.current = undefined;
      request?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('lmeve-settings-reload', check);
      window.removeEventListener('lmeve-db-connected', check);
    };
  }, [refreshServiceStatus]);

  // The server supplies the OAuth credentials and verifies database readiness.
  const loginWithESI = useCallback<LoginWithEsiFn>(async (scopeType = 'basic', selected) => {
    const grants = scopeType === 'selection' || scopeType === 'corporation'
    const attempt = grants ? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-') : undefined
    const body = JSON.stringify({scopeType, attempt, permissions: selected?.map(scope => scope.split('.')[1])})
    const start = (retry: boolean) => fetch('/api/auth/esi/start.php' + (retry ? '?retry=1' : ''), {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(grants ? (retry ? 9000 : 5000) : 12000), cache: 'no-store', body,
    })
    let response: Response
    try {
      response = await start(false)
    } catch (e) {
      if (scopeType !== 'selection' && scopeType !== 'corporation') throw e
      try {
        response = await start(true)
      } catch {
        throw new Error('Could not reach LMeve to start EVE authorization after two attempts. Your choices are still here. Try again.')
      }
    }
    const json = await response.json().catch(() => null);
    if (!response.ok || !json?.ok || !json.authorizeUrl) {
      throw new Error(json?.error || 'Could not start EVE authorization');
    }
    return json.authorizeUrl;
  }, []);

  useEffect(()=>{
    const signedOut=(e:StorageEvent)=>{
      if(e.key!=='lmeve-signout')return;
      authEpochRef.current++;
      endSnapshotSession();
      clearSettingsRead();
      setRegisteredCorporations([]);
      setCurrentUser(null);
      setSessionReady(true);
    };
    window.addEventListener('storage',signedOut);
    return ()=>window.removeEventListener('storage',signedOut);
  },[]);

  const logout = useCallback(async () => {
    authEpochRef.current += 1;
    clearSettingsRead();
    endSnapshotSession(true);
    setCurrentUser(null);
    setRegisteredCorporations([]);
    setSessionReady(false);
    try {
      const res = await fetch('/api/auth/logout.php', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: '{}', signal: AbortSignal.timeout(10000),
      });
      if (!res.ok || !(await res.json()).ok) throw new Error();
      setSessionError(null);
    } catch {
      setSessionError('Server sign-out could not be confirmed. Reload and try signing out again.');
    } finally {
      setSessionReady(true);
    }
  }, []);

  const hydrateSessionFromServer = useCallback(async () => {
    const epoch = ++authEpochRef.current;
    const applyIfCurrent = (fn: () => void) => {
      if (epoch === authEpochRef.current) fn();
    };
    try {
      const res = await fetch('/api/auth/session.php', {
        credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(10000),
      });
      const json = await res.json();
      if (epoch !== authEpochRef.current) return;
      if (!res.ok || !json?.ok) throw new Error();
      setSessionError(null);
      if (!json.authenticated || !json.user) {
        endSnapshotSession();
        setCurrentUser(null);
        setRegisteredCorporations([]);
        return false;
      }
      const account = mapServerUser(json.user);
      setCurrentUser(account);
      return true;
    } catch {
      applyIfCurrent(() => {
        setCurrentUser(null);
        setRegisteredCorporations([]);
        setSessionError('LMeve could not check your session. Reload to try again.');
      });
    } finally {
      applyIfCurrent(() => setSessionReady(true));
    }
  }, [mapServerUser]);

  useEffect(() => {
    if (!currentUser || !sessionReady) return;
    let active = true;
    void (async () => {
      setRegistrationStatus('loading');
      // Corporation metadata loads independently of the signed-in UI.
      try {
        const corpResp = await fetch('/api/lmeve/get-corporations.php', {
          method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ limit: 200 }), signal: AbortSignal.timeout(15000),
        });
        const corpJson = await corpResp.json().catch(() => null);
        if (corpResp.ok && corpJson?.ok && Array.isArray(corpJson.rows)) {
          const fromServer: CorporationConfig[] = corpJson.rows
            .map((r: any) => {
              const corporationId = Number(r.corporation_id ?? r.corporationId ?? 0);
              if (!corporationId) return null;
              const scopesRaw = r.registered_scopes ?? r.registeredScopes ?? '';
              const registeredScopes = Array.isArray(scopesRaw)
                ? scopesRaw.map(String)
                : (typeof scopesRaw === 'string' && scopesRaw
                    ? scopesRaw.split(/[\s,]+/).filter(Boolean)
                    : []);
              return {
                corporationId,
                corporationName: String(r.corporation_name ?? r.corporationName ?? `Corporation ${corporationId}`),
                registeredScopes,
                authorizedAt: r.authorized_at || undefined,
                memberCount: Number(r.member_count) || 0,
                ceoId: Number(r.ceo_id) || undefined,
                isActive: r.is_active === undefined || Number(r.is_active) === 1,
                registrationDate: r.registration_date ?? r.registrationDate ?? new Date().toISOString(),
                lastTokenRefresh: r.last_token_refresh ?? r.lastTokenRefresh ?? undefined,
                hasVaultedToken: Number(r.has_vaulted_token) === 1,
                last_sync: r.last_sync ?? null,
              } as CorporationConfig;
            })
            .filter(Boolean) as CorporationConfig[];

          if (active) {
            bindSnapshots(currentUser,corpJson.cache);
            setRegisteredCorporations(fromServer);
            setRegistrationStatus('ready');
          }
        } else if (active) setRegistrationStatus('error');
      } catch {
        if (active) setRegistrationStatus('error');
      }
    })();
    return () => { active = false; };
  }, [currentUser, sessionReady, registrationVersion]);

  const bootStarted = useRef(false);
  useEffect(() => {
    if (bootStarted.current) return;
    bootStarted.current = true;
    // Retire credentials and locally cached identities from the old SPA.
    try {
      for (const key of ['lmeve-current-user', 'lmeve-users', 'lmeve-user-links', 'admin-config', 'lmeve-esi-config', 'corp-tokens', 'esi-auth-state']) localStorage.removeItem(key);
      for (const key of ['lmeve-session-tokens', 'lmeve-corp-tokens', 'esi-auth-state', 'esi-login-attempt', 'esi-corp-consent']) sessionStorage.removeItem(key);
    } catch {}
    document.getElementById('lmeve-session')?.remove();
    if (!arrival) void hydrateSessionFromServer();
  }, [arrival, hydrateSessionFromServer]);

  useEffect(() => {
    if (!currentUser?.sessionExpiry) return;
    const remaining = Date.parse(currentUser.sessionExpiry) - Date.now();
    if (!Number.isFinite(remaining)) return;
    const timer = window.setTimeout(() => { void hydrateSessionFromServer(); },
      Math.min(2147483647, Math.max(30000, remaining + 1500)));
    return () => window.clearTimeout(timer);
  }, [currentUser, hydrateSessionFromServer]);

  const changeRegistration = useCallback(async (corporationId: number, active?: boolean) => {
    const deleting = active === undefined;
    const url = deleting ? '/api/lmeve/delete-corporation.php' : '/api/lmeve/set-corporation-active.php';
    const response = await fetch(url, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ corporationId, active }), signal: AbortSignal.timeout(10000),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) throw new Error(result?.error || 'Could not update registration');
    setRegisteredCorporations(prev => active === undefined
      ? prev.filter(c => c.corporationId !== corporationId)
      : prev.map(c => c.corporationId === corporationId ? { ...c, isActive: active } : c));
  }, []);

  // Get registered corporations
  const getRegisteredCorporations = useCallback(() => {
    return registeredCorporations;
  }, [registeredCorporations]);

  const updateESIConfig = useCallback(async (clientId: string, clientSecret?: string) => {
    if (!clientId.trim()) throw new Error('ESI Client ID is required');
    const response = await fetch('/api/settings.php', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ esi: { clientId: clientId.trim(), clientSecret } }),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) throw new Error(result?.error || 'Could not save ESI settings');
  }, []);

  const sessionIsAuthenticated = sessionReady && !!currentUser && currentUser.isActive !== false;

  const contextValue: AuthContextType = {
    eveSsoReady: serviceStatus.ready,
    serviceStatus,
    refreshServiceStatus,
    // Current user state
    user: sessionIsAuthenticated ? currentUser : null,
    sessionReady,
    sessionError,
    isAuthenticated: sessionIsAuthenticated,
    isLoading: isLoading || !sessionReady,
    
    // Authentication methods
    loginWithCredentials,
    loginWithESI,
    logout,
    
    setCorporationActive: changeRegistration,
    deleteCorporation: id => changeRegistration(id),
    getRegisteredCorporations,
    registrationStatus,
    reloadRegistrations,
    
    updateESIConfig,
    
    // Server session hydration
    hydrateSessionFromServer
  };

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
