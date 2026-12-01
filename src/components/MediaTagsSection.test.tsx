import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { AnimeMediaTag } from '../lib/types';
import { MediaTagsSection } from './MediaTagsSection';

function buildTags(): AnimeMediaTag[] {
  const regular: AnimeMediaTag[] = Array.from({ length: 11 }, (_, idx) => ({
    name: `Tag ${idx + 1}`,
    label: `Tema ${idx + 1}`,
    rank: idx === 0 ? 120.4 : 90 - idx * 4,
    description: `Descrição do tema ${idx + 1}.`,
    isSpoiler: false,
  }));
  const spoilers: AnimeMediaTag[] = [
    {
      name: 'Plot Twist',
      label: 'Reviravolta',
      rank: 77,
      description: 'Revelação importante do enredo.',
      isSpoiler: true,
    },
  ];
  return [...regular, ...spoilers];
}

describe('MediaTagsSection', () => {
  it('renders a single detail box, clamps rank, and clears stale detail when collapsing tags or hiding spoilers', async () => {
    const user = userEvent.setup();
    render(<MediaTagsSection tags={buildTags()} resetKey="anime-1" />);

    // Rank > 100 clamps to 100% in both tile and detail box
    await user.click(screen.getByRole('button', { name: /Tema 1/ }));
    const detailBoxes = screen.getAllByTestId('media-tag-detail-box');
    expect(detailBoxes).toHaveLength(1);
    expect(detailBoxes[0]).toHaveTextContent('100% de relevância');

    // Expand more tags (aria-expanded toggles cleanly), select 11th tag, then collapse
    const moreBtn = screen.getByTestId('toggle-more-tags');
    expect(moreBtn).toHaveAttribute('aria-expanded', 'false');
    await user.click(moreBtn);
    expect(moreBtn).toHaveAttribute('aria-expanded', 'true');

    await user.click(screen.getByRole('button', { name: /Tema 11/ }));
    expect(screen.getByTestId('media-tag-detail-box')).toHaveTextContent('Descrição do tema 11.');

    await user.click(moreBtn);
    expect(moreBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('media-tag-detail-box')).not.toBeInTheDocument();

    // Open spoiler tags, select spoiler tag, then hide spoilers -> detail box clears
    const spoilerToggle = screen.getByTestId('toggle-spoiler-tags');
    await user.click(spoilerToggle);
    await user.click(screen.getByRole('button', { name: /Reviravolta/ }));
    expect(screen.getAllByTestId('media-tag-detail-box')).toHaveLength(1);
    expect(screen.getByTestId('media-tag-detail-box')).toHaveTextContent('Revelação importante');

    await user.click(spoilerToggle);
    expect(screen.queryByTestId('media-tag-detail-box')).not.toBeInTheDocument();
  });
});
