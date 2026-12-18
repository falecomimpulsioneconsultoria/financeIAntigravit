import { User, UserPermissions, AccountType, PaymentStatus } from '../types';
import { supabase } from '../lib/supabaseClient';
import { addMonthsToTimestampISO } from './dateUtils';

const CURRENT_USER_KEY = 'finances_current_user_cache';
const IMPERSONATED_ADMIN_KEY = 'finances_impersonated_admin';
const IMPERSONATED_TARGET_KEY = 'finances_impersonated_target';
const IMPERSONATED_TARGET_ID_KEY = 'finances_impersonated_target_id';

const FULL_ACCESS: UserPermissions = {
  viewDashboard: true,
  manageTransactions: true,
  manageAccounts: true,
  manageCategories: true,
  viewReports: true,
  viewSettings: true,
};

const RESTRICTED_PERMISSIONS: UserPermissions = {
  viewDashboard: true,
  manageTransactions: false,
  manageAccounts: false,
  manageCategories: false,
  viewReports: false,
  viewSettings: false,
};

// Estado verificado em memória (nunca confia em JSON de localStorage/sessionStorage)
let verifiedSessionUser: User | null = null;
let verifiedAdminActor: User | null = null;

function clearLegacyStorageKeys(): void {
  try {
    sessionStorage.removeItem(IMPERSONATED_ADMIN_KEY);
    sessionStorage.removeItem(IMPERSONATED_TARGET_KEY);
    localStorage.removeItem(CURRENT_USER_KEY);
  } catch {
    // ignore storage access errors
  }
}

function mapProfileToUser(profile: any): User {
  const hasOwner = Boolean(profile.owner_id);
  return {
    id: profile.id,
    name: profile.name || '',
    email: profile.email || '',
    role: profile.role || 'USER',
    isActive: profile.is_active !== false,
    createdAt: profile.created_at,
    expirationDate: profile.expiration_date,
    subscriptionStartDate: profile.subscription_start_date,
    paymentStatus: (profile.payment_status || 'PENDING') as PaymentStatus,
    subscriptionPrice: profile.subscription_price,
    planId: profile.plan_id,
    aiKeyPolicyOverride: profile.ai_key_policy_override ?? null,
    accountType: profile.account_type || 'PERSONAL',
    document: profile.document,
    photoUrl: profile.photo_url,
    subUsers: [],
    ownerId: profile.owner_id ?? undefined,
    activePermissions: hasOwner
      ? { ...RESTRICTED_PERMISSIONS, ...(profile.permissions || {}) }
      : FULL_ACCESS,
  };
}

export const authService = {
  getSessionUser: async (): Promise<User | null> => {
    clearLegacyStorageKeys();

    const { data: { session } } = await supabase.auth.getSession();
    if (!session || !session.user) {
      verifiedSessionUser = null;
      verifiedAdminActor = null;
      try {
        sessionStorage.removeItem(IMPERSONATED_TARGET_ID_KEY);
      } catch {
        // ignore
      }
      return null;
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', session.user.id)
      .single();

    if (profileError || !profile) {
      verifiedSessionUser = null;
      verifiedAdminActor = null;
      return null;
    }

    const realUser = mapProfileToUser(profile);

    let targetId: string | null = null;
    try {
      targetId = sessionStorage.getItem(IMPERSONATED_TARGET_ID_KEY);
    } catch {
      targetId = null;
    }

    const isVerifiedAdmin =
      (realUser.role === 'ADMIN' || realUser.role === 'SUPER_ADMIN') &&
      realUser.isActive !== false;

    if (targetId && targetId !== realUser.id && isVerifiedAdmin) {
      const { data: targetProfile } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', targetId)
        .maybeSingle();

      if (targetProfile) {
        const targetUser = mapProfileToUser(targetProfile);
        verifiedAdminActor = realUser;
        verifiedSessionUser = targetUser;
        return targetUser;
      }
    }

    try {
      sessionStorage.removeItem(IMPERSONATED_TARGET_ID_KEY);
    } catch {
      // ignore
    }
    verifiedAdminActor = null;
    verifiedSessionUser = realUser;
    return realUser;
  },

  updateUser: async (userId: string, updates: Partial<User>): Promise<void> => {
    const dbUpdates: any = {};
    if (updates.name !== undefined) dbUpdates.name = updates.name;
    if (updates.email !== undefined) dbUpdates.email = updates.email;
    if (updates.role !== undefined) dbUpdates.role = updates.role;
    if (updates.document !== undefined) dbUpdates.document = updates.document;
    if (updates.accountType !== undefined) dbUpdates.account_type = updates.accountType;
    if (updates.isActive !== undefined) dbUpdates.is_active = updates.isActive;
    if (updates.expirationDate !== undefined) dbUpdates.expiration_date = updates.expirationDate;
    if (updates.subscriptionStartDate !== undefined) dbUpdates.subscription_start_date = updates.subscriptionStartDate;
    if (updates.paymentStatus !== undefined) dbUpdates.payment_status = updates.paymentStatus;
    if (updates.subscriptionPrice !== undefined) dbUpdates.subscription_price = updates.subscriptionPrice;
    if (updates.planId !== undefined) dbUpdates.plan_id = updates.planId;
    if (updates.aiKeyPolicyOverride !== undefined) dbUpdates.ai_key_policy_override = updates.aiKeyPolicyOverride;
    if (updates.photoUrl !== undefined) dbUpdates.photo_url = updates.photoUrl;

    const { error } = await supabase
      .from('profiles')
      .update(dbUpdates)
      .eq('id', userId);

    if (error) throw new Error(error.message);

    if (verifiedSessionUser && verifiedSessionUser.id === userId) {
      verifiedSessionUser = { ...verifiedSessionUser, ...updates };
    }
    if (verifiedAdminActor && verifiedAdminActor.id === userId) {
      verifiedAdminActor = { ...verifiedAdminActor, ...updates };
    }
  },

  changePassword: async (userId: string, currentPass: string, newPass: string): Promise<void> => {
    if (!currentPass || !currentPass.trim()) {
      throw new Error('Informe sua senha atual.');
    }

    const isValid = await authService.verifyPassword(userId, currentPass);
    if (!isValid) {
      throw new Error('Senha atual incorreta.');
    }

    const { error } = await supabase.auth.updateUser({ password: newPass });
    if (error) throw new Error(error.message);
  },

  adminChangeUserPassword: async (targetUserId: string, newPassword: string): Promise<void> => {
    const { error } = await supabase.rpc('admin_update_user_password', {
      p_target_user_id: targetUserId,
      p_new_password: newPassword,
    });
    if (error) throw new Error(error.message);
  },

  renewSubscription: async (userId: string, _amount: number): Promise<User> => {
    const { data: profile } = await supabase.from('profiles').select('*').eq('id', userId).single();
    if (!profile) throw new Error('Profile not found');

    const now = new Date();
    const currentExp = profile.expiration_date ? new Date(profile.expiration_date) : now;
    let newExpDate = new Date();
    if (Number.isFinite(currentExp.getTime()) && currentExp > now) {
      newExpDate = new Date(currentExp);
    }
    newExpDate.setDate(newExpDate.getDate() + 30);

    const { data: updatedProfile, error } = await supabase
      .from('profiles')
      .update({
        expiration_date: newExpDate.toISOString(),
        payment_status: 'PAID',
        is_active: true,
      })
      .eq('id', userId)
      .select()
      .single();

    if (error) throw error;
    return mapProfileToUser(updatedProfile);
  },

  register: async (name: string, email: string, password: string, accountType: AccountType, document: string): Promise<User> => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          name,
          account_type: accountType,
          document,
        },
      },
    });

    if (error) throw error;
    if (!data.user) throw new Error('Erro ao criar usuário.');

    const defaultMethods = ['Dinheiro', 'Pix', 'Cartão de Crédito', 'Cartão de Débito', 'Boleto'];
    const paymentMethodsPayload = defaultMethods.map((methodName) => ({
      user_id: data.user!.id,
      name: methodName,
    }));

    const { error: pmError } = await supabase.from('payment_methods').insert(paymentMethodsPayload);
    if (pmError) {
      console.error('Error creating default payment methods:', pmError.message);
    }

    const userObj: User = {
      id: data.user.id,
      name,
      email,
      role: 'USER',
      isActive: true,
      createdAt: new Date().toISOString(),
      expirationDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      accountType,
      document,
      paymentStatus: 'PENDING',
      subUsers: [],
      activePermissions: FULL_ACCESS,
    };

    clearLegacyStorageKeys();
    verifiedAdminActor = null;
    verifiedSessionUser = userObj;
    return userObj;
  },

  createTeamMember: async (name: string, email: string, password: string, ownerId: string, perms: UserPermissions): Promise<void> => {
    const { error } = await supabase.rpc('create_team_member', {
      p_email: email,
      p_password: password,
      p_full_name: name,
      p_owner_uuid: ownerId,
      p_perms: perms,
    });

    if (error) throw error;
  },

  getTeamMembers: async (ownerId: string): Promise<User[]> => {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('owner_id', ownerId);

    if (error) throw error;

    return (data || []).map((profile) => mapProfileToUser(profile));
  },

  updateTeamMember: async (
    memberId: string,
    perms: UserPermissions,
    name?: string,
    ownerId?: string,
  ): Promise<void> => {
    const effectiveOwnerId =
      ownerId ||
      verifiedSessionUser?.id ||
      (await supabase.auth.getUser()).data.user?.id;

    if (!effectiveOwnerId) {
      throw new Error('Sessão inválida para atualizar membro da equipe.');
    }

    const updates: Record<string, unknown> = { permissions: perms };
    if (name !== undefined && name.trim()) {
      updates.name = name.trim();
    }

    const { error } = await supabase
      .from('profiles')
      .update(updates)
      .eq('id', memberId)
      .eq('owner_id', effectiveOwnerId);

    if (error) throw error;
  },

  deleteTeamMember: async (memberId: string): Promise<void> => {
    const { error } = await supabase.rpc('delete_team_member', { p_member_id: memberId });
    if (error) throw error;
  },

  login: async (email: string, password: string): Promise<User> => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) throw error;
    if (!data.user) throw new Error('Usuário não encontrado.');

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', data.user.id)
      .single();

    if (profileError || !profile) throw new Error('Perfil não encontrado.');

    const userObj = mapProfileToUser(profile);
    clearLegacyStorageKeys();
    try {
      sessionStorage.removeItem(IMPERSONATED_TARGET_ID_KEY);
    } catch {
      // ignore
    }
    verifiedAdminActor = null;
    verifiedSessionUser = userObj;
    return userObj;
  },

  logout: async () => {
    verifiedAdminActor = null;
    verifiedSessionUser = null;
    clearLegacyStorageKeys();
    try {
      sessionStorage.removeItem(IMPERSONATED_TARGET_ID_KEY);
    } catch {
      // ignore
    }
    await supabase.auth.signOut();
  },

  startImpersonation: (admin: User, targetUser: User) => {
    const verifiedActor = verifiedAdminActor || verifiedSessionUser;
    if (
      !verifiedActor ||
      verifiedActor.id !== admin.id ||
      (verifiedActor.role !== 'ADMIN' && verifiedActor.role !== 'SUPER_ADMIN') ||
      verifiedActor.isActive === false
    ) {
      throw new Error('Apenas administradores ativos podem iniciar impersonação.');
    }

    verifiedAdminActor = verifiedActor;
    verifiedSessionUser = targetUser;
    clearLegacyStorageKeys();
    try {
      sessionStorage.setItem(IMPERSONATED_TARGET_ID_KEY, targetUser.id);
    } catch {
      // ignore
    }
  },

  stopImpersonation: (): User | null => {
    const actor = verifiedAdminActor;
    verifiedAdminActor = null;
    verifiedSessionUser = actor;
    clearLegacyStorageKeys();
    try {
      sessionStorage.removeItem(IMPERSONATED_TARGET_ID_KEY);
    } catch {
      // ignore
    }
    return actor;
  },

  getImpersonatedAdmin: (): User | null => {
    return verifiedAdminActor;
  },

  isImpersonating: (): boolean => {
    return verifiedAdminActor !== null;
  },

  verifyPassword: async (userId: string, password: string): Promise<boolean> => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user || user.id !== userId || !user.email) return false;

    const { error } = await supabase.auth.signInWithPassword({
      email: user.email,
      password,
    });

    return !error;
  },

  getCurrentUser: (): User | null => {
    return verifiedSessionUser;
  },

  getUsers: async (): Promise<User[]> => {
    const { data, error } = await supabase.from('profiles').select('*');
    if (error || !data) return [];
    return data.map((p) => mapProfileToUser(p));
  },

  calculateExpiration: (planInterval: 'MONTHLY' | 'QUARTERLY' | 'SEMESTER' | 'ANNUAL', startDate?: Date): string => {
    const monthsMap = {
      MONTHLY: 1,
      QUARTERLY: 3,
      SEMESTER: 6,
      ANNUAL: 12,
    };
    return addMonthsToTimestampISO(startDate || new Date(), monthsMap[planInterval] || 1);
  },
};
