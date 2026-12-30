'use client';
import { ConfirmButton } from '../ConfirmationDialog';

import { useId } from 'react';
import { useUiState } from '../../contexts/AppProviders';
import { ApiError, useApiCache, useCached } from '../../hooks/useApiCache';
import { keys, isApplications } from '../../lib/cache-keys';
import type {
  AnswerProposal,
  AnswerSnapshot,
  QuestionInput,
} from '@applypilot/discovery';
import PersistentDetails from '../PersistentDetails';
import {
  classifyApplicationQuestion,
  isManualOnlyQuestion,
  type QuestionCategory,
} from '@applypilot/discovery/application-question-policy';
import type { CompensationSuggestion } from '@applypilot/discovery/compensation-suggestion';

type Draft = {
  id: string;
  revision: number;
  model: string | null;
  proposal: AnswerProposal | null;
  snapshot: AnswerSnapshot;
  answerText: string;
  approvedAt: string | null;
  updatedAt: string;
};
type Question = QuestionInput & {
  id: string;
  draft: Draft | null;
  current: boolean;
  historyCount: number;
  generationIssue: string | null;
  category?: QuestionCategory;
  manualOnly?: boolean;
  suggestion?: CompensationSuggestion | null;
  authorizationSuggestion?: 'Yes' | 'No' | null;
};
type Workspace = {
  questions: Question[];
  ready: boolean;
  issue: string | null;
};
type Api = ReturnType<typeof useApiCache>;

export default function ApplicationAnswers({
  id,
  token,
  applicationId,
}: {
  id: string;
  token: string;
  applicationId?: string;
}) {
  const key = keys.answers(id);
  const questionInputId = useId();
  const cached = useCached<Workspace>(key);
  const api = useApiCache();
  const [question, setQuestion] = useUiState(`${key}:new-question`, '');
  const [mode, setMode] = useUiState<QuestionInput['mode']>(
    `${key}:new-mode`,
    'MANUAL'
  );
  const [limit, setLimit] = useUiState(`${key}:new-limit`, '');
  const [busy, setBusy] = useUiState(`${key}:busy`, false);
  const [message, setMessage] = useUiState(`${key}:message`, '');
  const disabled = busy || !token || !!cached?.stale;
  const category = classifyApplicationQuestion(question);
  const manualOnly = isManualOnlyQuestion(question);
  const maxCharacters = limit === '' ? null : Number(limit);
  const validLimit =
    maxCharacters === null ||
    (Number.isInteger(maxCharacters) &&
      maxCharacters >= 1 &&
      maxCharacters <= 10_000);

  async function perform(operation: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try {
      await operation();
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409)
        await api.invalidate((k) => k === key || isApplications(k));
      setMessage(String(cause));
    } finally {
      setBusy(false);
    }
  }
  async function reload() {
    await api.load<Workspace>(key);
  }
  async function change(
    method: 'POST' | 'PATCH' | 'DELETE',
    body?: unknown,
    query = ''
  ) {
    await perform(async () => {
      const result = await api.request<{ cached?: boolean }>(key + query, {
        method,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (
        method === 'POST' &&
        (body as { action?: string })?.action === 'create'
      ) {
        setQuestion('');
        setLimit('');
        setMode('MANUAL');
      }
      await api.invalidate((k) => k === key || isApplications(k));
      await reload();
      // When editing in the application workspace, update its readiness and
      // already inspected fields immediately, without an AI or reinspection request.
      if (applicationId) {
        const results = await Promise.allSettled([
          api.load(keys.application(applicationId)),
          api.load(keys.formInspection(applicationId)),
        ]);
        if (results.some((r) => r.status === 'rejected')) {
          setMessage(
            'Answer saved. Refresh workspace or inspection to see current mappings.'
          );
          return;
        }
      }
      setMessage(
        result.cached
          ? 'Loaded existing answer. No AI request was needed.'
          : 'Saved.'
      );
    });
  }

  return (
    <PersistentDetails stateKey={key}>
      <summary>Application answers</summary>
      <p>
        Import questions from form inspection or paste them here. Prepare
        career-based answers with AI or write answers yourself. Nothing is
        submitted.
      </p>
      <button disabled={busy || !token} onClick={() => void perform(reload)}>
        {cached ? 'Refresh answers' : 'Load answers'}
      </button>
      <p role="status">{busy ? 'Working…' : message}</p>
      {cached?.stale && (
        <p role="status">
          Answers may be outdated. Refresh answers before editing, generating,
          approving or copying.
        </p>
      )}
      {cached?.value.issue && <p>{cached.value.issue}</p>}
      {cached?.value.ready && (
        <>
          <fieldset disabled={disabled}>
            <legend>Add application question</legend>
            <label htmlFor={questionInputId}>Question</label>
            <textarea
              id={questionInputId}
              style={{ display: 'block', width: 'min(100%, 36rem)' }}
              value={question}
              maxLength={2000}
              onChange={(e) => setQuestion(e.target.value)}
            />
            <label>
              Answer mode{' '}
              <select
                value={mode}
                onChange={(e) =>
                  setMode(e.target.value as QuestionInput['mode'])
                }
              >
                <option value="MANUAL">Manual — no AI</option>
                <option value="NARRATIVE">
                  Career narrative — AI permitted
                </option>
              </select>
            </label>{' '}
            <label>
              Character limit (optional){' '}
              <input
                type="number"
                min={1}
                max={10000}
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
              />
            </label>
            <p>
              Use manual mode for eligibility, sponsorship, salary, personal
              information, screening declarations and motivation requiring your
              own judgment. Do not store passwords, SSNs or other sensitive
              identifiers.
            </p>
            {mode === 'NARRATIVE' && (
              <p>
                Generation sends this question, job context and structured
                career evidence to OpenAI and may incur charges.
              </p>
            )}
            {manualOnly && (
              <p className="notice notice-warning">
                Manual only — complete directly on the employer site. ApplyPilot
                does not store these answers.
              </p>
            )}
            <button
              disabled={
                !question.trim() ||
                !validLimit ||
                manualOnly ||
                (mode === 'NARRATIVE' && category !== 'OTHER')
              }
              onClick={() =>
                void change('POST', {
                  action: 'create',
                  input: { question: question.trim(), mode, maxCharacters },
                })
              }
            >
              Add question
            </button>
          </fieldset>
          {!cached.value.questions.length && <p>No questions added yet.</p>}
          {cached.value.questions.map((q) => (
            <PersistentDetails
              key={q.id}
              id={'application-answer-' + q.id}
              stateKey={`${key}:question:${q.id}`}
              initiallyOpen
            >
              <summary>
                {q.question} —{' '}
                {q.manualOnly || isManualOnlyQuestion(q.question)
                  ? 'Manual only'
                  : q.draft
                    ? !q.current
                      ? 'Outdated'
                      : q.draft.approvedAt
                        ? 'Approved'
                        : !q.draft.answerText.trim()
                          ? 'Needs input'
                          : 'Draft'
                    : 'Not prepared'}
              </summary>
              <p>
                {q.mode === 'MANUAL' ? 'Manual answer' : 'Career narrative'}
                {q.category && q.category !== 'OTHER'
                  ? ' · ' + q.category.replaceAll('_', ' ').toLowerCase()
                  : ''}
                {q.maxCharacters
                  ? ` — ${q.maxCharacters} characters maximum`
                  : ''}
              </p>
              {q.generationIssue && <p>{q.generationIssue}</p>}
              {q.authorizationSuggestion && (
                <div className="notice notice-warning">
                  <strong>Suggested answer: {q.authorizationSuggestion}</strong>
                  <p>
                    Source: saved country-specific work authorization. Review
                    and approve for this job.
                  </p>
                </div>
              )}
              {q.suggestion && (
                <div className="notice notice-warning">
                  <strong>
                    {q.suggestion.amount == null
                      ? 'Compensation review required'
                      : `Suggested annual base salary: ${q.suggestion.amount.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })}`}
                  </strong>
                  <p>
                    {q.suggestion.message} Nothing is approved automatically.
                  </p>
                </div>
              )}
              {!q.manualOnly &&
                !isManualOnlyQuestion(q.question) &&
                !q.current && (
                  <>
                    {!q.manualOnly &&
                      !isManualOnlyQuestion(q.question) &&
                      q.draft && (
                        <p>
                          Inputs changed. Previous answer remains visible for
                          reference; prepare a new version before approval.
                        </p>
                      )}
                    {q.mode === 'NARRATIVE' && (
                      <button
                        disabled={disabled || !!q.generationIssue}
                        onClick={() =>
                          void change('POST', {
                            action: 'generate',
                            questionId: q.id,
                          })
                        }
                      >
                        {q.draft
                          ? 'Generate current answer (AI)'
                          : 'Generate answer (AI)'}
                      </button>
                    )}{' '}
                    <button
                      disabled={disabled}
                      onClick={() =>
                        void change('POST', {
                          action: 'manual',
                          questionId: q.id,
                        })
                      }
                    >
                      Start manual draft
                    </button>
                  </>
                )}
              {!q.manualOnly &&
                !isManualOnlyQuestion(q.question) &&
                q.draft && (
                  <AnswerEditor
                    key={`${q.draft.id}:${q.draft.revision}`}
                    draft={q.draft}
                    question={q}
                    disabled={disabled || !q.current}
                    api={api}
                    cacheKey={key}
                    change={(body) => change('PATCH', body)}
                    perform={perform}
                    setMessage={setMessage}
                  />
                )}
              <p>
                {q.historyCount} saved answer version(s). Older versions are
                retained in the database.
              </p>
              <ConfirmButton
                triggerLabel="Delete question"
                title="Delete question?"
                confirmLabel="Delete permanently"
                pendingLabel="Deleting…"
                disabled={disabled}
                action={() =>
                  change(
                    'DELETE',
                    undefined,
                    `?questionId=${encodeURIComponent(q.id)}`
                  )
                }
              >
                <p>
                  <strong>{q.question}</strong>
                </p>
                <p>
                  This deletes this question and all of its saved answer
                  versions. This cannot be undone.
                </p>
              </ConfirmButton>
            </PersistentDetails>
          ))}
        </>
      )}
    </PersistentDetails>
  );
}

function AnswerEditor({
  draft,
  question,
  disabled,
  api,
  cacheKey,
  change,
  perform,
  setMessage,
}: {
  draft: Draft;
  question: Question;
  disabled: boolean;
  api: Api;
  cacheKey: string;
  change: (body: unknown) => Promise<void>;
  perform: (operation: () => Promise<void>) => Promise<void>;
  setMessage: (message: string) => void;
}) {
  const answerInputId = useId();
  const stateKey = `${cacheKey}:draft:${draft.id}:${draft.revision}`;
  const [text, setText] = useUiState(`${stateKey}:text`, draft.answerText);
  const [acknowledge, setAcknowledge] = useUiState(`${stateKey}:ack`, false);
  const max = question.maxCharacters ?? 10_000;
  const proposal = draft.proposal;
  const original = proposal?.segments.map((s) => s.text).join(' ');
  const review = { draftId: draft.id, revision: draft.revision };
  const approved = !!draft.approvedAt;
  return (
    <>
      {proposal && (
        <PersistentDetails
          stateKey={`${cacheKey}:proposal:${draft.id}`}
          initiallyOpen
        >
          <summary>AI proposal and supporting evidence ({draft.model})</summary>
          <p>
            Matching quotations establish provenance only. They do not prove
            that a proposed claim follows from the evidence.
          </p>
          {!proposal.segments.length && (
            <p>No usable AI answer. Write your own answer below.</p>
          )}
          {proposal.segments.map((segment, i) => (
            <div key={i}>
              <p>
                <strong>{segment.text}</strong>
              </p>
              <ul>
                {segment.citations.map((citation, j) => {
                  const fact = draft.snapshot.facts.find(
                    (f) => f.id === citation.factId
                  );
                  return (
                    <li key={j}>
                      {fact?.label ?? citation.factId} — {fact?.source}
                      <blockquote>{citation.quote}</blockquote>
                      <PersistentDetails
                        stateKey={`${stateKey}:citation:${i}:${j}`}
                      >
                        <summary>Full saved fact</summary>
                        <p style={{ whiteSpace: 'pre-wrap' }}>{fact?.text}</p>
                      </PersistentDetails>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {proposal.warnings.map((warning, i) => (
            <p key={i}>Warning: {warning}</p>
          ))}
          {proposal.gaps.length > 0 && (
            <>
              <strong>Missing evidence / questions for you</strong>
              <ul>
                {proposal.gaps.map((gap, i) => (
                  <li key={i}>{gap}</li>
                ))}
              </ul>
            </>
          )}
        </PersistentDetails>
      )}
      <label htmlFor={answerInputId}>Answer text</label>
      <textarea
        id={answerInputId}
        style={{
          display: 'block',
          width: 'min(100%, 38rem)',
          minHeight: '7rem',
        }}
        value={text}
        maxLength={max}
        readOnly={disabled || approved}
        onChange={(e) => {
          setText(e.target.value);
          setAcknowledge(false);
        }}
      />
      {!approved && question.authorizationSuggestion && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setText(question.authorizationSuggestion!);
            setAcknowledge(false);
          }}
        >
          Use profile suggestion
        </button>
      )}
      {!approved && question.suggestion?.amount != null && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setText(String(question.suggestion!.amount!));
            setAcknowledge(false);
          }}
        >
          Use compensation suggestion
        </button>
      )}
      <p>
        {text.length}/{max} characters
        {!approved && text !== draft.answerText ? ' — unsaved changes' : ''}
      </p>
      {proposal && text !== original && (
        <p>
          Human-edited text is not covered by automatic citation checks. Review
          all claims yourself.
        </p>
      )}
      {approved ? (
        <>
          <p>
            Approved {new Date(draft.approvedAt!).toLocaleString()}
            {!question.current ? ' (historical)' : ''}
          </p>
          <button
            disabled={disabled}
            onClick={() => void change({ action: 'reopen', ...review })}
          >
            Reopen answer
          </button>{' '}
          <button
            disabled={disabled}
            onClick={() =>
              void perform(async () => {
                const fresh = await api.request<Workspace>(cacheKey);
                await api.write(cacheKey, fresh);
                const q = fresh.questions.find((q) => q.id === question.id);
                if (
                  !q?.current ||
                  q.draft?.id !== draft.id ||
                  q.draft.revision !== draft.revision ||
                  !q.draft.approvedAt
                )
                  throw new Error(
                    'Approved answer is no longer current. Review the refreshed answers.'
                  );
                api.signal.throwIfAborted();
                await navigator.clipboard.writeText(q.draft.answerText);
                setMessage('Approved answer copied.');
              })
            }
          >
            Copy approved answer
          </button>
        </>
      ) : (
        <>
          <button
            disabled={
              disabled || text.length > max || text === draft.answerText
            }
            onClick={() =>
              void change({ action: 'save', ...review, answerText: text })
            }
          >
            Save answer draft
          </button>{' '}
          <label style={{ display: 'block' }}>
            <input
              type="checkbox"
              checked={acknowledge}
              disabled={disabled}
              onChange={(e) => setAcknowledge(e.target.checked)}
            />
            I reviewed the evidence and confirm the complete answer is accurate,
            including any edits and missing information.
          </label>
          <button
            disabled={
              disabled || !acknowledge || !text.trim() || text.length > max
            }
            onClick={() =>
              void change({
                action: 'approve',
                ...review,
                answerText: text,
                acknowledge: true,
              })
            }
          >
            Approve answer
          </button>
        </>
      )}
    </>
  );
}
