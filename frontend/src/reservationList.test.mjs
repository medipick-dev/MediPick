import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    reservationListParams,
    reservationDateError,
    availableReservationPage
} from './reservationList.ts';

test('reservation requests include server pagination and applied status/date filters', () => {
    const params = new URLSearchParams(
        reservationListParams('COMPLETED', 2, {
            from: '2026-11-01',
            to: '2026-11-30'
        })
    );
    assert.deepEqual(Object.fromEntries(params), {
        page: '2',
        size: '15',
        status: 'COMPLETED',
        from: '2026-11-01',
        to: '2026-11-30'
    });
    const all = new URLSearchParams(reservationListParams('ALL', 0, { from: '', to: '' }));
    assert.deepEqual(Object.fromEntries(all), { page: '0', size: '15' });
});

test('date filters allow open bounds and one-day ranges but reject reversed ranges', () => {
    assert.equal(reservationDateError({ from: '', to: '2026-11-30' }), '');
    assert.equal(reservationDateError({ from: '2026-11-30', to: '' }), '');
    assert.equal(reservationDateError({ from: '2026-11-30', to: '2026-11-30' }), '');
    assert.ok(reservationDateError({ from: '2026-12-01', to: '2026-11-30' }));
});

test('canceling the final item on the last page returns to the last available page', () => {
    assert.equal(availableReservationPage(2, 2), 1);
    assert.equal(availableReservationPage(0, 0), 0);
    assert.equal(availableReservationPage(1, 5), 1);
});
