import { useState } from 'react';
import { getInitials } from '../../utils/validation';

interface Props {
  name: string;
  photoURL?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-14 w-14 text-base',
};

export function Avatar({ name, photoURL, size = 'sm' }: Props) {
  const [failed, setFailed] = useState(false);
  const cls = SIZE_CLASSES[size];

  if (photoURL && !failed) {
    return (
      <img
        src={photoURL}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${cls} shrink-0 rounded-full object-cover border border-[var(--border)]`}
      />
    );
  }
  return (
    <span
      aria-label={name}
      className={`${cls} inline-flex shrink-0 items-center justify-center rounded-full bg-[var(--brand-soft)] font-semibold text-[var(--brand)]`}
    >
      {getInitials(name)}
    </span>
  );
}
