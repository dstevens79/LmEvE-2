import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { compareMembers, memberColumns, type MemberColumn } from '@/lib/member-roster';
import React, { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { LoginPrompt } from '@/components/LoginPrompt';
import { 
  Users, 
  MagnifyingGlass, 
  Clock,
  MapPin,
  ArrowClockwise,
  UserCheck
} from '@phosphor-icons/react';
import { useLMeveData } from '@/lib/LMeveDataContext';
import { useAuth } from '@/lib/auth-provider';
import { PermissionsTab } from '@/components/settings/PermissionsTab';
import { isLocalSiteAdmin } from '@/lib/roles';
import { useKV } from '@/lib/kv';

function RoleCount({roles}:{roles:string[]}) {
  const names=[...new Set(roles)].sort();
  const [open,setOpen]=useState(false);
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><button className="rounded-md border px-2 py-1 text-xs tabular-nums"
      onMouseEnter={()=>setOpen(true)} onMouseLeave={()=>setOpen(false)}
      onFocus={e=>{if(e.target.matches(':focus-visible'))setOpen(true)}}
      aria-label={names.length+' roles'}>{names.length} roles</button></PopoverTrigger>
    <PopoverContent onOpenAutoFocus={e=>e.preventDefault()} onCloseAutoFocus={e=>e.preventDefault()}
      onMouseEnter={()=>setOpen(true)} onMouseLeave={()=>setOpen(false)}
      className="grid max-h-72 w-[min(28rem,90vw)] grid-cols-2 gap-2 overflow-y-auto text-xs">
      {names.length?names.map(role=><span className="break-words" key={role}>{role.replace(/([a-z])([A-Z])/g,'$1 $2')}</span>):'No assigned roles'}
    </PopoverContent>
  </Popover>
}

interface MembersProps {
  onLoginClick?: () => void;
  isMobileView?: boolean;
}

export function Members({ onLoginClick, isMobileView }: MembersProps) {
  const { user, getRegisteredCorporations } = useAuth();
  const canSeeAccounts = isLocalSiteAdmin(user) || (!!user &&
    getRegisteredCorporations().some(c => c.isActive && c.corporationId === user.corporationId) &&
    (user.role === 'corp_admin' || user.eveRoles?.some(r => /^(ceo|director)$/i.test(r))));
  const { members, loading, refreshMembers, reportCache, managedCorporationId } = useLMeveData();
  React.useEffect(() => {
    if (managedCorporationId) void refreshMembers();
  }, [managedCorporationId,reportCache]);
  const [activeSubTab, setActiveSubTab] = useKV<string>('members-subtab', 'roster');
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const [sort, setSort] = useState<{column: MemberColumn, descending: boolean}>({column: 'Member', descending: false});
  const columns = Object.keys(memberColumns) as MemberColumn[];
  const tracked = members.find(m => m.trackingAt)?.trackingAt;
  const sortBy = (column: MemberColumn) => setSort(old => ({column, descending: old.column === column && !old.descending}));

  const query = searchTerm.trim().toLowerCase();
  const filteredMembers = members.filter(member => {
    const matchesSearch = (member.name ?? member.characterName ?? '').toLowerCase().includes(query) ||
                         (member.title ?? '').toLowerCase().includes(query);
    const matchesRole = roleFilter === 'all' || (roleFilter === 'member' && member.accessLevel === 'member') || (member.roles ?? []).some(role => 
      role.toLowerCase().includes(roleFilter.toLowerCase())
    );
    const matchesStatus = statusFilter === 'all' || 
                         (statusFilter === 'online' && member.isOnline === true) ||
                         (statusFilter === 'offline' && member.isOnline === false) ||
                         (statusFilter === 'unknown' && member.isOnline === undefined);
    
    return matchesSearch && matchesRole && matchesStatus;
  }).sort((a, b) => compareMembers(a, b, sort.column, sort.descending));

  const formatDate = (dateString?: string) => {
    return dateString ? new Date(dateString).toLocaleDateString() : 'Unknown';
  };

  const formatLastLogin = (dateString?: string) => {
    if (!dateString) return 'Unknown';
    const date = new Date(dateString);
    const now = new Date();
    const diffHours = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60));
    
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return `${diffDays}d ago`;
    return date.toLocaleDateString();
  };

  const getSecurityStatusColor = (status?: number) => {
    if (status === undefined || !Number.isFinite(status)) return 'text-muted-foreground';
    if (status >= 5) return 'text-blue-400';
    if (status >= 0) return 'text-green-400';
    return 'text-red-400';
  };

  if (!user && onLoginClick) {
    return (
      <LoginPrompt 
        onLoginClick={onLoginClick || (() => {})}
        title="Corporation Members"
        description="Sign in to view and manage your corporation's member roster"
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Subtabs */}
      <Tabs value={canSeeAccounts ? activeSubTab : 'roster'} onValueChange={setActiveSubTab}>
        {canSeeAccounts && <TabsList className={`${isMobileView ? 'w-full' : 'grid w-[400px]'} grid-cols-2`}>
          <TabsTrigger value="roster" className="flex items-center gap-2">
            <Users size={16} />
            <span className={isMobileView ? 'text-sm' : ''}>Member Roster</span>
          </TabsTrigger>
          <TabsTrigger value="users" className="flex items-center gap-2">
            <UserCheck size={16} />
            <span className={isMobileView ? 'text-sm' : ''}>User Accounts</span>
          </TabsTrigger>
        </TabsList>}

        {/* Member Roster Tab */}
        <TabsContent value="roster" className="space-y-6 mt-6">
          <div className={`${isMobileView ? 'flex justify-end gap-2' : 'flex justify-end gap-2'}`}>
            <Button 
              variant="outline" 
              size="sm"
              onClick={() => void refreshMembers(true)}
              disabled={loading.members}
              className={isMobileView ? "mobile-touch-target" : ""}
            >
              <ArrowClockwise size={16} className={`${isMobileView ? '' : 'mr-2'} ${loading.members ? 'animate-spin' : ''}`} />
              {!isMobileView && 'Refresh'}
            </Button>
          </div>

          {/* Stats Cards */}
          <div className={`grid ${isMobileView ? 'grid-cols-2 gap-3' : 'grid-cols-1 md:grid-cols-4 gap-4'}`}>
            <Card className="bg-card border-border">
              <CardContent className="p-4">
                <div className="text-2xl font-bold">{members.length}</div>
                <p className="text-sm text-muted-foreground">Total Members</p>
              </CardContent>
            </Card>
            <Card className="bg-card border-border">
              <CardContent className="p-4">
                <div className="text-2xl font-bold text-green-400">
                  {tracked ? members.filter(m => m.isOnline).length : '—'}
                </div>
                <p className="text-sm text-muted-foreground">Online at last sync</p>
              </CardContent>
            </Card>
            <Card className="bg-card border-border">
              <CardContent className="p-4">
                <div className="text-2xl font-bold text-blue-400">
                  {members.filter(m => m.roles?.some(r => r === 'CEO' || r === 'Director')).length}
                </div>
                <p className="text-sm text-muted-foreground">CEO &amp; Directors</p>
              </CardContent>
            </Card>
            <Card className="bg-card border-border">
              <CardContent className="p-4">
                <div className="text-2xl font-bold text-accent">
                  {members.some(m => m.lastLogin) ? members.filter(m => {
                    if (!m.lastLogin) return false;
                    const lastLogin = new Date(m.lastLogin);
                    const daysSince = Math.floor((Date.now() - lastLogin.getTime()) / (1000 * 60 * 60 * 24));
                    return daysSince <= 7;
                  }).length : '—'}
                </div>
                <p className="text-sm text-muted-foreground">Logged in this week</p>
              </CardContent>
            </Card>
          </div>

          {/* Filters */}
          <Card className="bg-card border-border">
            <CardContent className="p-4">
              <div className={`${isMobileView ? 'space-y-3' : 'flex flex-col sm:flex-row gap-4'}`}>
                <div className="flex-1">
                  <div className="relative">
                    <MagnifyingGlass size={16} className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground" />
                    <Input
                      placeholder="Search members..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="pl-10"
                    />
                  </div>
                </div>
                <div className={`${isMobileView ? 'grid grid-cols-2 gap-3' : 'flex gap-4'}`}>
                  <Select value={roleFilter} onValueChange={setRoleFilter}>
                    <SelectTrigger className={isMobileView ? "w-full" : "w-[180px]"}>
                      <SelectValue placeholder="Filter by role" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Roles</SelectItem>
                      <SelectItem value="director">Directors</SelectItem>
                      <SelectItem value="manager">Managers</SelectItem>
                      <SelectItem value="foreman">Foremen</SelectItem>
                      <SelectItem value="member">Members</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger className={isMobileView ? "w-full" : "w-[180px]"}>
                      <SelectValue placeholder="Filter by status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Status</SelectItem>
                      <SelectItem value="online">Online</SelectItem>
                      <SelectItem value="offline">Offline</SelectItem>
                      <SelectItem value="unknown">Unknown</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Members Table */}
          <Card className="bg-card border-border">
            <CardHeader>
              <CardTitle>Member Directory ({filteredMembers.length})</CardTitle>
              <p className="text-xs text-muted-foreground">{tracked
                ? 'Online status estimated from EVE logon and logoff times at ' + new Date(tracked).toLocaleString()
                : 'Online status is unknown until member tracking data is available.'}</p>
              {isMobileView && <div className="flex gap-2">
                <select aria-label="Sort members" className="rounded border bg-background p-2" value={sort.column} onChange={e => sortBy(e.target.value as MemberColumn)}>
                  {columns.map(column => <option key={column}>{column}</option>)}
                </select>
                <Button variant="outline" onClick={() => sortBy(sort.column)}>{sort.descending ? 'Descending' : 'Ascending'}</Button>
              </div>}
            </CardHeader>
            <CardContent>
              {filteredMembers.length === 0 ? (
                <p className="text-sm text-muted-foreground" role="status">
                  {members.length > 0 ? 'No members match your filters.' :
                    loading.members ? 'Fetching the corporation roster…' : 'No corporation roster data is available.'}
                </p>
              ) : isMobileView ? (
                /* Mobile card layout */
                <div className="space-y-3">
                  {filteredMembers.map((member) => (
                    <div key={member.id} className="mobile-card">
                      <div className="mobile-card-header">
                        <div>
                          <div className="font-medium">{member.name}</div>
                          <div className="text-xs text-muted-foreground">ID: {member.characterId}</div>
                        </div>
                        <Badge 
                          variant={member.isOnline ? "default" : "secondary"}
                          className={`text-xs ${member.isOnline ? "bg-green-500/20 text-green-400" : "bg-muted text-muted-foreground"}`}
                        >
                          {member.isOnline == null ? 'Unknown' : member.isOnline ? 'Online' : 'Offline'}
                        </Badge>
                      </div>
                      
                      <div className="mobile-card-content">
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-muted-foreground">Title:</span>
                          <span className="text-sm font-medium">{member.title}</span>
                        </div>
                        
                        <div className="flex flex-wrap gap-1 justify-end">
                          <RoleCount roles={member.roles ?? []} />
                        </div>
                        
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-muted-foreground">Security:</span>
                          <span className={`font-mono text-sm ${getSecurityStatusColor(member.securityStatus)}`}>
                            {member.securityStatus?.toFixed(1) ?? 'Unknown'}
                          </span>
                        </div>
                        
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-muted-foreground">Location:</span>
                          <span className="text-sm flex items-center gap-1">
                            <MapPin size={12} className="text-muted-foreground" />
                            {member.location || 'Unknown'}
                          </span>
                        </div>
                        
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-muted-foreground">Ship:</span>
                          <span className="text-sm">{member.ship || 'Unknown Ship'}</span>
                        </div>
                        
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-muted-foreground">Last Login:</span>
                          <span className="text-sm flex items-center gap-1">
                            <Clock size={12} className="text-muted-foreground" />
                            {formatLastLogin(member.lastLogin)}
                          </span>
                        </div>
                        
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-muted-foreground">Joined:</span>
                          <span className="text-sm">{formatDate(member.joinDate)}</span>
                        </div>
                        
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                /* Desktop table layout */
                <Table className="data-table">
                  <TableHeader>
                    <TableRow>
                      {columns.map(column => (
                        <TableHead key={column} aria-sort={sort.column !== column ? 'none' : sort.descending ? 'descending' : 'ascending'}>
                          <button type="button" className="whitespace-nowrap hover:text-foreground" onClick={() => sortBy(column)}>
                            {column} <span aria-hidden>{sort.column !== column ? '↕' : sort.descending ? '↓' : '↑'}</span>
                          </button>
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredMembers.map((member) => (
                      <TableRow key={member.id}>
                        <TableCell>
                          <div>
                            <div className="font-medium">{member.name}</div>
                            <div className="text-xs text-muted-foreground">ID: {member.characterId}</div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="space-y-1">
                            <div className="text-sm font-medium">{member.title}</div>
                            <div className="flex flex-wrap gap-1">
                              <RoleCount roles={member.roles ?? []} />
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <span className={`font-mono text-sm ${getSecurityStatusColor(member.securityStatus)}`}>
                            {member.securityStatus?.toFixed(1) ?? 'Unknown'}
                          </span>
                        </TableCell>
                        <TableCell>
                          <div className="text-sm">
                            <div className="flex items-center gap-1">
                              <MapPin size={12} className="text-muted-foreground" />
                              {member.location || 'Unknown'}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {member.ship || 'Unknown Ship'}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1 text-sm">
                            <Clock size={12} className="text-muted-foreground" />
                            {formatLastLogin(member.lastLogin)}
                          </div>
                        </TableCell>
                        <TableCell className="text-sm">
                          {formatDate(member.joinDate)}
                        </TableCell>
                        <TableCell>
                          <Badge 
                            variant={member.isOnline ? "default" : "secondary"}
                            className={member.isOnline ? "bg-green-500/20 text-green-400" : "bg-muted text-muted-foreground"}
                          >
                            {member.isOnline == null ? 'Unknown' : member.isOnline ? 'Online' : 'Offline'}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* User Accounts Tab */}
        <TabsContent value="users" className="space-y-6 mt-6">
          {canSeeAccounts && <PermissionsTab isMobileView={isMobileView} initialPanel="users" />}
        </TabsContent>
      </Tabs>
    </div>
  );
}