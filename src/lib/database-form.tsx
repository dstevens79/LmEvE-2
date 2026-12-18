import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { defaultDatabaseSettings, requestSettingsReload, type DatabaseSettingsState } from './persistenceService';

type Form = DatabaseSettingsState & { revision: string };

async function requestDatabase(draft?: Form): Promise<Form> {
  const response = await fetch('/api/settings.php?section=database', {
    method: draft ? 'POST' : 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json' },
    body: draft ? JSON.stringify({ database: {
      host: draft.host, port: draft.port, database: draft.database, username: draft.username,
      password: draft.password, sudoUsername: draft.sudoUsername, sudoPassword: draft.sudoPassword,
      revision: draft.revision,
    } }) : undefined,
  });
  const result = await response.json();
  const db = result?.settings?.database;
  if (!response.ok || result?.ok !== true || !db?.revision || typeof db.configured !== 'boolean') {
    throw new Error(result?.error || 'The server did not confirm the database settings.');
  }
  return {
    ...defaultDatabaseSettings, ...db, port: Number(db.port ?? 3306),
    password: db.passwordSet ? '***' : '', sudoPassword: db.sudoPasswordSet ? '***' : '',
  };
}

// The provider lives above the tabs. Only the signed-in administrator's
// Connectivity panel can initiate a read. Never persist drafts in web storage.
function useFormState() {
  const [saved, setSaved] = useState<Form>();
  const [draft, setDraft] = useState<Form>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);

  const request = useCallback(async (changes?: Form) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const confirmed = await requestDatabase(changes).catch(cause => {
        if (changes || !['TimeoutError','TypeError'].includes(cause?.name)) throw cause;
        return requestDatabase();
      });
      setSaved(confirmed);
      setDraft(undefined);
      if (changes) requestSettingsReload();
      return confirmed;
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : 'Server unavailable';
      setError((changes ? 'Save was not confirmed. ' : 'Could not load database settings. ') + detail);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }, []);

  const update = (key: keyof DatabaseSettingsState, value: string | number) => {
    if (!saved || pending.current) return;
    setDraft(current => ({ ...(current ?? saved), [key]: value }));
  };
  return { saved, draft, busy, error, request, update };
}

const FormContext = createContext<ReturnType<typeof useFormState> | null>(null);

export function DatabaseFormProvider({ children }: { children: React.ReactNode }) {
  return <FormContext.Provider value={useFormState()}>{children}</FormContext.Provider>;
}

export function useDatabaseForm() {
  const form = useContext(FormContext);
  if (!form) throw new Error('Database form provider missing');
  return form;
}
