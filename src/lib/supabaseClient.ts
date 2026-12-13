import { createClient } from '@supabase/supabase-js';

import { env } from '@/env';

export const hasSupabaseEnv = Boolean(env.supabaseUrl && env.supabaseAnonKey);

const RECOVERY_STORAGE_KEY = 'castrocrm.passwordRecoveryPending';
const recoveryListeners = new Set<() => void>();

function detectRecoveryInCurrentUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const hash = window.location.hash || '';
  const search = window.location.search || '';
  return hash.includes('type=recovery') || search.includes('type=recovery');
}

function readRecoveryFromStorage(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(RECOVERY_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

let passwordRecoveryPending = detectRecoveryInCurrentUrl() || readRecoveryFromStorage();

function markPasswordRecoveryPending() {
  passwordRecoveryPending = true;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(RECOVERY_STORAGE_KEY, '1');
    } catch {
      // ignore storage failure
    }
  }
  recoveryListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore listener errors
    }
  });
}

if (passwordRecoveryPending && typeof window !== 'undefined') {
  try {
    window.sessionStorage.setItem(RECOVERY_STORAGE_KEY, '1');
  } catch {
    // ignore storage failure
  }
}

export function isPasswordRecoveryPending(): boolean {
  if (!passwordRecoveryPending && (detectRecoveryInCurrentUrl() || readRecoveryFromStorage())) {
    markPasswordRecoveryPending();
  }
  return passwordRecoveryPending;
}

export function clearPasswordRecoveryPending(): void {
  passwordRecoveryPending = false;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(RECOVERY_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}

export function subscribePasswordRecovery(cb: () => void): () => void {
  recoveryListeners.add(cb);
  if (isPasswordRecoveryPending()) {
    cb();
  }
  return () => {
    recoveryListeners.delete(cb);
  };
}

if (!hasSupabaseEnv) {
  // eslint-disable-next-line no-console
  console.warn('Supabase env vars are missing: VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY');
}

// IMPORTANT: do not call createClient with empty strings (it can break the whole app at import time)
export const supabase = hasSupabaseEnv
  ? createClient(env.supabaseUrl as string, env.supabaseAnonKey as string, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

if (supabase) {
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'PASSWORD_RECOVERY') {
      markPasswordRecoveryPending();
    }
  });
}
