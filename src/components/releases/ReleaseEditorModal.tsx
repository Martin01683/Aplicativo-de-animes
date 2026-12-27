import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface ReleaseEditorModalProps {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  dataAttr?: string;
  maxWidthClass?: string;
}

export function ReleaseEditorModal({
  title,
  subtitle,
  onClose,
  children,
  footer,
  dataAttr,
  maxWidthClass = 'max-w-3xl',
}: ReleaseEditorModalProps) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, false);
    return () => window.removeEventListener('keydown', handleKeyDown, false);
  }, [onClose]);

  const attrProps = dataAttr ? { [dataAttr]: 'true' } : {};

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-2.5 sm:p-5"
    >
      <div
        {...attrProps}
        className={`flex max-h-[90vh] w-full ${maxWidthClass} flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#11141b] shadow-xl`}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-white/10 bg-[#151921] px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h5 className="truncate text-sm font-semibold text-white">{title}</h5>
            {subtitle && <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Fechar ${title}`}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#0d0f12] text-slate-400 transition-colors hover:border-white/25 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-5">
          {children}
        </div>

        {footer && (
          <div className="shrink-0 border-t border-white/10 bg-[#151921] px-4 py-3 sm:px-5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
