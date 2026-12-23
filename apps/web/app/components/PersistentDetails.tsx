'use client';

import { Children, type ComponentPropsWithoutRef } from 'react';
import { useUiState } from '../contexts/AppProviders';

type Props = Omit<ComponentPropsWithoutRef<'details'>, 'open' | 'onToggle'> & {
  stateKey: string;
  initiallyOpen?: boolean;
};

/** The native summary retains keyboard and disclosure semantics. Only the
 * presentation changes; content remains mounted so unsaved inputs survive. */
export default function PersistentDetails({
  stateKey,
  initiallyOpen = false,
  children,
  className,
  ...props
}: Props) {
  const [open, setOpen] = useUiState(`details:${stateKey}`, initiallyOpen);
  const [summary, ...content] = Children.toArray(children);
  return (
    <details
      {...props}
      className={`disclosure ${className ?? ''}`.trim()}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      {summary}
      <div className="disclosure-body">{content}</div>
    </details>
  );
}
