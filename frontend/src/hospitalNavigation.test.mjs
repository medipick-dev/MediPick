import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    hospitalDetailRoute,
    parseHospitalDetailRoute,
    isHospitalDetailPath,
    isAuthReturnRoute,
    searchRoute,
    readSearchFilters,
    isSearchRoute,
    readSearchScroll,
    saveSearchScroll,
    readLastSearchRoute,
    rememberSearchRoute,
    readSearchPage,
    readSearchSort,
    resolveSearchEntryRoute
} from './hospitalNavigation.ts';

function storage() {
    const values = new Map();
    return {
        values,
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value)
    };
}

test('public hospital addresses round-trip HIRA reserved characters and Unicode IDs without private state', () => {
    for (const id of ['hospital-123', '서울병원', 'JDQ4MTAxLzE+YQ==', 'hira/a+b%?c#d']) {
        const route = hospitalDetailRoute(id, '01');
        assert.deepEqual(parseHospitalDetailRoute(route), { hospitalId: id, department: '01' });
        assert.equal(route.split('?')[0].split('/').length, 3);
        assert.equal(isAuthReturnRoute(route), true);
        assert.equal(route.includes('reservation'), false);
    }
    assert.deepEqual(parseHospitalDetailRoute(hospitalDetailRoute('hospital-1')), {
        hospitalId: 'hospital-1',
        department: ''
    });
    assert.equal(hospitalDetailRoute('hospital-1', 'unknown'), '/hospitals/hospital-1');
});

test('malformed and external detail addresses cannot become login return destinations', () => {
    for (const route of [
        'https://evil.test/hospitals/1',
        '//evil.test/hospitals/1',
        '/hospital/1',
        '/hospitals',
        '/hospitals/',
        '/hospitals/1/2',
        '/hospitals/%',
        '/hospitals/%E0%A4%A',
        '/hospitals/%00',
        '/hospitals/..',
        '/hospitals/%2E',
        '/hospitals/1#fragment',
        '/hospitals/1\n',
        '/hospitals/1?department=abc',
        '/hospitals/1?department=01&department=02',
        '/hospitals/' + 'a'.repeat(1025)
    ]) {
        assert.equal(parseHospitalDetailRoute(route), null, route);
        assert.equal(isAuthReturnRoute(route), false, route);
    }
    for (const id of ['', ' ', '..', '.', '\u0000', '\ud800', 'a'.repeat(1025), '병'.repeat(1024)])
        assert.throws(() => hospitalDetailRoute(id), TypeError);
    assert.equal(isHospitalDetailPath('/hospitals/%'), true);
    assert.equal(isHospitalDetailPath('/hospital'), false);
});

test('existing account destinations stay allowed while arbitrary routes remain denied', () => {
    for (const route of [
        '/booking',
        '/reservations',
        '/admin',
        '/admin/members',
        '/admin/hospital-refreshes',
        '/mypage',
        '/mypage/reviews',
        '/mypage/likes',
        '/hospital',
        '/chat'
    ]) {
        assert.equal(isAuthReturnRoute(route), true, route);
    }
    for (const route of [
        '/admin/anything',
        '/mypage?next=https://evil.test',
        '/chat?message=private-symptom',
        '/login',
        '/search',
        'javascript:alert(1)',
        '//evil.test'
    ]) {
        assert.equal(isAuthReturnRoute(route), false, route);
    }
});

test('search URLs preserve submitted filters, page and meaningful internal whitespace', () => {
    const route = searchRoute(
        { query: '  서울 대학교 & 병원  ', region: '  서울 종로구  ', department: ' 01 ' },
        3
    );
    assert.deepEqual(readSearchFilters(route), {
        query: '서울 대학교 & 병원',
        region: '서울 종로구',
        department: '01'
    });
    assert.equal(new URLSearchParams(route.split('?')[1]).get('page'), '3');
    assert.equal(searchRoute({ query: '', region: ' ', department: '' }), '/search?region=');
    assert.equal(searchRoute({ query: '', region: '', department: '' }, -1), '/search?region=');
    assert.equal(isSearchRoute('/search?query=서울&page=2'), true);
    for (const invalid of [
        '/searching',
        '/search/1',
        '//evil.test/search',
        '/search#fragment',
        '/search\n'
    ]) {
        assert.equal(isSearchRoute(invalid), false);
        assert.deepEqual(readSearchFilters(invalid), { query: '', region: '', department: '' });
    }
});

test('only a fresh bare search entry defaults to Seoul; explicit and restored searches remain intact', () => {
    const saved = storage();
    const initial = resolveSearchEntryRoute('/search', saved);
    assert.deepEqual(readSearchFilters(initial), { query: '', region: '서울', department: '' });
    assert.equal(readSearchPage(initial), 1);
    assert.equal(readSearchSort(initial), 'RATING');
    for (const route of [
        '/search?region=',
        '/search?query=한마음',
        '/search?department=05',
        '/search?region=인천&page=4'
    ]) {
        assert.equal(resolveSearchEntryRoute(route, saved), route);
    }
    const previous = searchRoute({ query: '한마음', region: '인천', department: '05' }, 4);
    rememberSearchRoute(saved, previous);
    saveSearchScroll(saved, previous, 1700);
    assert.equal(resolveSearchEntryRoute('/search', saved), previous);
    assert.equal(readSearchScroll(saved, previous), 1700);
    const all = searchRoute({ query: '', region: '', department: '' }, 2);
    rememberSearchRoute(saved, all);
    assert.equal(resolveSearchEntryRoute('/search', saved), all);
    rememberSearchRoute(saved, '/search');
    assert.equal(resolveSearchEntryRoute('/search', saved), '/search?region=');
});

test('invalid page input cannot create an invalid API page or override search filters', () => {
    for (const value of [
        '',
        '0',
        '-1',
        '1.5',
        'Infinity',
        'NaN',
        '01',
        '2147483648',
        '9007199254740993'
    ]) {
        assert.equal(readSearchPage('/search?region=서울&page=' + value), 1);
    }
    assert.equal(readSearchPage('/search?region=서울&page=37'), 37);
    assert.equal(readSearchPage('/unrelated?page=2'), 1);
});

test('search sort defaults to rating and round-trips both supported choices with filters and page', () => {
    const filters = { query: '서울 대학교 병원', region: '서울', department: '05' };
    for (const sort of ['RATING', 'REVIEWS']) {
        const route = searchRoute(filters, 4, sort);
        assert.equal(new URLSearchParams(route.split('?')[1]).get('sort'), sort);
        assert.equal(readSearchSort(route), sort);
        assert.equal(readSearchPage(route), 4);
        assert.deepEqual(readSearchFilters(route), filters);
    }
    for (const route of [
        '/search',
        '/search?region=서울',
        '/search?sort=invalid',
        '/search?sort=NAME',
        '/search?sort=REVIEWS%20',
        '/other?sort=REVIEWS'
    ]) {
        assert.equal(readSearchSort(route), 'RATING');
    }
});

test('sort changes reset the page without losing filters, while paging and filters retain sort', () => {
    const initial = searchRoute({ query: '병원', region: '인천', department: '05' }, 4, 'RATING');
    const changed = searchRoute(readSearchFilters(initial), 1, 'REVIEWS');
    assert.deepEqual(readSearchFilters(changed), readSearchFilters(initial));
    assert.equal(readSearchSort(changed), 'REVIEWS');
    assert.equal(readSearchPage(changed), 1);
    const nextPage = searchRoute(readSearchFilters(changed), 2, readSearchSort(changed));
    assert.equal(readSearchSort(nextPage), 'REVIEWS');
    const newFilters = searchRoute(
        { ...readSearchFilters(nextPage), region: '' },
        1,
        readSearchSort(nextPage)
    );
    assert.equal(readSearchSort(newFilters), 'REVIEWS');
    assert.equal(readSearchFilters(newFilters).region, '');
    assert.equal(readSearchPage(newFilters), 1);
});

test('history restores independent sort, page and scroll states rather than overwriting one order with another', () => {
    const saved = storage(),
        filters = { query: '병원', region: '인천', department: '05' };
    const ratingPage = searchRoute(filters, 3, 'RATING'),
        reviewsPage = searchRoute(filters, 3, 'REVIEWS');
    rememberSearchRoute(saved, ratingPage);
    saveSearchScroll(saved, ratingPage, 850);
    rememberSearchRoute(saved, reviewsPage);
    saveSearchScroll(saved, reviewsPage, 1250);
    assert.equal(resolveSearchEntryRoute('/search', saved), reviewsPage);
    assert.equal(readSearchScroll(saved, ratingPage), 850);
    assert.equal(readSearchScroll(saved, reviewsPage), 1250);
    assert.equal(readSearchSort(readLastSearchRoute(saved)), 'REVIEWS');
});

test('search conditions and scroll stay separate for each URL, including page', () => {
    const saved = storage();
    const first = searchRoute({ query: '서울', region: '서울', department: '01' }, 1);
    const second = searchRoute({ query: '서울', region: '서울', department: '01' }, 2);
    rememberSearchRoute(saved, first);
    saveSearchScroll(saved, first, 1234.5);
    rememberSearchRoute(saved, second);
    saveSearchScroll(saved, second, 345);
    assert.equal(readSearchScroll(saved, first), 1234.5);
    assert.equal(readSearchScroll(saved, second), 345);
    assert.equal(readLastSearchRoute(saved), second);
    saveSearchScroll(saved, second, 0);
    assert.equal(readSearchScroll(saved, second), 0);
    assert.equal(readSearchScroll(saved, '/search'), 0);
});

test('scroll history retains only the 20 latest updated searches', () => {
    const saved = storage();
    for (let i = 0; i < 25; i++) saveSearchScroll(saved, '/search?query=' + i, 100 + i);
    assert.equal(readSearchScroll(saved, '/search?query=4'), 0);
    assert.equal(readSearchScroll(saved, '/search?query=5'), 105);
    saveSearchScroll(saved, '/search?query=5', 500);
    saveSearchScroll(saved, '/search?query=25', 125);
    assert.equal(readSearchScroll(saved, '/search?query=6'), 0);
    assert.equal(readSearchScroll(saved, '/search?query=5'), 500);
    const state = JSON.parse([...saved.values.values()][0]);
    assert.equal(state.positions.length, 20);
});

test('invalid scroll values and unrelated routes cannot overwrite a valid return state', () => {
    const saved = storage();
    rememberSearchRoute(saved, '/search?department=01');
    saveSearchScroll(saved, '/search?department=01', 600);
    for (const invalid of [NaN, Infinity, -1, 10_000_000, '200'])
        saveSearchScroll(saved, '/search?department=01', invalid);
    for (const invalid of ['https://evil.test', '/search/anything', '/hospitals/1']) {
        rememberSearchRoute(saved, invalid);
        saveSearchScroll(saved, invalid, 100);
    }
    assert.equal(readLastSearchRoute(saved), '/search?department=01');
    assert.equal(readSearchScroll(saved, '/search?department=01'), 600);
});

test('missing, corrupted or blocked session storage never breaks navigation', () => {
    const blocked = {
        getItem() {
            throw new Error('denied');
        },
        setItem() {
            throw new Error('quota');
        }
    };
    for (const saved of [undefined, null, blocked]) {
        assert.equal(readLastSearchRoute(saved), '/search');
        assert.equal(readSearchScroll(saved, '/search'), 0);
        assert.doesNotThrow(() => rememberSearchRoute(saved, '/search'));
        assert.doesNotThrow(() => saveSearchScroll(saved, '/search', 20));
    }
    const saved = storage();
    saveSearchScroll(saved, '/search', 20);
    const key = [...saved.values.keys()][0];
    for (const raw of [
        'invalid JSON',
        'null',
        '[]',
        '"bad"',
        JSON.stringify({ lastRoute: '//evil.test', positions: [{ route: '/search', top: -9 }] })
    ]) {
        saved.values.set(key, raw);
        assert.equal(readLastSearchRoute(saved), '/search');
        assert.equal(readSearchScroll(saved, '/search'), 0);
    }
});
