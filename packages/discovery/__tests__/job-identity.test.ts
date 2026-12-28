import { describe, expect, it } from 'vitest';
import { jobIdentityKey, planPostingRepair } from '../src/job-identity';

describe('canonical posting identity', () => {
  it('normalizes LinkedIn URL variants to one job ID', () => {
    const a = jobIdentityKey(
      'https://www.linkedin.com/jobs/view/engineer-4484674272?utm_source=google'
    );
    expect(a).not.toBeNull();
    expect(a).toBe(jobIdentityKey('https://linkedin.com/jobs/view/4484674272'));
    expect(a).not.toBe(
      jobIdentityKey('https://linkedin.com/jobs/view/4484674273')
    );
  });
  it('normalizes Pinpoint locale variants but retains tenant identity', () => {
    const path = 'postings/95f12b71-fb6d-488b-9965-7c5804626876';
    const a = jobIdentityKey(`https://example.pinpointhq.com/${path}`);
    expect(a).not.toBeNull();
    expect(a).toBe(jobIdentityKey(`https://example.pinpointhq.com/en/${path}`));
    expect(a).not.toBe(
      jobIdentityKey(`https://another.pinpointhq.com/${path}`)
    );
  });
  it('keeps distinct ZipRecruiter jid values', () => {
    const url = 'https://www.ziprecruiter.com/c/example/Job/Engineer';
    expect(jobIdentityKey(`${url}?jid=cb717d0c3856c969`)).not.toBe(
      jobIdentityKey(`${url}?jid=cb717d0c3856c968`)
    );
  });
  it('does not merge generic careers links or missing URLs', () => {
    expect(jobIdentityKey('https://example.com/careers')).toBeNull();
    expect(jobIdentityKey('https://example.com/jobs')).toBeNull();
    expect(jobIdentityKey(null)).toBeNull();
    expect(jobIdentityKey('not a URL')).toBeNull();
    expect(jobIdentityKey('javascript:alert(1)')).toBeNull();
  });
  it('recognizes a job-specific generic URL and removes only known tracking', () => {
    const a = jobIdentityKey(
      'https://careers.example.com/jobs/12345?foo=1&utm_source=x'
    );
    expect(a).not.toBeNull();
    expect(a).toBe(
      jobIdentityKey('https://careers.example.com/jobs/12345?foo=1')
    );
    expect(a).not.toBe(
      jobIdentityKey('https://careers.example.com/jobs/12345?foo=2')
    );
    expect(a).not.toBe(
      jobIdentityKey('https://careers.example.com/jobs/12346?foo=1')
    );
  });
  it('recognizes listing IDs from the other observed job platforms', () => {
    for (const url of [
      'https://jobgether.com/offer/6b2357b729a150d735773d48-senior-software-engineer',
      'https://www.recruit.net/job/engineer-jobs/A41293DD78A3C5B9',
      'https://www.dice.com/job-detail/0019be9e-3a14-402f-b172-1509bfad35a6',
      'https://www.jobleads.com/us/job/staff-engineer--city--e1f261dd6c311d9d823d8418daf033e5e',
      'https://careers.example.com/us/en/job/SNCOUS918E5998C2264D55978BF145FA6824A0EXTERNALENUS6796FD48B377494391491DCC0B3B2562/Engineer',
    ])
      expect(jobIdentityKey(url)).not.toBeNull();
  });
});

describe('offline repair planning', () => {
  const base = {
    title: 'Engineer',
    company: 'Example',
    description: 'React',
    canonicalApplyUrl: 'https://www.linkedin.com/jobs/view/123456789',
    identityKey: null,
    requirements: null,
    firstSeenAt: new Date('2026-12-17T00:00:00Z'),
  };
  it('keeps the one existing requirement record and all other job IDs are candidates', () => {
    const { plans } = planPostingRepair([
      { ...base, id: 'a' },
      { ...base, id: 'b', requirements: { jobPostingId: 'b' } },
    ]);
    expect(plans[0].survivor.id).toBe('b');
    expect(plans[0].duplicates.map((j) => j.id)).toEqual(['a']);
    expect(plans[0].blockedReason).toBeNull();
  });
  it('does not consolidate jobs with tailoring history, and preserves a reserved identity', () => {
    const identityKey = jobIdentityKey(base.canonicalApplyUrl);
    const { plans } = planPostingRepair([
      { ...base, id: 'a', _count: { tailoredResumes: 1 } },
      { ...base, id: 'b', identityKey, _count: { tailoredResumes: 0 } },
    ]);
    expect(plans[0].blockedReason).toBe('tailored resume history exists');
    expect(plans[0].survivor.id).toBe('b');
  });
  it('does not consolidate jobs with application question history', () => {
    const { plans } = planPostingRepair([
      { ...base, id: 'a', _count: { applicationQuestions: 1 } },
      { ...base, id: 'b', _count: { applicationQuestions: 0 } },
    ]);
    expect(plans[0].blockedReason).toBe('application answer history exists');
  });
  it('protects application workspace and approval history during duplicate repair', () => {
    const { plans } = planPostingRepair([
      { ...base, id: 'a', _count: { applications: 1 } },
      { ...base, id: 'b', _count: { applications: 0 } },
    ]);
    expect(plans[0].blockedReason).toBe('application workspace exists');
  });
  it('blocks deletion if multiple requirement records exist', () => {
    const { plans } = planPostingRepair([
      { ...base, id: 'a', requirements: { jobPostingId: 'a' } },
      { ...base, id: 'b', requirements: { jobPostingId: 'b' } },
    ]);
    expect(plans[0].blockedReason).toBe('multiple requirement records');
  });
  it('blocks deletion if descriptions conflict', () => {
    const { plans } = planPostingRepair([
      { ...base, id: 'a' },
      { ...base, id: 'b', description: 'Different job description' },
    ]);
    expect(plans[0].blockedReason).toBe(
      'different employer, title or description'
    );
  });
  it('keeps generic careers URLs unkeyed', () => {
    const { plans, unkeyed } = planPostingRepair([
      { ...base, id: 'a', canonicalApplyUrl: 'https://example.com/careers' },
    ]);
    expect(plans).toEqual([]);
    expect(unkeyed).toBe(1);
  });
});
