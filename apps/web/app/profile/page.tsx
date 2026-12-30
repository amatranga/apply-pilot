'use client';
import CandidateProfileEditor from '../components/discover/CandidateProfileEditor';
import useApiToken from '../hooks/useApiToken';

export default function ProfilePage() {
  const [token] = useApiToken();
  return (
    <main className="profile-page">
      <div className="page-heading">
        <h1>ApplyPilot — Profile</h1>
        <p>Manage your candidate information and job preferences.</p>
      </div>
      <CandidateProfileEditor token={token} />
    </main>
  );
}
