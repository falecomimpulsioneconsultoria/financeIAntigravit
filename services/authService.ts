
import { User, UserPermissions, AccountType } from '../types';
import { supabase } from '../lib/supabaseClient';

const CURRENT_USER_KEY = 'finances_current_user_cache';
const IMPERSONATED_ADMIN_KEY = 'finances_impersonated_admin';
const IMPERSONATED_TARGET_KEY = 'finances_impersonated_target';

// Default permissions for Main User (Everything allowed)
const FULL_ACCESS: UserPermissions = {
  viewDashboard: true,
  manageTransactions: true,
  manageAccounts: true,
  manageCategories: true,
  viewReports: true,
  viewSettings: true
};

export const authService = {
  // Check Supabase session
  getSessionUser: async (): Promise<User | null> => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session || !session.user) {
      sessionStorage.removeItem(IMPERSONATED_ADMIN_KEY);
      sessionStorage.removeItem(IMPERSONATED_TARGET_KEY);
      return null;
    }

    // Check if there is an active administrative impersonation session
    const impersonatedTargetStr = sessionStorage.getItem(IMPERSONATED_TARGET_KEY);
    if (impersonatedTargetStr) {
      try {
        return JSON.parse(impersonatedTargetStr);
      } catch (e) {
        sessionStorage.removeItem(IMPERSONATED_TARGET_KEY);
      }
    }

    // Fetch Profile Data
    const { data: profile } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', session.user.id)
      .single();

    if (!profile) return null;

    return {
      id: profile.id,
      name: profile.name,
      email: profile.email,
      role: profile.role || 'USER',
      isActive: profile.is_active,
      createdAt: profile.created_at,
      expirationDate: profile.expiration_date,
      subscriptionStartDate: profile.subscription_start_date,
      paymentStatus: profile.payment_status || 'PENDING',
      subscriptionPrice: profile.subscription_price,
      planId: profile.plan_id,
      aiKeyPolicyOverride: profile.ai_key_policy_override ?? null,
      accountType: profile.account_type,
      document: profile.document,
      subUsers: profile.sub_users || [],
      ownerId: profile.owner_id,
      activePermissions: profile.owner_id ? profile.permissions : FULL_ACCESS
    };
  },

  // Update user data (Profile)
  updateUser: async (userId: string, updates: Partial<User>): Promise<void> => {
    // Map Frontend types to DB columns if necessary
    const dbUpdates: any = {};
    if (updates.name) dbUpdates.name = updates.name;
    if (updates.email) dbUpdates.email = updates.email;
    if (updates.role) dbUpdates.role = updates.role;
    if (updates.document) dbUpdates.document = updates.document;
    if (updates.accountType) dbUpdates.account_type = updates.accountType;
    if (updates.isActive !== undefined) dbUpdates.is_active = updates.isActive;
    if (updates.expirationDate) dbUpdates.expiration_date = updates.expirationDate;
    if (updates.subscriptionStartDate) dbUpdates.subscription_start_date = updates.subscriptionStartDate;
    if (updates.paymentStatus) dbUpdates.payment_status = updates.paymentStatus;
    if (updates.subscriptionPrice !== undefined) dbUpdates.subscription_price = updates.subscriptionPrice;
    if (updates.planId) dbUpdates.plan_id = updates.planId;
    if (updates.aiKeyPolicyOverride !== undefined) dbUpdates.ai_key_policy_override = updates.aiKeyPolicyOverride;
    if (updates.subUsers) dbUpdates.sub_users = updates.subUsers;
    // ... map other fields

    const { error } = await supabase
      .from('profiles')
      .update(dbUpdates)
      .eq('id', userId);

    if (error) throw new Error(error.message);
  },

  changePassword: async (userId: string, currentPass: string, newPass: string): Promise<void> => {
    // Supabase handles password updates directly without needing old password if logged in
    const { error } = await supabase.auth.updateUser({ password: newPass });
    if (error) throw new Error(error.message);
  },

  adminChangeUserPassword: async (targetUserId: string, newPassword: string): Promise<void> => {
    const { error } = await supabase.rpc('admin_update_user_password', {
      p_target_user_id: targetUserId,
      p_new_password: newPassword
    });
    if (error) throw new Error(error.message);
  },

  // Admin: Renew Subscription
  renewSubscription: async (userId: string, amount: number): Promise<User> => {
    // Fetch current profile
    const { data: profile } = await supabase.from('profiles').select('*').eq('id', userId).single();
    if (!profile) throw new Error("Profile not found");

    const now = new Date();
    const currentExp = new Date(profile.expiration_date);
    let newExpDate = new Date();
    if (currentExp > now) {
      newExpDate = new Date(currentExp);
    }
    newExpDate.setDate(newExpDate.getDate() + 30);

    const { data: updatedProfile, error } = await supabase
      .from('profiles')
      .update({
        expiration_date: newExpDate.toISOString(),
        is_active: true,
        // We'd ideally store payments in a separate table, but for now just update profile
      })
      .eq('id', userId)
      .select()
      .single();

    if (error) throw error;

    // Return mapped user
    return {
      ...updatedProfile,
      expirationDate: updatedProfile.expiration_date,
      isActive: updatedProfile.is_active,
      // Mapping back
      id: updatedProfile.id,
      name: updatedProfile.name,
      email: updatedProfile.email,
      role: updatedProfile.role,
      createdAt: updatedProfile.created_at,
      subscriptionPrice: updatedProfile.subscription_price,
      accountType: updatedProfile.account_type,
      document: updatedProfile.document,
      subUsers: updatedProfile.sub_users,
      activePermissions: FULL_ACCESS
    };
  },

  register: async (name: string, email: string, password: string, accountType: AccountType, document: string): Promise<User> => {
    // 1. SignUp with metadata that the trigger will use
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          name,
          account_type: accountType,
          document: document
        }
      }
    });

    if (error) throw error;
    if (!data.user) throw new Error("Erro ao criar usuário.");

    // The trigger public.handle_new_user handles profile creation.

    // Create default payment methods
    const defaultMethods = ['Dinheiro', 'Pix', 'Cartão de Crédito', 'Cartão de Débito', 'Boleto'];
    const paymentMethodsPayload = defaultMethods.map(name => ({
      user_id: data.user!.id,
      name
    }));

    await supabase.from('payment_methods').insert(paymentMethodsPayload);

    // We can return the user object directly.
    const userObj: User = {
      id: data.user.id,
      name,
      email,
      role: 'USER' as const,
      isActive: true,
      createdAt: new Date().toISOString(),
      expirationDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      accountType,
      document,
      paymentStatus: 'PENDING' as any,
      subUsers: [],
      activePermissions: FULL_ACCESS
    };

    localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(userObj));
    return userObj;
  },

  createTeamMember: async (name: string, email: string, password: string, ownerId: string, perms: UserPermissions): Promise<void> => {
    const { error } = await supabase.rpc('create_team_member', {
      p_email: email,
      p_password: password,
      p_full_name: name,
      p_owner_uuid: ownerId,
      p_perms: perms
    });

    if (error) throw error;
  },

  getTeamMembers: async (ownerId: string): Promise<User[]> => {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('owner_id', ownerId);

    if (error) throw error;

    return (data || []).map(profile => ({
      id: profile.id,
      name: profile.name || '',
      email: profile.email || '',
      role: 'USER' as const,
      isActive: true,
      createdAt: profile.created_at,
      expirationDate: profile.expiration_date,
      accountType: profile.account_type,
      document: profile.document,
      paymentStatus: 'PAID' as any,
      subUsers: [],
      ownerId: profile.owner_id,
      activePermissions: profile.permissions
    }));
  },

  updateTeamMember: async (memberId: string, perms: UserPermissions, name?: string): Promise<void> => {
    const updates: any = { permissions: perms };
    if (name) updates.full_name = name;

    const { error } = await supabase
      .from('profiles')
      .update(updates)
      .eq('id', memberId);

    if (error) throw error;
  },

  deleteTeamMember: async (memberId: string): Promise<void> => {
    const { error } = await supabase.rpc('delete_team_member', { p_member_id: memberId });
    if (error) throw error;
  },

  login: async (email: string, password: string): Promise<User> => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password
    });

    if (error) throw error;
    if (!data.user) throw new Error("Usuário não encontrado.");

    // Fetch Profile
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', data.user.id)
      .single();

    if (profileError || !profile) throw new Error("Perfil não encontrado.");

    // Persist Cache for fast load on App.tsx before async check
    const userObj = {
      id: profile.id,
      name: profile.name,
      email: profile.email,
      role: profile.role,
      isActive: profile.is_active,
      createdAt: profile.created_at,
      expirationDate: profile.expiration_date,
      subscriptionStartDate: profile.subscription_start_date,
      paymentStatus: profile.payment_status || 'PENDING',
      subscriptionPrice: profile.subscription_price,
      planId: profile.plan_id,
      aiKeyPolicyOverride: profile.ai_key_policy_override ?? null,
      accountType: profile.account_type,
      document: profile.document,
      subUsers: profile.sub_users || [],
      ownerId: profile.owner_id,
      activePermissions: profile.owner_id ? profile.permissions : FULL_ACCESS
    };

    localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(userObj));
    return userObj;
  },

  logout: async () => {
    sessionStorage.removeItem(IMPERSONATED_ADMIN_KEY);
    sessionStorage.removeItem(IMPERSONATED_TARGET_KEY);
    await supabase.auth.signOut();
    localStorage.removeItem(CURRENT_USER_KEY);
  },

  startImpersonation: (admin: User, targetUser: User) => {
    sessionStorage.setItem(IMPERSONATED_ADMIN_KEY, JSON.stringify(admin));
    sessionStorage.setItem(IMPERSONATED_TARGET_KEY, JSON.stringify(targetUser));
    localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(targetUser));
  },

  stopImpersonation: (): User | null => {
    const adminStr = sessionStorage.getItem(IMPERSONATED_ADMIN_KEY);
    sessionStorage.removeItem(IMPERSONATED_ADMIN_KEY);
    sessionStorage.removeItem(IMPERSONATED_TARGET_KEY);
    if (adminStr) {
      try {
        const admin: User = JSON.parse(adminStr);
        localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(admin));
        return admin;
      } catch (e) {
        console.error("Error restoring admin user from session:", e);
      }
    }
    return null;
  },

  getImpersonatedAdmin: (): User | null => {
    const adminStr = sessionStorage.getItem(IMPERSONATED_ADMIN_KEY);
    if (!adminStr) return null;
    try {
      return JSON.parse(adminStr);
    } catch {
      return null;
    }
  },

  isImpersonating: (): boolean => {
    return sessionStorage.getItem(IMPERSONATED_ADMIN_KEY) !== null;
  },

  verifyPassword: async (userId: string, password: string): Promise<boolean> => {
    // 1. Get current user details to find email
    const { data: { user } } = await supabase.auth.getUser();

    // Ensure we are verifying the currently logged-in user
    if (!user || user.id !== userId || !user.email) return false;

    // 2. Attempt to sign in (re-authenticate) to verify password
    const { error } = await supabase.auth.signInWithPassword({
      email: user.email,
      password: password
    });

    return !error;
  },

  getCurrentUser: (): User | null => {
    // Returns cached user for immediate UI rendering, then App.tsx should validate session
    const user = localStorage.getItem(CURRENT_USER_KEY);
    return user ? JSON.parse(user) : null;
  },

  getUsers: async (): Promise<User[]> => {
    // Admin function
    const { data } = await supabase.from('profiles').select('*');
    if (!data) return [];
    return data.map(p => ({
      id: p.id,
      name: p.name,
      email: p.email,
      role: p.role,
      isActive: p.is_active,
      createdAt: p.created_at,
      expirationDate: p.expiration_date,
      subscriptionStartDate: p.subscription_start_date,
      paymentStatus: p.payment_status,
      subscriptionPrice: p.subscription_price,
      planId: p.plan_id,
      aiKeyPolicyOverride: p.ai_key_policy_override ?? null,
      accountType: p.account_type,
      document: p.document,
      subUsers: p.sub_users,
    }));
  },

  calculateExpiration: (planInterval: 'MONTHLY' | 'QUARTERLY' | 'SEMESTER' | 'ANNUAL', startDate?: Date): string => {
    const start = startDate || new Date();
    const exp = new Date(start);
    if (planInterval === 'MONTHLY') exp.setMonth(exp.getMonth() + 1);
    else if (planInterval === 'QUARTERLY') exp.setMonth(exp.getMonth() + 3);
    else if (planInterval === 'SEMESTER') exp.setMonth(exp.getMonth() + 6);
    else if (planInterval === 'ANNUAL') exp.setFullYear(exp.getFullYear() + 1);
    return exp.toISOString();
  }
};
