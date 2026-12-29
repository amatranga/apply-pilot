import type { MatchResult } from '@applypilot/discovery';
import PersistentDetails from '../PersistentDetails';

const factorLabels: Record<string, string> = {
  TITLE: 'Title alignment',
  SKILL_ALIGNMENT: 'Skill alignment',
  EXPERIENCE: 'Experience',
  INDUSTRY: 'Industry alignment',
};

type Item = MatchResult['skillAlignment']['items'][number];
const qualifier = (item: Item) =>
  item.preference === 'unspecified' ? 'mention' : item.preference;

function SkillChips({ items, matched }: { items: Item[]; matched: boolean }) {
  return (
    <div className="chips">
      {items.map((item) => (
        <span
          className={`chip ${matched ? 'chip-success' : 'chip-warning'}`}
          key={item.skill}
          title={item.evidence}
        >
          {item.skill}
          <span className="skill-qualifier">
            {' · '}
            {qualifier(item)}
            {matched ? ` · ${item.profile}` : ''}
          </span>
        </span>
      ))}
    </div>
  );
}

export default function MatchBreakdown({
  id,
  match,
  evidenceCoverage,
}: {
  id: string;
  match: MatchResult;
  evidenceCoverage?: number | null;
}) {
  const coverage = match.evidenceCoverage ?? evidenceCoverage;
  // Only v4 results contain job-first items. Never render the old missingSkills
  // arrays as gaps even if a stale client response has not yet been refreshed.
  const items = match.skillAlignment?.items ?? [];
  const matched = items.filter(
    (item) => item.profile === 'primary' || item.profile === 'secondary'
  );
  const gaps = items.filter((item) => item.profile === 'not_listed');
  const unavailable = items.some((item) => item.profile === 'unavailable');
  return (
    <PersistentDetails stateKey={`job:${id}:match`}>
      <summary>Match breakdown ({match.score}/100)</summary>
      {coverage != null && (
        <p className="muted">
          Evidence coverage: {coverage}% of scoring weight assessed.
        </p>
      )}
      <p className="muted small">
        The score reflects observed evidence out of 100 points. Unassessed
        factors are not confirmed mismatches and earn no evidence points.
      </p>
      <ul className="factor-list">
        {match.factors.map((factor) => (
          <li key={factor.code}>
            <div className="factor-heading">
              <strong>
                {factorLabels[factor.code] ?? factor.code.replaceAll('_', ' ')}
              </strong>
              <span>
                {factor.applicable === false
                  ? `Not assessed · ${factor.maximum} possible`
                  : `${factor.points}/${factor.maximum}`}
              </span>
            </div>
            {factor.applicable !== false && (
              <div className="factor-track" aria-hidden="true">
                <div
                  style={{
                    width: `${factor.maximum > 0 ? Math.max(0, Math.min(100, (factor.points / factor.maximum) * 100)) : 0}%`,
                  }}
                />
              </div>
            )}
            <p>{factor.explanation}</p>
          </li>
        ))}
      </ul>
      {items.length > 0 && !unavailable && (
        <div className="skill-group">
          <h4>Job skills evidenced in your profile ({matched.length})</h4>
          {matched.length ? (
            <SkillChips items={matched} matched />
          ) : (
            <p className="muted small">
              None of the recognized job skill items were found in your profile.
            </p>
          )}
        </div>
      )}
      {gaps.length > 0 && (
        <div className="skill-group">
          <h4>Potential skill gaps ({gaps.length})</h4>
          <SkillChips items={gaps} matched={false} />
          <p className="muted small">
            These job skills were not evidenced in your saved profile. A mention
            is not necessarily mandatory, and an unlisted skill is not proof of
            missing experience. See Skill gaps for JD and resume evidence.
          </p>
        </div>
      )}
      {items.length > 0 && unavailable && (
        <p className="muted small">
          Save candidate skills to compare the recognized job skills.
        </p>
      )}
      {match.warnings.map((warning) => (
        <p key={warning} className="notice">
          Unverified: {warning}
        </p>
      ))}
    </PersistentDetails>
  );
}
