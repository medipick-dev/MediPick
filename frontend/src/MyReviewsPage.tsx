import { useEffect, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
    AlertCircle,
    CalendarDays,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    Heart,
    LoaderCircle,
    MessageSquareText,
    RefreshCw
} from 'lucide-react';
import { api } from './api';
import type { ReviewPage, ReviewSort, User, VisitReview } from './api';
import { PublishedReviewItem, ReviewSortControl } from './HospitalReviews';
import './myReviews.css';

export type PersonalReviewScope = 'WRITTEN' | 'LIKED';

const reviewDayFormat = new Intl.DateTimeFormat('ko-KR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
    timeZone: 'Asia/Seoul'
});
const reviewDayKeyFormat = new Intl.DateTimeFormat('en', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Seoul'
});

function groupReviewsByDay(items: VisitReview[]) {
    const groups = new Map<string, { date: string; label: string; items: VisitReview[] }>();
    const seen = new Set<string>();
    for (const item of items) {
        const id = item.id + ':' + item.target;
        if (seen.has(id)) continue;
        seen.add(id);
        const createdAt = new Date(item.createdAt);
        const parts = reviewDayKeyFormat.formatToParts(createdAt);
        const date = ['year', 'month', 'day']
            .map((type) => parts.find((part) => part.type === type)?.value)
            .join('-');
        let group = groups.get(date);
        if (!group) {
            group = { date, label: reviewDayFormat.format(createdAt), items: [] };
            groups.set(date, group);
        }
        group.items.push(item);
    }
    return [...groups.values()].sort((a, b) => b.date.localeCompare(a.date));
}

function groupReviewsByHospital(items: VisitReview[]) {
    const hospitals = new Map<string, { key: string; name: string; items: VisitReview[] }>();
    for (const item of items) {
        const key = item.hospitalId || item.hospitalName || item.id;
        let hospital = hospitals.get(key);
        if (!hospital) {
            hospital = { key, name: item.hospitalName || '병원 정보 없음', items: [] };
            hospitals.set(key, hospital);
        }
        hospital.items.push(item);
    }
    for (const hospital of hospitals.values()) {
        hospital.items.sort(
            (a, b) => Number(a.target === 'DOCTOR') - Number(b.target === 'DOCTOR')
        );
    }
    return [...hospitals.values()];
}

export function MyReviewLinks() {
    return (
        <nav className="my-review-links" aria-label="나의 리뷰">
            <a href="/mypage/reviews">
                <MessageSquareText size={19} />
                <span>내가 작성한 리뷰</span>
                <ChevronRight size={16} />
            </a>
            <a href="/mypage/likes">
                <Heart size={19} />
                <span>좋아요한 리뷰</span>
                <ChevronRight size={16} />
            </a>
        </nav>
    );
}

export default function MyReviewsPage({ scope, user }: { scope: PersonalReviewScope; user: User }) {
    const written = scope === 'WRITTEN';
    return (
        <div className="page-wrap my-review-page">
            <a className="my-review-back" href="/mypage">
                <ChevronLeft size={16} />
                마이페이지
            </a>
            <header className="my-review-heading">
                <h1>{written ? '내가 작성한 리뷰' : '좋아요한 리뷰'}</h1>
                <a href={written ? '/mypage/likes' : '/mypage/reviews'}>
                    {written ? <Heart size={16} /> : <MessageSquareText size={16} />}
                    {written ? '좋아요한 리뷰' : '내가 작성한 리뷰'}
                    <ChevronRight size={14} />
                </a>
            </header>
            {written ? <WrittenReviews user={user} /> : <LikedReviews user={user} />}
        </div>
    );
}

function WrittenReviews({ user }: { user: User }) {
    const reviews = useInfiniteQuery({
        queryKey: ['my-reviews', user.id, 'WRITTEN', 'BY_DATE'],
        initialPageParam: 0,
        queryFn: ({ signal, pageParam }) =>
            api<ReviewPage>(
                '/members/me/reviews?' +
                    new URLSearchParams({
                        scope: 'WRITTEN',
                        sort: 'LATEST',
                        page: String(pageParam),
                        size: '10'
                    }),
                { signal }
            ),
        getNextPageParam: (last) => (last.hasNext ? last.page + 1 : undefined)
    });
    const groups = groupReviewsByDay(reviews.data?.pages.flatMap((page) => page.items) ?? []);
    return (
        <>
            <p className="my-review-date-guide">
                같은 날 작성한 병원·의료진 리뷰를 모았어요.<span>최근 작성일순</span>
            </p>
            {reviews.isPending && (
                <p className="loading" role="status">
                    <LoaderCircle className="spin" size={22} />
                    리뷰를 불러오고 있어요.
                </p>
            )}
            {reviews.isError && !reviews.isFetchNextPageError && (
                <div className="error-state" role="alert">
                    <AlertCircle size={22} />
                    <p>{reviews.error.message}</p>
                    <button
                        type="button"
                        className="button secondary small"
                        onClick={() => void reviews.refetch()}
                    >
                        <RefreshCw size={15} />
                        다시 시도
                    </button>
                </div>
            )}
            {!!groups.length && (
                <div className="my-review-days">
                    {groups.map((group) => (
                        <section
                            className="review-day"
                            key={group.date}
                            aria-labelledby={'review-day-' + group.date}
                        >
                            <header className="review-day-heading">
                                <h2 id={'review-day-' + group.date}>
                                    <CalendarDays size={18} aria-hidden="true" />
                                    <time dateTime={group.date}>{group.label}</time>
                                </h2>
                                <span>{group.items.length}개 리뷰</span>
                            </header>
                            <div className="review-day-hospitals">
                                {groupReviewsByHospital(group.items).map((hospital) => (
                                    <section
                                        className="review-hospital-group"
                                        key={hospital.key}
                                        aria-label={hospital.name + ' 리뷰'}
                                    >
                                        {hospital.items.every(
                                            (item) => item.target === 'DOCTOR'
                                        ) && (
                                            <h3 className="review-hospital-name">
                                                {hospital.name}
                                            </h3>
                                        )}
                                        <ul className="published-reviews review-day-items">
                                            {hospital.items.map((item) => (
                                                <PublishedReviewItem
                                                    key={item.id + ':' + item.target}
                                                    review={item}
                                                    user={user}
                                                    showContext
                                                    hideDate
                                                    hideAuthor
                                                    withinHospital
                                                />
                                            ))}
                                        </ul>
                                    </section>
                                ))}
                            </div>
                        </section>
                    ))}
                </div>
            )}
            {reviews.data && !groups.length && (
                <div className="my-reviews-empty">
                    <MessageSquareText size={28} />
                    <h2>아직 작성한 리뷰가 없어요.</h2>
                    <p>내 예약의 완료 내역에서 진료받은 병원과 의료진을 평가할 수 있어요.</p>
                    <a className="button outline small" href="/reservations">
                        내 예약 보기
                    </a>
                </div>
            )}
            {(reviews.hasNextPage || reviews.isFetchNextPageError) && (
                <div className="my-review-load-more">
                    {reviews.isFetchNextPageError && <p role="alert">{reviews.error.message}</p>}
                    <button
                        type="button"
                        className="button outline small"
                        disabled={reviews.isFetching}
                        onClick={() => void reviews.fetchNextPage()}
                    >
                        {reviews.isFetchingNextPage ? (
                            <>
                                <LoaderCircle className="spin" size={16} />
                                불러오는 중
                            </>
                        ) : reviews.isFetchNextPageError ? (
                            <>
                                <RefreshCw size={16} />
                                다시 시도
                            </>
                        ) : (
                            <>
                                이전 리뷰 더 보기
                                <ChevronDown size={16} />
                            </>
                        )}
                    </button>
                </div>
            )}
        </>
    );
}

function LikedReviews({ user }: { user: User }) {
    const [page, setPage] = useState(0);
    const [sort, setSort] = useState<ReviewSort>('LIKES');
    const scope = 'LIKED';
    const reviews = useQuery({
        queryKey: ['my-reviews', user.id, scope, sort, page],
        queryFn: ({ signal }) =>
            api<ReviewPage>(
                '/members/me/reviews?' +
                    new URLSearchParams({ scope, sort, page: String(page), size: '10' }),
                { signal }
            )
    });
    const result = reviews.data;

    useEffect(() => {
        // Removing the last liked review from a later page can shorten the list by one page.
        if (
            page > 0 &&
            result &&
            !reviews.isFetching &&
            !result.hasNext &&
            result.items.length === 0
        ) {
            setPage(page - 1);
        }
    }, [page, reviews.isFetching, result]);

    return (
        <>
            <div className="my-review-toolbar">
                <ReviewSortControl
                    value={sort}
                    onChange={(next) => {
                        setSort(next);
                        setPage(0);
                    }}
                />
            </div>
            {reviews.isPending && (
                <p className="loading" role="status">
                    <LoaderCircle className="spin" size={22} />
                    리뷰를 불러오고 있어요.
                </p>
            )}
            {reviews.isError && (
                <div className="error-state" role="alert">
                    <AlertCircle size={22} />
                    <p>{reviews.error.message}</p>
                    <button
                        type="button"
                        className="button secondary small"
                        onClick={() => void reviews.refetch()}
                    >
                        <RefreshCw size={15} />
                        다시 시도
                    </button>
                </div>
            )}
            {result &&
                (result.items.length ? (
                    <ul className="published-reviews my-review-list">
                        {result.items.map((item) => (
                            <PublishedReviewItem
                                key={item.id + ':' + item.target}
                                review={item}
                                user={user}
                                showContext
                            />
                        ))}
                    </ul>
                ) : (
                    page === 0 && (
                        <div className="my-reviews-empty">
                            <Heart size={28} />
                            <h2>아직 좋아요한 리뷰가 없어요.</h2>
                            <p>병원이나 의료진 리뷰에서 하트를 누르면 이곳에 모여요.</p>
                            <a className="button outline small" href="/search">
                                병원 찾기
                            </a>
                        </div>
                    )
                ))}
            {(page > 0 || result?.hasNext) && (
                <nav className="review-pagination" aria-label="리뷰 페이지">
                    <button
                        type="button"
                        className="button secondary small"
                        disabled={!page || reviews.isPending}
                        onClick={() => setPage(page - 1)}
                    >
                        <ChevronLeft size={15} />
                        이전
                    </button>
                    <span>{page + 1}페이지</span>
                    <button
                        type="button"
                        className="button secondary small"
                        disabled={!result?.hasNext || reviews.isPending}
                        onClick={() => setPage(page + 1)}
                    >
                        다음
                        <ChevronRight size={15} />
                    </button>
                </nav>
            )}
        </>
    );
}
