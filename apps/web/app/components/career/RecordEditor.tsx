'use client';
import { useUiState } from '../../contexts/AppProviders';
import { useApiCache } from '../../hooks/useApiCache';
import PersistentDetails from '../PersistentDetails';
import { fields } from './fields';

type RecordRow = { id: string } & Record<string, unknown>;
type Props = {
  resource: string;
  title: string;
  token: string;
  records: RecordRow[];
  experience: RecordRow[];
  reload: (resource: string) => Promise<void>;
  stale?: boolean;
};
export default function RecordEditor({
  resource,
  title,
  token,
  records,
  experience,
  reload,
  stale,
}: Props) {
  const scope = `career-editor:${resource}`;
  const api = useApiCache();
  const [editing, setEditing] = useUiState<string | null>(
    `${scope}:editing`,
    null
  );
  const [draft, setDraft] = useUiState<Record<string, string>>(
    `${scope}:draft`,
    {}
  );
  const [busy, setBusy] = useUiState(`${scope}:busy`, false);
  const [error, setError] = useUiState(`${scope}:error`, '');
  const definitions = fields[resource];
  function open(record?: RecordRow) {
    setEditing(record?.id ?? 'new');
    setDraft(
      Object.fromEntries(
        definitions.map((f) => [
          f.name,
          Array.isArray(record?.[f.name])
            ? (record![f.name] as string[]).join('\n')
            : String(record?.[f.name] ?? ''),
        ])
      )
    );
    setError('');
  }
  async function mutate(method: string, id?: string) {
    setBusy(true);
    setError('');
    try {
      const payload = Object.fromEntries(
        definitions.map((f) => {
          const value = draft[f.name] ?? '';
          return [
            f.name,
            f.kind === 'list'
              ? [
                  ...new Set(
                    value
                      .split('\n')
                      .map((v) => v.trim())
                      .filter(Boolean)
                  ),
                ]
              : f.nullable && !value.trim()
                ? null
                : value.trim(),
          ];
        })
      );
      await api.request(
        `/api/career/${resource}${id ? '?id=' + encodeURIComponent(id) : ''}`,
        {
          method,
          ...(method === 'DELETE' ? {} : { body: JSON.stringify(payload) }),
        }
      );
      setEditing(null);
      await reload(resource);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <PersistentDetails
      stateKey={scope}
      initiallyOpen
      style={{ border: '1px solid #aaa', padding: 16, marginBottom: 16 }}
    >
      <summary>
        <strong>{title}</strong>
      </summary>
      <button
        disabled={
          busy ||
          !token ||
          stale ||
          (resource === 'accomplishments' && !experience.length)
        }
        onClick={() => open()}
      >
        Add record
      </button>
      {resource === 'accomplishments' && !experience.length && (
        <p>Add work experience first.</p>
      )}
      {error && <p role="alert">{error}</p>}
      {editing !== null && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void mutate(
              editing === 'new' ? 'POST' : 'PUT',
              editing === 'new' ? undefined : editing
            );
          }}
        >
          {definitions.map((f) => (
            <label key={f.name} style={{ display: 'block', margin: '12px 0' }}>
              {f.label}
              {f.kind === 'parent' ? (
                <select
                  required
                  value={draft[f.name] ?? ''}
                  onChange={(e) =>
                    setDraft((old) => ({ ...old, [f.name]: e.target.value }))
                  }
                  style={{ display: 'block' }}
                >
                  <option value="">Select experience</option>
                  {experience.map((r) => (
                    <option key={r.id} value={r.id}>
                      {String(r.employer)} — {String(r.title)}
                    </option>
                  ))}
                </select>
              ) : f.kind === 'textarea' || f.kind === 'list' ? (
                <textarea
                  required={f.required}
                  rows={f.name === 'content' ? 12 : 4}
                  value={draft[f.name] ?? ''}
                  onChange={(e) =>
                    setDraft((old) => ({ ...old, [f.name]: e.target.value }))
                  }
                  style={{ display: 'block', width: '95%' }}
                  placeholder={
                    f.kind === 'list' ? 'One technology per line' : undefined
                  }
                />
              ) : (
                <input
                  required={f.required}
                  value={draft[f.name] ?? ''}
                  onChange={(e) =>
                    setDraft((old) => ({ ...old, [f.name]: e.target.value }))
                  }
                  style={{ display: 'block', width: '95%' }}
                />
              )}
            </label>
          ))}
          <button disabled={busy || stale} type="submit">
            Save
          </button>{' '}
          <button
            disabled={busy}
            type="button"
            onClick={() => setEditing(null)}
          >
            Cancel
          </button>
        </form>
      )}
      {records.map((record) => (
        <article
          key={record.id}
          style={{ borderTop: '1px solid #ccc', marginTop: 12, paddingTop: 12 }}
        >
          {definitions.map((f) => (
            <div
              key={f.name}
              style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
            >
              <strong>{f.label}: </strong>
              {f.kind === 'parent'
                ? String(
                    experience.find((r) => r.id === record[f.name])?.employer ??
                      'Unknown'
                  ) +
                  ' — ' +
                  String(
                    experience.find((r) => r.id === record[f.name])?.title ?? ''
                  )
                : Array.isArray(record[f.name])
                  ? (record[f.name] as string[]).join(', ')
                  : String(record[f.name] ?? '')}
            </div>
          ))}
          <button disabled={busy || stale} onClick={() => open(record)}>
            Edit
          </button>{' '}
          <button
            disabled={busy || stale}
            onClick={() => {
              if (
                window.confirm(
                  resource === 'experience'
                    ? 'Delete this experience and all its accomplishments?'
                    : 'Delete this record?'
                )
              )
                void mutate('DELETE', record.id);
            }}
          >
            Delete
          </button>
        </article>
      ))}
    </PersistentDetails>
  );
}
