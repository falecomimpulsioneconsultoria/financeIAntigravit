export interface ColorTokenStyle {
  hex: string;
  dotClass: string;
  badgeClass: string;
}

const COLOR_TOKEN_MAP: Record<string, ColorTokenStyle> = {
  gray: {
    hex: '#64748B',
    dotClass: 'bg-gray-500',
    badgeClass: 'bg-gray-100 text-gray-600',
  },
  slate: {
    hex: '#475569',
    dotClass: 'bg-slate-500',
    badgeClass: 'bg-slate-100 text-slate-600',
  },
  red: {
    hex: '#EF4444',
    dotClass: 'bg-red-500',
    badgeClass: 'bg-red-100 text-red-600',
  },
  rose: {
    hex: '#F43F5E',
    dotClass: 'bg-rose-500',
    badgeClass: 'bg-rose-100 text-rose-600',
  },
  orange: {
    hex: '#F97316',
    dotClass: 'bg-orange-500',
    badgeClass: 'bg-orange-100 text-orange-600',
  },
  amber: {
    hex: '#F59E0B',
    dotClass: 'bg-amber-500',
    badgeClass: 'bg-amber-100 text-amber-600',
  },
  yellow: {
    hex: '#EAB308',
    dotClass: 'bg-yellow-500',
    badgeClass: 'bg-yellow-100 text-yellow-600',
  },
  green: {
    hex: '#22C55E',
    dotClass: 'bg-green-500',
    badgeClass: 'bg-green-100 text-green-600',
  },
  emerald: {
    hex: '#10B981',
    dotClass: 'bg-emerald-500',
    badgeClass: 'bg-emerald-100 text-emerald-600',
  },
  teal: {
    hex: '#14B8A6',
    dotClass: 'bg-teal-500',
    badgeClass: 'bg-teal-100 text-teal-600',
  },
  cyan: {
    hex: '#06B6D4',
    dotClass: 'bg-cyan-500',
    badgeClass: 'bg-cyan-100 text-cyan-600',
  },
  sky: {
    hex: '#0EA5E9',
    dotClass: 'bg-sky-500',
    badgeClass: 'bg-sky-100 text-sky-600',
  },
  blue: {
    hex: '#3B82F6',
    dotClass: 'bg-blue-500',
    badgeClass: 'bg-blue-100 text-blue-600',
  },
  indigo: {
    hex: '#6366F1',
    dotClass: 'bg-indigo-500',
    badgeClass: 'bg-indigo-100 text-indigo-600',
  },
  violet: {
    hex: '#8B5CF6',
    dotClass: 'bg-violet-500',
    badgeClass: 'bg-violet-100 text-violet-600',
  },
  purple: {
    hex: '#A855F7',
    dotClass: 'bg-purple-500',
    badgeClass: 'bg-purple-100 text-purple-600',
  },
  pink: {
    hex: '#EC4899',
    dotClass: 'bg-pink-500',
    badgeClass: 'bg-pink-100 text-pink-600',
  },
  fuchsia: {
    hex: '#D946EF',
    dotClass: 'bg-fuchsia-500',
    badgeClass: 'bg-fuchsia-100 text-fuchsia-600',
  },
};

export function getSafeUrl(
  rawUrl?: string | null,
  options?: { allowBlob?: boolean },
): string | undefined {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return undefined;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    if (options?.allowBlob && parsed.protocol === 'blob:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function getCategoryColorHex(
  color?: string | null,
  fallback = '#94a3b8',
): string {
  const clean = (color || '').trim();
  if (/^#[0-9a-f]{3,8}$/i.test(clean)) {
    return clean;
  }
  const token = COLOR_TOKEN_MAP[clean.toLowerCase()];
  return token ? token.hex : fallback;
}

export function getCategoryColorClasses(color?: string | null): {
  dotClass: string;
  badgeClass: string;
} {
  const clean = (color || '').trim().toLowerCase();
  const token = COLOR_TOKEN_MAP[clean];
  if (token) {
    return { dotClass: token.dotClass, badgeClass: token.badgeClass };
  }
  return {
    dotClass: 'bg-slate-500',
    badgeClass: 'bg-slate-100 text-slate-600',
  };
}
