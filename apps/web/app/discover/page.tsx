'use client';

import CandidateProfileEditor from '../components/discover/CandidateProfileEditor';
import SearchForm from '../components/discover/SearchForm';
import JobImportForm, {
  type ImportedJob,
} from '../components/discover/JobImportForm';
import SavedSearches from '../components/discover/SavedSearches';
import DiscoveredJobs from '../components/discover/DiscoveredJobs';
import useApiToken from '../hooks/useApiToken';
import { useUiState } from '../contexts/AppProviders';
import { useApiCache, useCached } from '../hooks/useApiCache';
import {
  keys,
  isJobs,
  isRuns,
  isRequirements,
  isTailoring,
  isAnswers,
  isSkillGaps,
  isApplications,
  type JobSourceFilter,
} from '../lib/cache-keys';
import type { SavedSearch, JobsResponse } from '../lib/discovery-types';

export default function Home() {
  const [token] = useApiToken();
  const [keywords, setKeywords] = useUiState(
    'discover:keywords',
    'Software Engineer'
  );
  const [hours, setHours] = useUiState('discover:hours', 24);
  const [intervalMinutes, setIntervalMinutes] = useUiState(
    'discover:interval',
    1440
  );
  const [page, setPage] = useUiState('discover:page', 1);
  const [source, setSource] = useUiState<JobSourceFilter>(
    'discover:source',
    'all'
  );
  const [importOpen, setImportOpen] = useUiState('import:open', false);
  const [importBusy] = useUiState('import:busy', false);
  const [, setImportMessage] = useUiState('import:message', '');
  const [showExcluded, setShowExcluded] = useUiState(
    'discover:showExcluded',
    false
  );
  const [message, setMessage] = useUiState('discover:message', '');
  const [busy, setBusy] = useUiState('discover:busy', false);
  const searches = useCached<{ searches: SavedSearch[] }>(keys.searches);
  const jobPage = useCached<JobsResponse>(keys.jobs(page, source));
  const previousPage = useCached<JobsResponse>(
    keys.jobs(Math.max(1, page - 1), source)
  );
  const nextPageCache = useCached<JobsResponse>(keys.jobs(page + 1, source));
  const api = useApiCache();

  async function loadSearches() {
    await api.load<{ searches: SavedSearch[] }>(keys.searches);
  }
  async function search() {
    setBusy(true);
    setMessage('Creating search...');
    try {
      const created = await api.request<{ id: string }>('/api/searches', {
        method: 'POST',
        body: JSON.stringify({
          name: `${keywords} - ${hours}h`,
          intervalMinutes,
          query: {
            keywords,
            country: 'us',
            remoteOnly: true,
            postedWithinHours: hours,
            maxPages: 2,
          },
        }),
      });
      // The search exists even if queuing it fails.
      await api.invalidate((key) => key === keys.searches);
      try {
        await api.request(
          `/api/searches/${encodeURIComponent(created.id)}/run`,
          { method: 'POST' }
        );
        await api.invalidate((key) => isJobs(key) || isRuns(key));
        setMessage('Queued. Wait for the worker, then click Refresh jobs.');
      } finally {
        await loadSearches();
      }
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  }

  async function toggleSearch(s: SavedSearch) {
    await api.request(`/api/searches/${encodeURIComponent(s.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: !s.enabled }),
    });
    await api.invalidate((key) => key === keys.searches);
    await loadSearches();
  }

  async function deleteSearch(id: string) {
    await api.request(`/api/searches/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    await api.invalidate(
      (key) => key === keys.searches || key === keys.runs(id)
    );
    await loadSearches();
    setMessage('Saved search deleted');
  }

  async function runSaved(id: string) {
    try {
      await api.request(`/api/searches/${encodeURIComponent(id)}/run`, {
        method: 'POST',
      });
      setMessage('Search queued');
    } finally {
      // A failed queue request may itself have created a FAILED run.
      await api.invalidate(
        (key) => isJobs(key) || key === keys.runs(id) || key === keys.searches
      );
    }
  }

  async function refresh(nextPage = page, force = true) {
    if (!force && nextPage === page) return;
    const existing =
      nextPage === page - 1
        ? previousPage
        : nextPage === page + 1
          ? nextPageCache
          : undefined;
    if (!force && existing && !existing.stale) {
      setPage(nextPage);
      return;
    }
    setBusy(true);
    try {
      if (force) {
        // A job refresh can expose changed descriptions or ranking. Keep
        // historical panels visible but require a fresh GET before review/export.
        await api.invalidate(
          (key) =>
            isJobs(key) ||
            isRequirements(key) ||
            isTailoring(key) ||
            isAnswers(key) ||
            isSkillGaps(key) ||
            isApplications(key)
        );
      }
      const data = await api.load<JobsResponse>(keys.jobs(nextPage, source));
      setPage(data.page);
      setMessage('Jobs refreshed');
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  }

  async function switchSource(next: JobSourceFilter) {
    if (next === source) return;
    setSource(next);
    setPage(1);
    setBusy(true);
    try {
      await api.load<JobsResponse>(keys.jobs(1, next));
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  }

  async function imported(result: ImportedJob) {
    await api.invalidate(
      (key) =>
        isJobs(key) ||
        (result.updated &&
          (isRequirements(key) ||
            isTailoring(key) ||
            isAnswers(key) ||
            isSkillGaps(key) ||
            isApplications(key)))
    );
    setSource('manual');
    setPage(1);
    setShowExcluded(true);
    setBusy(true);
    try {
      await api.load<JobsResponse>(keys.jobs(1, 'manual'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <div className="page-heading">
        <h1>ApplyPilot — Discovery</h1>
        <p>Discover, compare and prepare for your next opportunity.</p>
      </div>
      <section className="panel search-panel" aria-label="Job search">
        <h2>Search jobs</h2>
        <SearchForm
          keywords={keywords}
          onKeywordsChange={setKeywords}
          hours={hours}
          onHoursChange={setHours}
          intervalMinutes={intervalMinutes}
          onIntervalMinutesChange={setIntervalMinutes}
          onSearch={search}
          onRefresh={() => void refresh()}
          onAddJob={() => {
            setImportMessage('');
            setImportOpen(true);
          }}
          importDisabled={importOpen || importBusy || busy || !token}
          message={message}
          disabled={busy || !token}
        />
        <JobImportForm token={token} onImported={imported} />
      </section>
      <div className="discovery-layout">
        <aside className="discovery-sidebar">
          <CandidateProfileEditor token={token} />
          <SavedSearches
            token={token}
            savedSearches={searches?.value.searches ?? []}
            stale={!!searches?.stale}
            loaded={!!searches}
            onLoadSearches={loadSearches}
            onToggleSearch={toggleSearch}
            onDeleteSearch={deleteSearch}
            onRunSaved={runSaved}
            onError={setMessage}
          />
        </aside>
        <section className="discovery-results" aria-label="Job results">
          {jobPage?.stale && (
            <p role="status">
              Job results may be outdated. Refresh jobs when the worker has
              finished.
            </p>
          )}
          <DiscoveredJobs
            token={token}
            jobs={jobPage?.value.jobs ?? []}
            page={page}
            total={jobPage?.value.total ?? 0}
            pendingCount={jobPage?.value.pendingCount ?? 0}
            profileConfigured={jobPage?.value.profileConfigured ?? false}
            showExcluded={showExcluded}
            source={source}
            onSourceChange={(next) => void switchSource(next)}
            onShowExcludedChange={setShowExcluded}
            onPreviousPage={() => void refresh(page - 1, false)}
            onNextPage={() => void refresh(page + 1, false)}
            busy={busy}
            loaded={!!jobPage}
          />
        </section>
      </div>
    </main>
  );
}
