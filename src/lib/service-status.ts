export type ServiceHealth = 'online' | 'offline' | 'unknown';

export interface ServiceStatus {
  database: ServiceHealth;
  databaseConfigured?: boolean;
  databaseSchemaReady: boolean;
  esiConfigured: boolean;
  esi: ServiceHealth;
  eve: ServiceHealth;
  players: number | null;
  checkedAt: string | null;
  ready: boolean;
}

export const unknownServiceStatus: ServiceStatus = {
  database: 'unknown', databaseSchemaReady: false, esiConfigured: false,
  esi: 'unknown', eve: 'unknown', players: null, checkedAt: null, ready: false,
};

export function overallServiceHealth(status: ServiceStatus): ServiceHealth {
  const services = [status.database, status.esi, status.eve];
  if (services.includes('offline')) return 'offline';
  return services.every(value => value === 'online') ? 'online' : 'unknown';
}

export function serviceHealthColor(status: ServiceHealth): string {
  return status === 'online' ? 'bg-green-500' : status === 'offline' ? 'bg-red-500' : 'bg-yellow-500';
}
