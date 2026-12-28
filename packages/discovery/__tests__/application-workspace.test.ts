import { describe, expect, it, vi } from 'vitest';
import {
  ApplicationActionSchema,
  approvalIsCurrent,
  manualTransitions,
  packageFingerprint,
  safeApplyUrl,
  PREPARATION_STEPS,
} from '../src/application-workspace';
import { runPreparationSteps } from '../src/application-worker';

describe('application workspace policies', () => {
  it('requires a human acknowledgement and exact review fingerprint', () => {
    const inputHash = packageFingerprint({
      resume: 'original',
      answers: [{ revision: 1, text: 'answer' }],
    });
    expect(
      ApplicationActionSchema.safeParse({
        action: 'approve',
        inputHash,
        acknowledge: true,
      }).success
    ).toBe(true);
    expect(
      ApplicationActionSchema.safeParse({
        action: 'approve',
        inputHash,
        acknowledge: false,
      }).success
    ).toBe(false);
    expect(
      ApplicationActionSchema.safeParse({
        action: 'prepare',
        acknowledge: false,
      }).success
    ).toBe(false);
    expect(
      ApplicationActionSchema.safeParse({
        action: 'transition',
        status: 'SUBMITTED',
      }).success
    ).toBe(false);
    expect(approvalIsCurrent(inputHash, inputHash, [])).toBe(true);
    expect(
      approvalIsCurrent(
        inputHash,
        packageFingerprint({
          resume: 'edited',
          answers: [{ revision: 1, text: 'answer' }],
        }),
        []
      )
    ).toBe(false);
    expect(approvalIsCurrent(inputHash, inputHash, ['Missing answer'])).toBe(
      false
    );
  });
  it('canonicalizes JSON keys without discarding order or version changes', () => {
    expect(packageFingerprint({ b: 2, a: { y: 1, x: 3 } })).toBe(
      packageFingerprint({ a: { x: 3, y: 1 }, b: 2 })
    );
    expect(packageFingerprint({ answers: [1, 2] })).not.toBe(
      packageFingerprint({ answers: [2, 1] })
    );
    expect(packageFingerprint({ revision: 1, text: 'same' })).not.toBe(
      packageFingerprint({ revision: 2, text: 'same' })
    );
  });
  it('never allows an unapproved application to be marked submitted', () => {
    for (const state of [
      'DRAFT',
      'PREPARING',
      'READY_FOR_REVIEW',
      'ARCHIVED',
    ] as const)
      expect(manualTransitions(state)).not.toContain('SUBMITTED');
    expect(manualTransitions('APPROVED')).toContain('SUBMITTED');
    expect(manualTransitions('SUBMITTED')).toContain('INTERVIEWING');
    expect(manualTransitions('OFFER')).toContain('ACCEPTED');
  });
  it('accepts only valid web application links', () => {
    expect(safeApplyUrl('javascript:alert(1)')).toBeNull();
    expect(safeApplyUrl('https://user:pass@example.test/')).toBeNull();
    expect(safeApplyUrl('https://example.test/job/1')).toBe(
      'https://example.test/job/1'
    );
  });
  it('runs prerequisites sequentially and halts after failure', async () => {
    const seen: string[] = [];
    const run = vi.fn(async (step) => {
      seen.push(step);
      if (step === 'requirements') throw new Error('failed');
    });
    await expect(runPreparationSteps(run)).rejects.toThrow('failed');
    expect(seen).toEqual(['eligibility', 'requirements']);
    seen.length = 0;
    await runPreparationSteps(async (step) => {
      seen.push(step);
    });
    expect(seen).toEqual(PREPARATION_STEPS);
  });
});
