import { create } from 'zustand';
import type { Result, Settings, UserProfile } from '@/domain/types';
import * as profileService from '@/services/profile.service';
import * as settingsService from '@/services/settings.service';
import { applyTheme } from './ui.store';

const LAST_PROFILE_KEY = 'pastryos.lastProfile';

interface SessionState {
  ready: boolean;
  profiles: UserProfile[];
  profile: UserProfile | null;
  settings: Settings | null;
  locked: boolean;
  pinError: string | null;
  init: () => Promise<void>;
  refreshProfiles: () => Promise<void>;
  selectProfile: (profileId: string) => Promise<void>;
  unlock: (pin: string) => Promise<boolean>;
  lock: () => void;
  signOut: () => void;
  reloadSettings: () => Promise<void>;
  setSettings: (settings: Settings) => void;
  setProfile: (profile: UserProfile) => void;
}

function readLastProfile(): string | null {
  try {
    return localStorage.getItem(LAST_PROFILE_KEY);
  } catch {
    return null;
  }
}

function writeLastProfile(profileId: string | null): void {
  try {
    if (profileId) localStorage.setItem(LAST_PROFILE_KEY, profileId);
    else localStorage.removeItem(LAST_PROFILE_KEY);
  } catch {
    // ничего страшного: подсказка просто не сохранится
  }
}

export const useSessionStore = create<SessionState>((set, get) => ({
  ready: false,
  profiles: [],
  profile: null,
  settings: null,
  locked: false,
  pinError: null,

  init: async () => {
    const profiles = await profileService.listProfiles();
    set({ profiles, ready: true });
    if (profiles.length === 0) {
      set({ profile: null, settings: null, locked: false });
      return;
    }
    const lastId = readLastProfile();
    const candidate = profiles.find((profile) => profile.id === lastId) ?? profiles[0];
    if (!candidate) return;
    await get().selectProfile(candidate.id);
  },

  refreshProfiles: async () => {
    const profiles = await profileService.listProfiles();
    set({ profiles });
    const current = get().profile;
    if (current && !profiles.some((profile) => profile.id === current.id)) {
      set({ profile: null, settings: null, locked: false });
    }
  },

  selectProfile: async (profileId) => {
    const result = await profileService.getProfile(profileId);
    if (!result.ok) {
      set({ profile: null, settings: null, locked: false });
      return;
    }
    const profile = result.data;
    const locked = profileService.requiresPin(profile);
    writeLastProfile(profileId);
    const settings = locked ? null : await settingsService.getSettings(profileId);
    if (settings) {
      const theme = settings.theme;
      useSessionStore.setState({ profile, settings, locked, pinError: null });
      applyTheme(theme);
      return;
    }
    set({ profile, settings: null, locked, pinError: null });
  },

  unlock: async (pin) => {
    const profile = get().profile;
    if (!profile) return false;
    const result = await profileService.verifyProfilePin(profile.id, pin);
    if (!result.ok) {
      set({ pinError: result.message });
      return false;
    }
    const settings = await settingsService.getSettings(profile.id);
    applyTheme(settings.theme);
    set({ locked: false, settings, pinError: null });
    return true;
  },

  lock: () => {
    const profile = get().profile;
    if (!profile || !profileService.requiresPin(profile)) return;
    set({ locked: true, settings: null });
  },

  signOut: () => {
    writeLastProfile(null);
    set({ profile: null, settings: null, locked: false, pinError: null });
  },

  reloadSettings: async () => {
    const profile = get().profile;
    if (!profile) return;
    const settings = await settingsService.getSettings(profile.id);
    applyTheme(settings.theme);
    set({ settings });
  },

  setSettings: (settings) => set({ settings }),
  setProfile: (profile) => set({ profile }),
}));

/** Применяет результат сервиса к состоянию сессии, если он успешен. */
export function applySettingsResult(result: Result<Settings>): boolean {
  if (!result.ok) return false;
  applyTheme(result.data.theme);
  useSessionStore.setState({ settings: result.data });
  return true;
}
