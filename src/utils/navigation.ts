export const NAV_TABS = ['audit', 'review', 'simulator', 'reports', 'settings', 'setup'] as const;

export type NavTab = (typeof NAV_TABS)[number];
export type ViewMode = 'landing' | 'workspace';

export interface NavigationState {
  viewMode: ViewMode;
  activeTab: NavTab;
}

export const NAV_STORAGE_KEY = 'veilguard_navigation_v1';

export function isValidNavTab(value: unknown): value is NavTab {
  return typeof value === 'string' && (NAV_TABS as readonly string[]).includes(value);
}

export function isValidViewMode(value: unknown): value is ViewMode {
  return value === 'landing' || value === 'workspace';
}

export function parseStoredNavigation(rawValue: string | null | undefined): NavigationState | null {
  if (!rawValue || typeof rawValue !== 'string') return null;
  try {
    const parsed = JSON.parse(rawValue) as Partial<NavigationState>;
    if (isValidViewMode(parsed?.viewMode) && isValidNavTab(parsed?.activeTab)) {
      return {
        viewMode: parsed.viewMode,
        activeTab: parsed.activeTab,
      };
    }
  } catch {
    return null;
  }
  return null;
}

export function resolveInitialNavigation(input: {
  search?: string;
  storageValue?: string | null;
}): NavigationState {
  const params = new URLSearchParams(input.search || '');
  const stored = parseStoredNavigation(input.storageValue);

  const rawView = params.get('view')?.trim().toLowerCase();
  const rawTab = params.get('tab')?.trim().toLowerCase();
  const autostart = params.get('autostart') === '1';

  const tabFromUrl = isValidNavTab(rawTab) ? rawTab : null;
  const fallbackTab: NavTab = stored?.activeTab || 'audit';

  if (rawView === 'landing' || rawView === 'home') {
    return {
      viewMode: 'landing',
      activeTab: tabFromUrl || fallbackTab,
    };
  }

  if (rawView === 'workspace' || rawView === 'admin' || autostart || tabFromUrl !== null) {
    return {
      viewMode: 'workspace',
      activeTab: tabFromUrl || fallbackTab,
    };
  }

  if (stored) {
    return stored;
  }

  return {
    viewMode: 'landing',
    activeTab: 'audit',
  };
}

export function buildNavigationUrl(
  pathname: string,
  currentSearch: string,
  hash: string,
  nav: NavigationState,
): string {
  const params = new URLSearchParams(currentSearch || '');
  params.delete('autostart');

  if (nav.viewMode === 'workspace') {
    params.set('view', 'workspace');
    params.set('tab', nav.activeTab);
  } else {
    params.delete('view');
    params.delete('tab');
  }

  const query = params.toString();
  return `${pathname || '/'}${query ? `?${query}` : ''}${hash || ''}`;
}
