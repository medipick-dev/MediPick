import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeFromLocation, isAppPath, internalNavigationTarget } from './navigation.ts';

const origin = 'https://medi-pick.example';
const currentHref = origin + '/search?query=seoul';
const location = (pathname, search = '', hash = '') => ({ pathname, search, hash });

test('clean page routes retain their query and ignore ordinary page fragments', () => {
    assert.equal(
        routeFromLocation(location('/search', '?query=seoul&department=01&page=2')),
        '/search?query=seoul&department=01&page=2'
    );
    assert.equal(
        routeFromLocation(location('/hospitals/JDQ4LzE%2BYQ%3D%3D', '?department=01')),
        '/hospitals/JDQ4LzE%2BYQ%3D%3D?department=01'
    );
    assert.equal(
        routeFromLocation(location('/mypage', '?withdrawal=complete', '#main-content')),
        '/mypage?withdrawal=complete'
    );
    assert.equal(
        routeFromLocation(location('/not-a-page', '?reason=missing')),
        '/not-a-page?reason=missing'
    );
});

test('only a root legacy hash route can replace the pathname', () => {
    assert.equal(
        routeFromLocation(location('/', '', '#/hospitals/hospital-1?department=01')),
        '/hospitals/hospital-1?department=01'
    );
    assert.equal(
        routeFromLocation(location('/search', '?query=seoul', '#/mypage')),
        '/search?query=seoul'
    );
    assert.equal(routeFromLocation(location('/', '?scene=map', '#main-content')), '/?scene=map');
    assert.equal(routeFromLocation(location('/', '', '')), '/');
});

test('unsafe legacy fragments cannot turn a root location into an external or ambiguous route', () => {
    for (const hash of [
        '#//evil.test/search',
        '#/\\evil.test/search',
        '#/search#extra',
        '#/search\n'
    ]) {
        assert.equal(routeFromLocation(location('/', '?scene=map', hash)), '/?scene=map', hash);
    }
});

test('legacy conversion preserves outer OAuth or withdrawal parameters and lets inner query values win', () => {
    const route = routeFromLocation(
        location(
            '/',
            '?socialError=access_denied&withdrawal=complete&query=old&tag=outer',
            '#/login?query=new&tag=one&tag=two'
        )
    );
    const [path, search] = route.split('?');
    const params = new URLSearchParams(search);
    assert.equal(path, '/login');
    assert.equal(params.get('socialError'), 'access_denied');
    assert.equal(params.get('withdrawal'), 'complete');
    assert.deepEqual(params.getAll('query'), ['new']);
    assert.deepEqual(params.getAll('tag'), ['one', 'two']);
    assert.equal(
        routeFromLocation(location('/', '?withdrawal=complete', '#/mypage')).split('?')[0],
        '/mypage'
    );
});

test('legacy search conversion keeps Unicode filter values and empty inner overrides', () => {
    const route = routeFromLocation(
        location(
            '/',
            '?query=old&region=old',
            '#/search?query=%EC%84%9C%EC%9A%B8+%EB%B3%91%EC%9B%90&region=&department=01'
        )
    );
    const params = new URLSearchParams(route.split('?')[1]);
    assert.equal(params.get('query'), '서울 병원');
    assert.equal(params.get('region'), '');
    assert.equal(params.get('department'), '01');
});

test('the application path allowlist owns hospital detail errors without claiming backend or unknown pages', () => {
    for (const path of [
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
        '/auth/social/callback',
        '/hospitals',
        '/hospitals/hospital-1',
        '/hospitals/JDQ4%2FYWJj%3D'
    ])
        assert.equal(isAppPath(path), true, path);
    for (const path of [
        '/searching',
        '/mypage/extra',
        '/admin/members/1',
        '/hospital/other',
        '/api/hospitals',
        '/oauth2/authorization/google',
        '/login/oauth2/code/google',
        '/assets/app.js',
        '/robots.txt',
        '/unknown',
        'https://evil.test/search',
        '//evil.test/search'
    ])
        assert.equal(isAppPath(path), false, path);
});

test('internal navigation accepts same-origin app links and resolves relative paths from the current page', () => {
    assert.equal(
        internalNavigationTarget('/search?query=seoul&page=2', origin, currentHref),
        '/search?query=seoul&page=2'
    );
    assert.equal(
        internalNavigationTarget(
            origin + '/hospitals/hospital-1?department=01',
            origin,
            currentHref
        ),
        '/hospitals/hospital-1?department=01'
    );
    assert.equal(
        internalNavigationTarget('likes', origin, origin + '/mypage/reviews'),
        '/mypage/likes'
    );
    assert.equal(
        internalNavigationTarget('../search?department=01', origin, origin + '/mypage/reviews'),
        '/search?department=01'
    );
});

test('same-origin legacy root links are normalized while native fragments remain untouched', () => {
    assert.equal(
        internalNavigationTarget('/#/search?department=01', origin, currentHref),
        '/search?department=01'
    );
    assert.equal(
        internalNavigationTarget(origin + '/#/hospitals/hospital-1', origin, currentHref),
        '/hospitals/hospital-1'
    );
    assert.equal(internalNavigationTarget('#/search', origin, origin + '/'), '/search');
    for (const href of [
        '#main-content',
        '/search#main-content',
        origin + '/#main-content',
        '#/search'
    ]) {
        assert.equal(internalNavigationTarget(href, origin, currentHref), null, href);
    }
    assert.equal(internalNavigationTarget('/#/unknown', origin, currentHref), null);
});

test('OAuth callbacks and backend routes remain native requests even when same-origin', () => {
    for (const href of [
        '/api/health',
        '/api/hospitals',
        '/oauth2/authorization/google',
        '/oauth2/authorization/kakao',
        '/login/oauth2/code/google?code=test&state=test',
        '/auth/social/callback?ticket=test',
        '/#/auth/social/callback?ticket=test'
    ])
        assert.equal(internalNavigationTarget(href, origin, currentHref), null, href);
});

test('external, credentialed, protocol-relative and malformed links are never intercepted', () => {
    for (const href of [
        'https://evil.test/search',
        'http://medi-pick.example/search',
        'https://medi-pick.example:444/search',
        '//medi-pick.example/search',
        '//evil.test/search',
        'https://user:secret@medi-pick.example/search',
        'javascript:alert(1)',
        'data:text/html,hello',
        'mailto:test@example.com',
        'tel:01012345678',
        'http://[invalid',
        '/unknown',
        '/assets/app.js',
        '/robots.txt'
    ])
        assert.equal(internalNavigationTarget(href, origin, currentHref), null, href);
});
