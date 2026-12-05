export const NAVIGATION_EVENT = 'medipick:navigation';
type LocationParts = { pathname: string; search: string; hash: string };
const appPaths = new Set([
    '/',
    '/search',
    '/chat',
    '/booking',
    '/reservations',
    '/mypage',
    '/mypage/reviews',
    '/mypage/likes',
    '/hospital',
    '/admin',
    '/admin/members',
    '/admin/hospital-refreshes',
    '/login',
    '/complete-profile',
    '/auth/social/callback'
]);

function safeRelativeRoute(route: string) {
    return (
        route.startsWith('/') &&
        !route.startsWith('//') &&
        !/[\\\u0000-\u001f\u007f]/.test(route) &&
        !route.includes('#')
    );
}

/** Keep old shared hash addresses working without changing OAuth callback parameters. */
export function routeFromLocation(location: LocationParts): string {
    const clean = location.pathname + location.search;
    if (location.pathname !== '/' || !location.hash.startsWith('#/')) return clean;
    const legacy = location.hash.slice(1);
    if (!safeRelativeRoute(legacy)) return clean;
    const separator = legacy.indexOf('?');
    const pathname = separator < 0 ? legacy : legacy.slice(0, separator);
    const inner = new URLSearchParams(separator < 0 ? '' : legacy.slice(separator + 1));
    const merged = new URLSearchParams(location.search);
    for (const key of new Set(inner.keys())) merged.delete(key);
    for (const [key, value] of inner) merged.append(key, value);
    const query = merged.toString();
    return pathname + (query ? '?' + query : '');
}

export function isAppPath(pathname: string): boolean {
    return (
        appPaths.has(pathname) || pathname === '/hospitals' || pathname.startsWith('/hospitals/')
    );
}

/** Only app links use client-side navigation. API, OAuth, downloads and external links stay native. */
export function internalNavigationTarget(
    href: string,
    origin: string,
    currentHref: string
): string | null {
    if (!href || href.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(href)) return null;
    try {
        const url = new URL(href, currentHref);
        if (
            url.origin !== origin ||
            url.username ||
            url.password ||
            !['http:', 'https:'].includes(url.protocol)
        )
            return null;
        if (url.hash && !(url.pathname === '/' && url.hash.startsWith('#/'))) return null;
        const target = routeFromLocation(url);
        const pathname = target.split('?')[0];
        if (
            !safeRelativeRoute(target) ||
            !isAppPath(pathname) ||
            pathname === '/auth/social/callback'
        )
            return null;
        return target;
    } catch {
        return null;
    }
}

export function currentRoute(): string {
    return routeFromLocation(window.location);
}

export function currentPath(): string {
    return currentRoute().split('?')[0];
}

function notifyNavigation() {
    window.dispatchEvent(new Event(NAVIGATION_EVENT));
}

export function go(path: string, state?: Record<string, unknown>): void {
    if (!safeRelativeRoute(path)) throw new TypeError('Expected an internal application path');
    if (currentRoute() === path && !window.location.hash) {
        if (state) window.history.replaceState(state, '', path);
        window.scrollTo({ top: 0, behavior: 'instant' });
        return;
    }
    window.history.pushState(state ?? null, '', path);
    notifyNavigation();
}

export function replaceRoute(path: string, state?: Record<string, unknown> | null): void {
    if (!safeRelativeRoute(path)) throw new TypeError('Expected an internal application path');
    window.history.replaceState(state === undefined ? window.history.state : state, '', path);
    notifyNavigation();
}

let initialized = false;
export function initializeNavigation(): void {
    if (initialized) return;
    initialized = true;
    const normalizeLegacy = () => {
        const route = currentRoute();
        if (
            window.location.pathname === '/' &&
            window.location.hash.startsWith('#/') &&
            safeRelativeRoute(window.location.hash.slice(1))
        ) {
            window.history.replaceState(window.history.state, '', route);
            notifyNavigation();
        }
    };
    normalizeLegacy();
    window.addEventListener('hashchange', normalizeLegacy);
    window.addEventListener('popstate', normalizeLegacy);
    document.addEventListener('click', (event) => {
        if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
        )
            return;
        const target = event.target instanceof Element ? event.target.closest('a') : null;
        if (
            !(target instanceof HTMLAnchorElement) ||
            target.hasAttribute('download') ||
            (target.target && target.target.toLowerCase() !== '_self') ||
            target.rel.split(/\s+/).includes('external')
        )
            return;
        const route = internalNavigationTarget(
            target.getAttribute('href') || '',
            window.location.origin,
            window.location.href
        );
        if (route === null) return;
        event.preventDefault();
        go(route);
    });
}
