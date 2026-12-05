export const RESERVATION_PAGE_SIZE = 15;
export type ReservationDateRange = { from: string; to: string };

export function reservationListParams(status: string, page: number, range: ReservationDateRange) {
    const params = new URLSearchParams({ page: String(page), size: String(RESERVATION_PAGE_SIZE) });
    if (status && status !== 'ALL') params.set('status', status);
    if (range.from) params.set('from', range.from);
    if (range.to) params.set('to', range.to);
    return params.toString();
}

export function reservationDateError(range: ReservationDateRange) {
    return range.from && range.to && range.from > range.to
        ? '종료일은 시작일과 같거나 늦어야 해요.'
        : '';
}

export function availableReservationPage(page: number, totalPages: number) {
    return Math.min(page, Math.max(0, totalPages - 1));
}
