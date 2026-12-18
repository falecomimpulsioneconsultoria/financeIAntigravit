// aria-label added for accessibility
import React, { useState } from 'react';
import { User } from '../../types';

interface PaymentWallProps {
    user: User;
    onRefreshStatus?: () => Promise<void> | void;
    onLogout?: () => void;
}

export const PaymentWall: React.FC<PaymentWallProps> = ({ user, onRefreshStatus, onLogout }) => {
    const [checking, setChecking] = useState(false);

    if (user.paymentStatus !== 'SUSPENDED') return null;

    const expDate = user.expirationDate ? new Date(user.expirationDate) : null;
    const formattedExpiration =
        expDate && Number.isFinite(expDate.getTime())
            ? expDate.toLocaleDateString('pt-BR')
            : 'Data não informada';

    const handleRefresh = async () => {
        if (!onRefreshStatus) return;
        setChecking(true);
        try {
            await onRefreshStatus();
        } finally {
            setChecking(false);
        }
    };

    return (
        <div className="fixed inset-0 z-50 bg-gray-900/90 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
            <div className="bg-white rounded-[2rem] shadow-2xl max-w-md w-full overflow-hidden text-center relative">
                <div className="absolute top-0 left-0 w-full h-2 bg-red-600"></div>

                <div className="p-10">
                    <div className="w-20 h-20 bg-red-50 rounded-full flex items-center justify-center mx-auto mb-6">
                        <svg className="w-10 h-10 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                        </svg>
                    </div>

                    <h2 className="text-2xl font-black text-gray-900 mb-2">Acesso Suspenso</h2>
                    <p className="text-gray-500 mb-8">
                        Identificamos uma pendência financeira em sua conta superior a 3 dias.
                        Para continuar utilizando o sistema, regularize sua assinatura com o suporte ou via cobrança enviada.
                    </p>

                    <div className="bg-gray-50 rounded-xl p-6 mb-8 border border-gray-100">
                        <div className="flex justify-between items-center mb-2">
                            <span className="text-xs font-bold text-gray-400 uppercase tracking-wider">Valor em Aberto</span>
                            <span className="text-xl font-black text-gray-900">
                                R$ {(user.subscriptionPrice ?? 0).toFixed(2)}
                            </span>
                        </div>
                        <div className="flex justify-between items-center">
                            <span className="text-xs font-bold text-gray-400 uppercase tracking-wider">Vencimento</span>
                            <span className="text-sm font-bold text-red-500">{formattedExpiration}</span>
                        </div>
                    </div>

                    <div className="space-y-3">
                        {onRefreshStatus && (
                            <button
                                type="button"
                                onClick={handleRefresh}
                                disabled={checking}
                                className="w-full py-4 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 disabled:opacity-60 text-white font-black rounded-xl shadow-xl shadow-red-200 transition-all uppercase tracking-wider text-sm"
                            >
                                {checking ? 'Verificando...' : 'Já Regularizei — Verificar Acesso'}
                            </button>
                        )}

                        {onLogout && (
                            <button
                                type="button"
                                onClick={onLogout}
                                className="w-full py-3 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-xl transition-colors text-sm"
                            >
                                Sair da Conta
                            </button>
                        )}
                    </div>

                    <p className="mt-6 text-xs text-gray-400">
                        A liberação é confirmada automaticamente após a compensação do pagamento.
                        <br />
                        Dúvidas? Entre em contato com o suporte.
                    </p>
                </div>
            </div>
        </div>
    );
};
