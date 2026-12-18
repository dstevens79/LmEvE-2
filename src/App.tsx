import { CorporationSync } from '@/components/CorporationSync';
import { canAccessSettingsTab } from '@/lib/roles';
import { overallServiceHealth, serviceHealthColor } from '@/lib/service-status';
import React, { useState, useEffect, useCallback } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Toaster } from '@/components/ui/sonner';
import { toast } from 'sonner';
import {
  Gear,
  SignOut,
  Rocket,
  SignIn,
  Eye,
  EyeSlash,
  DeviceMobile,
  Monitor,
  List,
  ArrowClockwise,
} from '@phosphor-icons/react';
import { useLocalKV, useGeneralSettings } from '@/lib/persistenceService';
import { TabType } from '@/lib/types';
import { CacheHealth, LMeveDataProvider } from '@/lib/LMeveDataContext';
import { useAuth } from '@/lib/auth-provider';
import { EVELoginButton } from '@/components/EVELoginButton';
import { useThemeManager } from '@/lib/themeManager';
import { PRIMARY_NAV_TABS, findPrimaryTab } from '@/lib/app-navigation';
import { startEsiLogin } from '@/lib/start-esi-login';
import { useIsMobile } from '@/hooks/use-mobile';
import { useInactivityLogout } from '@/hooks/useInactivityLogout';
import { useTabNavigation } from '@/hooks/useTabNavigation';
import { AppPrimaryNav } from '@/components/layout/AppPrimaryNav';

import { DatabaseFormProvider } from '@/lib/database-form';
import { Settings } from '@/components/tabs/Settings';

function AppContent() {
  // Settings hooks load from the server with credentials and re-pull after login.
  // No full-page reload / nuclear localStorage wipe — those erased setup state per-origin.
  React.useEffect(() => {
    try { localStorage.removeItem('lmeve-setup-status'); } catch {}
    try { localStorage.removeItem('lmeve-reset-v3'); } catch {}
    try { localStorage.removeItem('lmeve-settings-database'); } catch {}
  }, []);
  const [draft, setDraft] = useState<{ pilot: string; item: string }>();
  const [activeTab, setActiveTab] = useLocalKV<TabType>('active-tab', 'dashboard');
  const [activeSettingsTab, setActiveSettingsTab] = useLocalKV<string>('active-settings-tab', 'general');
    // Removed Settings â†’ ESI/SSO tab; credentials live under General.
    React.useEffect(() => {
      if (activeSettingsTab === 'sync-monitoring') setActiveSettingsTab('sync');
      if (activeSettingsTab === 'database' || activeSettingsTab === 'general' || activeSettingsTab === 'esi' || activeSettingsTab === 'eve' || activeSettingsTab === 'sso') {
        setActiveSettingsTab('connectivity');

      }
    }, [activeSettingsTab, setActiveSettingsTab]);
    const [settingsExpanded, setSettingsExpanded] = useLocalKV<boolean>('settings-expanded', false);
  const [mobilePreference, setIsMobileView] = useLocalKV<boolean>('mobile-view', false);
  const narrowScreen = useIsMobile();
  const isMobileView = narrowScreen || mobilePreference;
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const { 
    user, 
    isAuthenticated, 
    logout, 
    sessionReady,
    sessionError,
    loginWithCredentials,
    loginWithESI,
    eveSsoReady,
    serviceStatus,
    getRegisteredCorporations,
  } = useAuth();
  const [generalSettings] = useGeneralSettings();
  // Global, lightweight status for quick inline display in desktop nav
  const esiServiceStatus = serviceStatus.esi;
  const eveServerStatus = serviceStatus.eve;
  const evePlayersOnline = serviceStatus.players;
  const overallHealth = overallServiceHealth(serviceStatus);
  const [serverHostname, setServerHostname] = React.useState<string | null>(null);
  const [serverPublicIp, setServerPublicIp] = React.useState<string | null>(null);
  const [arrival] = useState(() => new URLSearchParams(window.location.search));
  const handledArrival = React.useRef(false);
  const [registeredPilots, setRegisteredPilots] = React.useState<number>(0);
  const [registeredCorpsCount, setRegisteredCorpsCount] = React.useState<number>(0);
  // SDE status (throttled via server)
  const [sdeIsOutdated, setSdeIsOutdated] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    if (!isAuthenticated) return;
    const request = new AbortController();
    const refreshMetrics = async () => {
      try {
        const response = await fetch('/api/app-metrics.php', { credentials: 'include', signal: request.signal });
        if (!response.ok) return;
        const metrics = await response.json();
        setRegisteredPilots(metrics.registeredPilotsCount ?? 0);
        setRegisteredCorpsCount(metrics.registeredCorpsCount ?? 0);
      } catch {}
    };
    void refreshMetrics();
    void (async () => {
      try {
        const response = await fetch('/api/system-status.php', { credentials: 'include', signal: request.signal });
        if (!response.ok) return;
        const { status } = await response.json();
        setServerHostname(status?.server?.hostname ?? null);
        setServerPublicIp(status?.server?.publicIp ?? null);
        setSdeIsOutdated(status?.sde?.status === 'red' ? true : status?.sde?.status === 'green' ? false : null);
      } catch {}
    })();
    const timer = window.setInterval(refreshMetrics, 60000);
    return () => { request.abort(); window.clearInterval(timer); };
  }, [isAuthenticated]);

  // A temporarily unreachable MySQL server is still configured.
  const needsDBSetup = serviceStatus.databaseConfigured === false;
  // Initialize theme system
  useThemeManager();
  
  // Simple login form state
  const [showQuickLogin, setShowQuickLogin] = useState(false);
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Auth provider already nulls `user` until session is real — use it directly.
  // (Do not double-gate; that previously left nav dead after a successful login.)
  const currentUser = user;
  const currentAuth = isAuthenticated && !!user;
  const currentLogout = logout;
  
  // Get corporation status for EVE login button
  const registeredCorps = getRegisteredCorporations();
  const pilotGrant = registeredCorps.find(c => c.isActive && c.corporationId === user?.corporationId)?.hasVaultedToken;
  const getValidationStatus = () => {
    if (!eveSsoReady) return 'not-configured';
    if (registeredCorps.length === 0) return 'no-corps';
    return 'configured';
  };

  useEffect(() => {
    if (!sessionReady) return;
    if (currentUser) {
      setShowQuickLogin(false);
      setLoginUsername('');
      setLoginPassword('');
    } else if (activeTab !== 'dashboard' || settingsExpanded) {
      setActiveTab('dashboard');
      setSettingsExpanded(false);
    }
  }, [sessionReady, currentUser, activeTab, settingsExpanded, setActiveTab, setSettingsExpanded]);

  useEffect(() => {
    if (!sessionReady || handledArrival.current) return;
    handledArrival.current = true;
    const auth = arrival.get('auth');
    if (!auth) return;
    window.history.replaceState({}, document.title, '/');
    if (auth === 'error') {
      const messages: Record<string, string> = {
        access_denied: 'EVE authorization was cancelled. Your permissions are unchanged.',
        invalid_scope: 'EVE rejected a requested scope. Check the permissions enabled for the EVE application.',
        invalid_state: 'This EVE request expired, was already used, or started in another browser. Start again here.',
        temporarily_unavailable: 'EVE sign-in is temporarily unavailable. Try again shortly.',
      };
      if (currentAuth) setActiveTab('corporations');
      toast.error(messages[arrival.get('reason') || ''] || 'EVE sign-in did not complete. Please try again.', { duration: Infinity, closeButton: true });
    } else if (auth === 'ok') {
      if (!currentAuth) {
        if (!sessionError) toast.error('Your browser did not return the LMeve session cookie. Allow cookies here and sign in again.');
        return;
      }
      setActiveTab('dashboard');
      setSettingsExpanded(false);
      if (arrival.get('setup') === 'pilot') {
        setActiveTab('corporations');
        toast.success('Pilot permissions saved');
      } else if (arrival.get('setup') === 'mail') {
        setActiveTab('settings');
        setActiveSettingsTab('eve-mail');
        setSettingsExpanded(true);
        toast.success('EVE Mail sender authorized');
      } else if (arrival.get('setup') === 'corp') {
        setActiveTab('corporations');
        setSettingsExpanded(false);
        toast.info('Checking saved corporation permissions. Follow enabled imports in Data Sync.');
      } else if (arrival.get('profile') === 'unavailable') {
        toast.warning('Signed in. EVE could not confirm your corporation. Sign in again later to load corporation data.');
      } else {
        toast.success('Signed in with EVE');
      }
    }
  }, [sessionReady, arrival, currentAuth, sessionError, setActiveTab, setSettingsExpanded]);

  useInactivityLogout(
    generalSettings?.sessionTimeout,
    generalSettings?.sessionTimeoutMinutes,
    logout
  );

  // Handle quick login form submission
  const handleQuickLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!loginUsername.trim() || !loginPassword.trim()) {
      toast.error('Please enter both username and password');
      return;
    }
    
    setIsLoggingIn(true);
    
    try {
      await loginWithCredentials(loginUsername.trim(), loginPassword.trim());

      // Always land on dashboard after login. Setup is available under Settings when admin.
      setActiveTab('dashboard');
      setSettingsExpanded(false);
      if (needsDBSetup) {
        toast.success('Signed in. Open Settings to finish database setup.');
      } else {
        toast.success('Login successful!');
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Please check your credentials.';
      toast.error(`Login failed: ${msg}`);
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleESILogin = useCallback(async (scopeType: 'basic' | 'enhanced' | 'corporation' | 'link' = 'basic') => {
    await startEsiLogin(loginWithESI, { scopeType }).catch(() => {});
  }, [loginWithESI]);

  const tabs = PRIMARY_NAV_TABS;
  useEffect(() => {
    if (!currentUser || activeTab !== 'manufacturing') setDraft(undefined);
  }, [activeTab, currentUser?.id]);

  const ActivePage = findPrimaryTab(activeTab)?.component;

    const { handleTabChange, handleSettingsTabChange } = useTabNavigation({
      currentUser,
      settingsExpanded,
      setActiveTab,
      setActiveSettingsTab,
      setSettingsExpanded,
      onRequireLogin: () => setShowQuickLogin(true),
    });

    if (!sessionReady) {
      return (
        <main className="grid min-h-screen place-content-center bg-background text-foreground">
          <div role="status" className="flex items-center gap-3">
            <ArrowClockwise size={24} className="text-accent animate-spin" />
            {arrival.get('auth') === 'ok' ? 'Opening LMeve…' : 'Checking your session…'}
          </div>
        </main>
      );
    }

    const statusPanel = (
      <div className="mb-3 space-y-2 text-xs">
        <div className="text-foreground font-semibold">System status</div>
        <CacheHealth/>
        <div className="flex items-center justify-between text-muted-foreground">
          <span>Database</span>
          <span className="flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${serviceHealthColor(serviceStatus.database)}`} />
            <span className="font-medium">{serviceStatus.database}</span>
          </span>
        </div>
        <div className="flex items-center justify-between text-muted-foreground">
          <span>ESI</span>
          <span className="flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${esiServiceStatus === 'online' ? 'bg-green-500' : esiServiceStatus === 'offline' ? 'bg-red-500' : 'bg-yellow-500'}`} />
            <span className="font-medium">{esiServiceStatus === 'online' ? 'Online' : esiServiceStatus === 'offline' ? 'Offline' : 'Unknown'}</span>
          </span>
        </div>
        <div className="flex items-center justify-between text-muted-foreground">
          <span>EVE Server</span>
          <span className="flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${eveServerStatus === 'online' ? 'bg-green-500' : eveServerStatus === 'offline' ? 'bg-red-500' : 'bg-yellow-500'}`} />
            <span className="font-medium">{eveServerStatus === 'online' ? 'Online' : eveServerStatus === 'offline' ? 'Offline' : 'Unknown'}</span>
          </span>
        </div>
        <div className="flex items-center justify-between text-muted-foreground">
          <span>Corp ESI</span>
          <span className="flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${pilotGrant ? 'bg-green-500' : 'bg-yellow-500'}`} />
            <span className="font-medium">{pilotGrant == null ? 'Unregistered' : pilotGrant ? 'Grant stored' : 'Missing'}</span>
          </span>
        </div>
        <div className="flex items-center justify-between text-muted-foreground">
          <span>SDE</span>
          <span className="flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${sdeIsOutdated === null ? 'bg-yellow-500' : sdeIsOutdated ? 'bg-red-500' : 'bg-green-500'}`} />
            <span className="font-medium">{sdeIsOutdated === null ? 'Unknown' : sdeIsOutdated ? 'Outdated' : 'Current'}</span>
          </span>
        </div>
        <div className="flex items-center justify-between text-muted-foreground">
          <span>Overall</span>
          <span className="flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${serviceHealthColor(overallHealth)}`} />
            <span className="font-medium">{overallHealth}</span>
          </span>
        </div>
        <div className="text-foreground font-semibold pt-1">EVE Online</div>
        <div className="flex items-center justify-between text-muted-foreground"><span>Pilots Online</span><span className="font-medium">{evePlayersOnline?.toLocaleString() ?? "—"}</span></div>
        <div className="flex items-center justify-between text-muted-foreground"><span>Registered Corps</span><span className="font-medium">{registeredCorpsCount}</span></div>
        <div className="flex items-center justify-between text-muted-foreground"><span>Registered Pilots</span><span className="font-medium">{registeredPilots}</span></div>
        <div className="text-foreground font-semibold pt-1">Server Info</div>
        <div className="flex items-center justify-between text-muted-foreground"><span>Server</span><span className="font-medium truncate max-w-[10rem]" title={serverHostname || undefined}>{serverHostname || 'Unknown'}</span></div>
        <div className="flex items-center justify-between text-muted-foreground"><span>External IP</span><span className="font-medium">{serverPublicIp || 'Unknown'}</span></div>
        <div className="border-b border-border pt-1" />
      </div>
    );

    return (
      <LMeveDataProvider>
        <DatabaseFormProvider key={user?.id ?? "signed-out"}>
        <CorporationSync viewingSync={activeTab === 'settings' && activeSettingsTab === 'sync'} open={() => {
          setActiveTab('settings')
          setSettingsExpanded(true)
          setActiveSettingsTab('sync')
          setShowMobileMenu(false)
        }}>
        <div className="min-h-screen bg-background text-foreground">
        <Toaster position="top-right" />
        

        
        {/* Quick Login Overlay */}
        {showQuickLogin && !currentUser && (
          <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center">
            <div className="bg-card border border-border rounded-lg p-6 w-full max-w-md mx-4 shadow-lg">
              <div className="text-center mb-6">
                <Rocket size={32} className="mx-auto text-accent mb-3" />
                <h2 className="text-xl font-semibold mb-2">
                  {needsDBSetup ? 'Admin sign-in required' : 'Sign In to LMeve'}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {needsDBSetup
                    ? 'Use the offline local admin account before configuring database or ESI.'
                    : 'Enter your credentials to access corporation management'}
                </p>
              </div>
              
              <form onSubmit={handleQuickLogin} className="space-y-4">
                <div>
                  <Input
                    type="text"
                    placeholder="Username"
                    value={loginUsername}
                    onChange={(e) => setLoginUsername(e.target.value)}
                    disabled={isLoggingIn}
                    className="w-full"
                    autoFocus
                  />
                </div>
                
                <div className="relative">
                  <Input
                    type={showPassword ? "text" : "password"}
                    placeholder="Password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    disabled={isLoggingIn}
                    className="w-full pr-10"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="absolute right-0 top-0 h-full px-3 hover:bg-transparent"
                    onClick={() => setShowPassword(!showPassword)}
                    disabled={isLoggingIn}
                  >
                    {showPassword ? (
                      <EyeSlash size={16} className="text-muted-foreground" />
                    ) : (
                      <Eye size={16} className="text-muted-foreground" />
                    )}
                  </Button>
                </div>
                
                <div className="flex gap-3 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setShowQuickLogin(false);
                      setLoginUsername('');
                      setLoginPassword('');
                    }}
                    disabled={isLoggingIn}
                    className="flex-1"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={isLoggingIn || !loginUsername.trim() || !loginPassword.trim()}
                    className="flex-1 bg-accent hover:bg-accent/90 text-accent-foreground"
                  >
                    {isLoggingIn ? 'Signing In...' : 'Sign In'}
                  </Button>
                </div>
              </form>
              
              <div className="text-xs text-muted-foreground text-center mt-4">
                Use EVE sign-in for a pilot. A local account can link a pilot after signing in.
              </div>
            </div>
          </div>
        )}
        
        {/* Header */}
        <header className="relative border-b border-border bg-card">
          {currentUser && <h2 className="pointer-events-none absolute left-1/2 top-1/2 hidden max-w-[26%] -translate-x-1/2 -translate-y-1/2 truncate text-lg font-semibold md:block xl:text-xl">{tabs.find(t=>t.id===activeTab)?.label ?? 'Settings'}</h2>}
          <div className="container mx-auto px-3 py-3 md:px-6 md:py-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-3">
                  <Rocket size={28} className="text-accent" />
                  <div>
                    <h1 className="text-lg font-bold text-foreground md:text-2xl">LmEvEv2</h1>
                    <p className="hidden text-sm text-muted-foreground lg:block">Corporation Management</p>
                  </div>
                </div>
                {currentUser && (
                  <Badge variant="secondary" className="hidden max-w-56 truncate text-xs bg-accent/20 text-accent border-accent/30 2xl:inline-block">
                    {currentUser.corporationName
                      || (currentUser.authMethod === 'manual' ? 'Local account' : 'No confirmed corporation')}
                  </Badge>
                )}
              </div>
              
              <div className="flex items-center gap-3">
                {currentUser ? (
                  // Authenticated user section
                  <>
                    {/* Identity chip — ESI portrait or local/bootstrap admin label */}
                    <div className="flex items-center gap-2">
                      {currentUser.authMethod === 'esi' && currentUser.characterId && (
                        <img
                          src={`https://images.evetech.net/characters/${currentUser.characterId}/portrait?size=64`}
                          alt={currentUser.characterName || 'Character'}
                          className="w-10 h-10 rounded-full border-2 border-accent/30"
                          onError={(e) => {
                            (e.target as HTMLImageElement).src = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzIiIGhlaWdodD0iMzIiIHZpZXdCb3g9IjAgMCAzMiAzMiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KPGNpcmNsZSBjeD0iMTYiIGN5PSIxNiIgcj0iMTYiIGZpbGw9IiMzMzMiLz4KPHN2ZyB3aWR0aD0iMTYiIGhlaWdodD0iMTYiIHZpZXdCb3g9IjAgMCAxNiAxNiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnIiB4PSI4IiB5PSI4Ij4KPHBhdGggZD0iTTggMTBDNi45IDEwIDYgOS4xIDYgOEM2IDYuOSA2LjkgNiA4IDZDOS4xIDYgMTAgNi45IDEwIDhDMTAgOS4xIDkuMSAxMCA4IDEwWiIgZmlsbD0iIzk5OSIvPgo8cGF0aCBkPSJNOCAxMkM1LjggMTIgNCA5LjggNCA4QzQgNi4yIDUuOCA0IDggNEM5LjggNCA4IDUuOCA4IDhDOCA5LjggOS44IDEyIDggMTJaIiBmaWxsPSIjOTk5Ii8+Cjwvc3ZnPgo8L3N2Zz4K';
                          }}
                        />
                      )}
                      <div className="max-w-24 leading-tight max-[370px]:hidden sm:max-w-44">
                        <p className="truncate text-sm font-semibold">
                          {currentUser.characterName || currentUser.username || 'Signed in'}
                        </p>
                        <p className="hidden truncate text-xs text-muted-foreground sm:block">
                          {currentUser.authMethod === 'manual'
                            ? (currentUser.role === 'super_admin' ? 'Local administrator' : 'Local account')
                            : (currentUser.corporationName || 'Unknown Corporation')}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {/* View Mode Toggle */}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setIsMobileView(!isMobileView)}
                        className="hidden border-border hover:bg-muted md:inline-flex"
                        title={isMobileView ? "Switch to Desktop View" : "Switch to Mobile View"}
                      >
                        {isMobileView ? (
                          <Monitor size={16} className="sm:mr-2" />
                        ) : (
                          <DeviceMobile size={16} className="sm:mr-2" />
                        )}
                        <span className="hidden sm:inline">
                          {isMobileView ? 'Desktop' : 'Mobile'}
                        </span>
                      </Button>
                      
                      {/* A signed-in local account can explicitly link a pilot. */}
                      {currentUser.authMethod === 'manual' && !currentUser.characterId && /^\d+$/.test(String(currentUser.id)) && eveSsoReady && (
                        <Button onClick={() => handleESILogin('link')} size="sm">Link EVE pilot</Button>
                      )}
                      <Button 
                        variant="outline" 
                        size="sm"
                        className="border-border hover:bg-muted"
                        aria-label="Logout" onClick={currentLogout}
                      >
                        <SignOut size={16} className="sm:mr-2" />
                        <span className="hidden sm:inline">Logout</span>
                      </Button>
                    </div>
                  </>
                ) : (
                  // Unauthenticated user section
                  <div className="flex items-center gap-2">
                    {/* View Mode Toggle - always visible */}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setIsMobileView(!isMobileView)}
                      className="hidden border-border hover:bg-muted md:inline-flex"
                      title={isMobileView ? "Switch to Desktop View" : "Switch to Mobile View"}
                    >
                      {isMobileView ? (
                        <Monitor size={16} className="sm:mr-2" />
                      ) : (
                        <DeviceMobile size={16} className="sm:mr-2" />
                      )}
                      <span className="hidden sm:inline">
                        {isMobileView ? 'Desktop' : 'Mobile'}
                      </span>
                    </Button>
                    
                    <Button 
                      onClick={() => setShowQuickLogin(true)}
                      variant="outline"
                      size="sm"
                    >
                      <SignIn size={16} className="sm:mr-2" />
                      <span className="hidden sm:inline">Local Sign In</span>
                    </Button>
                    {/* EVE SSO only after install setup (admin configures ESI first) */}
                    {eveSsoReady && (
                      <EVELoginButton
                        onClick={() => handleESILogin()}
                        size="small"
                        showCorporationCount={registeredCorps.length}
                        showValidationStatus={getValidationStatus()}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        {/* Main Content */}
        <div className="flex h-[calc(100vh-5rem)]">
          {/* Desktop Layout - Left Sidebar Navigation */}
          {!isMobileView && (
            <div className="w-64 bg-card border-r border-border flex flex-col">
              <div className="p-4 space-y-2 flex-1 overflow-y-auto">
                {statusPanel}
                <AppPrimaryNav
                  variant="desktop"
                  currentUser={currentUser}
                  activeTab={activeTab}
                  activeSettingsTab={activeSettingsTab}
                  settingsExpanded={settingsExpanded}
                  onTabChange={handleTabChange}
                  onSettingsTabChange={handleSettingsTabChange}
                  tabs={tabs}
                />
              </div>
            </div>
          )}

          {/* Main Content Container */}
          <div className="flex-1 overflow-hidden flex flex-col">
            {/* Mobile Layout - Top Navigation Bar */}
            {isMobileView && (
              <div className="bg-card border-b border-border">
                <div className="flex items-center justify-between p-3">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowMobileMenu(!showMobileMenu)}
                    className="flex items-center gap-2"
                  >
                    <List size={20} />
                    <span className="text-sm font-medium">Menu</span>
                  </Button>
                  
                  {/* Current tab indicator */}
                  <div className="flex items-center gap-2 text-sm">
                    {activeTab === 'settings' ? (
                      <>
                        <Gear size={16} />
                        <span>Settings</span>
                        {activeSettingsTab && (
                          <>
                            <span className="text-muted-foreground">·</span>
                            <span className="capitalize">{activeSettingsTab}</span>
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        {(() => {
                          const currentTab = tabs.find(t => t.id === activeTab);
                          if (currentTab) {
                            const IconComponent = currentTab.icon;
                            return (
                              <>
                                <IconComponent size={16} />
                                <span>{currentTab.label}</span>
                                {'badge' in currentTab && currentTab.badge && (
                                  <Badge variant="secondary" className="text-xs h-5">
                                    {currentTab.badge}
                                  </Badge>
                                )}
                              </>
                            );
                          }
                          return null;
                        })()}
                      </>
                    )}
                  </div>
                </div>

                {showMobileMenu && (
                  <div className="max-h-[68vh] overflow-y-auto border-t border-border bg-card">
                    <details className="px-4 py-2 text-sm"><summary className="cursor-pointer">Service status</summary>{statusPanel}</details>
                    <AppPrimaryNav
                      variant="mobile"
                      currentUser={currentUser}
                      activeTab={activeTab}
                      activeSettingsTab={activeSettingsTab}
                      settingsExpanded={settingsExpanded}
                      onTabChange={handleTabChange}
                      onSettingsTabChange={handleSettingsTabChange}
                      onNavigateComplete={() => setShowMobileMenu(false)}
                      tabs={tabs}
                    />
                  </div>
                )}
              </div>
            )}

            {/* Content Area */}
            <div className="flex-1 overflow-hidden">
              <div className="h-full overflow-y-auto">
                <div className={`${isMobileView ? 'px-4 py-4' : 'container mx-auto px-6 py-6'}`}>
                  {!currentUser ? (
                    // Never expose Settings/DB/ESI setup without an authenticated admin session.
                    <div className="flex items-center justify-center h-full">
                      <div className="text-center space-y-4 max-w-md">
                        {sessionError && <p role="alert" className="text-destructive">{sessionError} <button className="underline" onClick={() => window.location.reload()}>Reload</button></p>}
                        <Rocket size={48} className="mx-auto text-accent" />
                        <h2 className="text-2xl font-bold">
                          {needsDBSetup ? 'Finish setup' : 'Welcome to LMeve'}
                        </h2>
                        <p className="text-muted-foreground">
                          {needsDBSetup
                            ? 'Sign in with the local admin account first. Database and ESI configuration are only available after authentication.'
                            : 'LMeve is a comprehensive corporation management tool for EVE Online. Sign in to access your corporation\'s data and management features.'}
                        </p>
                        <div className="flex flex-col sm:flex-row gap-3 justify-center">
                          <Button
                            onClick={() => setShowQuickLogin(true)}
                            className="bg-accent hover:bg-accent/90 text-accent-foreground"
                          >
                            <SignIn size={16} className="mr-2" />
                            Local Sign In
                          </Button>
                          {eveSsoReady && (
                            <EVELoginButton
                              onClick={() => handleESILogin()}
                              showCorporationCount={registeredCorps.length}
                              showValidationStatus={getValidationStatus()}
                            />
                          )}
                        </div>
                      </div>
                    </div>
                  ) : activeTab === 'settings' ? (
                    <Settings
                      onOpenEsi={() => handleTabChange('corporations')}
                      activeTab={canAccessSettingsTab(currentUser, activeSettingsTab) ? activeSettingsTab : 'sync'}
                      isMobileView={isMobileView}
                    />
                  ) : ActivePage ? (
                    <ActivePage
                      onNavigate={handleTabChange}
                      onOpenEsi={() => handleTabChange('corporations')}
                      onAssignJob={(item: string) => {
                        setDraft({ pilot: String(currentUser?.id), item });
                        handleTabChange('manufacturing');
                      }}
                      assignmentItem={draft?.pilot === String(currentUser?.id) ? draft?.item : undefined}
                      onLoginClick={() => setShowQuickLogin(true)}
                      isMobileView={isMobileView}
                    />
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
        </CorporationSync>
        </DatabaseFormProvider>
      </LMeveDataProvider>
  );
}

function App() {
  return <AppContent />;
}

export default App;
