'use client';
import { useState } from 'react';
import type { JobMetadata } from '@applypilot/discovery';
import ApiTokenInput from '../components/ApiTokenInput';
import CandidateProfileEditor from '../components/discover/CandidateProfileEditor';
import SearchForm from '../components/discover/SearchForm';
import SavedSearches from '../components/discover/SavedSearches';
import DiscoveredJobs from '../components/discover/DiscoveredJobs';
import useApiToken from '../hooks/useApiToken';

type SavedSearch = {
  id: string;
  name: string;
  enabled: boolean;
  intervalMinutes: number;
  nextRunAt: string | null;
  query: {
    keywords: string;
    postedWithinHours: number;
  };
};

type Run = {
  id: string;
  status: string;
  jobsFound: number;
  jobsNew: number;
  error: string | null;
  createdAt: string;
};

type FilterEvaluation = {
  eligible: boolean;
  reasons: Array<{ code: string; message: string }>;
  unknowns: Array<{ code: string; message: string }>;
};

type MatchResult = {
  score: number;
  factors: Array<{
    code: string;
    points: number;
    maximum: number;
    explanation: string;
  }>;
  matchedSkills: string[];
  missingSkills: string[];
  warnings: string[];
};

type Job = {
  id: string;
  title: string;
  company: string;
  location: string | null;
  postedAt: string | null;
  canonicalApplyUrl: string | null;
  employmentType: string;
  salaryMinUsd: number | null;
  salaryMaxUsd: number | null;
  metadata?: JobMetadata | null;
  evaluation: FilterEvaluation | null;
  match: MatchResult | null;
  evidenceCoverage: number | null;
};

export default function Home() {
  const [keywords, setKeywords] = useState('Software Engineer');
  const [hours, setHours] = useState(24);
  const [token, setToken] = useApiToken();
  const [savedSearches, setSavedSearches] = useState<SavedSearch[]>([]);
  const [runs, setRuns] = useState<Record<string, Run[]>>({});
  const [intervalMinutes, setIntervalMinutes] = useState(1440);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [showExcluded, setShowExcluded] = useState(false);
  const [profileConfigured, setProfileConfigured] = useState(false);
  const [message, setMessage] = useState('');
  const headers = () => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  });

  async function search() {
    setMessage('Creating search...');
    try {
      const created = await fetch('/api/searches', {
        method: 'POST',
        headers: headers(),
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

      if (!created.ok) throw new Error(await created.text());

      const { id } = await created.json();
      const run = await fetch(`/api/searches/${id}/run`, {
        method: 'POST',
        headers: headers(),
      });

      if (!run.ok) throw new Error(await run.text());

      setMessage('Queued. Wait for the worker, then click Refresh jobs.');

      await loadSearches();
    } catch (error) {
      setMessage(String(error));
    }
  }

  async function loadSearches() {
    const res = await fetch('/api/searches', { headers: headers() });

    if (!res.ok) throw new Error(await res.text());

    setSavedSearches((await res.json()).searches);
  }

  async function toggleSearch(s: SavedSearch) {
    const res = await fetch(`/api/searches/${s.id}`, {
      method: 'PATCH',
      headers: headers(),
      body: JSON.stringify({ enabled: !s.enabled }),
    });

    if (!res.ok) throw new Error(await res.text());

    await loadSearches();
  }

  async function deleteSearch(id: string) {
    const res = await fetch(`/api/searches/${id}`, {
      method: 'DELETE',
      headers: headers(),
    });

    if (!res.ok) throw new Error(await res.text());

    setSavedSearches((old) => old.filter((search) => search.id !== id));
    setRuns((old) => {
      const updated = { ...old };
      delete updated[id];
      return updated;
    });
    setMessage('Saved search deleted');
  }

  async function runSaved(id: string) {
    const res = await fetch(`/api/searches/${id}/run`, {
      method: 'POST',
      headers: headers(),
    });

    if (!res.ok) throw new Error(await res.text());

    setMessage('Search queued');

    await loadRuns(id);
  }

  async function loadRuns(id: string) {
    // If history is already expanded, collapse it.
    if (runs[id] !== undefined) {
      setRuns((old) => {
        const updated = { ...old };
        delete updated[id];
        return updated;
      });
      return;
    }

    // Otherwise, fetch and expand history.
    const res = await fetch(`/api/searches/${id}/runs`, {
      headers: headers(),
    });

    if (!res.ok) throw new Error(await res.text());

    const data = await res.json();

    setRuns((old) => ({
      ...old,
      [id]: data.runs,
    }));
  }

  async function refresh(nextPage = 1) {
    try {
      const response = await fetch(`/api/jobs?page=${nextPage}`, {
        headers: headers(),
      });

      if (!response.ok) throw new Error(await response.text());

      const data: {
        jobs: Job[];
        profileConfigured: boolean;
        page: number;
        total: number;
        pendingCount: number;
      } = await response.json();
      setJobs(data.jobs);
      setPage(data.page);
      setTotal(data.total);
      setPendingCount(data.pendingCount);
      setProfileConfigured(data.profileConfigured);
      setMessage('Jobs refreshed');
    } catch (error) {
      setMessage(String(error));
    }
  }

  return (
    <main>
      <h1>ApplyPilot — Discovery</h1>
      <p>
        Local single-user prototype. Enter the API token from your environment.
      </p>

      <ApiTokenInput token={token} onChange={setToken} />

      <br />
      <br />

      <SearchForm
        keywords={keywords}
        onKeywordsChange={setKeywords}
        hours={hours}
        onHoursChange={setHours}
        intervalMinutes={intervalMinutes}
        onIntervalMinutesChange={setIntervalMinutes}
        onSearch={search}
        onRefresh={() => refresh()}
        message={message}
      />

      <CandidateProfileEditor token={token} />

      <SavedSearches
        savedSearches={savedSearches}
        runs={runs}
        onLoadSearches={loadSearches}
        onToggleSearch={toggleSearch}
        onDeleteSearch={deleteSearch}
        onRunSaved={runSaved}
        onLoadRuns={loadRuns}
        onError={setMessage}
      />

      <DiscoveredJobs
        token={token}
        jobs={jobs}
        page={page}
        total={total}
        pendingCount={pendingCount}
        profileConfigured={profileConfigured}
        showExcluded={showExcluded}
        onShowExcludedChange={setShowExcluded}
        onPreviousPage={() => refresh(page - 1)}
        onNextPage={() => refresh(page + 1)}
      />
    </main>
  );
}
