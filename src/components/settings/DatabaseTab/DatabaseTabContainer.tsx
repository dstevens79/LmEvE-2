import React from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { DatabaseConfigPanel } from './DatabaseConfigPanel';
import { ConnectionLogsPanel } from './ConnectionLogsPanel';
import { CaretRight, ArrowClockwise, Trash, Download, Database } from '@phosphor-icons/react';
import { useAuth } from '@/lib/auth-provider';
import { isLocalSiteAdmin } from '@/lib/roles';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { validateSettings } from '@/lib/persistenceService';
import { useDatabaseForm } from '@/lib/database-form';
import { toast } from 'sonner';

const DatabaseTabContainer: React.FC = () => {
  const { user } = useAuth();
  const { saved, draft, busy, request, error } = useDatabaseForm();
  const canEdit = isLocalSiteAdmin(user);
  const dirtyOnEntry = React.useRef(!!draft);
  React.useEffect(() => {
    if (canEdit && !saved && !dirtyOnEntry.current) void request();
  }, [request, canEdit, saved]);

  if (!canEdit) return <p>Only a site administrator can edit the database connection.</p>;
  return <>
    {error && <div role="alert" className="text-sm text-destructive flex items-center gap-2">
      {error} {saved && !draft && 'Showing the last confirmed settings.'}
      {!draft && <Button variant="outline" size="sm" onClick={() => void request()}>Retry</Button>}
    </div>}
    {!saved && !error && <p role="status">Reading saved database settings…</p>}
    {saved && <div className="flex flex-wrap items-center gap-3 pb-3 text-sm">
      <Button variant="outline" size="sm" disabled={busy||!!draft} onClick={()=>void request()}>Reload saved settings</Button>
      <a href="#database-maintenance" className="text-primary underline">Deploy schema / Update SDE and icons</a>
      {draft && 'Save changes to enable maintenance.'}
    </div>}
    {saved && <DatabaseEditor settings={draft ?? saved} busy={busy} />}
  </>;
};

function DatabaseEditor({ settings: databaseSettings, busy }: {
  settings: NonNullable<ReturnType<typeof useDatabaseForm>['saved']>;
  busy: boolean;
}) {
  const { draft, saved, request, update } = useDatabaseForm();
  const { user: currentUser, serviceStatus, refreshServiceStatus } = useAuth();
  const dbConnected = serviceStatus.database === 'online';

  // Connection/logs state localized to the tab
  const [testingConnection, setTestingConnection] = React.useState(false);
  const [connectionLogs, setConnectionLogs] = React.useState<string[]>([]);


  // DB admin action state
  const [isRunningDbAction, setIsRunningDbAction] = React.useState(false);
  const [runningImport, setRunningImport] = React.useState<'icons'|'sde'|null>(null);
  const [pendingDbAction, setPendingDbAction] = React.useState<'clear' | 'schema' | 'sde' | 'icons' | null>(null);
  const [sudoPasswordInput, setSudoPasswordInput] = React.useState('');

  const addConnectionLog = (message: string) => {
    const timestamp = new Date().toLocaleTimeString();
    setConnectionLogs(prev => [...prev, `[${timestamp}] ${message}`]);
  };
  const clearConnectionLogs = () => setConnectionLogs([]);

  const saveDatabase = async () => {
    if (!draft || busy) return;
    const errors = validateSettings('database', draft);
    if (errors.length) {
      toast.error(errors.join(', '));
      return;
    }
    const confirmed = await request(draft);
    if (confirmed) {
      addConnectionLog('Database settings verified and saved on server');
      toast.success('Database settings saved');
    }
  };

  const handleTestDbConnection = async () => {
      if (testingConnection) return;

      const { host, port, database, username } = databaseSettings;
      const password = databaseSettings.password;
    
      if (!host || !port || !database || !username || !password) {
        toast.error('All database fields are required');
        return;
      }
    
      // Test only: no save, no connect latch, no login, no page reload.
      setTestingConnection(true);
    
      try {
        addConnectionLog('Starting database connection test (no save)...');
        addConnectionLog(`Target: ${username}@${host}:${port}/${database}`);

        addConnectionLog('Server probe via /api/test-connection.php ...');
        const r = await fetch('/api/test-connection.php', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            host,
            port: Number(port),
            database,
            username,
            password,
          }),
        });

        if (!r.ok) {
          let errText = `HTTP ${r.status}`;
          try {
            const j = await r.json();
            if (j?.error) errText = String(j.error);
            else if (j?.mysqlError) errText = String(j.mysqlError);
          } catch {}
          addConnectionLog(`Connection test FAILED: ${errText}`);
          toast.error(`Connection failed: ${errText}`);
          return;
        }

        const j = await r.json();
        if (j?.ok === false || !j?.canSelectLmeve) {
          const errText = j?.mysqlError || j?.error || 'Connection failed';
          addConnectionLog(`Connection test FAILED: ${errText}`);
          toast.error(`Connection failed: ${errText}`);
          return;
        }

        if (typeof j?.latencyMs === 'number') {
          addConnectionLog(`Latency: ${j.latencyMs}ms`);
        }
        addConnectionLog(`MySQL: ${j?.serverVersion || 'unknown'} | User: ${j?.currentUser || 'unknown'}`);
        addConnectionLog(`Select DB '${database}': ${j?.canSelectLmeve ? 'OK' : 'FAILED'}`);
        addConnectionLog(`Users table: ${j?.usersTableExists ? 'FOUND' : 'NOT FOUND'}`);
        if (typeof j?.adminExists === 'boolean') {
          addConnectionLog(`Admin user: ${j.adminExists ? 'FOUND' : 'NOT FOUND'}`);
        }
        if (j?.adminPasswordInfo && typeof j.adminPasswordInfo === 'object') {
          const info = j.adminPasswordInfo;
          addConnectionLog(`Admin password type: ${info.type || 'unknown'}`);
           addConnectionLog(
            info.matchesDefault
              ? 'Legacy database admin has a default password. Retire that account.'
              : 'Admin login password has been changed from default'
          );
        }

        addConnectionLog('Connection test succeeded. Click Save to persist settings.');
        toast.success('Connection test succeeded');
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : 'Unknown connection error';
        addConnectionLog(`Test error: ${errorMsg}`);
        toast.error(`Test error: ${errorMsg}`);
      } finally {
        addConnectionLog('Database connection test completed');
        setTestingConnection(false);
      }
    };

  // --- DB Admin Actions ---
  const isSiteAdmin = !!(currentUser && isLocalSiteAdmin(currentUser));

  const handleDbAdminActionClick = (action: 'clear' | 'schema' | 'sde' | 'icons') => {
    if (busy || draft || !databaseSettings.configured) {
      toast.error('Save the application database settings before this action');
      return;
    }
    if (!dbConnected && action === 'clear') {
      toast.error('Connect to database first');
      return;
    }
    if (!isSiteAdmin) {
      toast.error('Admin privileges required');
      return;
    }
    setSudoPasswordInput('');
    setPendingDbAction(action);
  };

  const confirmDbAdminAction = async () => {
    if (!pendingDbAction) return;

    setIsRunningDbAction(true);
    const action = pendingDbAction;
    setPendingDbAction(null);

    const dbName = databaseSettings.database || 'lmeve2';
    addConnectionLog(`→ ${action} action requested on "${dbName}"`);

    try {
      const resp = await fetch('/api/db-admin-actions.php', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          sudoPassword: sudoPasswordInput,
          target: {
            host: databaseSettings.host,
            port: databaseSettings.port,
            database: databaseSettings.database,
            username: databaseSettings.username,
          },
        }),
      });

      const data = await resp.json().catch(() => ({}));

      if (!resp.ok || data.ok === false) {
        const err = data.error || `HTTP ${resp.status}`;
        const mysqlErr = data.mysqlError ? ` (${data.mysqlError})` : '';
        addConnectionLog(`❌ ${action} failed: ${err}${mysqlErr}`);
        if (data.failedStatement) addConnectionLog(`Failed SQL: ${data.failedStatement}`);
        toast.error(`${action} failed: ${err}`);
      } else {
        if (data.started && (action==='icons'||action==='sde')) {
          setRunningImport(action);
          const message=(action==='icons'?'Item icon':'SDE')+' import started in the background';
          addConnectionLog(message);
          toast.info(message);
        } else {
          let detail = '';
          if (data.tablesCreated) detail = `${data.tablesCreated} tables`;
          else if (data.droppedTables) detail = `${data.droppedTables} tables dropped`;
          addConnectionLog(`✅ ${action} succeeded${detail ? ` — ${detail}` : ''}`);
          toast.success(`${action} succeeded${detail ? ` (${detail})` : ''}`);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      addConnectionLog(`❌ ${action} error: ${msg}`);
      toast.error(`${action} error: ${msg}`);
    } finally {
      setIsRunningDbAction(false);
      setSudoPasswordInput('');
    }
  };

  const dbActionLabels: Record<'clear' | 'schema' | 'sde' | 'icons', string> = {
    clear: 'clear all LMeve data (drops all tables)',
    schema: 'initialize fresh schema (creates tables)',
    icons: 'update item icons',
    sde: 'download and import EVE static data',
  };

  const readImportStatus = async (job:'icons'|'sde', showLog: boolean) => {
    const label=job==='icons'?'Item icons':'SDE';
    try {
      const response = await fetch(`/api/db-admin-actions.php?action=${job}-status`, { credentials: 'include', cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const status = await response.json();
      const lines = Array.isArray(status.lines) ? status.lines : [];
      if (showLog || status.state !== 'running') {
        addConnectionLog(`${label} import status: ${status.state}`);
        for (const line of lines.slice(-12)) addConnectionLog(`${label}: ${line}`);
      }
      if (status.state === 'success' || status.state === 'failed' || status.state === 'unknown') {
        setRunningImport(prev=>prev===job?null:prev);
        if (status.state === 'success') toast.success(label+' updated');
        else toast.error(label+' update failed. See the connection log.');
      }
    } catch (error) {
      addConnectionLog(`${label} status check failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  React.useEffect(() => {
    if (!runningImport) return;
    void readImportStatus(runningImport,false);
    const timer = window.setInterval(() => { void readImportStatus(runningImport,false); }, 5000);
    return () => window.clearInterval(timer);
  }, [runningImport]);

  return (
    <>
      <p className="text-sm text-muted-foreground" role="status">
        {saved?.configured ? `Saved connection · ${saved.host}:${saved.port}/${saved.database}` : 'No complete connection saved.'}
        {busy ? (draft ? ' · Verifying and saving…' : ' · Checking saved settings…') : draft ? ' · Unsaved changes' : ''}
      </p>
      {/* DB Admin Maintenance — visible only for site admins when connected */}
      {isSiteAdmin && (
        <div id="database-maintenance" className="border-t border-border pt-6 space-y-4">
          <Card className="border-destructive/30">
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <Database size={20} />
                Database Maintenance
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="text-sm text-muted-foreground">
                Administrative actions on the <code className="bg-muted px-1 rounded">{databaseSettings.database || 'lmeve2'}</code> database.
                The server checks for new SDE and icon releases daily. Use the buttons below to reimport manually. Clear requires the database admin password.
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={busy || !!draft || isRunningDbAction || !!runningImport}
                  onClick={() => handleDbAdminActionClick('clear')}
                >
                  <Trash size={16} className="mr-2" />
                  Clear All Data
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || !!draft || isRunningDbAction || !!runningImport}
                  onClick={() => handleDbAdminActionClick('schema')}
                >
                  <Database size={16} className="mr-2" />
                  Deploy schema
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || !!draft || isRunningDbAction || !!runningImport}
                  onClick={() => handleDbAdminActionClick('sde')}
                >
                  <Download size={16} className="mr-2" />
                  {runningImport==='sde'?'Updating SDE…':'Update SDE Data'}
                </Button>
                <Button variant="outline" size="sm" disabled={busy || !!draft || isRunningDbAction || !!runningImport}
                  onClick={()=>handleDbAdminActionClick('icons')}>
                  <Download size={16} className="mr-2" />
                  {runningImport==='icons'?'Updating icons…':'Update item icons'}
                </Button>
                <Button variant="outline" size="sm" onClick={() => { void readImportStatus('sde',true); }}>
                  SDE Import Log
                </Button>
                <Button variant="outline" size="sm" onClick={()=>void readImportStatus('icons',true)}>
                  Icon Import Log
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Sudo password confirmation dialog */}
      <fieldset disabled={busy} className="min-w-0">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <DatabaseConfigPanel
          databaseSettings={databaseSettings}
          onUpdate={update}
        />

        {/* Action Bar under configuration (spans the two config columns) */}
        <div className="lg:col-span-2 -mt-2">
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleTestDbConnection}
              disabled={testingConnection}
              className="hover:bg-accent/10 active:bg-accent/20 transition-colors"
            >
              {testingConnection ? (
                <>
                  <ArrowClockwise size={16} className="mr-2 animate-spin" />
                  Testing...
                </>
              ) : (
                <>
                  <CaretRight size={16} className="mr-2" />
                  Test Connection
                </>
              )}
            </Button>

            <Button variant="outline" size="sm" onClick={() => void refreshServiceStatus()}>
              Refresh status
            </Button>

            <Button onClick={saveDatabase} disabled={!draft || busy} size="sm" title="Save database configuration on the server">
              Save
            </Button>

            <Button
              variant="outline"
              onClick={() => void request()}
              size="sm"
            >
              {draft ? 'Discard changes' : 'Reload settings'}
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Test Connection uses the values in this form. Save checks MySQL before replacing the saved connection. Masked dots indicate a stored password.
          </p>
        </div>

        {/* Connection Logs + Actions (Right column) */}
        <ConnectionLogsPanel
          logs={connectionLogs}
          onClear={clearConnectionLogs}
        />
      </div>
      </fieldset>

      <AlertDialog
        open={pendingDbAction !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPendingDbAction(null);
            setSudoPasswordInput('');
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{pendingDbAction === 'schema' ? 'Initialize database schema' : pendingDbAction === 'sde' ? 'Import EVE static data' : pendingDbAction==='icons'?'Update item icons':'Confirm database admin password'}</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDbAction === 'schema'
                ? 'Create missing tables in the configured database using the saved application user.'
                : pendingDbAction === 'sde'
                ? 'Download and import the latest EVE static data into EveStaticData using the saved application database user.'
                : pendingDbAction==='icons'
                ? 'Download and verify the latest Turtle icon bundle and replace the item icons in EveStaticData.'
                : <>Enter the database admin password to <strong>{pendingDbAction && dbActionLabels[pendingDbAction]}</strong>. This operation cannot be undone.</>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {pendingDbAction === 'clear' && <Input
            type="password"
            placeholder="Database admin password"
            value={sudoPasswordInput}
            onChange={(e) => setSudoPasswordInput(e.target.value)}
            disabled={isRunningDbAction}
          />}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isRunningDbAction}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={isRunningDbAction || (pendingDbAction === 'clear' && !sudoPasswordInput)}
              onClick={confirmDbAdminAction}
            >
              {isRunningDbAction ? 'Running...' : 'Confirm'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default DatabaseTabContainer;
