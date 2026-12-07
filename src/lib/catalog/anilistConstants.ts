import type {
  AniListCountry,
  AniListFormat,
  AniListSeason,
  AniListSortOption,
  AniListStatus,
  DiscoverAudioFilter,
} from '../types.ts';

export const DEFAULT_ANILIST_MIN_TAG_RANK = 18;

export interface FilterChoice<T extends string = string> {
  value: T;
  label: string;
  description?: string;
}

export const ANILIST_SORT_OPTIONS: readonly FilterChoice<AniListSortOption>[] = [
  {
    value: 'TRENDING_DESC',
    label: 'Em Alta',
    description: 'Animes em alta no momento na comunidade AniList',
  },
  {
    value: 'POPULARITY_DESC',
    label: 'Mais Populares',
    description: 'Animes com mais usuários acompanhando no AniList',
  },
  {
    value: 'SCORE_DESC',
    label: 'Melhor Avaliados',
    description: 'Animes com as maiores notas médias da comunidade',
  },
  {
    value: 'START_DATE_DESC',
    label: 'Lançamentos',
    description: 'Animes lançados mais recentemente',
  },
  {
    value: 'FAVOURITES_DESC',
    label: 'Mais Favoritados',
    description: 'Animes mais favoritados pela comunidade no AniList',
  },
];

export const ANILIST_GENRES: readonly FilterChoice[] = [
  { value: 'Action', label: 'Ação' },
  { value: 'Adventure', label: 'Aventura' },
  { value: 'Comedy', label: 'Comédia' },
  { value: 'Drama', label: 'Drama' },
  { value: 'Ecchi', label: 'Ecchi' },
  { value: 'Fantasy', label: 'Fantasia' },
  { value: 'Horror', label: 'Terror' },
  { value: 'Mahou Shoujo', label: 'Garotas Mágicas' },
  { value: 'Mecha', label: 'Mecha' },
  { value: 'Music', label: 'Música' },
  { value: 'Mystery', label: 'Mistério' },
  { value: 'Psychological', label: 'Psicológico' },
  { value: 'Romance', label: 'Romance' },
  { value: 'Sci-Fi', label: 'Ficção Científica' },
  { value: 'Slice of Life', label: 'Cotidiano' },
  { value: 'Sports', label: 'Esportes' },
  { value: 'Supernatural', label: 'Sobrenatural' },
  { value: 'Thriller', label: 'Suspense' },
];

export const ANILIST_GENRE_LABEL_MAP: Record<string, string> = Object.fromEntries(
  ANILIST_GENRES.map((g) => [g.value, g.label])
);

export const ANILIST_POPULAR_TAGS: readonly FilterChoice[] = [
  {
    value: 'Isekai',
    label: 'Isekai',
    description:
      'Um personagem do mundo moderno é transportado para um mundo alternativo e precisa se adaptar.',
  },
  {
    value: 'Shounen',
    label: 'Shounen',
    description: 'Demografia voltada ao público masculino adolescente e jovem adulto.',
  },
  {
    value: 'Seinen',
    label: 'Seinen',
    description: 'Demografia voltada principalmente ao público masculino adulto.',
  },
  {
    value: 'Shoujo',
    label: 'Shoujo',
    description: 'Demografia voltada ao público feminino adolescente e jovem adulto.',
  },
  {
    value: 'Josei',
    label: 'Josei',
    description: 'Demografia voltada principalmente ao público feminino adulto.',
  },
  {
    value: 'School',
    label: 'Escola',
    description: 'Ambientado parcial ou totalmente em escolas de ensino fundamental ou médio.',
  },
  {
    value: 'Magic',
    label: 'Magia',
    description: 'Destaca elementos mágicos ou o uso de magia.',
  },
  {
    value: 'Martial Arts',
    label: 'Artes Marciais',
    description: 'Centrado em artes marciais e combate corporal tradicional.',
  },
  {
    value: 'Time Manipulation',
    label: 'Manipulação do Tempo',
    description: 'Destaca viagens no tempo ou habilidades de distorção temporal.',
  },
  {
    value: 'Reincarnation',
    label: 'Reencarnação',
    description:
      'Personagem renasce após a morte, geralmente como outra pessoa ou em outro mundo.',
  },
  {
    value: 'Cyberpunk',
    label: 'Cyberpunk',
    description:
      'Ambientado em um futuro de alta tecnologia e avanços científicos marcados por colapso social.',
  },
  {
    value: 'Post-Apocalyptic',
    label: 'Pós-Apocalíptico',
    description: 'Ambientado parcial ou totalmente em um mundo após um desastre global.',
  },
  {
    value: 'Vampire',
    label: 'Vampiros',
    description: 'Destaca personagens vampiros.',
  },
  {
    value: 'Demons',
    label: 'Demônios',
    description: 'Destaca criaturas sobrenaturais malévolas de outro mundo.',
  },
  {
    value: 'Military',
    label: 'Militar',
    description: 'Centrado na vida, treinamento e missões de forças militares.',
  },
  {
    value: 'Historical',
    label: 'Histórico',
    description: 'Ambientado parcial ou totalmente em um período real da história mundial.',
  },
  {
    value: 'Parody',
    label: 'Paródia',
    description:
      'Exagera deliberadamente clichês populares ou gêneros específicos para efeito cômico.',
  },
  {
    value: 'Survival',
    label: 'Sobrevivência',
    description: 'Centrado na luta pela sobrevivência diante de obstáculos extremos.',
  },
  {
    value: 'Revenge',
    label: 'Vingança',
    description: 'Destaca um personagem movido pelo desejo de vingança.',
  },
  {
    value: 'Swordplay',
    label: 'Espadachins',
    description: 'Destaca o uso de espadas em combate.',
  },
  {
    value: 'Detective',
    label: 'Detetive',
    description: 'Apresenta um personagem que investiga mistérios e resolve crimes.',
  },
  {
    value: 'Space',
    label: 'Espaço',
    description: 'Ambientado parcial ou totalmente no espaço sideral.',
  },
  {
    value: 'Mythology',
    label: 'Mitologia',
    description: 'Destaca elementos mitológicos de tradições culturais ou religiosas.',
  },
  {
    value: 'Gore',
    label: 'Gore / Violento',
    description: 'Destaca violência gráfica intensa e derramamento de sangue.',
  },
];

const POPULAR_TAG_LABEL_MAP: Record<string, string> = Object.fromEntries(
  ANILIST_POPULAR_TAGS.map((t) => [t.value, t.label])
);

export const ANILIST_SEASONS: readonly FilterChoice<AniListSeason>[] = [
  { value: 'WINTER', label: 'Inverno (Jan–Mar)' },
  { value: 'SPRING', label: 'Primavera (Abr–Jun)' },
  { value: 'SUMMER', label: 'Verão (Jul–Set)' },
  { value: 'FALL', label: 'Outono (Out–Dez)' },
];

export const ANILIST_FORMATS: readonly FilterChoice<AniListFormat>[] = [
  { value: 'TV', label: 'Série de TV' },
  { value: 'MOVIE', label: 'Filme' },
  { value: 'OVA', label: 'OVA' },
  { value: 'ONA', label: 'ONA' },
  { value: 'SPECIAL', label: 'Especial' },
];

export const ANILIST_STATUSES: readonly FilterChoice<AniListStatus>[] = [
  { value: 'RELEASING', label: 'Em Lançamento' },
  { value: 'FINISHED', label: 'Finalizado' },
  { value: 'NOT_YET_RELEASED', label: 'Em Breve' },
];

export const ANILIST_COUNTRIES: readonly FilterChoice<AniListCountry>[] = [
  { value: 'JP', label: 'Japão (Anime)' },
  { value: 'CN', label: 'China (Donghua)' },
  { value: 'KR', label: 'Coreia (Aeni)' },
];

export const ANILIST_AUDIO_FILTERS: readonly FilterChoice<DiscoverAudioFilter>[] = [
  { value: 'ALL', label: 'Todos os áudios' },
  { value: 'DUB', label: 'Dublado (DUB)' },
  { value: 'LEG', label: 'Legendado (LEG)' },
];

export const VALID_ANILIST_SORTS = new Set<AniListSortOption>(
  ANILIST_SORT_OPTIONS.map((o) => o.value)
);
export const VALID_ANILIST_GENRES = new Set<string>(ANILIST_GENRES.map((g) => g.value));
export const VALID_ANILIST_SEASONS = new Set<AniListSeason>(ANILIST_SEASONS.map((s) => s.value));
export const VALID_ANILIST_FORMATS = new Set<AniListFormat>(ANILIST_FORMATS.map((f) => f.value));
export const VALID_ANILIST_STATUSES = new Set<AniListStatus>(ANILIST_STATUSES.map((s) => s.value));
export const VALID_ANILIST_COUNTRIES = new Set<AniListCountry>(
  ANILIST_COUNTRIES.map((c) => c.value)
);

const SAFE_ANILIST_TAG_RE = /^[A-Za-z0-9 '&\-/().+!?,:]+$/;

/**
 * Validates any official AniList tag name safely (allows all 360+ MediaTagCollection entries
 * while blocking injection/control characters).
 */
export function sanitizeAniListTagName(raw: string): string | null {
  const clean = (raw || '').replace(/\s+/g, ' ').trim();
  if (!clean || clean.length < 2 || clean.length > 64) return null;
  if (!SAFE_ANILIST_TAG_RE.test(clean)) return null;
  return clean;
}

/**
 * Lightweight fallback formatter for client components that do not bundle the full
 * 363-tag PT-BR dictionary (live taxonomy already supplies translated labels).
 */
export function formatPopularAniListTagLabel(name: string): string {
  return Object.hasOwn(POPULAR_TAG_LABEL_MAP, name) ? POPULAR_TAG_LABEL_MAP[name] : name;
}
