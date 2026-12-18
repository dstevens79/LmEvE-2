import { DiscordSettings } from '@/components/settings/DiscordSettings'
import { MailSettings } from '@/components/settings/MailSettings'
import ConnectivityTab from '@/components/settings/ConnectivityTab'
import { DataSyncSettings } from '@/components/settings/DataSyncSettings'
import { PermissionsTab } from '@/components/settings/PermissionsTab'
import { useAuth } from '@/lib/auth-provider'
import { canAccessSettingsTab } from '@/lib/roles'

interface SettingsProps {
  onOpenEsi?: () => void
  activeTab: string
  isMobileView?: boolean
}

export function Settings({ activeTab, isMobileView, onOpenEsi }: SettingsProps) {
  const { user } = useAuth()
  const tab = activeTab==='discord' || activeTab==='eve-mail' || activeTab === 'permissions' || activeTab === 'connectivity' ? activeTab : 'sync'
  return <div className="space-y-6">
    
    {!canAccessSettingsTab(user, tab) ? <p>You do not have access to these settings.</p>
      : tab === 'discord' ? <DiscordSettings key={user?.corporationId}/>
      : tab === 'eve-mail' ? <MailSettings key={user?.corporationId}/>
      : tab === 'connectivity' ? <ConnectivityTab />
      : tab === 'permissions' ? <PermissionsTab isMobileView={isMobileView} />
      : <DataSyncSettings onOpenEsi={onOpenEsi} isMobileView={isMobileView} />}
  </div>
}

export default Settings
