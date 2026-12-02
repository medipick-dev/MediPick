import { useEffect, useId, useLayoutEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ChevronRight, Heart, PenLine, Star } from 'lucide-react';
import {
    api,
    type Doctor,
    type Hospital,
    type ReviewPage,
    type ReviewRating,
    type ReviewSort,
    type ReviewTarget,
    type User
} from '../api';
import { ReviewSortControl } from '../HospitalReviews';
import HomeReviewPreview from './HomeReviewPreview';
import { observeFilmHeight } from './filmLayout';
import usePreviewEnvironment, { PREVIEW_HOLD_MS } from './usePreviewEnvironment';
import './review-scenes.css';

type Props = {
    hospital?: Hospital;
    doctor?: Doctor;
    phase: number;
    controlsReady: boolean;
    user: User | null;
    onLogin: () => void;
    goToChapter: (chapter: number) => void;
};

function AverageScore({ score, onstage }: { score: number; onstage: boolean }) {
    const environment = usePreviewEnvironment();
    const [tenths, setTenths] = useState(0);
    const final = score.toFixed(1);
    const target = Math.round(Number(final) * 10);
    const playing = onstage && environment === 'visible';

    useLayoutEffect(() => {
        if (!playing || target === 0) return;
        let frame: number;
        let hold: number;
        function start() {
            setTenths(0);
            const startTime = performance.now();
            function advance(now: number) {
                const elapsed = Math.min(1, Math.max(0, (now - startTime) / 1350));
                const eased = 1 - (1 - elapsed) ** 2;
                setTenths(Math.floor(target * eased));
                if (elapsed < 1) frame = requestAnimationFrame(advance);
                else hold = window.setTimeout(start, PREVIEW_HOLD_MS);
            }
            frame = requestAnimationFrame(advance);
        }
        start();
        return () => {
            cancelAnimationFrame(frame);
            window.clearTimeout(hold);
        };
    }, [playing, target]);

    return (
        <strong>
            {playing && target > 0 ? (Math.min(tenths, target) / 10).toFixed(1) : final}
        </strong>
    );
}

function RatingCard({
    target,
    name,
    rating,
    onstage,
    onClick
}: {
    target: string;
    name?: string;
    rating?: ReviewRating;
    onstage: boolean;
    onClick: () => void;
}) {
    const starGradient = useId();
    const descriptionId = useId();
    const count = rating?.reviewCount;
    const average = rating?.averageRating;
    const score = count && typeof average === 'number' && Number.isFinite(average) ? average : null;
    const next = target + ' 선택';
    return (
        <button
            type="button"
            className="vr-rating-card"
            onClick={onClick}
            aria-label={name ? name + ' ' + target + ' 리뷰 보기' : next}
            aria-describedby={descriptionId}
        >
            <span className="vr-card-type">{target} 리뷰</span>
            <strong className="vr-card-name">
                {name || (target === '병원' ? '시설과 이용 경험' : '진료와 설명')}
            </strong>
            <span className="sr-only" id={descriptionId}>
                {score != null
                    ? '평균 별점 5점 만점에 ' + score.toFixed(1) + '점'
                    : '별점 정보 없음'}
            </span>
            <span className="vr-score" aria-hidden="true">
                <Star
                    className="vr-score-star"
                    aria-hidden="true"
                    strokeWidth={1.35}
                    data-rated={score != null}
                    style={{ fill: score != null ? 'url(#' + starGradient + ')' : 'none' }}
                >
                    {score != null && (
                        <defs>
                            <linearGradient id={starGradient} x1="0%" y1="0%" x2="82%" y2="100%">
                                <stop offset="0%" stopColor="#d9e8fa" />
                                <stop offset="43%" stopColor="#88addd" />
                                <stop offset="46%" stopColor="#c7dcf5" />
                                <stop offset="57%" stopColor="#77a0d4" />
                                <stop offset="100%" stopColor="#517fb8" />
                            </linearGradient>
                        </defs>
                    )}
                </Star>
                {score != null ? (
                    <AverageScore score={score} onstage={onstage} />
                ) : (
                    <strong>—</strong>
                )}
                {score != null && <small> / 5</small>}
            </span>
            <span className="vr-card-foot">
                {!name
                    ? next
                    : count != null
                      ? '리뷰 ' + count.toLocaleString('ko-KR') + '개'
                      : '리뷰 보기'}{' '}
                <ChevronRight size={15} aria-hidden="true" />
            </span>
        </button>
    );
}

export default function VisitReviewScenes({
    hospital,
    doctor,
    phase,
    controlsReady,
    user,
    onLogin,
    goToChapter
}: Props) {
    const [target, setTarget] = useState<ReviewTarget>('HOSPITAL');
    const [sort, setSort] = useState<ReviewSort>('LIKES');
    const [playPreview, setPlayPreview] = useState(true);
    useEffect(() => {
        if (phase !== 7) setPlayPreview(true);
    }, [phase]);
    const doctorId = target === 'DOCTOR' ? doctor?.id : undefined;
    const hospitalId = hospital?.id;
    const reviews = useQuery({
        queryKey: [
            'hospital-reviews',
            hospitalId,
            user?.id ?? null,
            target,
            doctorId ?? null,
            sort,
            0
        ],
        enabled: phase >= 6 && !!hospitalId,
        staleTime: 120_000,
        queryFn: () => {
            const params = new URLSearchParams({ target, sort, page: '0', size: '10' });
            if (doctorId) params.set('doctorId', doctorId);
            return api<ReviewPage>(
                `/hospitals/${encodeURIComponent(hospitalId!)}/reviews?${params}`
            );
        }
    });
    const firstReview = reviews.data?.items[0];
    const isPersonal = user?.role !== 'HOSPITAL';
    function readTarget(next: ReviewTarget) {
        setTarget(next);
        goToChapter(7);
    }

    return (
        <>
            <section
                className="sc-pane sc-reviews-stage"
                data-film-page="reviews"
                inert={phase !== 6 || !controlsReady}
                aria-label="병원과 의료진 별점"
            >
                <div
                    className="ls-stack vr-stage"
                    ref={observeFilmHeight}
                    data-film-measure="reviews-panel"
                >
                    <div className="vr-ratings" data-film-anchor="reviews">
                        <RatingCard
                            target="병원"
                            name={hospital?.name}
                            rating={hospital}
                            onstage={phase === 6}
                            onClick={() => (hospital ? readTarget('HOSPITAL') : goToChapter(2))}
                        />
                        <RatingCard
                            target="의료진"
                            name={doctor?.name}
                            rating={doctor}
                            onstage={phase === 6}
                            onClick={() =>
                                doctor ? readTarget('DOCTOR') : goToChapter(hospital ? 4 : 2)
                            }
                        />
                    </div>
                    {isPersonal && (
                        <a className="vr-scene-link" href="/reservations?tab=completed">
                            <PenLine size={16} />내 예약에서 리뷰 작성 <ArrowRight size={16} />
                        </a>
                    )}
                </div>
            </section>
            <section
                className="sc-pane sc-likes-stage"
                data-film-page="likes"
                inert={phase !== 7 || !controlsReady}
                aria-label="방문자 리뷰와 좋아요"
            >
                <div
                    className="ls-stack vr-stage"
                    ref={observeFilmHeight}
                    data-film-measure="likes-panel"
                >
                    <div className="vr-reader" data-film-anchor="likes">
                        <header className="vr-reader-header">
                            <h3>{hospital?.name || '방문자 리뷰'}</h3>
                            {hospital && (
                                <ReviewSortControl
                                    value={sort}
                                    onChange={(next) => {
                                        setPlayPreview(false);
                                        setSort(next);
                                    }}
                                />
                            )}
                        </header>
                        {hospital && (
                            <div
                                className="vr-targets"
                                role="group"
                                aria-label="읽을 리뷰 선택"
                                onClickCapture={() => setPlayPreview(true)}
                            >
                                <button
                                    type="button"
                                    aria-pressed={target === 'HOSPITAL'}
                                    onClick={() => setTarget('HOSPITAL')}
                                >
                                    병원 리뷰
                                </button>
                                <button
                                    type="button"
                                    aria-pressed={target === 'DOCTOR'}
                                    onClick={() => setTarget('DOCTOR')}
                                >
                                    {doctor ? doctor.name + ' 의료진' : '의료진 리뷰'}
                                </button>
                            </div>
                        )}
                        {firstReview ? (
                            <ul className="published-reviews vr-published">
                                <HomeReviewPreview
                                    key={firstReview.target + firstReview.id + (user?.id ?? '')}
                                    review={firstReview}
                                    user={user}
                                    onLogin={onLogin}
                                    onstage={phase === 7 && controlsReady}
                                    play={playPreview}
                                    onPlayChange={setPlayPreview}
                                />
                            </ul>
                        ) : reviews.isError ? (
                            <p role="status" className="vr-status">
                                {'리뷰를 불러오지 못했어요. '}
                                <button type="button" onClick={() => void reviews.refetch()}>
                                    다시 시도
                                </button>
                            </p>
                        ) : !hospital ? (
                            <button
                                className="vr-status-button"
                                type="button"
                                onClick={() => goToChapter(2)}
                            >
                                방문자 리뷰를 볼 병원 선택 <ArrowRight size={15} />
                            </button>
                        ) : (
                            <p role="status" className="vr-status">
                                {reviews.isPending
                                    ? '방문자 리뷰를 불러오고 있어요.'
                                    : '아직 등록된 리뷰가 없어요.'}
                            </p>
                        )}
                    </div>
                    {isPersonal && (
                        <nav className="vr-library-links" aria-label="내 리뷰 모아보기">
                            <a className="vr-scene-link" href="/mypage/reviews">
                                <PenLine size={16} />
                                내가 쓴 리뷰 <ChevronRight size={15} />
                            </a>
                            <a className="vr-scene-link" href="/mypage/likes">
                                <Heart size={16} />
                                좋아요한 리뷰 <ChevronRight size={15} />
                            </a>
                        </nav>
                    )}
                </div>
            </section>
        </>
    );
}
