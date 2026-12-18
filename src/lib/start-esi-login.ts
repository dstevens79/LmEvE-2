import { toast } from 'sonner';
export type EsiScopeType = 'basic' | 'selection' | 'enhanced' | 'corporation' | 'corporation-locations' | 'link' | 'personal-assets' | 'personal-locations' | 'personal-pi' | 'personal-skills' | 'mail-sender';

export type LoginWithEsiFn = (scopeType?: EsiScopeType, selected?: string[]) => Promise<string>;

/**
 * Canonical browser ESI SSO start.
 * All UI entry points (header, welcome, Settings, Corporations) should call this
 * so redirect_uri / state always go through the auth-provider server start path.
 */
export async function startEsiLogin(
  loginWithESI: LoginWithEsiFn,
  options: {
    scopeType?: EsiScopeType;
    /** Optional toast before redirect */
    announce?: boolean;
  } = {}
): Promise<void> {
  const resolvedScope = options.scopeType ?? 'basic';

  try {
    const authUrl = await loginWithESI(resolvedScope);
    if (!authUrl) {
      throw new Error('No authorize URL returned');
    }
    if (options.announce !== false) {
      toast.info('Redirecting to EVE SSO...');
    }
    window.location.href = authUrl;
  } catch (error) {
    console.error('ESI login start failed:', error);
    const msg = error instanceof Error ? error.message : 'Failed to initiate ESI login';
    toast.error(msg);
    throw error;
  }
}
