'use client';
import { useParams } from 'next/navigation';
import ApplicationWorkspace from '../../components/applications/ApplicationWorkspace';
export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <ApplicationWorkspace id={id} />;
}
