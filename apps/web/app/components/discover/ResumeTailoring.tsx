'use client';

import { useUiState } from '../../contexts/AppProviders';
import { ApiError, useApiCache, useCached } from '../../hooks/useApiCache';
import { keys, isApplications } from '../../lib/cache-keys';
import PersistentDetails from '../PersistentDetails';
import type { ResumeSnapshot, TailoringPlan } from '@applypilot/discovery';
import { renderTailoredResume } from '@applypilot/discovery/resume-render';

type DraftSummary = {
  id: string;
  templateId: string;
  templateName: string;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
};
type Draft = DraftSummary & {
  snapshot: ResumeSnapshot;
  plan: TailoringPlan;
  resumeText: string;
  contactLine: string;
  model: string;
  acceptedRewriteIds: string[];
};
type Workspace = {
  templates: {
    id: string;
    name: string;
    targetRole: string;
    available: boolean;
  }[];
  selectedTemplateId: string | null;
  drafts: DraftSummary[];
  draft: Draft | null;
  current: boolean;
  ready: boolean;
  issue: string | null;
};

export default function ResumeTailoring({
  id,
  token,
  fixedTemplateId,
}: {
  id: string;
  token: string;
  fixedTemplateId?: string;
}) {
  const endpoint = keys.tailoring(id);
  const api = useApiCache();
  const cached = useCached<Workspace>(endpoint);
  const workspace =
    fixedTemplateId && cached?.value.selectedTemplateId !== fixedTemplateId
      ? undefined
      : cached?.value;
  const draft = workspace?.draft;
  const [busy, setBusy] = useUiState(`${endpoint}:busy`, false);
  const [message, setMessage] = useUiState(`${endpoint}:message`, '');
  type Review = {
    updatedAt: string;
    accepted: string[];
    contactLine: string;
    acknowledged: boolean;
  };
  const [reviews, setReviews] = useUiState<Record<string, Review>>(
    `${endpoint}:reviews`,
    {}
  );
  const originalReview: Review = {
    updatedAt: draft?.updatedAt ?? '',
    accepted: draft?.acceptedRewriteIds ?? [],
    contactLine: draft?.contactLine ?? '',
    acknowledged: false,
  };
  const stored = draft ? reviews[draft.id] : undefined;
  // Preserve unsaved choices when the draft has not changed on the server.
  // If another save changed the revision, start from that new saved revision.
  const review =
    stored?.updatedAt === draft?.updatedAt && stored ? stored : originalReview;
  const { accepted, contactLine, acknowledged } = review;
  function updateReview(update: (previous: Review) => Review) {
    if (!draft) return;
    setReviews((old) => {
      const previous =
        old[draft.id]?.updatedAt === draft.updatedAt
          ? old[draft.id]
          : originalReview;
      return { ...old, [draft.id]: update(previous) };
    });
  }
  function setAccepted(update: (old: string[]) => string[]) {
    updateReview((old) => ({
      ...old,
      accepted: update(old.accepted),
      acknowledged: false,
    }));
  }
  function setContactLine(value: string) {
    updateReview((old) => ({
      ...old,
      contactLine: value,
      acknowledged: false,
    }));
  }
  function setAcknowledged(value: boolean) {
    updateReview((old) => ({ ...old, acknowledged: value }));
  }

  async function getWorkspace(
    templateId?: string,
    draftId?: string
  ): Promise<Workspace> {
    const query = new URLSearchParams();
    if (fixedTemplateId || templateId)
      query.set('templateId', fixedTemplateId || templateId!);
    if (draftId) query.set('draftId', draftId);
    return api.load<Workspace>(endpoint, () =>
      api.request<Workspace>(`${endpoint}?${query}`)
    );
  }

  async function load(templateId?: string, draftId?: string) {
    setBusy(true);
    setMessage('');
    try {
      await getWorkspace(templateId, draftId);
    } catch (err) {
      setMessage(String(err));
    } finally {
      setBusy(false);
    }
  }
  async function mutate(method: 'POST' | 'PATCH', body: object) {
    setBusy(true);
    setMessage('');
    try {
      const result = await api.request<{ draft: Draft; cached?: boolean }>(
        endpoint,
        {
          method,
          body: JSON.stringify(body),
        }
      );
      await api.invalidate((key) => key === endpoint || isApplications(key));
      try {
        await getWorkspace(result.draft.templateId, result.draft.id);
        // A completed review mutation must not inherit an old acknowledgement
        // even if the server timestamp happens to be the same.
        if (method === 'PATCH')
          setReviews((old) => {
            const next = { ...old };
            delete next[result.draft.id];
            return next;
          });
      } catch (err) {
        setMessage(
          `Saved on server; refresh tailoring workspace: ${String(err)}`
        );
        return;
      }
      setMessage(
        method === 'POST'
          ? result.cached
            ? 'Loaded existing draft.'
            : 'Draft generated. Review the evidence.'
          : 'Review saved.'
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await api.invalidate((key) => key === endpoint || isApplications(key));
        try {
          await getWorkspace(
            workspace?.selectedTemplateId ?? undefined,
            draft?.id
          );
        } catch {
          /* leave stale */
        }
      }
      setMessage(String(err));
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    if (!draft) return;
    setBusy(true);
    setMessage('');
    try {
      // Recheck eligibility for export, rather than downloading an obsolete local copy.
      const next = await getWorkspace(draft.templateId, draft.id);
      api.signal.throwIfAborted();
      if (!next.current || !next.draft?.approvedAt)
        throw new Error('Only a current, approved draft can be exported.');
      const file = new Blob([next.draft.resumeText], {
        type: 'text/plain;charset=utf-8',
      });
      const url = URL.createObjectURL(file);
      const anchor = document.createElement('a');
      anchor.href = url;
      const baseFilename =
        `resume-${next.draft.snapshot.job.company}-${next.draft.snapshot.job.title}.txt`.replace(
          /[<>:"/\\|?*]/g,
          '-'
        );
      anchor.download = Array.from(baseFilename, (char) =>
        char.charCodeAt(0) < 32 ? '-' : char
      ).join('');
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage('Approved resume exported.');
    } catch (err) {
      setMessage(String(err));
    } finally {
      setBusy(false);
    }
  }

  const preview = draft
    ? draft.approvedAt
      ? draft.resumeText
      : renderTailoredResume(draft.snapshot, draft.plan, accepted, contactLine)
    : '';
  const editable =
    !!draft &&
    workspace?.current &&
    !cached?.stale &&
    !draft.approvedAt &&
    !busy;
  const selectedFacts =
    draft?.plan.selections.map((selection) => ({
      selection,
      fact: draft.snapshot.facts.find((f) => f.id === selection.factId)!,
    })) ?? [];
  return (
    <PersistentDetails stateKey={endpoint}>
      <summary>Tailor resume</summary>
      <section
        aria-label="Resume tailoring"
        style={{ padding: '0.8rem 0', maxWidth: '60rem' }}
      >
        <button
          disabled={busy || !token}
          onClick={() =>
            void load(workspace?.selectedTemplateId ?? undefined, draft?.id)
          }
        >
          {workspace
            ? 'Refresh tailoring workspace'
            : 'Load tailoring workspace'}
        </button>
        <p role="status">{busy ? 'Processing…' : message}</p>
        {cached?.stale && (
          <p role="alert">
            Tailoring inputs may have changed. Refresh tailoring workspace
            before generating, approving, reopening or downloading. Unsaved
            review choices are retained.
          </p>
        )}
        {workspace && (
          <>
            <label>
              Master resume{' '}
              <select
                value={workspace.selectedTemplateId ?? ''}
                disabled={
                  busy || !workspace.templates.length || !!fixedTemplateId
                }
                onChange={(e) => void load(e.target.value)}
              >
                {!workspace.templates.length && (
                  <option value="">No master resumes</option>
                )}
                {workspace.templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.targetRole ? ` — ${t.targetRole}` : ''}
                    {!t.available ? ' (deleted)' : ''}
                  </option>
                ))}
              </select>
            </label>
            {workspace.issue && <p role="alert">{workspace.issue}</p>}
            <p>
              Generation sends your saved career facts, master summary and
              verified job quotations to OpenAI and may incur charges. Identical
              inputs reuse the saved draft.
            </p>
            <button
              disabled={
                busy ||
                cached?.stale ||
                !workspace.ready ||
                !workspace.selectedTemplateId
              }
              onClick={() =>
                void mutate('POST', {
                  templateId: workspace.selectedTemplateId,
                })
              }
            >
              Generate tailored resume (AI)
            </button>
            {workspace.drafts.length > 0 && (
              <label style={{ display: 'block', marginTop: '0.5rem' }}>
                Saved drafts{' '}
                <select
                  value={draft?.id ?? ''}
                  disabled={busy}
                  onChange={(e) =>
                    void load(
                      workspace.selectedTemplateId ?? undefined,
                      e.target.value
                    )
                  }
                >
                  {workspace.drafts.map((d) => (
                    <option key={d.id} value={d.id}>
                      {new Date(d.createdAt).toLocaleString()} —{' '}
                      {d.approvedAt ? 'Approved' : 'Draft'}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {draft && (
              <>
                <h3>
                  {draft.approvedAt ? 'Approved resume' : 'Resume draft'}
                  {!workspace.current ? ' (stale)' : ''}
                </h3>
                {!workspace.current && (
                  <p role="alert">
                    The job, extraction, career evidence, template, or model has
                    changed. Historical drafts are read-only; generate a current
                    one.
                  </p>
                )}
                <p>
                  {draft.model} · {new Date(draft.createdAt).toLocaleString()}
                </p>
                <p>
                  The draft uses existing facts. Review the AI-suggested
                  alignment and any proposed wording before approving.
                  Quotations confirm source text, not that you meet a
                  requirement.
                </p>
                <PersistentDetails
                  stateKey={`${endpoint}:${draft.id}:alignment`}
                  initiallyOpen
                >
                  <summary>Requirement-to-evidence alignment</summary>
                  <ul>
                    {draft.snapshot.requirements.map((r) => {
                      const linked = selectedFacts.filter(({ selection }) =>
                        selection.requirementIds.includes(r.id)
                      );
                      return (
                        <li key={r.id} style={{ marginBottom: '0.65rem' }}>
                          <strong>
                            {r.category.replaceAll('_', ' ')}: {r.requirement}
                          </strong>
                          <blockquote style={{ margin: '0.25rem 1rem' }}>
                            {r.evidence}
                          </blockquote>
                          {linked.length ? (
                            <ul>
                              {linked.map(({ fact }) => (
                                <li key={fact.id}>
                                  {fact.label}: {fact.text}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p>
                              No selected candidate evidence linked. Review this
                              potential gap.
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </PersistentDetails>
                <PersistentDetails
                  stateKey={`${endpoint}:${draft.id}:wording`}
                  initiallyOpen
                >
                  <summary>Review wording and source evidence</summary>
                  {draft.plan.warnings.map((warning, i) => (
                    <p key={i} role="alert">
                      {warning}
                    </p>
                  ))}
                  {!selectedFacts.some(
                    ({ selection }) => selection.rewrite
                  ) && (
                    <p>
                      No wording proposals. The draft uses original source
                      facts.
                    </p>
                  )}
                  {selectedFacts.map(({ selection, fact }) => (
                    <PersistentDetails
                      key={fact.id}
                      stateKey={`${endpoint}:${draft.id}:fact:${fact.id}`}
                      initiallyOpen={!!selection.rewrite}
                    >
                      <summary>
                        {fact.label} — {fact.kind}
                        {selection.rewrite ? ' (proposed rewrite)' : ''}
                      </summary>
                      <p>
                        <strong>Original:</strong> {fact.text}
                      </p>
                      {selection.rewrite && (
                        <>
                          <p>
                            <strong>Proposal:</strong> {selection.rewrite}
                          </p>
                          <label>
                            <input
                              type="checkbox"
                              checked={accepted.includes(fact.id)}
                              disabled={!editable}
                              onChange={(e) => {
                                setAccepted((old) =>
                                  e.target.checked
                                    ? [...old, fact.id]
                                    : old.filter((v) => v !== fact.id)
                                );
                                setAcknowledged(false);
                              }}
                            />{' '}
                            Use this wording instead of the original
                          </label>
                        </>
                      )}
                      <dl>
                        <dt>Source</dt>
                        <dd>{fact.source}</dd>
                        {fact.evidence.map((e, i) => (
                          <div key={i}>
                            <dt>{e.field}</dt>
                            <dd>{e.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </PersistentDetails>
                  ))}
                </PersistentDetails>
                <PersistentDetails stateKey={`${endpoint}:${draft.id}:master`}>
                  <summary>Compare master resume</summary>
                  <pre
                    style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                  >
                    {draft.snapshot.template.content}
                  </pre>
                </PersistentDetails>
                <label style={{ display: 'block', margin: '0.75rem 0' }}>
                  Contact line (optional, not sent to AI)
                  <input
                    style={{ display: 'block', width: 'min(100%, 38rem)' }}
                    value={contactLine}
                    maxLength={500}
                    disabled={!editable}
                    placeholder="Email · Phone · Portfolio"
                    onChange={(e) => {
                      setContactLine(e.target.value);
                      setAcknowledged(false);
                    }}
                  />
                </label>
                <h4>Resume preview</h4>
                <pre
                  style={{
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                    border: '1px solid #888',
                    padding: '0.9rem',
                  }}
                >
                  {preview}
                </pre>
                <p>
                  Plain text preview. Check contact details and completeness
                  against your master before using it.
                </p>
                {!draft.approvedAt && (
                  <div>
                    <label>
                      <input
                        type="checkbox"
                        checked={acknowledged}
                        disabled={!editable}
                        onChange={(e) => setAcknowledged(e.target.checked)}
                      />{' '}
                      I reviewed the full preview and confirm that the selected
                      wording accurately reflects my experience.
                    </label>
                    <p>
                      <button
                        disabled={!editable || !acknowledged}
                        onClick={() =>
                          void mutate('PATCH', {
                            action: 'approve',
                            draftId: draft.id,
                            acceptedRewriteIds: accepted,
                            contactLine,
                            acknowledge: true,
                          })
                        }
                      >
                        Approve resume
                      </button>
                    </p>
                  </div>
                )}
                {draft.approvedAt && (
                  <p>
                    <button
                      disabled={busy || cached?.stale || !workspace.current}
                      onClick={() => void download()}
                    >
                      Download approved resume (.txt)
                    </button>{' '}
                    <button
                      disabled={busy || cached?.stale || !workspace.current}
                      onClick={() =>
                        void mutate('PATCH', {
                          action: 'reopen',
                          draftId: draft.id,
                        })
                      }
                    >
                      Reopen for review
                    </button>
                  </p>
                )}
              </>
            )}
          </>
        )}
      </section>
    </PersistentDetails>
  );
}
