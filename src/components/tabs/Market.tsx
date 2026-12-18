import React, { useState, useMemo, useEffect } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { LoginPrompt } from '@/components/LoginPrompt';
import { useAuth } from '@/lib/auth-provider';
import { useLMeveData } from '@/lib/LMeveDataContext';
import { TabComponentProps } from '@/lib/types';
import { 
  ShoppingCart,
  Funnel,
  Clock,
  CheckCircle,
  XCircle,
  Minus,
  ArrowClockwise
} from '@phosphor-icons/react';
import { MonthPicker, Stat, isk, useMonthlyReport } from '../MonthlyReport';
import { fetchClosedOrders } from '@/lib/corp-data';
import { canAccessTab } from '@/lib/roles';
import { Income, readIncome } from './Income';

function SalesTotals() {
  const report = useMonthlyReport('income', readIncome);
  const row = report.data?.trend.slice(-1)[0];
  return <>
    <Stat label="Matched sales" value={isk(row?.sales ?? null)} note={report.error || 'Produced items sold in selected month'} />
    <Stat label="Estimated profit" value={isk(row?.profit ?? null)} note="Matched production only" />
  </>;
}

export function Market({ onLoginClick }: TabComponentProps) {
  const { user, getRegisteredCorporations } = useAuth();
  const registered = getRegisteredCorporations().some(c => c.isActive && c.corporationId === user?.corporationId);
  const { marketOrders, loading, refreshMarketOrders, dataSource, reportCache } = useLMeveData();
  const closed = useMonthlyReport('closed-orders',fetchClosedOrders);
  const financials = canAccessTab(user,'income');
  const [orderFilter, setOrderFilter] = useState<'all' | 'buy' | 'sell'>('all');
  const [stateFilter, setStateFilter] = useState<'all' | 'active' | 'expired' | 'cancelled' | 'fulfilled'>('all');
  const [searchTerm, setSearchTerm] = useState('');

  // Active orders use the latest sync regardless of the report month.
  useEffect(() => {
    if (!user) return;
    if (registered) void refreshMarketOrders();
  }, [user, registered, reportCache]); // eslint-disable-line react-hooks/exhaustive-deps

  const orders = marketOrders;

  // Filter orders
  const filteredOrders = useMemo(() => {
    let filtered = orders;

    if (orderFilter !== 'all') {
      filtered = filtered.filter(o => 
        orderFilter === 'buy' ? o.isBuyOrder : !o.isBuyOrder
      );
    }

    if (stateFilter !== 'all') {
      filtered = filtered.filter(o => o.state === stateFilter);
    }

    if (searchTerm) {
      filtered = filtered.filter(o =>
        o.typeName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (o.locationName ?? '').toLowerCase().includes(searchTerm.toLowerCase())
      );
    }

    return filtered;
  }, [orders, orderFilter, stateFilter, searchTerm]);

  const activeOrders = filteredOrders.filter(o => o.state === 'active');
  const stats = {totalActiveOrders: activeOrders.length,
    totalValue: activeOrders.reduce((sum,o)=>sum+o.price*o.volumeRemain,0)};

  const formatISK = (amount: number): string => {
    if (amount === undefined || amount === null || isNaN(amount)) return '0 ISK';
    if (amount >= 1e12) return `${(amount / 1e12).toFixed(2)}T ISK`;
    if (amount >= 1e9) return `${(amount / 1e9).toFixed(2)}B ISK`;
    if (amount >= 1e6) return `${(amount / 1e6).toFixed(2)}M ISK`;
    if (amount >= 1e3) return `${(amount / 1e3).toFixed(2)}K ISK`;
    return `${amount.toFixed(2)} ISK`;
  };

  const formatDate = (dateString: string): string => {
    return new Date(dateString).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const getStateColor = (state: string): string => {
    switch (state) {
      case 'active': return 'bg-green-500/20 text-green-400 border-green-500/30';
      case 'fulfilled': return 'bg-blue-500/20 text-blue-400 border-blue-500/30';
      case 'expired': return 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30';
      case 'cancelled': return 'bg-red-500/20 text-red-400 border-red-500/30';
      default: return 'bg-gray-500/20 text-gray-400 border-gray-500/30';
    }
  };

  const getStateIcon = (state: string) => {
    switch (state) {
      case 'active': return <CheckCircle size={16} className="text-green-400" />;
      case 'fulfilled': return <CheckCircle size={16} className="text-blue-400" />;
      case 'expired': return <Clock size={16} className="text-yellow-400" />;
      case 'cancelled': return <XCircle size={16} className="text-red-400" />;
      default: return <Minus size={16} />;
    }
  };

  if (!user && onLoginClick) {
    return (
      <LoginPrompt 
        onLoginClick={onLoginClick}
        title="Market Analysis"
        description="Sign in to view corporation market orders and sales history"
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          
          <p className="text-muted-foreground">
            Active orders are current. Closed orders use the month issued. Sales use the month sold.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {dataSource.market && (
            <Badge variant="outline" className="text-xs">
              {dataSource.market === 'database' ? '💾 Database' : 
               dataSource.market === 'mock' ? '📝 Demo Data' : 
               dataSource.market}
            </Badge>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => { void refreshMarketOrders(true); closed.refresh(); }}
            disabled={loading.market}
          >
            <ArrowClockwise size={16} className={loading.market ? 'animate-spin' : ''} />
            <span className="ml-2 hidden sm:inline">
              {loading.market ? 'Loading...' : 'Refresh'}
            </span>
          </Button>
        </div>
      </div>

      {/* Statistics Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Active Orders</CardTitle>
            <ShoppingCart className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.totalActiveOrders}</div>
            <p className="text-xs text-muted-foreground">
              Value: {formatISK(stats.totalValue)}
            </p>
          </CardContent>
        </Card>

        <Stat label="Closed orders" value={String(closed.data?.length ?? '—')} note={closed.error || 'Issued in selected month'} />
        {financials && <SalesTotals />}
      </div>

      {/* Filters */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Funnel size={20} />
            Filters
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-[auto_1fr_1fr_1fr] gap-4">
            <div>
              <label className="text-sm font-medium">Report month</label>
              <MonthPicker />
            </div>

            <div>
              <label className="text-sm font-medium">Order Type</label>
              <Select value={orderFilter} onValueChange={(v) => setOrderFilter(v as any)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Orders</SelectItem>
                  <SelectItem value="sell">Sell Orders</SelectItem>
                  <SelectItem value="buy">Buy Orders</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <label className="text-sm font-medium">Order State</label>
              <Select value={stateFilter} onValueChange={(v) => setStateFilter(v as any)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All States</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="fulfilled">Fulfilled</SelectItem>
                  <SelectItem value="expired">Expired</SelectItem>
                  <SelectItem value="cancelled">Cancelled</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <label className="text-sm font-medium">Search</label>
              <Input
                placeholder="Search items, locations..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="orders" className="space-y-4">
        <TabsList>
          <TabsTrigger value="orders">Active Orders</TabsTrigger>
          <TabsTrigger value="closed">Closed orders</TabsTrigger>
          {financials && <TabsTrigger value="sales">Matched sales</TabsTrigger>}
        </TabsList>

        <TabsContent value="orders" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>Corporation Market Orders</CardTitle>
                <Badge variant="secondary">{filteredOrders.length} orders</Badge>
              </div>
            </CardHeader>
            <CardContent>
              <div className="rounded-md border">
                <table className="w-full data-table">
                  <thead>
                    <tr className="border-b">
                      <th className="text-left p-3">Status</th>
                      <th className="text-left p-3">Type</th>
                      <th className="text-left p-3">Item</th>
                      <th className="text-left p-3">Location</th>
                      <th className="text-right p-3">Price</th>
                      <th className="text-right p-3">Volume</th>
                      <th className="text-right p-3">Remaining</th>
                      <th className="text-right p-3">Total Value</th>
                      <th className="text-left p-3">Issued</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredOrders.map((order) => (
                      <tr key={order.orderId} className="hover:bg-muted/50">
                        <td className="p-3">
                          <div className="flex items-center gap-2">
                            {getStateIcon(order.state)}
                            <Badge className={getStateColor(order.state)}>
                              {order.state}
                            </Badge>
                          </div>
                        </td>
                        <td className="p-3">
                          <Badge variant={order.isBuyOrder ? 'secondary' : 'default'}>
                            {order.isBuyOrder ? 'Buy' : 'Sell'}
                          </Badge>
                        </td>
                        <td className="p-3 font-medium">{order.typeName}</td>
                        <td className="p-3 text-sm text-muted-foreground">{order.locationName}</td>
                        <td className="p-3 text-right font-mono">{formatISK(order.price)}</td>
                        <td className="p-3 text-right font-mono">{order.volumeTotal.toLocaleString()}</td>
                        <td className="p-3 text-right font-mono">{order.volumeRemain.toLocaleString()}</td>
                        <td className="p-3 text-right font-mono font-bold text-accent">
                          {formatISK(order.price * order.volumeRemain)}
                        </td>
                        <td className="p-3 text-sm">{formatDate(order.issued)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {filteredOrders.length === 0 && (
                <div className="text-center py-8 text-muted-foreground">
                  No orders found matching your filters
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="closed" className="space-y-3">
          <p className="text-sm text-muted-foreground">Original order quantities include any unfilled units. Use Wallet for market trades.</p>
          {closed.error && <p role="alert">{closed.error}</p>}
          {closed.data?.length === 0 && <p>No closed orders issued this month.</p>}
          {closed.data?.map(row=><div key={row.id} className="flex flex-wrap justify-between gap-2 rounded-lg border p-3 text-sm">
            <div>{row.isBuy?'Buy':'Sell'} · {row.typeName} · {row.state}
              <p className="text-xs text-muted-foreground">{row.issued} UTC · Location {row.location}</p>
            </div>
            <span>{row.quantity.toLocaleString()} × {isk(row.price)}</span>
          </div>)}
        </TabsContent>
        {financials && <TabsContent value="sales"><Income initialTab="Matched sales" /></TabsContent>}
      </Tabs>
    </div>
  );
}
