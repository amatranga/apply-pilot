'use client';

import { useSession } from '../contexts/AppProviders';

export default function useApiToken() {
  const { token, setToken } = useSession();
  return [token, setToken] as const;
}
