import React, { useEffect, useState } from 'react';
import { Account, BankAccountType } from '../../types';
import { getBankById, resolveAccountBank } from '../../services/bankIcons';

export type BankIconSize = 'xs' | 'sm' | 'md' | 'lg';

interface BankIconProps {
  account?: Pick<Account, 'name' | 'icon' | 'type' | 'color'> | null;
  bankId?: string;
  size?: BankIconSize;
  className?: string;
}

const SIZE_CLASSES: Record<
  BankIconSize,
  { container: string; img: string; fallbackIcon: string; radius: string; pad: string }
> = {
  xs: {
    container: 'w-5 h-5',
    img: 'w-full h-full',
    fallbackIcon: 'w-3 h-3',
    radius: 'rounded-md',
    pad: 'p-0.5',
  },
  sm: {
    container: 'w-6 h-6',
    img: 'w-full h-full',
    fallbackIcon: 'w-3.5 h-3.5',
    radius: 'rounded-lg',
    pad: 'p-0.5',
  },
  md: {
    container: 'w-8 h-8',
    img: 'w-full h-full',
    fallbackIcon: 'w-4 h-4',
    radius: 'rounded-lg',
    pad: 'p-1',
  },
  lg: {
    container: 'w-10 h-10',
    img: 'w-full h-full',
    fallbackIcon: 'w-5 h-5',
    radius: 'rounded-xl',
    pad: 'p-1.5',
  },
};

const COLOR_FALLBACK: Record<string, string> = {
  blue: 'bg-blue-50 text-blue-600',
  green: 'bg-green-50 text-green-600',
  emerald: 'bg-emerald-50 text-emerald-600',
  orange: 'bg-orange-50 text-orange-600',
  red: 'bg-red-50 text-red-600',
  yellow: 'bg-yellow-50 text-yellow-600',
  gray: 'bg-gray-100 text-gray-600',
  pink: 'bg-pink-50 text-pink-600',
};

const renderTypeFallbackSvg = (type: BankAccountType | undefined, iconClass: string) => {
  switch (type) {
    case 'INVESTMENT':
      return (
        <svg className={iconClass} fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
        </svg>
      );
    case 'CASH':
      return (
        <svg className={iconClass} fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z"
          />
        </svg>
      );
    default:
      return (
        <svg className={iconClass} fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z"
          />
        </svg>
      );
  }
};

export const BankIcon: React.FC<BankIconProps> = ({
  account,
  bankId,
  size = 'md',
  className = '',
}) => {
  const bank = bankId ? getBankById(bankId) : resolveAccountBank(account);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [bank?.iconPath]);

  const sizeCfg = SIZE_CLASSES[size];

  if (bank && !imgFailed) {
    return (
      <div
        className={`${sizeCfg.container} ${sizeCfg.radius} ${sizeCfg.pad} bg-white border border-gray-200/80 shadow-sm flex items-center justify-center shrink-0 overflow-hidden ${className}`}
        title={bank.name}
      >
        <img
          src={bank.iconPath}
          alt={bank.name}
          className={`${sizeCfg.img} object-contain`}
          loading="lazy"
          onError={() => setImgFailed(true)}
        />
      </div>
    );
  }

  const colorClasses = COLOR_FALLBACK[account?.color || 'blue'] || COLOR_FALLBACK.blue;

  return (
    <div
      className={`${sizeCfg.container} ${sizeCfg.radius} ${colorClasses} flex items-center justify-center shrink-0 ${className}`}
      title={account?.name}
    >
      {renderTypeFallbackSvg(account?.type, sizeCfg.fallbackIcon)}
    </div>
  );
};
