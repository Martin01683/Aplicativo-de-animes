import React from 'react';
import { ChevronDown } from 'lucide-react';

export interface StyledSelectOption {
  value: string | number;
  label: string;
  disabled?: boolean;
}

export interface StyledSelectProps
  extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'size' | 'children'> {
  options: StyledSelectOption[];
  size?: 'xs' | 'sm' | 'md';
  /** Classes applied to the outer relative wrapper (e.g. width / flex sizing). */
  wrapperClassName?: string;
  /** Optional classes merged into the visible styled surface. */
  surfaceClassName?: string;
  /** Optional leading icon rendered inside the visible surface. */
  leadingIcon?: React.ReactNode;
}

const SIZE_CLASSES: Record<NonNullable<StyledSelectProps['size']>, string> = {
  xs: 'h-7 rounded px-2 text-[10px]',
  sm: 'h-8 rounded-lg px-2.5 text-xs',
  md: 'h-9 rounded-lg px-3 text-xs',
};

/**
 * Native `<select>` overlaid invisibly over a flex-centered visual surface so
 * text and chevron stay vertically centered on every desktop/mobile Chromium
 * engine while preserving native menus, labels (`htmlFor`), keyboard focus,
 * and accessibility semantics.
 */
export function StyledSelect({
  options,
  size = 'md',
  wrapperClassName = '',
  surfaceClassName = '',
  leadingIcon,
  value,
  defaultValue,
  className: _ignoredClassName,
  ...selectProps
}: StyledSelectProps) {
  const currentValue = value !== undefined ? value : defaultValue;
  const selectedOption = options.find((opt) => String(opt.value) === String(currentValue ?? ''));
  const selectedLabel = selectedOption?.label ?? options[0]?.label ?? '';

  return (
    <div className={`relative ${wrapperClassName}`}>
      <select
        {...selectProps}
        value={value}
        defaultValue={defaultValue}
        className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
      >
        {options.map((opt) => (
          <option
            key={String(opt.value)}
            value={opt.value}
            disabled={opt.disabled}
            className="bg-[#11151d] text-slate-100"
          >
            {opt.label}
          </option>
        ))}
      </select>
      <div
        aria-hidden="true"
        className={`pointer-events-none flex w-full items-center justify-between gap-2 border border-white/12 bg-[#0d0f12] text-white transition-colors peer-hover:border-white/25 peer-focus-visible:border-[#f97316] peer-focus-visible:ring-1 peer-focus-visible:ring-[#f97316] peer-disabled:opacity-50 ${SIZE_CLASSES[size]} ${surfaceClassName}`}
      >
        {leadingIcon}
        <span className="min-w-0 flex-1 truncate text-left">{selectedLabel}</span>
        <ChevronDown
          className={`shrink-0 text-slate-400 ${size === 'xs' ? 'h-3 w-3' : 'h-3.5 w-3.5'}`}
        />
      </div>
    </div>
  );
}
