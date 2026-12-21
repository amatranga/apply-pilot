'use client';

import type { ComponentPropsWithoutRef } from 'react';
import { useUiState } from '../contexts/AppProviders';

type Props = Omit<ComponentPropsWithoutRef<'details'>, 'open' | 'onToggle'> & {
  stateKey: string;
  initiallyOpen?: boolean;
};

export default function PersistentDetails({
  stateKey,
  initiallyOpen = false,
  ...props
}: Props) {
  const [open, setOpen] = useUiState(`details:${stateKey}`, initiallyOpen);
  return (
    <details
      {...props}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    />
  );
}
