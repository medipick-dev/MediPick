export type SearchFilters = { query: string; region: string; department: string };
export type HospitalSearchSort = 'RATING' | 'REVIEWS';
export type HospitalDetailRoute = { hospitalId: string; department: string };
export type NavigationStorage = Pick<Storage, 'getItem' | 'setItem'>;

const SEARCH_HISTORY_KEY = 'medipick-search-navigation-v1';
const MAX_SAVED_SEARCHES = 20;
const MAX_ROUTE_LENGTH = 4096;
const AUTH_RETURN_ROUTES = new Set([
    '/booking',
    '/reservations',
    '/admin',
    '/admin/members',
    '/admin/hospital-refreshes',
    '/mypage',
    '/chat',
    '/mypage/reviews',
    '/mypage/likes',
    '/hospital'
]);
const controls = /[\u0000-\u001f\u007f]/;

function validRouteText(route: unknown): route is string {
    return (
        typeof route === 'string' &&
        route.length <= MAX_ROUTE_LENGTH &&
        !controls.test(route) &&
        !route.includes('#')
    );
}

function validHospitalId(id: unknown): id is string {
    return (
        typeof id === 'string' &&
        id.length > 0 &&
        id.length <= 1024 &&
        id === id.trim() &&
        id !== '.' &&
        id !== '..' &&
        !controls.test(id)
    );
}

function departmentCode(value: string) {
    const code = value.trim();
    return /^[0-9]{2}$/.test(code) ? code : '';
}

/** Public addresses contain only hospital and department, never a reservation or member. */
export function hospitalDetailRoute(id: string, department = ''): string {
    if (!validHospitalId(id)) throw new TypeError('Invalid hospital ID');
    const code = departmentCode(department);
    let encoded: string;
    try {
        encoded = encodeURIComponent(id);
    } catch {
        throw new TypeError('Invalid hospital ID');
    }
    const route = '/hospitals/' + encoded + (code ? '?department=' + code : '');
    if (route.length > MAX_ROUTE_LENGTH) throw new TypeError('Invalid hospital ID');
    return route;
}

export function isHospitalDetailPath(route: string): boolean {
    return (
        typeof route === 'string' &&
        (route === '/hospitals' ||
            route.startsWith('/hospitals/') ||
            route.startsWith('/hospitals?'))
    );
}

export function parseHospitalDetailRoute(route: string): HospitalDetailRoute | null {
    if (!validRouteText(route)) return null;
    const match = /^\/hospitals\/([^/?#]+)(?:\?([^#]*))?$/.exec(route);
    if (!match) return null;
    try {
        const hospitalId = decodeURIComponent(match[1]);
        if (!validHospitalId(hospitalId)) return null;
        const params = new URLSearchParams(match[2] || '');
        if (params.getAll('department').length > 1) return null;
        const requestedDepartment = params.get('department') || '';
        const department = departmentCode(requestedDepartment);
        if (requestedDepartment && !department) return null;
        return { hospitalId, department };
    } catch {
        return null;
    }
}

export function isSearchRoute(route: string): boolean {
    return validRouteText(route) && (route === '/search' || route.startsWith('/search?'));
}

function filterText(value: string, limit: number): string {
    return value
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .trim()
        .slice(0, limit);
}

export function searchRoute(
    filters: SearchFilters,
    page?: number,
    sort?: HospitalSearchSort
): string {
    const params = new URLSearchParams();
    const query = filterText(filters.query, 300);
    const region = filterText(filters.region, 100);
    const department = departmentCode(filters.department);
    if (query) params.set('query', query);
    // An explicit empty region means all regions; a bare /search is the entry link.
    params.set('region', region);
    if (department) params.set('department', department);
    if (sort === 'RATING' || sort === 'REVIEWS') params.set('sort', sort);
    if (page !== undefined && Number.isSafeInteger(page) && page > 0)
        params.set('page', String(page));
    const suffix = params.toString();
    return '/search' + (suffix ? '?' + suffix : '');
}

export function readSearchFilters(route: string): SearchFilters {
    if (!isSearchRoute(route)) return { query: '', region: '', department: '' };
    const params = new URLSearchParams(route.split('?').slice(1).join('?'));
    return {
        query: filterText(params.get('query') || '', 300),
        region: filterText(params.get('region') || '', 100),
        department: departmentCode(params.get('department') || '')
    };
}

export function readSearchPage(route: string): number {
    if (!isSearchRoute(route)) return 1;
    const value = new URLSearchParams(route.split('?').slice(1).join('?')).get('page') || '';
    if (!/^[1-9][0-9]*$/.test(value)) return 1;
    const page = Number(value);
    return Number.isSafeInteger(page) && page <= 2_147_483_647 ? page : 1;
}

export function readSearchSort(route: string): HospitalSearchSort {
    if (!isSearchRoute(route)) return 'RATING';
    const sort = new URLSearchParams(route.split('?').slice(1).join('?')).get('sort');
    return sort === 'REVIEWS' ? 'REVIEWS' : 'RATING';
}

/** Only a fresh tab entry defaults to Seoul. Explicit URLs and previous searches win. */
export function resolveSearchEntryRoute(
    route: string,
    storage: NavigationStorage | null | undefined
): string {
    if (route !== '/search') return route;
    try {
        const raw = storage?.getItem(SEARCH_HISTORY_KEY);
        const saved: unknown = raw && raw.length <= 120_000 ? JSON.parse(raw) : null;
        if (
            saved &&
            typeof saved === 'object' &&
            'lastRoute' in saved &&
            typeof saved.lastRoute === 'string' &&
            isSearchRoute(saved.lastRoute)
        ) {
            return saved.lastRoute === '/search' ? '/search?region=' : saved.lastRoute;
        }
    } catch {
        /* A fresh visit is still usable when session storage is unavailable. */
    }
    return searchRoute({ query: '', region: '서울', department: '' }, 1, 'RATING');
}

export function isAuthReturnRoute(route: string): boolean {
    return AUTH_RETURN_ROUTES.has(route) || parseHospitalDetailRoute(route) !== null;
}

type SearchPosition = { route: string; top: number };
type SearchHistory = { lastRoute: string; positions: SearchPosition[] };

function validTop(top: unknown): top is number {
    return typeof top === 'number' && Number.isFinite(top) && top >= 0 && top < 10_000_000;
}

function readHistory(storage: NavigationStorage | null | undefined): SearchHistory {
    const empty = { lastRoute: '/search', positions: [] };
    try {
        const raw = storage?.getItem(SEARCH_HISTORY_KEY);
        if (!raw || raw.length > 120_000) return empty;
        const saved: unknown = JSON.parse(raw);
        if (!saved || typeof saved !== 'object') return empty;
        const record = saved as { lastRoute?: unknown; positions?: unknown };
        const positions: SearchPosition[] = [];
        if (Array.isArray(record.positions)) {
            for (const value of record.positions.slice(-MAX_SAVED_SEARCHES)) {
                if (!value || typeof value !== 'object') continue;
                const position = value as { route?: unknown; top?: unknown };
                if (
                    typeof position.route === 'string' &&
                    isSearchRoute(position.route) &&
                    validTop(position.top)
                ) {
                    const previous = positions.findIndex((item) => item.route === position.route);
                    if (previous >= 0) positions.splice(previous, 1);
                    positions.push({ route: position.route, top: position.top });
                }
            }
        }
        return {
            lastRoute:
                typeof record.lastRoute === 'string' && isSearchRoute(record.lastRoute)
                    ? record.lastRoute
                    : '/search',
            positions
        };
    } catch {
        return empty;
    }
}

function writeHistory(storage: NavigationStorage | null | undefined, history: SearchHistory) {
    try {
        storage?.setItem(SEARCH_HISTORY_KEY, JSON.stringify(history));
    } catch {
        /* Search and navigation remain usable when browser storage is unavailable. */
    }
}

export function readSearchScroll(
    storage: NavigationStorage | null | undefined,
    route: string
): number {
    if (!isSearchRoute(route)) return 0;
    return readHistory(storage).positions.find((position) => position.route === route)?.top ?? 0;
}

export function saveSearchScroll(
    storage: NavigationStorage | null | undefined,
    route: string,
    top: number
): void {
    if (!isSearchRoute(route) || !validTop(top)) return;
    const history = readHistory(storage);
    history.positions = history.positions.filter((position) => position.route !== route);
    history.positions.push({ route, top });
    history.positions = history.positions.slice(-MAX_SAVED_SEARCHES);
    writeHistory(storage, history);
}

export function readLastSearchRoute(storage: NavigationStorage | null | undefined): string {
    return readHistory(storage).lastRoute;
}

export function rememberSearchRoute(
    storage: NavigationStorage | null | undefined,
    route: string
): void {
    if (!isSearchRoute(route)) return;
    const history = readHistory(storage);
    history.lastRoute = route;
    writeHistory(storage, history);
}
