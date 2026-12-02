import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    fetchAllHospitalPages,
    hospitalPageNumbers,
    HOSPITAL_SEARCH_PAGE_SIZE
} from './hospitalSearch.ts';

test('15-card search pages have a bounded pager with first, last and current pages', () => {
    assert.equal(HOSPITAL_SEARCH_PAGE_SIZE, 15);
    assert.deepEqual(hospitalPageNumbers(1, 1), [1]);
    assert.deepEqual(hospitalPageNumbers(2, 3), [1, 2, 3]);
    assert.deepEqual(hospitalPageNumbers(40, 80), [1, 'gap', 39, 40, 41, 'gap', 80]);
    assert.deepEqual(hospitalPageNumbers(80, 80), [1, 'gap', 78, 79, 80]);
});

test('full selectors retrieve hospitals beyond 1000 with bounded concurrency and stable page order', async () => {
    const count = 1237;
    const hospitals = Array.from({ length: count }, (_, i) => ({
        id: 'hospital-' + i,
        name: '병원 ' + i
    }));
    let active = 0,
        maximumActive = 0;
    const requested = [];
    const result = await fetchAllHospitalPages(async (page, pageSize) => {
        requested.push([page, pageSize]);
        active++;
        maximumActive = Math.max(maximumActive, active);
        await new Promise((resolve) => setTimeout(resolve, page % 3));
        active--;
        return {
            items: hospitals.slice((page - 1) * pageSize, page * pageSize),
            page,
            pageSize,
            total: count,
            totalPages: Math.ceil(count / pageSize),
            hasNext: page * pageSize < count,
            source: 'LIVE',
            message: '병원 정보'
        };
    });
    assert.equal(result.items.length, count);
    assert.deepEqual(
        result.items.map((h) => h.id),
        hospitals.map((h) => h.id)
    );
    assert.equal(result.items.at(-1).id, 'hospital-1236');
    assert.equal(result.message, '병원 정보');
    assert.equal(result.hasNext, false);
    assert.equal(new Set(requested.map(([page]) => page)).size, 13);
    assert.ok(requested.every(([, size]) => size === 100));
    assert.ok(maximumActive <= 3);
});

test('an incomplete full-selector request fails instead of presenting a silently truncated list', async () => {
    await assert.rejects(
        fetchAllHospitalPages(async (page) => {
            if (page === 2) throw new Error('page failed');
            return {
                items: [{ id: 'a' }],
                source: 'LIVE',
                total: 201,
                totalPages: 3,
                pageSize: 100,
                page
            };
        }),
        /page failed/
    );
});

test('empty and existing small preview responses remain usable without extra requests', async () => {
    for (const items of [[], [{ id: 'only-hospital' }]]) {
        let calls = 0;
        const result = await fetchAllHospitalPages(async () => {
            calls++;
            return { items, source: 'SAMPLE' };
        });
        assert.equal(calls, 1);
        assert.deepEqual(result.items, items);
    }
});
