'use client';

import Link from 'next/link';
import type { SkillGapReport } from '@applypilot/discovery';
import { useUiState } from '../../contexts/AppProviders';
import { useApiCache, useCached } from '../../hooks/useApiCache';
import { keys } from '../../lib/cache-keys';
import PersistentDetails from '../PersistentDetails';

const profileLabels = {
  primary: 'Primary',
  secondary: 'Secondary',
  not_listed: 'Not listed',
  unavailable: 'No profile',
};

export default function SkillGaps({
  id,
  token,
}: {
  id: string;
  token: string;
}) {
  const key = keys.skillGaps(id);
  const cached = useCached<SkillGapReport>(key);
  const api = useApiCache();
  const [busy, setBusy] = useUiState(`${key}:busy`, false);
  const [message, setMessage] = useUiState(`${key}:message`, '');
  const [selectedId, setSelectedId] = useUiState(`${key}:resume`, '');
  const [onlyGaps, setOnlyGaps] = useUiState(`${key}:only-gaps`, true);
  const data = cached?.value;
  const resume =
    data?.resumes.find((r) => r.id === selectedId) ?? data?.resumes[0];
  const missingProfile =
    data?.skills.filter((s) => s.profile === 'not_listed') ?? [];
  const missingResume = resume
    ? (data?.skills.filter((s) => !s.resumeIds.includes(resume.id)) ?? [])
    : [];
  const compareAvailable = !!data?.profileConfigured || !!resume;
  const visible =
    data?.skills.filter(
      (s) =>
        !onlyGaps ||
        !compareAvailable ||
        s.profile === 'not_listed' ||
        (!!resume && !s.resumeIds.includes(resume.id))
    ) ?? [];

  async function analyze() {
    setBusy(true);
    setMessage('');
    try {
      await api.load<SkillGapReport>(key);
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PersistentDetails stateKey={key} className="skill-gap-panel">
      <summary>Skill gaps</summary>
      <p className="muted">
        Compare skills mentioned in the job description with your saved profile
        and one master resume. No AI request or automatic profile changes.
      </p>
      <div className="actions">
        <button
          className="button-primary"
          disabled={busy || !token}
          onClick={() => void analyze()}
        >
          {busy
            ? 'Comparing…'
            : data
              ? 'Refresh skill gaps'
              : 'Analyze skill gaps'}
        </button>
        <a href="#candidate-profile">Review profile</a>
        <Link href="/resumes">Review resumes</Link>
      </div>
      {message && <p role="alert">{message}</p>}
      {cached?.stale && (
        <p role="status">
          Skill gap results may be outdated. Refresh skill gaps to compare the
          latest saved data.
        </p>
      )}
      {data && (
        <>
          {!data.descriptionAvailable ? (
            <p className="empty-state">
              No job description is available for comparison.
            </p>
          ) : !data.skills.length ? (
            <p className="empty-state">
              No supported skill mentions were found in this job description.
              This does not mean the role has no skill requirements.
            </p>
          ) : (
            <>
              <div className="gap-metrics">
                <div>
                  <span>JD skill mentions</span>
                  <strong>{data.skills.length}</strong>
                </div>
                <div>
                  <span>Not listed in profile</span>
                  <strong
                    className={missingProfile.length ? 'metric-warning' : ''}
                  >
                    {data.profileConfigured ? missingProfile.length : '—'}
                  </strong>
                </div>
                <div>
                  <span>Not mentioned in resume</span>
                  <strong
                    className={missingResume.length ? 'metric-warning' : ''}
                  >
                    {resume ? missingResume.length : '—'}
                  </strong>
                </div>
              </div>
              {!data.profileConfigured && (
                <p className="notice">
                  Save a candidate profile to compare your skill lists.
                </p>
              )}
              {data.resumes.length ? (
                <label className="stacked-field">
                  Compare master resume
                  <select
                    value={resume?.id ?? ''}
                    onChange={(e) => setSelectedId(e.target.value)}
                  >
                    {data.resumes.map((r) => (
                      <option value={r.id} key={r.id}>
                        {r.name}
                        {r.targetRole ? ` — ${r.targetRole}` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p className="notice">
                  No master resumes saved. Resume coverage is unavailable.
                </p>
              )}
              {!!missingProfile.length && (
                <div className="gap-callout">
                  <strong>Review for possible profile additions</strong>
                  <div className="chips">
                    {missingProfile.map((s) => (
                      <span key={s.skill} className="chip chip-warning">
                        {s.skill}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {!!missingResume.length && (
                <div className="gap-callout">
                  <strong>Review for possible resume updates</strong>
                  <div className="chips">
                    {missingResume.map((s) => (
                      <span key={s.skill} className="chip chip-warning">
                        {s.skill}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={onlyGaps}
                  disabled={!compareAvailable}
                  onChange={(e) => setOnlyGaps(e.target.checked)}
                />{' '}
                Show potential gaps only
              </label>
              {visible.length ? (
                <div
                  className="table-scroll"
                  tabIndex={0}
                  role="region"
                  aria-label="Skill comparison table"
                >
                  <table className="gap-table">
                    <caption className="sr-only">
                      Job description skill comparison
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">JD skill</th>
                        <th scope="col">Profile</th>
                        <th scope="col">Master resume</th>
                        <th scope="col">JD evidence</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((s) => (
                        <tr key={s.skill}>
                          <th scope="row">{s.skill}</th>
                          <td>
                            <span
                              className={`chip ${s.profile === 'not_listed' ? 'chip-warning' : s.profile === 'unavailable' ? '' : 'chip-success'}`}
                            >
                              {profileLabels[s.profile]}
                            </span>
                          </td>
                          <td>
                            <span
                              className={`chip ${!resume ? '' : s.resumeIds.includes(resume.id) ? 'chip-success' : 'chip-warning'}`}
                            >
                              {!resume
                                ? 'No resume'
                                : s.resumeIds.includes(resume.id)
                                  ? 'Mentioned'
                                  : 'Not mentioned'}
                            </span>
                          </td>
                          <td className="evidence-excerpt">{s.evidence}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="empty-state">
                  No potential gaps in the supported JD skill mentions for this
                  comparison.
                </p>
              )}
              <p className="muted small">
                Text mentions and aliases only; not proof of proficiency,
                mandatory requirements, or missing experience. Add a skill only
                if you can honestly support it. Unrecognized skills are not
                assessed.
              </p>
            </>
          )}
        </>
      )}
    </PersistentDetails>
  );
}
