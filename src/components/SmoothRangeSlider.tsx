import {
  useRef,
  type ChangeEvent,
  type DragEvent,
  type InputHTMLAttributes,
  type PointerEvent as ReactPointerEvent,
} from 'react';

export function computeRangeValueFromClientX(
  clientX: number,
  rectLeft: number,
  rectWidth: number,
  min = 0,
  max = 100,
  step = 1,
  thumbRadiusPx = 8
): number {
  if (!Number.isFinite(rectWidth) || rectWidth <= 0) {
    return min;
  }
  const inset = Math.min(thumbRadiusPx, rectWidth / 4);
  const usableWidth = Math.max(1, rectWidth - inset * 2);
  const ratio = Math.min(1, Math.max(0, (clientX - (rectLeft + inset)) / usableWidth));
  const raw = min + ratio * (max - min);
  const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
  const snapped = Math.round((raw - min) / safeStep) * safeStep + min;
  return Math.min(max, Math.max(min, Math.round(snapped * 1000) / 1000));
}

export interface SmoothRangeSliderProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange' | 'min' | 'max' | 'step'> {
  min?: number;
  max?: number;
  step?: number;
  value: number;
  onValueChange: (nextValue: number) => void;
}

/**
 * Drop-in `<input type="range">` that uses Pointer Capture on mouse/touch drags so rapid
 * consecutive drag-and-release gestures never trigger browser text selection, native
 * drag-and-drop (`dragstart`), or Firefox's range-cancel snap-back bug while keeping the
 * exact native range appearance and keyboard accessibility.
 */
export function SmoothRangeSlider({
  min = 0,
  max = 100,
  step = 1,
  value,
  onValueChange,
  className = '',
  disabled,
  ...rest
}: SmoothRangeSliderProps) {
  const activePointerIdRef = useRef<number | null>(null);

  const emitFromClientX = (el: HTMLInputElement, clientX: number) => {
    const rect = el.getBoundingClientRect();
    if (!Number.isFinite(rect.width) || rect.width <= 0) return;
    const next = computeRangeValueFromClientX(clientX, rect.left, rect.width, min, max, step);
    onValueChange(next);
  };

  const releaseCapture = (el: HTMLInputElement, pointerId: number) => {
    try {
      if (typeof el.hasPointerCapture === 'function' && el.hasPointerCapture(pointerId)) {
        el.releasePointerCapture(pointerId);
      }
    } catch {
      // ignore if capture is unsupported
    }
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.focus({ preventScroll: true });
    } catch {
      // ignore focus failures
    }
    try {
      if (typeof e.currentTarget.setPointerCapture === 'function') {
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    } catch {
      // ignore if capture is unsupported
    }
    emitFromClientX(e.currentTarget, e.clientX);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLInputElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    emitFromClientX(e.currentTarget, e.clientX);
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLInputElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    activePointerIdRef.current = null;
    releaseCapture(e.currentTarget, e.pointerId);
    emitFromClientX(e.currentTarget, e.clientX);
  };

  const handlePointerCancel = (e: ReactPointerEvent<HTMLInputElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    releaseCapture(e.currentTarget, e.pointerId);
  };

  const handleLostPointerCapture = (e: ReactPointerEvent<HTMLInputElement>) => {
    if (activePointerIdRef.current === e.pointerId) {
      activePointerIdRef.current = null;
    }
  };

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (activePointerIdRef.current !== null) return;
    const parsed = Number.parseFloat(e.target.value);
    if (!Number.isFinite(parsed)) return;
    const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
    const snapped = Math.round((parsed - min) / safeStep) * safeStep + min;
    onValueChange(Math.min(max, Math.max(min, Math.round(snapped * 1000) / 1000)));
  };

  const handleDragStart = (e: DragEvent<HTMLInputElement>) => {
    e.preventDefault();
  };

  return (
    <input
      {...rest}
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      draggable={false}
      onDragStart={handleDragStart}
      onMouseDown={(e) => {
        if (activePointerIdRef.current !== null) {
          e.preventDefault();
        }
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onLostPointerCapture={handleLostPointerCapture}
      onChange={handleChange}
      className={`select-none touch-none ${className}`.trim()}
    />
  );
}
