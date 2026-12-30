'use client';
import { ConfirmButton } from '../ConfirmationDialog';

import { useUiState } from '../../contexts/AppProviders';
import { useApiCache, useCached } from '../../hooks/useApiCache';
import PersistentDetails from '../PersistentDetails';
import { keys, affectedByProfile } from '../../lib/cache-keys';
import { countries } from '@applypilot/discovery/countries';
import type { CandidateProfileInput } from '../../api/_lib/candidate-profile';

const initial: CandidateProfileInput = {
  name: '',
  phoneCountryCode: null,
  residenceCountryCode: null,
  workAuthorizations: [],
  headline: null,
  location: null,
  yearsOfExperience: null,
  skills: { primary: [], secondary: [] },
  preferences: {
    targetTitles: [],
    workplaceTypes: ['REMOTE'],
    employmentTypes: ['FULL_TIME'],
    minimumBaseSalary: null,
    preferredIndustries: [],
    excludedCompanies: [],
  },
};

const fromLines = (value: string) => [
  ...new Set(
    value
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
  ),
];

type ProfileResponse = { profile: CandidateProfileInput | null };

function ListField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const [drafts, setDrafts] = useUiState<Record<string, string>>(
    'profile:list-drafts',
    {}
  );
  const draft = drafts[label] ?? value.join('\n');

  return (
    <label style={{ display: 'block', margin: '0.6rem 0' }}>
      {label} (one per line)
      <textarea
        style={{
          display: 'block',
          width: 'min(100%, 32rem)',
          minHeight: '5rem',
        }}
        value={draft}
        onChange={(e) => {
          const next = e.target.value;
          setDrafts((old) => ({ ...old, [label]: next }));
          onChange(fromLines(next));
        }}
      />
    </label>
  );
}

export default function CandidateProfileEditor({ token }: { token: string }) {
  const api = useApiCache();
  const cached = useCached<ProfileResponse>(keys.profile);
  const loaded = cached !== undefined;
  const [profile, setProfile] = useUiState<CandidateProfileInput>(
    'profile:draft',
    initial
  );
  const [, setListDrafts] = useUiState<Record<string, string>>(
    'profile:list-drafts',
    {}
  );
  const [message, setMessage] = useUiState('profile:message', '');
  const [editing, setEditing] = useUiState('profile:editing', false);
  const [busy, setBusy] = useUiState('profile:busy', false);
  const [, setFieldsOpen] = useUiState('details:profile:fields', true);

  function startEditing(value: CandidateProfileInput | null) {
    setProfile(value ?? initial);
    setListDrafts({});
    setEditing(true);
    setFieldsOpen(true);
  }

  async function load() {
    setBusy(true);
    try {
      const data = await api.load<ProfileResponse>(keys.profile);
      startEditing(data.profile);
      setMessage(data.profile ? 'Profile loaded' : 'No profile saved yet');
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    try {
      const response = await api.request<{
        profile: CandidateProfileInput;
        evaluationQueued: boolean;
      }>('/api/profile', {
        method: 'PUT',
        body: JSON.stringify(profile),
      });
      const {
        name,
        firstName,
        lastName,
        email,
        phone,
        phoneCountryCode,
        residenceCountryCode,
        workAuthorizations,
        linkedinUrl,
        githubUrl,
        headline,
        location,
        yearsOfExperience,
        skills,
        preferences,
      } = response.profile;
      await api.write<ProfileResponse>(keys.profile, {
        profile: {
          name,
          firstName,
          lastName,
          email,
          phone,
          phoneCountryCode,
          residenceCountryCode,
          workAuthorizations,
          linkedinUrl,
          githubUrl,
          headline,
          location,
          yearsOfExperience,
          skills,
          preferences,
        },
      });
      await api.invalidate(affectedByProfile);
      setMessage(
        response.evaluationQueued
          ? 'Profile saved. Refresh jobs after evaluation completes.'
          : 'Profile saved; evaluation could not be queued.'
      );
      setEditing(false);
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  }

  function textField(
    label: string,
    value: string,
    onChange: (value: string) => void
  ) {
    return (
      <label style={{ display: 'block', margin: '0.6rem 0' }}>
        {label}{' '}
        <input value={value} onChange={(e) => onChange(e.target.value)} />
      </label>
    );
  }

  function toggle<T extends string>(current: T[], option: T): T[] {
    return current.includes(option)
      ? current.filter((x) => x !== option)
      : [...current, option];
  }

  return (
    <section
      id="candidate-profile"
      className="panel profile-panel"
      aria-label="Candidate profile"
    >
      <h2>Candidate profile</h2>
      <p className="muted">
        Contact information, qualifications and preferences used for application
        preparation and matching.
      </p>

      {editing ? (
        <ConfirmButton
          triggerLabel={loaded ? 'Refresh profile' : 'Load profile'}
          title="Reload profile?"
          confirmLabel="Reload profile"
          pendingLabel="Reloading…"
          variant="default"
          disabled={busy || !token}
          action={load}
        >
          <p>Reload the saved profile and discard any unsaved edits?</p>
        </ConfirmButton>
      ) : (
        <button disabled={busy || !token} onClick={() => void load()}>
          {loaded ? 'Refresh profile' : 'Load profile'}
        </button>
      )}

      {!loaded ? (
        <p>Load your profile to begin editing.</p>
      ) : editing ? (
        <>
          <PersistentDetails stateKey="profile:fields" initiallyOpen>
            <summary>Personal information</summary>
            {textField('Name', profile.name, (name) =>
              setProfile((p) => ({ ...p, name }))
            )}
            {textField('Headline', profile.headline ?? '', (headline) =>
              setProfile((p) => ({ ...p, headline: headline || null }))
            )}
            {textField('Location', profile.location ?? '', (location) =>
              setProfile((p) => ({ ...p, location: location || null }))
            )}

            <label>
              Years of experience{' '}
              <input
                type="number"
                min={0}
                max={70}
                value={profile.yearsOfExperience ?? ''}
                onChange={(e) =>
                  setProfile((p) => ({
                    ...p,
                    yearsOfExperience:
                      e.target.value === '' ? null : Number(e.target.value),
                  }))
                }
              />
            </label>
          </PersistentDetails>
          <PersistentDetails stateKey="profile:contact" initiallyOpen>
            <summary>Contact information</summary>
            <p className="muted small">
              Optional. Used only to suggest application field mappings. Enter
              your given and family names explicitly.
            </p>
            {(
              [
                ['First name', 'firstName'],
                ['Last name', 'lastName'],
                ['Email address', 'email'],
                ['Phone number', 'phone'],
                ['LinkedIn URL', 'linkedinUrl'],
                ['GitHub URL', 'githubUrl'],
              ] as const
            ).map(([label, field]) => (
              <div key={field}>
                {textField(label, profile[field] ?? '', (value) =>
                  setProfile((p) => ({ ...p, [field]: value || null }))
                )}
              </div>
            ))}

            <CountrySelect
              label="Phone country / calling code"
              phone
              value={profile.phoneCountryCode ?? null}
              onChange={(phoneCountryCode) =>
                setProfile((p) => ({ ...p, phoneCountryCode }))
              }
            />
            <CountrySelect
              label="Country of residence"
              value={profile.residenceCountryCode ?? null}
              onChange={(residenceCountryCode) =>
                setProfile((p) => ({ ...p, residenceCountryCode }))
              }
            />
          </PersistentDetails>
          <PersistentDetails stateKey="profile:skills" initiallyOpen>
            <summary>Skills</summary>
            <ListField
              label="Primary Skills"
              value={profile.skills.primary}
              onChange={(primary) =>
                setProfile((p) => ({ ...p, skills: { ...p.skills, primary } }))
              }
            />
            <ListField
              label="Secondary Skills"
              value={profile.skills.secondary}
              onChange={(secondary) =>
                setProfile((p) => ({
                  ...p,
                  skills: { ...p.skills, secondary },
                }))
              }
            />
          </PersistentDetails>
          <PersistentDetails stateKey="profile:preferences" initiallyOpen>
            <summary>Job preferences</summary>
            <ListField
              label="Target titles"
              value={profile.preferences.targetTitles}
              onChange={(targetTitles) =>
                setProfile((p) => ({
                  ...p,
                  preferences: { ...p.preferences, targetTitles },
                }))
              }
            />

            <fieldset>
              <legend>Workplace types</legend>
              {(['REMOTE', 'HYBRID', 'ONSITE'] as const).map((option) => (
                <label key={option} style={{ marginRight: '1rem' }}>
                  <input
                    type="checkbox"
                    checked={profile.preferences.workplaceTypes.includes(
                      option
                    )}
                    onChange={() =>
                      setProfile((p) => ({
                        ...p,
                        preferences: {
                          ...p.preferences,
                          workplaceTypes: toggle(
                            p.preferences.workplaceTypes,
                            option
                          ),
                        },
                      }))
                    }
                  />
                  {option}
                </label>
              ))}
            </fieldset>

            <fieldset>
              <legend>Employment types</legend>
              {(['FULL_TIME', 'CONTRACT', 'PART_TIME'] as const).map(
                (option) => (
                  <label key={option} style={{ marginRight: '1rem' }}>
                    <input
                      type="checkbox"
                      checked={profile.preferences.employmentTypes.includes(
                        option
                      )}
                      onChange={() =>
                        setProfile((p) => ({
                          ...p,
                          preferences: {
                            ...p.preferences,
                            employmentTypes: toggle(
                              p.preferences.employmentTypes,
                              option
                            ),
                          },
                        }))
                      }
                    />
                    {option}
                  </label>
                )
              )}
            </fieldset>
          </PersistentDetails>
          <PersistentDetails stateKey="profile:compensation" initiallyOpen>
            <summary>Compensation preferences</summary>
            <label>
              Minimum annual base salary (USD){' '}
              <input
                type="number"
                min={0}
                value={profile.preferences.minimumBaseSalary ?? ''}
                onChange={(e) =>
                  setProfile((p) => ({
                    ...p,
                    preferences: {
                      ...p.preferences,
                      minimumBaseSalary:
                        e.target.value === '' ? null : Number(e.target.value),
                    },
                  }))
                }
              />
            </label>
          </PersistentDetails>
          <PersistentDetails stateKey="profile:industries" initiallyOpen>
            <summary>Industries and excluded companies</summary>
            <ListField
              label="Preferred industries"
              value={profile.preferences.preferredIndustries}
              onChange={(preferredIndustries) =>
                setProfile((p) => ({
                  ...p,
                  preferences: { ...p.preferences, preferredIndustries },
                }))
              }
            />
            <ListField
              label="Excluded companies"
              value={profile.preferences.excludedCompanies}
              onChange={(excludedCompanies) =>
                setProfile((p) => ({
                  ...p,
                  preferences: { ...p.preferences, excludedCompanies },
                }))
              }
            />
          </PersistentDetails>
          <PersistentDetails stateKey="profile:authorization" initiallyOpen>
            <summary>Work authorization</summary>
            <p className="muted">
              Enter explicit country-specific eligibility and sponsorship facts.
              Unspecified is never treated as No.
            </p>
            {(profile.workAuthorizations ?? []).map((row, index) => (
              <fieldset key={index} className="authorization-record">
                <legend>Authorization {index + 1}</legend>
                <CountrySelect
                  label="Authorization country"
                  value={row.countryCode}
                  exclude={(profile.workAuthorizations ?? [])
                    .filter((_, i) => i !== index)
                    .map((r) => r.countryCode)}
                  onChange={(countryCode) => {
                    if (!countryCode) return;
                    setProfile((p) => ({
                      ...p,
                      workAuthorizations: (p.workAuthorizations ?? []).map(
                        (r, i) =>
                          i === index
                            ? {
                                countryCode,
                                authorizedToWork: null,
                                requiresSponsorshipNow: null,
                                requiresSponsorshipInFuture: null,
                              }
                            : r
                      ),
                    }));
                  }}
                />
                {(
                  [
                    ['Currently authorized to work', 'authorizedToWork'],
                    ['Requires visa sponsorship now', 'requiresSponsorshipNow'],
                    [
                      'Requires visa sponsorship in the future',
                      'requiresSponsorshipInFuture',
                    ],
                  ] as const
                ).map(([label, key]) => (
                  <div key={key} className="authorization-question">
                    <strong>{label}</strong>
                    <div role="group" aria-label={label}>
                      {(
                        [
                          ['Yes', true],
                          ['No', false],
                          ['Unspecified', null],
                        ] as const
                      ).map(([text, value]) => (
                        <label key={text}>
                          <input
                            type="radio"
                            name={`authorization-${index}-${key}`}
                            checked={row[key] === value}
                            onChange={() =>
                              setProfile((p) => ({
                                ...p,
                                workAuthorizations: (
                                  p.workAuthorizations ?? []
                                ).map((r, i) =>
                                  i === index ? { ...r, [key]: value } : r
                                ),
                              }))
                            }
                          />
                          {text}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
                <p className="small muted">
                  Sponsorship now or in future:{' '}
                  {row.requiresSponsorshipNow === true ||
                  row.requiresSponsorshipInFuture === true
                    ? 'Yes'
                    : row.requiresSponsorshipNow === false &&
                        row.requiresSponsorshipInFuture === false
                      ? 'No'
                      : 'Unspecified'}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    setProfile((p) => ({
                      ...p,
                      workAuthorizations: (p.workAuthorizations ?? []).filter(
                        (_, i) => i !== index
                      ),
                    }))
                  }
                >
                  Remove authorization
                </button>
              </fieldset>
            ))}
            <CountrySelect
              label="Add authorization country"
              value={null}
              exclude={(profile.workAuthorizations ?? []).map(
                (row) => row.countryCode
              )}
              onChange={(countryCode) => {
                if (countryCode)
                  setProfile((p) => ({
                    ...p,
                    workAuthorizations: [
                      ...(p.workAuthorizations ?? []),
                      {
                        countryCode,
                        authorizedToWork: null,
                        requiresSponsorshipNow: null,
                        requiresSponsorshipInFuture: null,
                      },
                    ],
                  }));
              }}
            />
          </PersistentDetails>
          <div className="actions profile-actions">
            <button
              className="button-primary"
              disabled={
                busy ||
                !token ||
                !profile.name.trim() ||
                !profile.preferences.workplaceTypes.length ||
                !profile.preferences.employmentTypes.length
              }
              onClick={save}
            >
              Save profile
            </button>{' '}
            <button
              disabled={busy}
              onClick={() => {
                setEditing(false);
                setListDrafts({});
              }}
            >
              Cancel
            </button>
          </div>
        </>
      ) : (
        <button
          disabled={busy || !token}
          onClick={() => startEditing(cached?.value.profile ?? null)}
        >
          Edit profile
        </button>
      )}
      <p role="status">{message}</p>
    </section>
  );
}

function CountrySelect({
  label,
  value,
  onChange,
  phone = false,
  exclude = [],
}: {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
  phone?: boolean;
  exclude?: string[];
}) {
  return (
    <label className="stacked-field country-field">
      {label}
      <select
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value || null)}
      >
        <option value="">Choose a country…</option>
        {countries
          .filter((c) => (!phone || c.phoneCode) && !exclude.includes(c.code))
          .map((country) => (
            <option key={country.code} value={country.code}>
              {country.name}
              {phone ? ' ' + country.phoneCode : ''}
            </option>
          ))}
      </select>
    </label>
  );
}
