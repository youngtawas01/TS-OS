import { supabase } from './supabaseClient.js';

export const appState = {
  session: null,
  profile: null,
  authReady: false,
  onlineUserIds: new Set(),
  darkMode: true, // Futuristic dark-first default (toggleable)
  route: 'chat',
};

if (localStorage.getItem('theme') === 'light') {
  appState.darkMode = false;
}

let presenceChannel = null;
const listeners = new Set();

export function subscribeState(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notifyState() {
  listeners.forEach((fn) => fn(appState));
}

export function applyTheme() {
  document.documentElement.classList.toggle('dark', appState.darkMode);
  localStorage.setItem('theme', appState.darkMode ? 'dark' : 'light');
}

export function toggleDarkMode() {
  appState.darkMode = !appState.darkMode;
  applyTheme();
  notifyState();
}

export async function fetchProfile(user) {
  const { data } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  if (data) {
    appState.profile = data;
  } else {
    // Fallback if profile row wasn't created yet
    const cleanEmail = (user.email || '').toLowerCase();
    const fallbackName =
      user.user_metadata?.display_name || cleanEmail.split('@')[0] || 'Member';
    const fallbackUser =
      user.user_metadata?.username ||
      `${cleanEmail.split('@')[0]}_${user.id.slice(0, 4)}`;

    const { data: inserted } = await supabase
      .from('profiles')
      .upsert({
        id: user.id,
        email: cleanEmail,
        username: fallbackUser,
        display_name: fallbackName,
      })
      .select()
      .single();

    appState.profile = inserted || {
      id: user.id,
      email: cleanEmail,
      username: fallbackUser,
      display_name: fallbackName,
      is_owner: false,
    };
  }

  startPresenceTracking();
  notifyState();
}

export function startPresenceTracking() {
  if (!appState.profile?.id) return;
  if (presenceChannel) {
    supabase.removeChannel(presenceChannel);
  }

  presenceChannel = supabase.channel('online-users', {
    config: { presence: { key: appState.profile.id } },
  });

  presenceChannel
    .on('presence', { event: 'sync' }, () => {
      const state = presenceChannel.presenceState();
      appState.onlineUserIds = new Set(Object.keys(state));
      notifyState();
    })
    .subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        await presenceChannel.track({
          user_id: appState.profile.id,
          email: appState.profile.email,
          online_at: new Date().toISOString(),
        });
      }
    });
}

export async function initAuth() {
  applyTheme();

  const {
    data: { session },
  } = await supabase.auth.getSession();

  appState.session = session;
  if (session?.user) {
    await fetchProfile(session.user);
  }
  appState.authReady = true;
  notifyState();

  supabase.auth.onAuthStateChange(async (_event, newSession) => {
    appState.session = newSession;
    if (newSession?.user) {
      await fetchProfile(newSession.user);
    } else {
      appState.profile = null;
      if (presenceChannel) {
        supabase.removeChannel(presenceChannel);
        presenceChannel = null;
      }
      notifyState();
    }
  });
}

export async function signInWithEmail(email, password) {
  const cleanEmail = email.trim().toLowerCase();
  const { error } = await supabase.auth.signInWithPassword({
    email: cleanEmail,
    password,
  });
  if (error) throw error;
}

export async function signUpWithEmail(email, password, displayName) {
  const cleanEmail = email.trim().toLowerCase();
  const name = displayName.trim() || cleanEmail.split('@')[0];
  const generatedUsername = `${cleanEmail.split('@')[0].replace(/[^a-z0-9_]/g, '')}_${Math.floor(
    1000 + Math.random() * 9000
  )}`;

  const { data, error } = await supabase.auth.signUp({
    email: cleanEmail,
    password,
    options: {
      data: {
        display_name: name,
        username: generatedUsername,
      },
    },
  });
  if (error) throw error;
  return data;
}

export async function signOutUser() {
  await supabase.auth.signOut();
}
