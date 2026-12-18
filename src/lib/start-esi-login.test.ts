import { afterEach, describe, expect, it, vi } from 'vitest';
import { startEsiLogin } from './start-esi-login';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn() } }));

afterEach(() => vi.unstubAllGlobals());

describe('EVE sign-in intent', () => {
  it('starts ordinary EVE sign-in in a new browser without local credentials', async () => {
    const location = { href: '' };
    vi.stubGlobal('window', { location });
    const authorize = vi.fn(async () => 'https://login.eveonline.com/');
    await startEsiLogin(authorize);
    expect(authorize).toHaveBeenCalledWith('basic');
    expect(location.href).toBe('https://login.eveonline.com/');
  });

  it.each(['basic', 'enhanced', 'personal-assets', 'personal-locations', 'corporation-locations', 'personal-skills', 'link', 'corporation'] as const)(
    'sends only the requested intent for %s',
    async (scopeType) => {
      const location = { href: '' };
      vi.stubGlobal('window', { location });
      const authorize = vi.fn(async () => 'https://login.eveonline.com/');
      await startEsiLogin(authorize, { scopeType });
      expect(authorize).toHaveBeenCalledWith(scopeType);
      expect(location.href).toBe('https://login.eveonline.com/');
    },
  );
});
