import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';

interface ExternalAccount {
  id: number | string;
  username: string;
  role: string;
  is_active: number | string;
  issued_by: string;
  reason: string;
  issued_at: string;
  linked_at: string | null;
  linked_character_id: number | string | null;
  character_name: string | null;
}

async function externalAccountsRequest(options?: RequestInit) {
  const response = await fetch('/api/auth/external-accounts.php', {
    credentials: 'same-origin',
    cache: 'no-store',
    ...options,
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.error || 'External account request failed');
  return result;
}

export function ExternalPilotAccounts() {
  const [accounts, setAccounts] = useState<ExternalAccount[]>([]);
  const [roles, setRoles] = useState<{ key: string; name: string }[]>([]);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  const [role, setRole] = useState('guest');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await externalAccountsRequest({ signal });
      setAccounts(result.accounts);
      setRoles(result.roles);
      setError('');
    } catch (cause) {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : 'Unable to load external accounts');
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSending(true);
    try {
      await externalAccountsRequest({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, reason, role }),
      });
      setUsername('');
      setPassword('');
      setReason('');
      setRole('guest');
      toast.success('External pilot account issued');
      await load();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : 'Unable to issue the account');
    } finally {
      setSending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">External pilot accounts</CardTitle>
        <p className="text-sm text-muted-foreground">
          Issue a temporary login to someone who needs site access outside a tracked corporation.
          They sign in once and select Link EVE pilot. The temporary password stops working after linking.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <form onSubmit={issue} className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="external-username">Username</Label>
            <Input id="external-username" value={username} onChange={e => setUsername(e.target.value)}
              autoComplete="off" minLength={3} maxLength={64} required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="external-password">Temporary password</Label>
            <Input id="external-password" value={password} onChange={e => setPassword(e.target.value)}
              type="password" autoComplete="new-password" minLength={12} maxLength={72} required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="external-role">Site role</Label>
            <select id="external-role" value={role} onChange={e => setRole(e.target.value)} required
              className="block w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
              {roles.map(item => <option key={item.key} value={item.key}>{item.name}</option>)}
            </select>
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="external-reason">Reason for issuing this account</Label>
            <Textarea id="external-reason" value={reason} onChange={e => setReason(e.target.value)}
              maxLength={1000} rows={2} required />
          </div>
          <Button type="submit" disabled={sending || !roles.some(item => item.key === role)} className="w-fit">
            {sending ? 'Issuing…' : 'Issue temporary login'}
          </Button>
        </form>
        {accounts.length > 0 && (
          <ul className="divide-y rounded-md border">
            {accounts.map(account => (
              <li key={account.id} className="space-y-1 p-3 text-sm">
                <p className="font-medium">
                  {account.username} · {account.role} · {
                    Number(account.is_active) === 0 ? 'Disabled' :
                    account.linked_at ? 'Linked to ' + (account.character_name || account.linked_character_id) : 'Awaiting EVE link'
                  }
                </p>
                <p>{account.reason}</p>
                <p className="text-xs text-muted-foreground">
                  Issued by {account.issued_by} on {account.issued_at}
                  {account.linked_at && <> · Linked on {account.linked_at}</>}
                </p>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

