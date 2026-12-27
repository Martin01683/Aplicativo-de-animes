import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MediaPoster } from './MediaPoster';

const image = () => screen.getByRole('img', { name: 'Fool Night' });

describe('MediaPoster', () => {
  it('shows the next image when the first one does not load', () => {
    render(<MediaPoster src="https://a.test/1.jpg" fallbackSrc="https://b.test/2.jpg" alt="Fool Night" />);
    fireEvent.error(image());
    expect(image()).toHaveAttribute('src', 'https://b.test/2.jpg');
  });

  it('keeps the image on the screen while a better one of the same thing loads', () => {
    const { rerender } = render(<MediaPoster src="https://a.test/1.jpg" alt="Fool Night" />);
    expect(image()).toHaveClass('opacity-0');
    fireEvent.load(image());
    rerender(<MediaPoster src="https://b.test/2.jpg" alt="Fool Night" />);
    expect(image()).toHaveAttribute('src', 'https://b.test/2.jpg');
    expect(image()).toHaveClass('opacity-100');
  });

  it('hides the image of something else until its own loads', () => {
    const { rerender } = render(<MediaPoster src="https://a.test/1.jpg" alt="Akira" />);
    fireEvent.load(screen.getByRole('img', { name: 'Akira' }));
    rerender(<MediaPoster src="https://b.test/2.jpg" alt="Fool Night" />);
    expect(image()).toHaveClass('opacity-0');
  });
});
