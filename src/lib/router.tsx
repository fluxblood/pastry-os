import { useEffect, useState } from 'react';

export type RouteName =
  | 'dashboard'
  | 'calendar'
  | 'inventory'
  | 'recipes'
  | 'orders'
  | 'clients'
  | 'finance'
  | 'settings'
  | 'showcase'
  | 'not-found';

export interface Route {
  name: RouteName;
  segments: string[];
  params: URLSearchParams;
}

const KNOWN: Record<string, RouteName> = {
  '': 'dashboard',
  calendar: 'calendar',
  inventory: 'inventory',
  recipes: 'recipes',
  orders: 'orders',
  clients: 'clients',
  finance: 'finance',
  settings: 'settings',
  showcase: 'showcase',
};

export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#/, '');
  const [pathPart = '', queryPart = ''] = raw.split('?');
  const segments = pathPart.split('/').filter(Boolean);
  const head = segments[0] ?? '';
  const name = KNOWN[head] ?? (head === '' ? 'dashboard' : 'not-found');
  return { name, segments, params: new URLSearchParams(queryPart) };
}

export function currentRoute(): Route {
  return parseRoute(typeof window === 'undefined' ? '' : window.location.hash);
}

export function navigate(path: string): void {
  const target = path.startsWith('#') ? path : `#${path.startsWith('/') ? path : `/${path}`}`;
  if (window.location.hash === target) return;
  window.location.hash = target;
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => currentRoute());

  useEffect(() => {
    const onChange = () => setRoute(currentRoute());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  return route;
}

export function isTabRoute(name: RouteName): boolean {
  return name === 'dashboard' || name === 'calendar' || name === 'inventory' || name === 'recipes' || name === 'finance' || name === 'orders';
}
