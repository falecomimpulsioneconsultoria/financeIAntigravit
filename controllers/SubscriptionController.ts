import { useState, useCallback } from 'react';
import { User, Invoice } from '../types';
import { SubscriptionBusinessService } from '../services/SubscriptionBusinessService';
import { SubscriptionRepository } from '../repositories/SubscriptionRepository';

export const useSubscriptionManager = (initialUser?: User) => {
    const [user, setUser] = useState<User | undefined>(initialUser);
    const [invoices, setInvoices] = useState<Invoice[]>([]);
    const [isLoading, setIsLoading] = useState(false);

    const refreshInvoices = useCallback(async (userId: string) => {
        setIsLoading(true);
        try {
            const data = await SubscriptionRepository.getInvoicesByUserId(userId);
            setInvoices(data);
        } catch (error) {
            console.error('Error fetching invoices:', error);
        } finally {
            setIsLoading(false);
        }
    }, []);

    const checkStatus = useCallback((targetUser: User) => {
        return SubscriptionBusinessService.determineUserStatus(targetUser);
    }, []);

    const validateDoc = (doc: string, type: 'PERSONAL' | 'BUSINESS') => {
        return SubscriptionBusinessService.validateDocument(doc, type);
    };

    const calculateNewExpiration = (current: string, interval: any) => {
        return SubscriptionBusinessService.calculateNextDue(current, interval);
    };

    return {
        user,
        invoices,
        isLoading,
        refreshInvoices,
        checkStatus,
        validateDoc,
        calculateNewExpiration,
        setUser
    };
};
