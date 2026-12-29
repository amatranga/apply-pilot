import { beforeEach, describe, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({
  candidateProfile: { findUnique: vi.fn() },
  jobPosting: { findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
  jobSourceRecord: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('@applypilot/database', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@applypilot/database')>()),
  prisma: db,
}));
import { confirmImport, previewImport } from '../src/imports/import-service';
import { jobIdentityKey } from '../src/job-identity';
import {
  ConfirmRequestSchema,
  type InitialJobImport,
} from '../src/imports/import-schema';

const key = 'local-test';
const url = 'https://www.linkedin.com/jobs/view/engineer-12345';
const jd =
  'Job title: Engineer\nCompany: Example\nRequired skills: React, TypeScript.\nSalary: USD 150k–185k a year';
const candidate = {
  name: 'Alex',
  headline: null,
  location: null,
  yearsOfExperience: 8,
  skills: { primary: ['React', 'TypeScript'], secondary: [] },
  preferences: {
    targetTitles: ['Engineer'],
    workplaceTypes: ['REMOTE'],
    employmentTypes: ['FULL_TIME'],
    minimumBaseSalary: 200000,
    preferredIndustries: [],
    excludedCompanies: [],
  },
};
const existing = (overrides: Record<string, unknown> = {}) => ({
  id: 'existing',
  title: 'Engineer',
  company: 'Example',
  description: 'Old description',
  location: null,
  postedAt: new Date('2026-01-01'),
  employmentType: 'UNKNOWN',
  workplaceType: 'UNKNOWN',
  salaryMinUsd: null,
  salaryMaxUsd: null,
  metadata: null,
  canonicalApplyUrl: url,
  identityKey: jobIdentityKey(url),
  sources: [
    {
      provider: 'jsearch',
      externalId: 'provider1',
      sourceUrl: url,
      applyUrl: url,
    },
  ],
  applications: [{ id: 'app', status: 'APPROVED', activeRunId: null }],
  ...overrides,
});
const makePreview = (input: Partial<InitialJobImport> = {}) =>
  previewImport(
    {
      mode: 'initial',
      input: { description: jd, sourceUrl: url, retrieveUrl: false, ...input },
    },
    key
  );
const confirmation = (
  preview: Awaited<ReturnType<typeof makePreview>>,
  resolution: Parameters<typeof confirmImport>[0]['resolution'] = {
    action: 'create',
  }
) => ({
  draft: preview.draft,
  original: preview.original,
  fingerprint: preview.fingerprint,
  resolution,
});
beforeEach(() => {
  vi.resetAllMocks();
  db.candidateProfile.findUnique.mockResolvedValue(candidate);
  db.jobPosting.findMany.mockResolvedValue([]);
  db.jobPosting.create.mockResolvedValue({ id: 'new' });
  db.jobSourceRecord.findUnique.mockResolvedValue(null);
  db.$transaction.mockImplementation(async (fn) => fn(db));
});
describe('preview and confirm persistence', () => {
  it('round-trips the signed review through the HTTP JSON schema', async () => {
    const preview = await makePreview();
    const parsed = ConfirmRequestSchema.parse(
      JSON.parse(JSON.stringify(confirmation(preview)))
    );
    await expect(confirmImport(parsed, key)).resolves.toMatchObject({
      jobId: 'new',
      created: true,
    });
  });
  it('preview reads only and permits exclusion without blocking import', async () => {
    const preview = await makePreview();
    expect(preview.valid).toBe(true);
    expect(preview.evaluation?.eligible).toBe(false);
    expect(preview.match?.score).toBeGreaterThan(0);
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.jobPosting.create).not.toHaveBeenCalled();
    expect(db.jobSourceRecord.create).not.toHaveBeenCalled();
    const result = await confirmImport(confirmation(preview), key);
    expect(result).toEqual({ jobId: 'new', created: true, updated: false });
    expect(db.jobPosting.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        postedAt: null,
        salaryMaxUsd: 185000,
        identityKey: jobIdentityKey(url),
        sources: {
          create: expect.objectContaining({
            provider: 'manual',
            providerMetadata: expect.objectContaining({
              origins: preview.origins,
              action: 'create',
            }),
          }),
        },
      }),
      select: { id: true },
    });
    expect(db.$transaction.mock.calls[0][1]).toEqual({
      isolationLevel: 'Serializable',
    });
  });
  it('requires a fresh review after edits or profile changes', async () => {
    const preview = await makePreview();
    await expect(
      confirmImport(
        {
          ...confirmation(preview),
          draft: { ...preview.draft, company: 'Changed' },
        },
        key
      )
    ).rejects.toMatchObject({ status: 409 });
    db.candidateProfile.findUnique.mockResolvedValue({
      ...candidate,
      yearsOfExperience: 10,
    });
    await expect(
      confirmImport(confirmation(preview), key)
    ).rejects.toMatchObject({ status: 409 });
    expect(db.jobPosting.create).not.toHaveBeenCalled();
  });
  it('links a recognized duplicate without replacing existing application content', async () => {
    db.jobPosting.findMany.mockResolvedValue([existing()]);
    const preview = await makePreview();
    expect(preview.duplicates[0]).toMatchObject({
      exact: true,
      applicationCount: 1,
    });
    await expect(
      confirmImport(confirmation(preview), key)
    ).rejects.toMatchObject({ status: 409 });
    const result = await confirmImport(
      confirmation(preview, { action: 'link', jobId: 'existing' }),
      key
    );
    expect(result).toEqual({
      jobId: 'existing',
      created: false,
      updated: false,
    });
    expect(db.jobPosting.create).not.toHaveBeenCalled();
    expect(db.jobPosting.update).toHaveBeenCalledWith({
      where: { id: 'existing' },
      data: { lastSeenAt: expect.any(Date) },
    });
    expect(db.jobSourceRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        jobPostingId: 'existing',
        provider: 'manual',
      }),
    });
  });
  it('explicit update replaces only the canonical snapshot, preserving posting ID and history', async () => {
    db.jobPosting.findMany.mockResolvedValue([existing()]);
    const preview = await makePreview();
    expect(
      await confirmImport(
        confirmation(preview, { action: 'update', jobId: 'existing' }),
        key
      )
    ).toMatchObject({ jobId: 'existing', updated: true });
    expect(db.jobPosting.update).toHaveBeenCalledWith({
      where: { id: 'existing' },
      data: expect.objectContaining({
        description: jd,
        postedAt: null,
        metadata: preview.metadata,
      }),
    });
    expect(db.jobPosting.create).not.toHaveBeenCalled();
  });
  it('does not update during active preparation', async () => {
    db.jobPosting.findMany.mockResolvedValue([
      existing({
        applications: [{ id: 'app', status: 'PREPARING', activeRunId: 'run' }],
      }),
    ]);
    const preview = await makePreview();
    await expect(
      confirmImport(
        confirmation(preview, { action: 'update', jobId: 'existing' }),
        key
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(db.jobSourceRecord.create).not.toHaveBeenCalled();
  });
  it('allows a distinct opening after explicit potential duplicate review', async () => {
    db.jobPosting.findMany.mockResolvedValue([
      existing({
        canonicalApplyUrl: 'https://example.com/jobs/99999',
        identityKey: jobIdentityKey('https://example.com/jobs/99999'),
        sources: [],
      }),
    ]);
    const preview = await makePreview();
    expect(preview.duplicates[0].exact).toBe(false);
    expect(await confirmImport(confirmation(preview), key)).toMatchObject({
      created: true,
    });
  });
  it('rejects a concurrent identity collision or newly discovered duplicate without writing', async () => {
    const preview = await makePreview();
    db.jobPosting.findMany.mockResolvedValue([existing()]);
    await expect(
      confirmImport(confirmation(preview), key)
    ).rejects.toMatchObject({ status: 409 });
    expect(db.jobPosting.create).not.toHaveBeenCalled();
    db.$transaction.mockRejectedValueOnce({ code: 'P2034' });
    await expect(
      confirmImport(confirmation(preview), key)
    ).rejects.toMatchObject({ status: 409 });
  });
  it('reuses a repeated URL-less manual source and blocks ambiguous exact identities', async () => {
    const first = await makePreview({ sourceUrl: null });
    const result = await confirmImport(confirmation(first), key);
    expect(result.created).toBe(true);
    const created = db.jobPosting.create.mock.calls[0][0].data;
    db.jobPosting.findMany.mockResolvedValue([
      existing({
        id: 'new',
        canonicalApplyUrl: null,
        identityKey: null,
        sources: [created.sources.create],
      }),
    ]);
    const repeated = await makePreview({ sourceUrl: null });
    expect(repeated.duplicates[0].exact).toBe(true);
    await expect(
      confirmImport(confirmation(repeated), key)
    ).rejects.toMatchObject({ status: 409 });
    db.jobPosting.findMany.mockResolvedValue([
      existing(),
      existing({ id: 'another' }),
    ]);
    expect((await makePreview()).valid).toBe(false);
  });
});
