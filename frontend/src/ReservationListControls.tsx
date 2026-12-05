import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReservationPage } from './api';
import { hospitalPageNumbers } from './hospitalSearch';
import { reservationDateError } from './reservationList';
import type { ReservationDateRange } from './reservationList';
import './reservationList.css';

export function ReservationDateFilter({
    range,
    onChange
}: {
    range: ReservationDateRange;
    onChange: (range: ReservationDateRange) => void;
}) {
    const [draft, setDraft] = useState(range);
    useEffect(() => setDraft(range), [range]);
    const error = reservationDateError(draft);
    return (
        <form
            className="reservation-date-filter"
            onSubmit={(event) => {
                event.preventDefault();
                if (!error) onChange(draft);
            }}
        >
            <label className="field">
                진료 시작일
                <input
                    type="date"
                    value={draft.from}
                    onChange={(event) => setDraft({ ...draft, from: event.target.value })}
                />
            </label>
            <label className="field">
                진료 종료일
                <input
                    type="date"
                    value={draft.to}
                    onChange={(event) => setDraft({ ...draft, to: event.target.value })}
                />
            </label>
            <div className="reservation-filter-actions">
                <button className="button primary small" type="submit" disabled={!!error}>
                    조회
                </button>
                <button
                    className="button outline small"
                    type="button"
                    disabled={!draft.from && !draft.to && !range.from && !range.to}
                    onClick={() => {
                        setDraft({ from: '', to: '' });
                        onChange({ from: '', to: '' });
                    }}
                >
                    전체 기간
                </button>
            </div>
            {error && (
                <p className="reservation-filter-error" role="alert">
                    {error}
                </p>
            )}
        </form>
    );
}

export function ReservationPagination({
    result,
    page,
    pending,
    onChange
}: {
    result: ReservationPage<unknown> | undefined;
    page: number;
    pending: boolean;
    onChange: (page: number) => void;
}) {
    if (!result || !result.total) return null;
    const totalPages = Math.max(1, result.totalPages);
    return (
        <nav className="reservation-pagination" aria-label="예약 목록 페이지">
            <span className="reservation-page-total">총 {result.total.toLocaleString()}건</span>
            <div className="reservation-page-buttons">
                <button
                    className="button outline small"
                    aria-label="이전 예약 페이지"
                    disabled={pending || page === 0}
                    onClick={() => onChange(page - 1)}
                >
                    <ChevronLeft size={17} />
                </button>
                {hospitalPageNumbers(page + 1, totalPages).map((number, index) =>
                    number === 'gap' ? (
                        <span className="reservation-page-gap" key={'gap-' + index}>
                            …
                        </span>
                    ) : (
                        <button
                            key={number}
                            className={`button small ${number === page + 1 ? 'primary' : 'outline'}`}
                            aria-label={`${number}페이지`}
                            aria-current={number === page + 1 ? 'page' : undefined}
                            disabled={pending}
                            onClick={() => onChange(number - 1)}
                        >
                            {number}
                        </button>
                    )
                )}
                <button
                    className="button outline small"
                    aria-label="다음 예약 페이지"
                    disabled={pending || !result.hasNext}
                    onClick={() => onChange(page + 1)}
                >
                    <ChevronRight size={17} />
                </button>
            </div>
            <span className="reservation-page-position">
                {page + 1} / {totalPages}페이지
            </span>
        </nav>
    );
}
