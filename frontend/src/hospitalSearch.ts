import type { HospitalResult } from './api';

export const HOSPITAL_SEARCH_PAGE_SIZE = 15;

/** Keep the current page and both ends reachable without an overflowing pager. */
export function hospitalPageNumbers(page: number, totalPages: number): Array<number | 'gap'> {
    const last = Math.max(1, Math.floor(totalPages));
    const current = Math.max(1, Math.min(last, Math.floor(page)));
    const visible = new Set([1, last]);
    const start = Math.max(1, Math.min(current - 1, last - 2));
    for (let n = start; n <= Math.min(last, start + 2); n++) visible.add(n);
    const result: Array<number | 'gap'> = [];
    for (const n of [...visible].sort((a, b) => a - b)) {
        const previous = result.at(-1);
        if (typeof previous === 'number' && n - previous > 1) result.push('gap');
        result.push(n);
    }
    return result;
}

/** Full-list selectors fetch every server page, using at most three concurrent requests. */
export async function fetchAllHospitalPages(
    fetchPage: (page: number, pageSize: number) => Promise<HospitalResult>
): Promise<HospitalResult> {
    const first = await fetchPage(1, 100);
    const totalPages =
        first.totalPages ??
        Math.ceil((first.total ?? first.items.length) / (first.pageSize ?? 100));
    if (totalPages <= 1) return first;
    const items = new Map(first.items.map((hospital) => [hospital.id, hospital]));
    for (let start = 2; start <= totalPages; start += 3) {
        const pages = await Promise.all(
            Array.from({ length: Math.min(3, totalPages - start + 1) }, (_, offset) =>
                fetchPage(start + offset, 100)
            )
        );
        for (const page of pages)
            for (const hospital of page.items) items.set(hospital.id, hospital);
    }
    return { ...first, items: [...items.values()], total: items.size, hasNext: false };
}
