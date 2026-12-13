import { Account } from '../types';

export interface BankCatalogItem {
  id: string;
  name: string;
  iconPath: string;
  keywords: string[];
}

export const BANK_CATALOG: BankCatalogItem[] = [
  {
    id: 'nubank',
    name: 'Nubank',
    iconPath: '/icons/banks/nubank.svg',
    keywords: ['nubank', 'nu pagamentos', 'nuconta'],
  },
  {
    id: 'itau',
    name: 'Itaú',
    iconPath: '/icons/banks/itau.svg',
    keywords: ['itau', 'itaú', 'iti', 'unibanco'],
  },
  {
    id: 'inter',
    name: 'Banco Inter',
    iconPath: '/icons/banks/inter.svg',
    keywords: ['inter', 'banco inter', 'inter investcon', 'inter-invest'],
  },
  {
    id: 'c6',
    name: 'C6 Bank',
    iconPath: '/icons/banks/c6.svg',
    keywords: ['c6', 'c6 bank', 'c6bank'],
  },
  {
    id: 'santander',
    name: 'Santander',
    iconPath: '/icons/banks/santander.svg',
    keywords: ['santander'],
  },
  {
    id: 'mercadopago',
    name: 'Mercado Pago',
    iconPath: '/icons/banks/mercadopago.svg',
    keywords: ['mercado pago', 'mercadopago', 'marcado pago'],
  },
  {
    id: 'infinitepay',
    name: 'InfinitePay',
    iconPath: '/icons/banks/infinitepay.svg',
    keywords: ['infinitepay', 'infinite pay', 'infinity pay', 'cloudwalk'],
  },
  {
    id: 'bradesco',
    name: 'Bradesco',
    iconPath: '/icons/banks/bradesco.svg',
    keywords: ['bradesco', 'next'],
  },
  {
    id: 'bb',
    name: 'Banco do Brasil',
    iconPath: '/icons/banks/bb.svg',
    keywords: ['banco do brasil', 'bb'],
  },
  {
    id: 'caixa',
    name: 'Caixa Econômica',
    iconPath: '/icons/banks/caixa.svg',
    keywords: ['caixa', 'cef', 'caixa economica'],
  },
  {
    id: 'btg',
    name: 'BTG Pactual',
    iconPath: '/icons/banks/btg.svg',
    keywords: ['btg', 'btg pactual'],
  },
  {
    id: 'xp',
    name: 'XP Investimentos',
    iconPath: '/icons/banks/xp.svg',
    keywords: ['xp', 'xp investimentos'],
  },
  {
    id: 'sicredi',
    name: 'Sicredi',
    iconPath: '/icons/banks/sicredi.svg',
    keywords: ['sicredi'],
  },
  {
    id: 'sicoob',
    name: 'Sicoob',
    iconPath: '/icons/banks/sicoob.svg',
    keywords: ['sicoob'],
  },
  {
    id: 'pagbank',
    name: 'PagBank',
    iconPath: '/icons/banks/pagbank.svg',
    keywords: ['pagbank', 'pagseguro'],
  },
  {
    id: 'picpay',
    name: 'PicPay',
    iconPath: '/icons/banks/picpay.svg',
    keywords: ['picpay', 'pic pay'],
  },
  {
    id: 'neon',
    name: 'Neon',
    iconPath: '/icons/banks/neon.svg',
    keywords: ['neon'],
  },
  {
    id: 'cora',
    name: 'Cora',
    iconPath: '/icons/banks/cora.svg',
    keywords: ['cora'],
  },
  {
    id: 'stone',
    name: 'Stone',
    iconPath: '/icons/banks/stone.svg',
    keywords: ['stone', 'conta stone'],
  },
  {
    id: 'safra',
    name: 'Banco Safra',
    iconPath: '/icons/banks/safra.svg',
    keywords: ['safra'],
  },
  {
    id: 'original',
    name: 'Banco Original',
    iconPath: '/icons/banks/original.svg',
    keywords: ['original', 'banco original'],
  },
  {
    id: 'asaas',
    name: 'Asaas',
    iconPath: '/icons/banks/asaas.svg',
    keywords: ['asaas'],
  },
  {
    id: 'banrisul',
    name: 'Banrisul',
    iconPath: '/icons/banks/banrisul.svg',
    keywords: ['banrisul'],
  },
];

const BANK_BY_ID = new Map<string, BankCatalogItem>(
  BANK_CATALOG.map((item) => [item.id, item]),
);

export const normalizeText = (str: string): string =>
  (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const SHORT_WORD_KEYWORDS = new Set(['inter', 'c6', 'bb', 'xp', 'cef', 'iti', 'next']);

export const getBankById = (bankId?: string): BankCatalogItem | undefined => {
  if (!bankId) return undefined;
  return BANK_BY_ID.get(bankId.trim().toLowerCase());
};

export const detectBankFromName = (name: string): BankCatalogItem | undefined => {
  const normalized = normalizeText(name);
  if (!normalized) return undefined;

  for (const bank of BANK_CATALOG) {
    for (const rawKeyword of bank.keywords) {
      const kw = normalizeText(rawKeyword);
      if (!kw) continue;

      if (SHORT_WORD_KEYWORDS.has(kw)) {
        const boundaryRegex = new RegExp(`(^|[^a-z0-9])${escapeRegex(kw)}([^a-z0-9]|$)`);
        if (boundaryRegex.test(normalized)) {
          return bank;
        }
      } else if (normalized.includes(kw)) {
        return bank;
      }
    }
  }

  return undefined;
};

export const resolveAccountBank = (
  account?: Pick<Account, 'name' | 'icon' | 'type'> | null,
): BankCatalogItem | undefined => {
  if (!account) return undefined;
  if (account.icon) {
    const byId = getBankById(account.icon);
    if (byId) return byId;
  }
  return detectBankFromName(account.name || '');
};
