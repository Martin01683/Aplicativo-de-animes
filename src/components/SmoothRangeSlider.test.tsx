import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  SmoothRangeSlider,
  computeRangeValueFromClientX,
} from './SmoothRangeSlider';

function ControlledSliderHarness({ initialValue = 50 }: { initialValue?: number }) {
  const [value, setValue] = useState(initialValue);
  return (
    <div>
      <span data-testid="slider-readout">{value}%</span>
      <SmoothRangeSlider
        min={0}
        max={100}
        step={1}
        value={value}
        aria-label="Porcentagem mínima"
        onValueChange={setValue}
      />
    </div>
  );
}

describe('SmoothRangeSlider', () => {
  it('maps clientX coordinates accurately across 0..100 including thumb edges', () => {
    // 216px track with 8px thumb radius on each end => 200px usable span (8..208)
    expect(computeRangeValueFromClientX(0, 0, 216, 0, 100)).toBe(0);
    expect(computeRangeValueFromClientX(8, 0, 216, 0, 100)).toBe(0);
    expect(computeRangeValueFromClientX(108, 0, 216, 0, 100)).toBe(50);
    expect(computeRangeValueFromClientX(188, 0, 216, 0, 100)).toBe(90);
    expect(computeRangeValueFromClientX(208, 0, 216, 0, 100)).toBe(100);
    expect(computeRangeValueFromClientX(250, 0, 216, 0, 100)).toBe(100);
  });

  it('commits final value cleanly across rapid consecutive drags without snapping back on release', () => {
    render(<ControlledSliderHarness initialValue={50} />);
    const slider = screen.getByLabelText('Porcentagem mínima') as HTMLInputElement;

    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 216,
      bottom: 8,
      width: 216,
      height: 8,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // Rapid drag #1: 50% -> 90% and release
    fireEvent.pointerDown(slider, { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 108 });
    fireEvent.pointerMove(slider, { pointerId: 1, pointerType: 'mouse', clientX: 188 });
    fireEvent.pointerUp(slider, { pointerId: 1, pointerType: 'mouse', clientX: 188 });
    expect(screen.getByTestId('slider-readout')).toHaveTextContent('90%');
    expect(slider.value).toBe('90');

    // Rapid drag #2 immediately after: 90% -> 20% and release
    fireEvent.pointerDown(slider, { pointerId: 2, pointerType: 'mouse', button: 0, clientX: 188 });
    fireEvent.pointerMove(slider, { pointerId: 2, pointerType: 'mouse', clientX: 48 });
    fireEvent.pointerUp(slider, { pointerId: 2, pointerType: 'mouse', clientX: 48 });
    expect(screen.getByTestId('slider-readout')).toHaveTextContent('20%');
    expect(slider.value).toBe('20');

    // Rapid drag #3: quick flick straight from pointerDown to pointerUp at 95% (no intermediate move)
    fireEvent.pointerDown(slider, { pointerId: 3, pointerType: 'mouse', button: 0, clientX: 48 });
    fireEvent.pointerUp(slider, { pointerId: 3, pointerType: 'mouse', clientX: 198 });
    expect(screen.getByTestId('slider-readout')).toHaveTextContent('95%');
    expect(slider.value).toBe('95');

    // Pointer cancel after dragging must never snap back to an older value
    fireEvent.pointerDown(slider, { pointerId: 4, pointerType: 'mouse', button: 0, clientX: 198 });
    fireEvent.pointerMove(slider, { pointerId: 4, pointerType: 'mouse', clientX: 148 });
    fireEvent.pointerCancel(slider, { pointerId: 4, pointerType: 'mouse' });
    expect(screen.getByTestId('slider-readout')).toHaveTextContent('70%');
  });

  it('prevents native dragstart and still handles standard change events', () => {
    render(<ControlledSliderHarness initialValue={18} />);
    const slider = screen.getByLabelText('Porcentagem mínima') as HTMLInputElement;

    const dragEvent = new Event('dragstart', { bubbles: true, cancelable: true });
    slider.dispatchEvent(dragEvent);
    expect(dragEvent.defaultPrevented).toBe(true);

    fireEvent.change(slider, { target: { value: '80' } });
    expect(screen.getByTestId('slider-readout')).toHaveTextContent('80%');
  });
});
