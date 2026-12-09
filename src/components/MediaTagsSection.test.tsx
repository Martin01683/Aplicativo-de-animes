import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { AnimeMediaTag } from '../lib/types';
import { MediaTagsSection } from './MediaTagsSection';

function buildTags(withCategories = false): AnimeMediaTag[] {
  const categories = ['Fantasia', 'Cenário', 'Elenco Principal'];
  const regular: AnimeMediaTag[] = Array.from({ length: 11 }, (_, idx) => ({
    name: `Tag ${idx + 1}`,
    label: `Tema ${idx + 1}`,
    category: withCategories ? categories[idx % categories.length] : undefined,
    rank: idx === 0 ? 120.4 : 90 - idx * 4,
    description: `Descrição do tema ${idx + 1}.`,
    isSpoiler: false,
  }));
  const spoilers: AnimeMediaTag[] = [
    {
      name: 'Plot Twist',
      label: 'Reviravolta',
      category: withCategories ? 'Drama' : undefined,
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

  it('keeps spoiler tags hidden until "Mostrar spoilers" is tapped, like the AniList site', async () => {
    const user = userEvent.setup();
    render(<MediaTagsSection tags={buildTags()} resetKey="anime-spoilers" />);

    const spoilerToggle = screen.getByTestId('toggle-spoiler-tags');
    expect(spoilerToggle).toHaveAttribute('aria-expanded', 'false');
    expect(spoilerToggle).toHaveTextContent('Mostrar spoilers (1)');
    expect(screen.queryByRole('button', { name: /Reviravolta/ })).not.toBeInTheDocument();

    // "Ver mais" mostra o resto das tags normais, mas nunca as de spoiler
    await user.click(screen.getByTestId('toggle-more-tags'));
    expect(screen.queryByRole('button', { name: /Reviravolta/ })).not.toBeInTheDocument();

    await user.click(spoilerToggle);
    expect(spoilerToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /Reviravolta/ })).toBeInTheDocument();

    await user.click(spoilerToggle);
    expect(screen.queryByRole('button', { name: /Reviravolta/ })).not.toBeInTheDocument();
  });

  it('uses a category dropdown on both mobile and desktop and clears stale detail when switched', async () => {
    const user = userEvent.setup();
    const { container } = render(<MediaTagsSection tags={buildTags(true)} resetKey="anime-2" />);

    // Relevance guide is always visible when ranked tags are present
    expect(screen.getByTestId('tag-rank-info-box')).toBeInTheDocument();
    expect(screen.queryByTestId('tag-rank-info-toggle')).not.toBeInTheDocument();

    // Unified dropdown is visible on desktop too (never hidden with sm:hidden, no desktop pill row)
    // and integrates into the desktop header row while Mostrar spoilers stays right beside the tags
    const categorySelect = screen.getByRole('combobox', {
      name: /Filtrar tags por categoria/i,
    });
    expect(categorySelect.closest('.sm\\:hidden')).toBeNull();
    expect(container.querySelectorAll('[data-tag-category-filter]')).toHaveLength(0);
    expect(categorySelect).toHaveValue('');

    const categoryControl = screen.getByTestId('media-tags-category-control');
    expect(categoryControl.className).toContain('md:col-start-2');
    expect(categoryControl.className).toContain('md:row-start-1');
    expect(categoryControl).toContainElement(categorySelect);

    const spoilerToggle = screen.getByTestId('toggle-spoiler-tags');
    expect(categoryControl).not.toContainElement(spoilerToggle);
    expect(spoilerToggle.className).toContain('w-full');

    // Category filter slices regular tags cleanly and clears stale active detail when switched
    await user.click(screen.getByRole('button', { name: /Tema 1/ }));
    expect(screen.getByTestId('media-tag-detail-box')).toHaveTextContent('Fantasia');

    await user.selectOptions(categorySelect, 'Cenário');
    expect(categorySelect).toHaveValue('Cenário');
    expect(screen.queryByTestId('media-tag-detail-box')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tema 2/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Tema 1\b/ })).not.toBeInTheDocument();

    await user.selectOptions(categorySelect, 'Elenco Principal');
    expect(categorySelect).toHaveValue('Elenco Principal');
    expect(screen.getByRole('button', { name: /Tema 3/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Tema 2\b/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Limpar filtro de categoria/i }));
    expect(categorySelect).toHaveValue('');
    expect(screen.getByRole('button', { name: /Tema 1\b/ })).toBeInTheDocument();
  });

  it('fills the last visible row completely before collapsing remaining tags behind Ver mais', () => {
    const tags: AnimeMediaTag[] = [
      { name: 'Magic', label: 'Magia', rank: 92, isSpoiler: false },
      { name: 'School', label: 'Escola', rank: 85, isSpoiler: false },
      { name: 'Age Regression', label: 'Regressão de Idade', rank: 85, isSpoiler: false },
      { name: 'Class Struggle', label: 'Luta de Classes', rank: 80, isSpoiler: false },
      { name: 'Primarily Child Cast', label: 'Elenco Principalmente Jovem', rank: 79, isSpoiler: false },
      { name: 'Male Protagonist', label: 'Protagonista Masculino', rank: 78, isSpoiler: false },
      { name: 'Swordplay', label: 'Espadachins', rank: 66, isSpoiler: false },
      { name: 'Ensemble Cast', label: 'Elenco Coral', rank: 62, isSpoiler: false },
      { name: 'Orphan', label: 'Órfão', rank: 60, isSpoiler: false },
      { name: 'Kuudere', label: 'Kuudere', rank: 60, isSpoiler: false },
      { name: 'CGI', label: 'Computação Gráfica (CGI)', rank: 46, isSpoiler: false },
      { name: 'LGBTQ', label: 'Temas LGBTQ+', rank: 42, isSpoiler: false },
    ];

    render(<MediaTagsSection tags={tags} resetKey="anime-row-fill" />);

    expect(screen.getByRole('button', { name: /Órfão/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Kuudere/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Computação Gráfica/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('toggle-more-tags')).toHaveTextContent('Ver mais 2 tags');
  });

  it('balances multi-tag and compact solo middle rows edge-to-edge while keeping sparse final solo rows natural', () => {
    const tags: AnimeMediaTag[] = [
      { name: 'Magic', label: 'Magia', rank: 92, isSpoiler: false },
      { name: 'School', label: 'Escola', rank: 85, isSpoiler: false },
      {
        name: 'Primarily Adult Cast',
        label: 'Elenco Principalmente Adulto',
        rank: 76,
        isSpoiler: false,
      },
      {
        name: 'Unrequited Love',
        label: 'Amor Não Correspondido',
        rank: 61,
        isSpoiler: false,
      },
      {
        name: 'Meta',
        label: 'Metalinguagem',
        rank: 40,
        isSpoiler: false,
      },
    ];

    render(<MediaTagsSection tags={tags} resetKey="anime-balanced-rows" />);

    // Row 1 packs Magia + Escola side-by-side -> balanced fill on both mobile and desktop (no sm:flex-none override)
    const magicBtn = screen.getByRole('button', { name: /Magia/ });
    const schoolBtn = screen.getByRole('button', { name: /Escola/ });
    for (const btn of [magicBtn, schoolBtn]) {
      expect(btn.className).toContain('flex-auto');
      expect(btn.className).toContain('justify-center');
      expect(btn.className).not.toContain('sm:flex-none');
    }

    // Compact solo middle rows fill cleanly edge-to-edge so there is no mid-list hole
    const adultCastBtn = screen.getByRole('button', { name: /Elenco Principalmente Adulto/ });
    const unrequitedBtn = screen.getByRole('button', { name: /Amor Não Correspondido/ });
    for (const btn of [adultCastBtn, unrequitedBtn]) {
      expect(btn.className).toContain('flex-auto');
      expect(btn.className).toContain('justify-center');
    }

    // Sparse final solo row stays naturally left-aligned
    const metaBtn = screen.getByRole('button', { name: /Metalinguagem/ });
    expect(metaBtn.className).toContain('inline-flex');
    expect(metaBtn.className).toContain('flex-initial');
    expect(metaBtn.className).not.toContain('flex-auto');
  });

  it('renders a loading skeleton when loading is true and tags have not arrived yet, and nothing once finished empty', () => {
    const { container, rerender } = render(
      <MediaTagsSection tags={[]} loading={true} resetKey="anime-loading" />
    );

    expect(container.querySelector('[data-media-tags-loading="true"]')).not.toBeNull();
    expect(screen.getByText(/Carregando tags/i)).toBeInTheDocument();

    rerender(<MediaTagsSection tags={[]} loading={false} resetKey="anime-loading" />);
    expect(container.querySelector('[data-media-tags-loading="true"]')).toBeNull();
    expect(container.firstChild).toBeNull();
  });
});
