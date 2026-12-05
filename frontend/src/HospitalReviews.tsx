import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { InfiniteData } from '@tanstack/react-query';
import {
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    CircleX,
    Heart,
    LoaderCircle,
    PenLine,
    Star
} from 'lucide-react';
import { api, ApiError, dateLabel, timeLabel } from './api';
import type {
    Reservation,
    ReviewLike,
    ReviewPage,
    ReviewSort,
    ReviewTarget,
    User,
    VisitReview
} from './api';
import Dialog from './Dialog';
import './hospitalReviews.css';

const REVIEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const COMMENT_LIMIT = 50;
const scores = [1, 2, 3, 4, 5];
const reviewTargets = ['HOSPITAL', 'DOCTOR'] as const;
const targetName = { HOSPITAL: '병원', DOCTOR: '의료진' };
const submittedField = {
    HOSPITAL: 'hospitalReviewSubmitted',
    DOCTOR: 'doctorReviewSubmitted'
} as const;
const dateFormat = new Intl.DateTimeFormat('ko-KR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'Asia/Seoul'
});

function hasReview(reservation: Reservation, target: ReviewTarget) {
    return reservation[submittedField[target]] ?? reservation.reviewSubmitted ?? false;
}

function RatingField({
    label,
    value,
    onChange,
    disabled
}: {
    label: string;
    value: number;
    onChange: (score: number) => void;
    disabled: boolean;
}) {
    const name = useId();
    return (
        <fieldset className="review-rating-field" disabled={disabled}>
            <legend>{label}</legend>
            <div className="review-stars">
                {scores.map((score) => (
                    <label className="review-star-option" key={score}>
                        <input
                            type="radio"
                            name={name}
                            value={score}
                            aria-label={score + '점'}
                            checked={value === score}
                            onChange={() => onChange(score)}
                            required
                        />
                        <Star
                            size={29}
                            className={score <= value ? 'filled' : ''}
                            aria-hidden="true"
                        />
                    </label>
                ))}
                <span className="review-score-text" aria-hidden="true">
                    {value ? value + '점' : '선택'}
                </span>
            </div>
        </fieldset>
    );
}

export function CompletedReviewAction({
    reservation,
    userId,
    notify
}: {
    reservation: Reservation;
    userId: string;
    notify: (message: string) => void;
}) {
    const queryClient = useQueryClient();
    const [openTarget, setOpenTarget] = useState<ReviewTarget | null>(null);
    const [now, setNow] = useState(Date.now);
    const start = Date.parse(reservation.completedAt ?? '');
    const deadline = start + REVIEW_WINDOW_MS;
    const eligible = now >= start && now < deadline;
    const allSubmitted = reviewTargets.every((target) => hasReview(reservation, target));
    useEffect(() => {
        if (allSubmitted || !Number.isFinite(start)) return;
        const boundary = now < start ? start : deadline;
        if (boundary <= now) return;
        const timer = window.setTimeout(
            () => setNow(Date.now()),
            Math.min(2_147_483_647, Math.max(0, boundary - Date.now()))
        );
        return () => window.clearTimeout(timer);
    }, [start, deadline, now, allSubmitted]);

    function saved(target: ReviewTarget) {
        queryClient.setQueriesData<{ items: Reservation[] }>(
            { queryKey: ['reservations', userId] },
            (previous) =>
                previous && {
                    ...previous,
                    items: previous.items.map((item) =>
                        item.id === reservation.id
                            ? { ...item, [submittedField[target]]: true }
                            : item
                    )
                }
        );
        setOpenTarget(null);
        void queryClient.invalidateQueries({
            queryKey: ['hospital-reviews', reservation.hospitalId]
        });
        void queryClient.invalidateQueries({ queryKey: ['my-reviews', userId] });
        void queryClient.invalidateQueries({ queryKey: ['reservations', userId] });
        void queryClient.invalidateQueries({ queryKey: ['hospitals'] });
        void queryClient.invalidateQueries({ queryKey: ['hospital', reservation.hospitalId] });
        void queryClient.invalidateQueries({ queryKey: ['doctors', reservation.hospitalId] });
        notify(targetName[target] + ' 리뷰를 등록했어요.');
    }

    return (
        <div className="reservation-actions completed-review-action">
            <div className="review-action-stack">
                {reviewTargets.map((target) => {
                    const title = targetName[target] + ' 리뷰';
                    if (hasReview(reservation, target))
                        return (
                            <span
                                key={target}
                                className="review-written review-action-row"
                                data-review-target={target}
                            >
                                <CheckCircle2 size={16} aria-hidden="true" />
                                <span>{title} 작성 완료</span>
                            </span>
                        );
                    if (!eligible)
                        return (
                            <span
                                key={target}
                                className="review-unavailable review-action-row"
                                data-review-target={target}
                            >
                                <CircleX size={16} aria-hidden="true" />
                                <span>{title} 작성 불가</span>
                            </span>
                        );
                    return (
                        <button
                            key={target}
                            className="button outline small review-action-row"
                            data-review-target={target}
                            onClick={() => {
                                setNow(Date.now());
                                setOpenTarget(target);
                            }}
                        >
                            <PenLine size={16} aria-hidden="true" />
                            <span>{title} 작성</span>
                        </button>
                    );
                })}
            </div>
            {eligible && !allSubmitted && (
                <small className="review-deadline">
                    {dateLabel(new Date(deadline).toISOString())}{' '}
                    {timeLabel(new Date(deadline).toISOString())}까지
                </small>
            )}
            {now >= deadline && !allSubmitted && (
                <small className="review-deadline">리뷰 작성 기간 종료</small>
            )}
            {openTarget &&
                !hasReview(reservation, openTarget) &&
                createPortal(
                    <ReviewEditor
                        key={openTarget}
                        reservation={reservation}
                        target={openTarget}
                        deadline={deadline}
                        eligible={eligible}
                        close={() => setOpenTarget(null)}
                        saved={() => saved(openTarget)}
                        refresh={() =>
                            void queryClient.invalidateQueries({
                                queryKey: ['reservations', userId]
                            })
                        }
                    />,
                    document.body
                )}
        </div>
    );
}

function ReviewEditor({
    reservation,
    target,
    deadline,
    eligible,
    close,
    saved,
    refresh
}: {
    reservation: Reservation;
    target: ReviewTarget;
    deadline: number;
    eligible: boolean;
    close: () => void;
    saved: () => void;
    refresh: () => void;
}) {
    const [rating, setRating] = useState(0);
    const [comment, setComment] = useState('');
    const inFlight = useRef(false);
    const commentId = useId();
    const count = Array.from(comment).length;
    const save = useMutation({
        mutationFn: () =>
            api<VisitReview>(`/reservations/${encodeURIComponent(reservation.id)}/review`, {
                method: 'POST',
                body: JSON.stringify({ target, rating, comment })
            }),
        onSuccess: saved,
        onError: (error) => {
            if (error instanceof ApiError && error.status === 409) refresh();
        },
        onSettled: () => {
            inFlight.current = false;
        }
    });

    function dismiss() {
        if (!inFlight.current) close();
    }

    function submit(event: FormEvent) {
        event.preventDefault();
        if (!eligible || Date.now() >= deadline || !rating || inFlight.current) return;
        inFlight.current = true;
        save.mutate();
    }

    return (
        <Dialog title={targetName[target] + ' 리뷰 작성'} close={dismiss} className="review-dialog">
            <p className="review-visit">
                <strong>{reservation.hospitalName}</strong>
                {target === 'DOCTOR' && (
                    <>
                        <br />
                        {reservation.departmentName} · {reservation.doctorName}
                    </>
                )}
            </p>
            <form className="review-form" onSubmit={submit}>
                <RatingField
                    label={targetName[target] + ' 별점'}
                    value={rating}
                    onChange={setRating}
                    disabled={save.isPending || !eligible}
                />
                <div>
                    <div className="review-comment-label">
                        <label htmlFor={commentId}>리뷰 내용 (선택)</label>
                        <span id={commentId + '-count'}>
                            {count} / {COMMENT_LIMIT}자
                        </span>
                    </div>
                    <textarea
                        id={commentId}
                        aria-describedby={commentId + '-count'}
                        rows={3}
                        value={comment}
                        placeholder="방문 경험을 남겨 주세요."
                        disabled={save.isPending || !eligible}
                        onChange={(event) =>
                            setComment(
                                Array.from(event.target.value).slice(0, COMMENT_LIMIT).join('')
                            )
                        }
                    />
                </div>
                {!eligible && (
                    <p className="notice error" role="alert">
                        진료 완료 후 7일이 지나 리뷰 작성 기간이 종료됐어요.
                    </p>
                )}
                {save.isError && (
                    <p className="notice error" role="alert">
                        {save.error.message}
                    </p>
                )}
                <div className="dialog-actions">
                    <button
                        type="button"
                        className="button secondary"
                        disabled={save.isPending}
                        onClick={dismiss}
                    >
                        닫기
                    </button>
                    <button
                        type="submit"
                        className="button primary"
                        disabled={!eligible || !rating || save.isPending}
                    >
                        {save.isPending ? (
                            <>
                                <LoaderCircle className="spin" size={16} />
                                등록 중
                            </>
                        ) : (
                            '리뷰 등록'
                        )}
                    </button>
                </div>
            </form>
        </Dialog>
    );
}

function PublishedScore({ label, score }: { label: string; score: number }) {
    return (
        <span className="published-score">
            <span className="sr-only">
                {label} 별점 5점 만점에 {score}점
            </span>
            <span aria-hidden="true" className="published-stars">
                {scores.map((n) => (
                    <Star key={n} size={15} className={n <= score ? 'filled' : ''} />
                ))}
            </span>
            <strong aria-hidden="true">
                {score}
                <small> / 5</small>
            </strong>
        </span>
    );
}

export function ReviewSortControl({
    value,
    onChange
}: {
    value: ReviewSort;
    onChange: (sort: ReviewSort) => void;
}) {
    return (
        <div className="review-sort" role="group" aria-label="리뷰 정렬">
            <button
                type="button"
                aria-pressed={value === 'LIKES'}
                onClick={() => onChange('LIKES')}
            >
                좋아요순
            </button>
            <button
                type="button"
                aria-pressed={value === 'LATEST'}
                onClick={() => onChange('LATEST')}
            >
                최신순
            </button>
        </div>
    );
}

function ReviewLikeButton({
    review,
    user,
    onLogin
}: {
    review: VisitReview;
    user: User | null;
    onLogin?: () => void;
}) {
    const queryClient = useQueryClient();
    const [loginPrompt, setLoginPrompt] = useState(false);
    const inFlight = useRef(false);
    const liked = !!user && !!review.likedByMe;
    const count = review.likeCount ?? 0;
    const memberOnly = !!user && (user.role === 'HOSPITAL' || user.profileComplete === false);
    const unavailable = review.hospitalAvailable === false && !liked;
    const like = useMutation({
        mutationFn: (desired: boolean) =>
            api<ReviewLike>(
                `/reviews/${encodeURIComponent(review.id)}/like?target=${review.target}`,
                { method: desired ? 'PUT' : 'DELETE' }
            ),
        onSuccess: (state) => {
            if (!user) return;
            // A legacy review can have one public ID but two independently liked targets.
            const matches = (item: VisitReview) =>
                item.id === state.id && item.target === state.target;
            const update = (page?: ReviewPage) =>
                !page || !page.items.some(matches)
                    ? page
                    : {
                          ...page,
                          items: page.items.map((item) =>
                              matches(item) ? { ...item, ...state } : item
                          )
                      };
            queryClient.setQueriesData<ReviewPage>(
                {
                    predicate: ({ queryKey }) =>
                        queryKey[0] === 'hospital-reviews' && queryKey[2] === user.id
                },
                update
            );
            queryClient.setQueriesData<ReviewPage | InfiniteData<ReviewPage>>(
                { queryKey: ['my-reviews', user.id] },
                (data) => {
                    if (!data) return data;
                    return 'pages' in data
                        ? { ...data, pages: data.pages.map((page) => update(page)!) }
                        : update(data);
                }
            );
            if (!state.likedByMe) {
                queryClient.setQueriesData<ReviewPage>(
                    { queryKey: ['my-reviews', user.id, 'LIKED'] },
                    (page) =>
                        page?.items.some(matches)
                            ? { ...page, items: page.items.filter((item) => !matches(item)) }
                            : page
                );
            }
        },
        onSettled: async () => {
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['hospital-reviews'] }),
                queryClient.invalidateQueries({ queryKey: ['my-reviews', user?.id] })
            ]);
            inFlight.current = false;
        }
    });

    function toggle() {
        if (!user) {
            setLoginPrompt(true);
            return;
        }
        if (memberOnly || unavailable || inFlight.current) return;
        inFlight.current = true;
        like.mutate(!liked);
    }

    const hint = memberOnly
        ? '가입을 완료한 개인회원이 좋아요를 누를 수 있어요.'
        : unavailable
          ? '현재 이 병원 리뷰에는 새 좋아요를 남길 수 없어요.'
          : liked
            ? '좋아요 취소'
            : '좋아요';
    return (
        <div className="review-like">
            <button
                type="button"
                className="review-like-button"
                aria-label={`좋아요 ${count}개`}
                title={hint}
                aria-pressed={liked}
                aria-busy={like.isPending}
                disabled={memberOnly || unavailable || like.isPending}
                onClick={toggle}
            >
                <Heart size={16} aria-hidden="true" />
                <span>{count}</span>
            </button>
            {like.isError && (
                <small className="review-like-error" role="alert">
                    {like.error.message}
                </small>
            )}
            {loginPrompt &&
                !user &&
                createPortal(
                    <Dialog
                        title="좋아요를 누르려면 로그인해 주세요"
                        close={() => setLoginPrompt(false)}
                    >
                        <p className="dialog-copy">
                            로그인하면 마이페이지에서 좋아요한 리뷰를 다시 볼 수 있어요.
                        </p>
                        <div className="dialog-actions">
                            <button
                                type="button"
                                className="button secondary"
                                onClick={() => setLoginPrompt(false)}
                            >
                                닫기
                            </button>
                            {onLogin && (
                                <button
                                    type="button"
                                    className="button primary"
                                    onClick={() => {
                                        setLoginPrompt(false);
                                        onLogin();
                                    }}
                                >
                                    로그인하기
                                </button>
                            )}
                        </div>
                    </Dialog>,
                    document.body
                )}
        </div>
    );
}

type PublishedReviewItemProps = {
    review: VisitReview;
    user: User | null;
    onLogin?: () => void;
    showContext?: boolean;
    hideDate?: boolean;
    hideAuthor?: boolean;
    withinHospital?: boolean;
    onShowDoctor?: (id: string, name: string) => void;
    commentContent?: ReactNode;
    renderLike?: (button: ReactNode) => ReactNode;
};

export function PublishedReviewItem({
    review,
    user,
    onLogin,
    showContext,
    hideDate = false,
    hideAuthor = false,
    withinHospital = false,
    onShowDoctor,
    commentContent,
    renderLike
}: PublishedReviewItemProps) {
    const { doctorId } = review;
    const doctorName = review.target === 'DOCTOR' ? review.doctorName : undefined;
    const likedAt = showContext ? review.likedAt : undefined;
    const displayDate = likedAt || review.createdAt;
    const likeButton = (
        <ReviewLikeButton key={user?.id ?? 'guest'} review={review} user={user} onLogin={onLogin} />
    );
    return (
        <li>
            {showContext && (
                <div className="published-review-context">
                    <strong>
                        {withinHospital && review.target === 'DOCTOR'
                            ? doctorName || '의료진'
                            : review.hospitalName}
                    </strong>
                    <span>
                        {doctorName && !withinHospital
                            ? doctorName + ' 의료진 리뷰'
                            : targetName[review.target] + ' 리뷰'}
                    </span>
                    {review.hospitalAvailable === false && <small>병원 상세 정보 없음</small>}
                </div>
            )}
            {doctorName && onShowDoctor && (
                <div className="published-review-context">
                    {doctorId ? (
                        <button
                            type="button"
                            className="review-doctor-name"
                            aria-label={doctorName + ' 의료진 리뷰 보기'}
                            onClick={() => onShowDoctor(doctorId, doctorName)}
                        >
                            {doctorName} 의료진
                            <ChevronRight size={15} aria-hidden="true" />
                        </button>
                    ) : (
                        <strong>{doctorName} 의료진</strong>
                    )}
                </div>
            )}
            <div className="published-review-heading">
                <div className="published-review-byline">
                    {!hideAuthor && (
                        <strong className="review-author">
                            <span className="sr-only">작성자 </span>
                            {review.authorNameMasked || '익명'}
                        </strong>
                    )}
                    <PublishedScore label={targetName[review.target]} score={review.rating} />
                </div>
                {!hideDate && (
                    <time dateTime={displayDate}>
                        {likedAt && '좋아요한 날 · '}
                        {dateFormat.format(new Date(displayDate))}
                    </time>
                )}
            </div>
            {review.isCombinedReview && <small className="muted">병원·의료진 통합 리뷰</small>}
            {review.comment && (
                <p className="published-review-comment">{commentContent ?? review.comment}</p>
            )}
            {renderLike ? renderLike(likeButton) : likeButton}
        </li>
    );
}

type HospitalReviewsProps = {
    hospitalId: string;
    initialDoctor?: { id: string; name: string };
    user: User | null;
    onLogin: () => void;
};

export function HospitalReviews({
    hospitalId,
    initialDoctor,
    user,
    onLogin
}: HospitalReviewsProps) {
    const [target, setTarget] = useState<ReviewTarget>(initialDoctor ? 'DOCTOR' : 'HOSPITAL');
    const [doctor, setDoctor] = useState(initialDoctor);
    const [page, setPage] = useState(0);
    const [sort, setSort] = useState<ReviewSort>('LIKES');
    const tabId = useId();
    const filteredDoctor = target === 'DOCTOR' ? doctor : undefined;
    const reviews = useQuery({
        queryKey: [
            'hospital-reviews',
            hospitalId,
            user?.id ?? null,
            target,
            filteredDoctor?.id ?? null,
            sort,
            page
        ],
        queryFn: () => {
            const params = new URLSearchParams({ target, sort, page: String(page), size: '10' });
            if (filteredDoctor) params.set('doctorId', filteredDoctor.id);
            return api<ReviewPage>(
                `/hospitals/${encodeURIComponent(hospitalId)}/reviews?${params}`
            );
        }
    });
    const result = reviews.data;
    function selectTarget(next: ReviewTarget) {
        if (next === target) return;
        setTarget(next);
        setPage(0);
    }
    function showDoctorReviews(id?: string, name = '') {
        setDoctor(id ? { id, name } : undefined);
        setPage(0);
        document.getElementById(tabId + '-panel')?.focus();
    }

    return (
        <section
            className="panel hospital-reviews"
            id="hospital-reviews"
            tabIndex={-1}
            aria-label="방문자 리뷰"
        >
            <div className="review-list-title">
                <h2>방문자 리뷰</h2>
                <ReviewSortControl
                    value={sort}
                    onChange={(next) => {
                        if (sort !== next) {
                            setSort(next);
                            setPage(0);
                        }
                    }}
                />
            </div>
            <div className="review-target-tabs" role="tablist" aria-label="리뷰 대상">
                {reviewTargets.map((value) => (
                    <button
                        key={value}
                        type="button"
                        role="tab"
                        id={tabId + value}
                        aria-controls={tabId + '-panel'}
                        aria-selected={value === target}
                        tabIndex={value === target ? 0 : -1}
                        onClick={() => selectTarget(value)}
                        onKeyDown={(event) => {
                            let next: ReviewTarget;
                            if (event.key === 'Home') next = 'HOSPITAL';
                            else if (event.key === 'End') next = 'DOCTOR';
                            else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
                                next = value === 'HOSPITAL' ? 'DOCTOR' : 'HOSPITAL';
                            else return;
                            event.preventDefault();
                            selectTarget(next);
                            document.getElementById(tabId + next)?.focus();
                        }}
                    >
                        {targetName[value]} 리뷰
                    </button>
                ))}
            </div>
            <div
                role="tabpanel"
                id={tabId + '-panel'}
                aria-labelledby={tabId + target}
                tabIndex={0}
            >
                {filteredDoctor && (
                    <div className="review-doctor-filter">
                        <strong>{filteredDoctor.name} 의료진 리뷰</strong>
                        <button
                            type="button"
                            className="text-button"
                            onClick={() => showDoctorReviews()}
                        >
                            전체 의료진 보기
                        </button>
                    </div>
                )}
                {reviews.isPending && (
                    <p className="muted" role="status">
                        리뷰를 불러오고 있어요.
                    </p>
                )}
                {reviews.isError && (
                    <div className="notice error" role="alert">
                        <span>{reviews.error.message}</span>
                        <button className="text-button" onClick={() => void reviews.refetch()}>
                            다시 시도
                        </button>
                    </div>
                )}
                {result && (
                    <>
                        {result.items.length === 0 ? (
                            <p className="muted">아직 등록된 {targetName[target]} 리뷰가 없어요.</p>
                        ) : (
                            <ul className="published-reviews">
                                {result.items.map((review) => (
                                    <PublishedReviewItem
                                        key={review.id}
                                        review={review}
                                        user={user}
                                        onLogin={onLogin}
                                        onShowDoctor={
                                            filteredDoctor ? undefined : showDoctorReviews
                                        }
                                    />
                                ))}
                            </ul>
                        )}
                    </>
                )}
                {(page > 0 || result?.hasNext) && (
                    <nav className="review-pagination" aria-label="리뷰 페이지">
                        <button
                            className="button secondary small"
                            disabled={page === 0}
                            onClick={() => setPage(page - 1)}
                        >
                            <ChevronLeft size={15} aria-hidden="true" />
                            이전
                        </button>
                        <span>{page + 1}페이지</span>
                        <button
                            className="button secondary small"
                            disabled={!result?.hasNext}
                            onClick={() => setPage(page + 1)}
                        >
                            다음
                            <ChevronRight size={15} aria-hidden="true" />
                        </button>
                    </nav>
                )}
            </div>
        </section>
    );
}
