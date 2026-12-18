import { describe, expect, it } from 'vitest';
import type { ManufacturingJob } from './types';
import { groupJobs, jobProgress } from './industry-jobs';

function job(id: number, extra: Partial<ManufacturingJob> = {}): ManufacturingJob {
  return {
    id: String(id), jobId: id, status: 'delivered', facilityId: 60010144,
    facility: 'Factory', installerName: 'Test Pilot', activityId: 1,
    productTypeName: 'Hydrogen Fuel Block', startDate: '2026-12-01T00:00:00Z',
    endDate: '2026-12-01T01:00:00Z', ...extra,
  } as ManufacturingJob;
}

describe('industry job foldouts', () => {
  it('keeps facilities separate even with identical names and puts open work first', () => {
    const groups = groupJobs([job(1), job(2, { facilityId: 1039479389173, status: 'ready' })]);
    expect(groups.map(g => g.id)).toEqual([1039479389173, 60010144]);
    expect(groups.map(g => g.jobs.length)).toEqual([1, 1]);
  });

  it('orders ready jobs, soonest active, paused, then newest history, without changing cached rows', () => {
    const rows = [job(1), job(2, { status: 'paused' }), job(3, { status: 'active' }),
      job(4, { status: 'ready' }), job(5, { status: 'active', endDate: '2026-12-01T00:30:00Z' }),
      job(6, { completedDate: '2026-12-02T00:00:00Z' })];
    expect(groupJobs(rows)[0].jobs.map(j => j.jobId)).toEqual([4, 5, 3, 2, 6, 1]);
    expect(rows.map(j => j.jobId)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('combines search, activity and status and removes empty facilities', () => {
    const jobs = [job(1), job(2, { activityId: 5, facilityId: 2, installerName: 'Alice' })];
    expect(groupJobs(jobs, ' ALIce ', '5', 'delivered')[0].id).toBe(2);
    expect(groupJobs(jobs, 'fuel', '1', 'active')).toEqual([]);
    expect(groupJobs(jobs, '60010144')[0].jobs).toHaveLength(1);
  });

  it('estimates progress without turning an overdue job into a delivery', () => {
    const active = job(1, { status: 'active' });
    const now = Date.parse('2026-12-01T00:30:00Z');
    expect(jobProgress(active, now)).toEqual({ percent: 50, remaining: '30m left' });
    expect(jobProgress(active, now + 3600000)).toEqual({ percent: 100, remaining: 'Awaiting sync' });
    expect(active.status).toBe('active');
    expect(jobProgress(job(2), now)).toBeNull();
    expect(jobProgress({ ...active, endDate: '' }, now)).toBeNull();
  });
});
