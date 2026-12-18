import type { ManufacturingJob } from './types';

export interface FacilityJobs {
  id: number;
  name: string;
  jobs: ManufacturingJob[];
}

function rank(job: ManufacturingJob) {
  switch (job.status) {
    case 'ready': return 0;
    case 'active': return 1;
    case 'paused': return 2;
    default: return 3;
  }
}

function compareJobs(a: ManufacturingJob, b: ManufacturingJob) {
  const priority = rank(a) - rank(b);
  if (priority) return priority;
  // ISO dates are normalized to UTC by the DB reader.
  const order = rank(a) === 3
    ? (b.completedDate || b.endDate).localeCompare(a.completedDate || a.endDate)
    : (a.endDate || '~').localeCompare(b.endDate || '~');
  return order || (b.jobId ?? 0) - (a.jobId ?? 0);
}

export function groupJobs(jobs: ManufacturingJob[], query = '', activity = '', status = '') {
  const term = query.trim().toLowerCase();
  const grouped = new Map<number, FacilityJobs>();
  for (const job of jobs) {
    if (activity && String(job.activityId) !== activity) continue;
    if (status && job.status !== status) continue;
    if (term && ![job.productTypeName, job.blueprintName, job.installerName, job.facility,
      job.facilityId, job.id].join(' ').toLowerCase().includes(term)) continue;
    const group = grouped.get(job.facilityId) ?? { id: job.facilityId, name: job.facility, jobs: [] };
    group.jobs.push(job);
    grouped.set(group.id, group);
  }
  for (const group of grouped.values()) group.jobs.sort(compareJobs);
  return Array.from(grouped.values()).sort((a, b) =>
    rank(a.jobs[0]) - rank(b.jobs[0]) || a.name.localeCompare(b.name, undefined, { numeric: true }) || a.id - b.id);
}

export function jobProgress(job: ManufacturingJob, now: number) {
  if (job.status !== 'active') return null;
  const start = Date.parse(job.startDate);
  const end = Date.parse(job.endDate);
  if (!(end > start)) return null;
  const percent = Math.max(0, Math.min(100, Math.floor(100 * (now - start) / (end - start))));
  const minutes = Math.ceil((end - now) / 60000);
  const hours = Math.floor(minutes / 60);
  const remaining = minutes <= 0 ? 'Awaiting sync' : hours >= 24 ?
    `${Math.floor(hours / 24)}d ${hours % 24}h left` : hours > 0 ?
      `${hours}h ${minutes % 60}m left` : `${minutes}m left`;
  return { percent, remaining };
}
