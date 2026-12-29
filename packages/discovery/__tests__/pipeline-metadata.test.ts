import { describe, expect, it, vi, beforeEach } from 'vitest';
import { executeDiscovery } from '../src/pipeline';
import { jobIdentityKey } from '../src/job-identity';
import {
  enrichJobMetadata,
  metadataColumns,
  type ProviderMetadata,
} from '../src/job-metadata';
import type { NormalizedJob } from '../src/types';

const { transaction, run, source, posting } = vi.hoisted(() => {
  const source = { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() };
  const posting = { create: vi.fn(), update: vi.fn(), findUnique: vi.fn() };
  const run = { findUniqueOrThrow: vi.fn(), update: vi.fn() };
  const transaction = vi.fn((callback: (tx: unknown) => unknown) =>
    callback({ jobSourceRecord: source, jobPosting: posting })
  );
  return { transaction, run, source, posting };
});
vi.mock('@applypilot/database', () => ({
  prisma: { discoveryRun: run, $transaction: transaction },
}));

const providerMetadata: ProviderMetadata = {
  employmentTypes: ['FULL_TIME'],
  employmentType: null,
  minSalary: null,
  maxSalary: null,
  salaryCurrency: null,
  salaryPeriod: null,
  salaryString: 'USD 150k–180k a year',
  country: 'US',
  remote: true,
  location: 'Anywhere',
  highlights: { qualifications: [], responsibilities: [], benefits: [] },
};
const job = (description: string, raw = providerMetadata): NormalizedJob => {
  const metadata = enrichJobMetadata({
    title: 'Engineer',
    description,
    provider: raw,
  });
  return {
    provider: 'jsearch',
    externalId: 'external-id',
    title: 'Engineer',
    company: 'Example',
    description,
    location: 'Anywhere',
    postedAt: new Date(Date.now() - 3_600_000),
    sourceUrl: null,
    applyUrl: null,
    ...metadataColumns(metadata),
    metadata,
    providerMetadata: raw,
  };
};

describe('discovery metadata persistence', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    transaction.mockImplementation((callback: (tx: unknown) => unknown) =>
      callback({ jobSourceRecord: source, jobPosting: posting })
    );
    posting.create.mockResolvedValue({ id: 'created-id' });
    posting.findUnique.mockResolvedValue(null);
    run.findUniqueOrThrow.mockResolvedValue({
      savedSearch: {
        deletedAt: null,
        query: {
          keywords: 'Engineer',
          country: 'us',
          remoteOnly: true,
          maxPages: 1,
          postedWithinHours: 24,
        },
      },
    });
  });
  it('creates normalized metadata and selected source payload together', async () => {
    const fresh = job('React');
    source.findUnique.mockResolvedValue(null);
    await executeDiscovery('run', {
      provider: 'jsearch',
      search: async () => [fresh],
    });
    expect(posting.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: fresh.metadata,
          salaryMaxUsd: 180000,
          sources: { create: expect.objectContaining({ providerMetadata }) },
        }),
      })
    );
  });
  it('refreshes the entire salary snapshot rather than retaining a stale maximum', async () => {
    const changed = job('Salary: USD 80–120 per hour', {
      ...providerMetadata,
      salaryString: 'USD 80–120 per hour',
    });
    source.findUnique.mockResolvedValue({
      id: 'source-id',
      jobPostingId: 'job-id',
      jobPosting: { id: 'job-id', identityKey: null, canonicalApplyUrl: null },
    });
    await executeDiscovery('run', {
      provider: 'jsearch',
      search: async () => [changed],
    });
    expect(source.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          providerMetadata: changed.providerMetadata,
        }),
      })
    );
    expect(posting.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: changed.metadata,
          salaryMinUsd: null,
          salaryMaxUsd: null,
          description: changed.description,
        }),
      })
    );
  });
  it('attaches different source IDs sharing a posting URL to one JobPosting and counts it once', async () => {
    const first = {
      ...job('React'),
      externalId: 'provider-id-a',
      applyUrl: 'https://www.linkedin.com/jobs/view/engineer-123456789',
    };
    const second = {
      ...first,
      externalId: 'provider-id-b',
      applyUrl: 'https://linkedin.com/jobs/view/123456789?utm_source=x',
    };
    const identityKey = jobIdentityKey(first.applyUrl);
    source.findUnique.mockResolvedValue(null);
    posting.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'created-id',
      identityKey,
      canonicalApplyUrl: first.applyUrl,
    });
    const result = await executeDiscovery('run', {
      provider: 'jsearch',
      search: async () => [first, second],
    });
    expect(result).toEqual({ jobsFound: 1, jobsNew: 1 });
    expect(posting.create).toHaveBeenCalledTimes(1);
    expect(source.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        externalId: second.externalId,
        jobPostingId: 'created-id',
      }),
    });
  });
  it('retries a concurrent unique constraint collision in a new transaction', async () => {
    const fresh = {
      ...job('React'),
      applyUrl: 'https://www.linkedin.com/jobs/view/123456789',
    };
    source.findUnique.mockResolvedValue(null);
    transaction.mockRejectedValueOnce({ code: 'P2002' });
    posting.findUnique.mockResolvedValue({
      id: 'existing-id',
      identityKey: jobIdentityKey(fresh.applyUrl),
      canonicalApplyUrl: fresh.applyUrl,
    });
    const result = await executeDiscovery('run', {
      provider: 'jsearch',
      search: async () => [fresh],
    });
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ jobsFound: 1, jobsNew: 0 });
    expect(source.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ jobPostingId: 'existing-id' }),
    });
  });
  it('retains distinct openings when application URL is generic', async () => {
    const first = {
      ...job('React'),
      externalId: 'a',
      applyUrl: 'https://example.com/careers',
    };
    const second = { ...first, externalId: 'b' };
    source.findUnique.mockResolvedValue(null);
    posting.create
      .mockResolvedValueOnce({ id: 'a' })
      .mockResolvedValueOnce({ id: 'b' });
    const result = await executeDiscovery('run', {
      provider: 'jsearch',
      search: async () => [first, second],
    });
    expect(result).toEqual({ jobsFound: 2, jobsNew: 2 });
    expect(posting.findUnique).not.toHaveBeenCalled();
  });

  it('refreshes automated source evidence without overwriting manually protected posting details', async () => {
    source.findUnique.mockResolvedValue({
      id: 'automated-source',
      jobPosting: {
        id: 'job-id',
        identityKey: null,
        canonicalApplyUrl: null,
        sources: [{ id: 'manual-source' }],
      },
    });
    await executeDiscovery('run', {
      provider: 'jsearch',
      search: async () => [job('Changed automated text')],
    });
    expect(source.update).toHaveBeenCalledTimes(1);
    expect(posting.update).toHaveBeenCalledWith({
      where: { id: 'job-id' },
      data: { lastSeenAt: expect.any(Date) },
    });
  });
  it('recognizes an alternate manual URL without creating another posting', async () => {
    const fresh = {
      ...job('React'),
      applyUrl: 'https://linkedin.com/jobs/view/123456789',
    };
    source.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'manual-source',
      jobPosting: {
        id: 'manual-job',
        identityKey: 'old-key',
        canonicalApplyUrl: fresh.applyUrl,
        sources: [{ id: 'manual-source' }],
      },
    });
    posting.findUnique.mockResolvedValue(null);
    await executeDiscovery('run', {
      provider: 'jsearch',
      search: async () => [fresh],
    });
    expect(posting.create).not.toHaveBeenCalled();
    expect(source.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        jobPostingId: 'manual-job',
        provider: 'jsearch',
      }),
    });
    expect(posting.update).toHaveBeenCalledWith({
      where: { id: 'manual-job' },
      data: { lastSeenAt: expect.any(Date) },
    });
  });
});
