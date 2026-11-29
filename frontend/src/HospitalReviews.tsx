import {useEffect, useId, useRef, useState} from 'react';
import type {FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {CheckCircle2, ChevronLeft, ChevronRight, LoaderCircle, PenLine, Star} from 'lucide-react';
import {api, ApiError, dateLabel, timeLabel} from './api';
import type {Reservation} from './api';
import Dialog from './Dialog';
import './hospitalReviews.css';

const REVIEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const COMMENT_LIMIT = 50;
const scores = [1, 2, 3, 4, 5];
const reviewTargets = ['HOSPITAL', 'DOCTOR'] as const;
type ReviewTarget = typeof reviewTargets[number];
const targetName = {HOSPITAL:'병원', DOCTOR:'의료진'};
const submittedField = {HOSPITAL:'hospitalReviewSubmitted', DOCTOR:'doctorReviewSubmitted'} as const;
const dateFormat = new Intl.DateTimeFormat('ko-KR', {year:'numeric', month:'long', day:'numeric', timeZone:'Asia/Seoul'});

type VisitReview = {
  id: string;
  target: ReviewTarget;
  doctorId?: string;
  doctorName: string;
  rating: number;
  isCombinedReview?: boolean;
  comment: string;
  createdAt: string;
};
type ReviewPage = {items: VisitReview[]; page: number; hasNext: boolean};

function hasReview(reservation: Reservation, target: ReviewTarget) {
  return reservation[submittedField[target]] ?? reservation.reviewSubmitted ?? false;
}

function RatingField({label, value, onChange, disabled}: {
  label: string; value: number; onChange: (score: number) => void; disabled: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="review-rating-field" disabled={disabled}>
      <legend>{label}</legend>
      <div className="review-stars">
        {scores.map(score => (
          <label className="review-star-option" key={score}>
            <input type="radio" name={name} value={score} aria-label={score + '점'}
              checked={value === score} onChange={() => onChange(score)} required/>
            <Star size={29} className={score <= value ? 'filled' : ''} aria-hidden="true"/>
          </label>
        ))}
        <span className="review-score-text" aria-hidden="true">{value ? value + '점' : '선택'}</span>
      </div>
    </fieldset>
  );
}

export function CompletedReviewAction({reservation, userId, notify}: {
  reservation: Reservation; userId: string; notify: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const [openTarget, setOpenTarget] = useState<ReviewTarget | null>(null);
  const [now, setNow] = useState(Date.now);
  const start = Date.parse(reservation.completedAt ?? '');
  const deadline = start + REVIEW_WINDOW_MS;
  const eligible = now >= start && now < deadline;
  const allSubmitted = reviewTargets.every(target => hasReview(reservation, target));
  useEffect(() => {
    if (allSubmitted || !Number.isFinite(start)) return;
    const boundary = now < start ? start : deadline;
    if (boundary <= now) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(0, boundary - Date.now())));
    return () => window.clearTimeout(timer);
  }, [start, deadline, now, allSubmitted]);

  function saved(target: ReviewTarget) {
    queryClient.setQueryData<{items: Reservation[]}>(['reservations', userId], previous => previous && ({
      items: previous.items.map(item => item.id === reservation.id ? {...item, [submittedField[target]]:true} : item),
    }));
    setOpenTarget(null);
    void queryClient.invalidateQueries({queryKey:['hospital-reviews', reservation.hospitalId]});
    void queryClient.invalidateQueries({queryKey:['reservations', userId]});
    void queryClient.invalidateQueries({queryKey:['hospitals']});
    void queryClient.invalidateQueries({queryKey:['hospital', reservation.hospitalId]});
    void queryClient.invalidateQueries({queryKey:['doctors', reservation.hospitalId]});
    notify(targetName[target] + ' 리뷰를 등록했어요.');
  }

  return (
    <div className="reservation-actions completed-review-action">
      {reviewTargets.map(target => {
        const title = targetName[target] + ' 리뷰';
        if (hasReview(reservation, target)) return (
          <span key={target} className="review-written"><CheckCircle2 size={16} aria-hidden="true"/>{title} 작성 완료</span>
        );
        if (!eligible) return <small key={target}>{title} {now >= deadline ? '작성 기간 종료' : '작성 불가'}</small>;
        return (
          <button key={target} className="button outline small" onClick={() => {setNow(Date.now()); setOpenTarget(target);}}>
            <PenLine size={15} aria-hidden="true"/>{title} 작성
          </button>
        );
      })}
      {eligible && !allSubmitted && <small className="review-deadline">{dateLabel(new Date(deadline).toISOString())} {timeLabel(new Date(deadline).toISOString())}까지</small>}
      {openTarget && !hasReview(reservation, openTarget) && createPortal(
        <ReviewEditor key={openTarget} reservation={reservation} target={openTarget} deadline={deadline} eligible={eligible}
          close={() => setOpenTarget(null)} saved={() => saved(openTarget)}
          refresh={() => void queryClient.invalidateQueries({queryKey:['reservations', userId]})}/>,
        document.body,
      )}
    </div>
  );
}

function ReviewEditor({reservation, target, deadline, eligible, close, saved, refresh}: {
  reservation: Reservation; target: ReviewTarget; deadline: number; eligible: boolean; close: () => void;
  saved: () => void; refresh: () => void;
}) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const inFlight = useRef(false);
  const commentId = useId();
  const count = Array.from(comment).length;
  const save = useMutation({
    mutationFn: () => api<VisitReview>(`/reservations/${encodeURIComponent(reservation.id)}/review`, {
      method:'POST', body:JSON.stringify({target, rating, comment}),
    }),
    onSuccess: saved,
    onError: error => {
      if (error instanceof ApiError && error.status === 409) refresh();
    },
    onSettled: () => { inFlight.current = false; },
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
      <p className="review-visit"><strong>{reservation.hospitalName}</strong>
        {target === 'DOCTOR' && <><br/>{reservation.departmentName} · {reservation.doctorName}</>}
      </p>
      <form className="review-form" onSubmit={submit}>
        <RatingField label={targetName[target] + ' 별점'} value={rating} onChange={setRating} disabled={save.isPending || !eligible}/>
        <div>
          <div className="review-comment-label">
            <label htmlFor={commentId}>리뷰 내용 (선택)</label>
            <span id={commentId + '-count'}>{count} / {COMMENT_LIMIT}자</span>
          </div>
          <textarea id={commentId} aria-describedby={commentId + '-count'} rows={3} value={comment}
            placeholder="방문 경험을 남겨 주세요." disabled={save.isPending || !eligible}
            onChange={event => setComment(Array.from(event.target.value).slice(0, COMMENT_LIMIT).join(''))}/>
        </div>
        {!eligible && <p className="notice error" role="alert">진료 완료 후 7일이 지나 리뷰 작성 기간이 종료됐어요.</p>}
        {save.isError && <p className="notice error" role="alert">{save.error.message}</p>}
        <div className="dialog-actions">
          <button type="button" className="button secondary" disabled={save.isPending} onClick={dismiss}>닫기</button>
          <button type="submit" className="button primary" disabled={!eligible || !rating || save.isPending}>
            {save.isPending ? <><LoaderCircle className="spin" size={16}/>등록 중</> : '리뷰 등록'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function PublishedScore({label, score}: {label: string; score: number}) {
  return (
    <span className="published-score">
      <span className="sr-only">{label} 별점 5점 만점에 {score}점</span>
      <span aria-hidden="true" className="published-stars">{scores.map(n =>
        <Star key={n} size={15} className={n <= score ? 'filled' : ''}/>
      )}</span>
      <strong aria-hidden="true">{score}<small> / 5</small></strong>
    </span>
  );
}

type HospitalReviewsProps = {
  hospitalId: string;
  initialDoctor?: {id: string; name: string};
};

export function HospitalReviews({hospitalId, initialDoctor}: HospitalReviewsProps) {
  const [target, setTarget] = useState<ReviewTarget>(initialDoctor ? 'DOCTOR' : 'HOSPITAL');
  const [doctor, setDoctor] = useState(initialDoctor);
  const [page, setPage] = useState(0);
  const tabId = useId();
  const filteredDoctor = target === 'DOCTOR' ? doctor : undefined;
  const reviews = useQuery({
    queryKey:['hospital-reviews', hospitalId, target, filteredDoctor?.id ?? null, page],
    queryFn:() => {
      const params = new URLSearchParams({target, page: String(page), size: '10'});
      if (filteredDoctor) params.set('doctorId', filteredDoctor.id);
      return api<ReviewPage>(`/hospitals/${encodeURIComponent(hospitalId)}/reviews?${params}`);
    },
  });
  const result = reviews.data;
  function selectTarget(next: ReviewTarget) {
    if (next === target) return;
    setTarget(next);
    setPage(0);
  }
  function showDoctorReviews(id?: string, name = '') {
    setDoctor(id ? {id, name} : undefined);
    setPage(0);
    document.getElementById(tabId + '-panel')?.focus();
  }

  return (
    <section className="panel hospital-reviews" id="hospital-reviews" tabIndex={-1} aria-label="방문자 리뷰">
      <h2>방문자 리뷰</h2>
      <div className="review-target-tabs" role="tablist" aria-label="리뷰 대상">
        {reviewTargets.map(value => (
          <button key={value} type="button" role="tab" id={tabId + value} aria-controls={tabId + '-panel'}
            aria-selected={value === target} tabIndex={value === target ? 0 : -1} onClick={() => selectTarget(value)}
            onKeyDown={event => {
              let next: ReviewTarget;
              if (event.key === 'Home') next = 'HOSPITAL';
              else if (event.key === 'End') next = 'DOCTOR';
              else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') next = value === 'HOSPITAL' ? 'DOCTOR' : 'HOSPITAL';
              else return;
              event.preventDefault();
              selectTarget(next);
              document.getElementById(tabId + next)?.focus();
            }}>
            {targetName[value]} 리뷰
          </button>
        ))}
      </div>
      <div role="tabpanel" id={tabId + '-panel'} aria-labelledby={tabId + target} tabIndex={0}>
      {filteredDoctor && <div className="review-doctor-filter">
        <strong>{filteredDoctor.name} 의료진 리뷰</strong>
        <button type="button" className="text-button" onClick={() => showDoctorReviews()}>전체 의료진 보기</button>
      </div>}
      {reviews.isPending && <p className="muted" role="status">리뷰를 불러오고 있어요.</p>}
      {reviews.isError && <div className="notice error" role="alert">
        <span>{reviews.error.message}</span>
        <button className="text-button" onClick={() => void reviews.refetch()}>다시 시도</button>
      </div>}
      {result && <>
        {result.items.length === 0 ? <p className="muted">아직 등록된 {targetName[target]} 리뷰가 없어요.</p> : (
          <ul className="published-reviews">
            {result.items.map(review => (
              <li key={review.id}>
                <div className="published-review-heading">
                  <div className="published-review-byline">
                    {target === 'DOCTOR' && (!filteredDoctor && review.doctorId
                      ? <button type="button" className="review-doctor-name" aria-label={review.doctorName + ' 의료진 리뷰 보기'}
                        onClick={() => showDoctorReviews(review.doctorId, review.doctorName)}>
                        {review.doctorName} 의료진<ChevronRight size={15} aria-hidden="true"/>
                      </button>
                      : <strong>{review.doctorName} 의료진</strong>)}
                    <PublishedScore label={targetName[target]} score={review.rating}/>
                  </div>
                  <time dateTime={review.createdAt}>{dateFormat.format(new Date(review.createdAt))}</time>
                </div>
                {review.isCombinedReview && <small className="muted">병원·의료진 통합 리뷰</small>}
                {review.comment && <p className="published-review-comment">{review.comment}</p>}
              </li>
            ))}
          </ul>
        )}
      </>}
      {(page > 0 || result?.hasNext) && (
        <nav className="review-pagination" aria-label="리뷰 페이지">
          <button className="button secondary small" disabled={page === 0} onClick={() => setPage(page - 1)}>
            <ChevronLeft size={15} aria-hidden="true"/>이전
          </button>
          <span>{page + 1}페이지</span>
          <button className="button secondary small" disabled={!result?.hasNext} onClick={() => setPage(page + 1)}>
            다음<ChevronRight size={15} aria-hidden="true"/>
          </button>
        </nav>
      )}
      </div>
    </section>
  );
}
