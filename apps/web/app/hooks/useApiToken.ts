'use client';

import { useState } from 'react';

let apiTokenMemory = '';

export default function useApiToken() {
  const [token, setToken] = useState(apiTokenMemory);

  const updateToken = (nextToken: string) => {
    apiTokenMemory = nextToken;
    setToken(nextToken);
  };

  return [token, updateToken] as const;
}
