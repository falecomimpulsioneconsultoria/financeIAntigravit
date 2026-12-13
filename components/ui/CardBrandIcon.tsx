import React, { useEffect, useState } from 'react';
import { CreditCardBrand } from '../../types';

export type CardBrandIconSize = 'xs' | 'sm' | 'md' | 'lg';

interface CardBrandIconProps {
  brand: CreditCardBrand;
  size?: CardBrandIconSize;
  variant?: 'badge' | 'plain';
  showLabelFallback?: boolean;
  className?: string;
}

const BRAND_ICON_PATHS: Partial<Record<CreditCardBrand, string>> = {
  VISA: '/icons/cards/visa.svg',
  MASTERCARD: '/icons/cards/mastercard.svg',
  ELO: '/icons/cards/elo.svg',
  AMEX: '/icons/cards/amex.svg',
  HIPERCARD: '/icons/cards/hipercard.svg',
};

const BRAND_LABELS: Record<CreditCardBrand, string> = {
  VISA: 'Visa',
  MASTERCARD: 'Mastercard',
  ELO: 'Elo',
  AMEX: 'American Express',
  HIPERCARD: 'Hipercard',
  OTHER: 'Outra',
};

const SIZE_MAP: Record<CardBrandIconSize, { img: string; badgePad: string; fallbackIcon: string; text: string }> = {
  xs: { img: 'h-3.5 w-6', badgePad: 'px-1 py-0.5 rounded', fallbackIcon: 'w-3.5 h-3.5', text: 'text-[10px]' },
  sm: { img: 'h-4 w-7', badgePad: 'px-1.5 py-0.5 rounded-md', fallbackIcon: 'w-4 h-4', text: 'text-[11px]' },
  md: { img: 'h-5 w-9', badgePad: 'px-2 py-1 rounded-lg', fallbackIcon: 'w-5 h-5', text: 'text-xs' },
  lg: { img: 'h-6 w-11', badgePad: 'px-2.5 py-1 rounded-lg', fallbackIcon: 'w-6 h-6', text: 'text-xs' },
};

export const CardBrandIcon: React.FC<CardBrandIconProps> = ({
  brand,
  size = 'md',
  variant = 'badge',
  showLabelFallback = true,
  className = '',
}) => {
  const iconPath = BRAND_ICON_PATHS[brand];
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [iconPath]);

  const sizeCfg = SIZE_MAP[size];
  const label = BRAND_LABELS[brand] || brand;

  const wrapperClass =
    variant === 'badge'
      ? `inline-flex items-center justify-center bg-white/95 border border-black/5 shadow-sm shrink-0 ${sizeCfg.badgePad} ${className}`
      : `inline-flex items-center justify-center shrink-0 ${className}`;

  if (iconPath && !imgFailed) {
    return (
      <span className={wrapperClass} title={label}>
        <img
          src={iconPath}
          alt={label}
          className={`${sizeCfg.img} object-contain`}
          loading="lazy"
          onError={() => setImgFailed(true)}
        />
      </span>
    );
  }

  return (
    <span className={`${wrapperClass} gap-1 text-slate-600`} title={label}>
      <svg className={sizeCfg.fallbackIcon} fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={1.8}
          d="M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 002.25-2.25V6.75A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25v10.5A2.25 2.25 0 004.5 19.5z"
        />
      </svg>
      {showLabelFallback && <span className={`font-semibold ${sizeCfg.text}`}>{label}</span>}
    </span>
  );
};
