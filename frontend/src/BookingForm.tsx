import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck2, Check, ChevronRight, Clock3, LoaderCircle } from 'lucide-react';
import {
    api,
    ApiError,
    dateLabel,
    DEPARTMENTS,
    departmentName,
    queryString,
    timeLabel,
    today
} from './api';
import type { Doctor, Hospital, Reservation, Slot, User } from './api';
import type { BookingDraft } from './medipick/flow';
import { DoctorPortrait } from './medipick/FilmVisual';
import HospitalDetailLayout from './HospitalDetailLayout';
import ReviewRatingSummary from './ReviewRatingSummary';

export type BookingSelection = {
    hospital: Hospital;
    department: string;
    reservation?: Reservation;
    draft?: BookingDraft;
    origin?: 'chat';
};
type Props = {
    selection: BookingSelection;
    onDraft: (department: string, draft: BookingDraft) => void;
    user: User | null;
    login: () => void;
    onDone: (reservation: Reservation) => void;
    onBack?: () => void;
    variant?: 'detail' | 'chat';
    onCancel?: () => void;
    onBusy?: (busy: boolean) => void;
};
type Submission = { slotId: string; key: string; startAt: string };
function Loading({ text = '불러오는 중이에요' }: { text?: string }) {
    return (
        <p className="loading" role="status">
            <LoaderCircle className="spin" size={20} />
            {text}
        </p>
    );
}
function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: string }) {
    return (
        <div className={'notice ' + tone} role={tone === 'error' ? 'alert' : 'status'}>
            {children}
        </div>
    );
}
function ErrorState({ error, retry }: { error: Error | null; retry: () => unknown }) {
    return (
        <div className="chat-error" role="alert">
            <p>{error?.message || '정보를 불러오지 못했어요.'}</p>
            <button className="text-button" type="button" onClick={retry}>
                다시 시도
            </button>
        </div>
    );
}

export default function BookingForm({
    selection,
    onDraft,
    user,
    login,
    onDone,
    onBack,
    variant = 'detail',
    onCancel,
    onBusy
}: Props) {
    const queryClient = useQueryClient();
    const chat = variant === 'chat';
    const [step, setStep] = useState<'doctor' | 'schedule' | 'confirm'>(
        selection.draft?.slotId ? 'confirm' : selection.draft?.doctorId ? 'schedule' : 'doctor'
    );
    const active = useRef(false);
    const alive = useRef(true);
    const busyCallback = useRef(onBusy);
    busyCallback.current = onBusy;
    useEffect(() => {
        alive.current = true;
        return () => {
            alive.current = false;
            busyCallback.current?.(false);
        };
    }, []);
    const department = selection.department;
    const doctorId = selection.draft?.doctorId ?? selection.reservation?.doctorId ?? '';
    const date = selection.draft?.date || today(1);
    const slotId = selection.draft?.slotId || '';
    const [confirmed, setConfirmed] = useState(false);
    const [idempotency, setIdempotency] = useState(crypto.randomUUID());
    const [uncertain, setUncertain] = useState<Submission | null>(null);
    const uncertainRef = useRef<Submission | null>(null);
    const hospitalQuery = useQuery({
        queryKey: ['hospital', selection.hospital.id],
        queryFn: () => api<Hospital>(`/hospitals/${encodeURIComponent(selection.hospital.id)}`)
    });
    const hospital = hospitalQuery.data || selection.hospital;
    const doctors = useQuery({
        queryKey: ['doctors', hospital.id, department],
        queryFn: () =>
            api<{ items: Doctor[] }>(
                `/hospitals/${encodeURIComponent(hospital.id)}/doctors?department=${encodeURIComponent(department)}`
            )
    });
    const slots = useQuery({
        queryKey: ['slots', doctorId, date],
        queryFn: () => api<{ items: Slot[] }>(`/slots?${queryString({ doctorId, date })}`),
        enabled: !!doctorId
    });
    const doctor = doctors.data?.items.find((d) => d.id === doctorId);
    const slot = slots.data?.items.find(
        (s) => s.id === slotId && !s.closed && s.remaining > 0 && new Date(s.startAt) > new Date()
    );
    const save = useMutation({
        mutationFn: async (request: Submission) => {
            const reservation = await api<Reservation>(
                selection.reservation
                    ? `/reservations/${selection.reservation.id}`
                    : '/reservations',
                {
                    method: selection.reservation ? 'PATCH' : 'POST',
                    headers: { 'Idempotency-Key': request.key },
                    body: JSON.stringify({ slotId: request.slotId })
                }
            );
            if (!reservation?.id || !reservation.startAt)
                throw new ApiError(200, '예약 응답을 확인하지 못했어요.');
            return reservation;
        },
        onSuccess: (reservation) => {
            uncertainRef.current = null;
            setUncertain(null);
            void queryClient.invalidateQueries({ queryKey: ['slots'] });
            void queryClient.invalidateQueries({ queryKey: ['reservations'] });
            if (alive.current) onDone(reservation);
        },
        onError: (error, request) => {
            const unknown =
                !(error instanceof ApiError) ||
                error.status === 0 ||
                error.status === 408 ||
                error.status >= 500 ||
                (error.status >= 200 && error.status < 300);
            uncertainRef.current = unknown ? request : null;
            setUncertain(uncertainRef.current);
            if (!unknown) {
                setConfirmed(false);
                void queryClient.invalidateQueries({ queryKey: ['slots', doctorId, date] });
            }
        },
        onSettled: () => {
            active.current = false;
            busyCallback.current?.(!!uncertainRef.current);
        }
    });
    const locked = save.isPending || !!uncertain;
    useEffect(() => {
        busyCallback.current?.(locked);
    }, [locked]);
    function submit() {
        if (
            active.current ||
            locked ||
            slots.isFetching ||
            !user ||
            user.role === 'HOSPITAL' ||
            !doctor ||
            !slot ||
            !confirmed ||
            hospitalQuery.isError
        )
            return;
        active.current = true;
        busyCallback.current?.(true);
        save.mutate({ slotId: slot.id, key: idempotency, startAt: slot.startAt });
    }
    function retryUncertain() {
        if (
            active.current ||
            save.isPending ||
            !uncertainRef.current ||
            !user ||
            user.role === 'HOSPITAL'
        )
            return;
        active.current = true;
        save.mutate(uncertainRef.current);
    }

    function changeDraft(
        nextDepartment: string,
        nextDoctorId: string,
        nextDate: string,
        nextSlotId?: string
    ) {
        if (active.current || uncertainRef.current) return;
        onDraft(nextDepartment, { doctorId: nextDoctorId, date: nextDate, slotId: nextSlotId });
        setConfirmed(false);
        setIdempotency(crypto.randomUUID());
        save.reset();
    }
    const departmentOptions = hospital.departments?.length ? hospital.departments : DEPARTMENTS;
    const content = (openDoctorReviews: (doctor: Doctor) => void) => (
        <div className="detail-booking-grid">
            {chat && (
                <div className="chat-booking-heading">
                    <h3>{hospital.name} 예약</h3>
                    <p>
                        {step === 'doctor'
                            ? '의료진을 선택해 주세요.'
                            : step === 'schedule'
                              ? '진료 날짜와 시간을 선택해 주세요.'
                              : '예약 내용을 확인한 뒤 확정해 주세요.'}
                    </p>
                </div>
            )}
            <div className="detail-booking-main">
                {(!chat || step === 'doctor') && (
                    <section
                        className="detail-booking-section"
                        aria-labelledby="detail-doctors-title"
                    >
                        <div className="detail-section-head">
                            <h2 id="detail-doctors-title">의료진 선택</h2>
                            <label className="detail-department">
                                <span>진료과</span>
                                <select
                                    disabled={locked}
                                    value={department}
                                    onChange={(event) => changeDraft(event.target.value, '', date)}
                                >
                                    {!departmentOptions.some((d) => d.code === department) && (
                                        <option value={department}>
                                            {departmentName(department)}
                                        </option>
                                    )}
                                    {departmentOptions.map((d) => (
                                        <option key={d.code} value={d.code}>
                                            {d.name}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        </div>
                        {doctors.isLoading ? (
                            <Loading />
                        ) : doctors.isError ? (
                            <ErrorState error={doctors.error} retry={() => doctors.refetch()} />
                        ) : doctors.data?.items.length ? (
                            <div className="detail-doctors">
                                {doctors.data.items.map((d, index) => (
                                    <article className="detail-doctor-card" key={d.id}>
                                        <button
                                            type="button"
                                            className="detail-doctor"
                                            aria-pressed={doctorId === d.id}
                                            disabled={locked}
                                            aria-label={d.name + ' 의료진 선택'}
                                            onClick={() => {
                                                changeDraft(department, d.id, date);
                                                if (chat) setStep('schedule');
                                            }}
                                        >
                                            <span className="detail-portrait" aria-hidden="true">
                                                <DoctorPortrait index={index} />
                                            </span>
                                            <span className="detail-doctor-info">
                                                <strong>{d.name}</strong>
                                                <span className="detail-specialty">
                                                    {d.isVirtual && '가상 의료진 · '}
                                                    {d.specialty ||
                                                        departmentName(d.departmentCode)}
                                                </span>
                                            </span>
                                            <span className="detail-choice" aria-hidden="true">
                                                {doctorId === d.id && <Check size={13} />}
                                            </span>
                                        </button>
                                        {!chat ? (
                                            <button
                                                type="button"
                                                className="detail-doctor-reviews"
                                                aria-label={d.name + ' 의료진 리뷰 보기'}
                                                onClick={() => openDoctorReviews(d)}
                                            >
                                                <ReviewRatingSummary {...d} showViewLabel />
                                                <ChevronRight size={16} aria-hidden="true" />
                                            </button>
                                        ) : (
                                            <ReviewRatingSummary {...d} />
                                        )}
                                    </article>
                                ))}
                            </div>
                        ) : (
                            <p className="empty-inline">선택 가능한 의료진이 없어요.</p>
                        )}
                    </section>
                )}
                {(!chat || step === 'schedule') && (
                    <section
                        className="detail-booking-section"
                        aria-labelledby="detail-schedule-title"
                    >
                        <div className="detail-section-head">
                            <h2 id="detail-schedule-title">진료 일정</h2>
                            <label className="detail-date">
                                <span className="sr-only">진료 날짜</span>
                                <input
                                    disabled={locked}
                                    type="date"
                                    min={today()}
                                    max={today(365)}
                                    value={date}
                                    onChange={(event) => {
                                        if (event.target.value && event.target.validity.valid)
                                            changeDraft(department, doctorId, event.target.value);
                                    }}
                                />
                            </label>
                        </div>
                        <div className="detail-dates">
                            {Array.from({ length: 7 }, (_, i) => today(i + 1)).map((day) => (
                                <button
                                    disabled={locked}
                                    type="button"
                                    key={day}
                                    aria-pressed={date === day}
                                    aria-label={dateLabel(day + 'T12:00:00+09:00')}
                                    onClick={() => changeDraft(department, doctorId, day)}
                                >
                                    <span>
                                        {new Intl.DateTimeFormat('ko-KR', {
                                            weekday: 'short',
                                            timeZone: 'Asia/Seoul'
                                        }).format(new Date(day + 'T12:00:00+09:00'))}
                                    </span>
                                    <strong>{Number(day.slice(8))}</strong>
                                </button>
                            ))}
                        </div>
                        {!doctorId ? (
                            <p className="detail-empty-slots">
                                <Clock3 size={18} />
                                의료진을 선택하면 예약 가능한 시간이 보여요.
                            </p>
                        ) : slots.isLoading ? (
                            <Loading text="시간대별 잔여 정원을 확인하고 있어요" />
                        ) : slots.isError ? (
                            <ErrorState error={slots.error} retry={() => slots.refetch()} />
                        ) : slots.data?.items.length ? (
                            <div className="detail-slots">
                                {slots.data.items.map((s) => {
                                    const past = new Date(s.startAt) <= new Date();
                                    const unavailable = s.closed || s.remaining <= 0 || past;
                                    return (
                                        <button
                                            key={s.id}
                                            className="slot-button"
                                            type="button"
                                            disabled={unavailable || locked}
                                            aria-pressed={slotId === s.id}
                                            onClick={() => {
                                                changeDraft(department, doctorId, date, s.id);
                                                if (chat) setStep('confirm');
                                            }}
                                        >
                                            <strong>{timeLabel(s.startAt)}</strong>
                                            <span>
                                                {s.closed
                                                    ? '휴진'
                                                    : s.remaining <= 0
                                                      ? '예약 마감'
                                                      : past
                                                        ? '지난 시간'
                                                        : `잔여 ${s.remaining}명`}
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                        ) : (
                            <p className="detail-empty-slots">
                                이 날짜에 등록된 진료 일정이 없어요. 다른 날짜를 선택해 주세요.
                            </p>
                        )}
                        {chat && (
                            <button
                                type="button"
                                className="text-button"
                                disabled={locked}
                                onClick={() => setStep('doctor')}
                            >
                                의료진 다시 선택
                            </button>
                        )}
                    </section>
                )}
            </div>
            {(!chat || step === 'confirm') && (
                <aside className="detail-summary" aria-labelledby="detail-summary-title">
                    <h2 id="detail-summary-title">
                        <CalendarCheck2 size={21} />
                        {selection.reservation ? '변경할 예약 정보' : '예약 정보 확인'}
                    </h2>
                    <div className="detail-summary-date">
                        <span>{date.slice(0, 4)}년</span>
                        <strong>{dateLabel(date + 'T12:00:00+09:00')}</strong>
                        <span>
                            {uncertain
                                ? timeLabel(uncertain.startAt)
                                : slot
                                  ? timeLabel(slot.startAt)
                                  : '시간 선택 전'}
                        </span>
                    </div>
                    <dl>
                        <div>
                            <dt>병원</dt>
                            <dd>{hospital.name}</dd>
                        </div>
                        <div>
                            <dt>진료과</dt>
                            <dd>
                                {departmentOptions.find((d) => d.code === department)?.name ||
                                    departmentName(department)}
                            </dd>
                        </div>
                        <div>
                            <dt>의료진</dt>
                            <dd>{doctor?.name || '선택 전'}</dd>
                        </div>
                        <div>
                            <dt>예약자</dt>
                            <dd>{user?.name || '로그인 필요'}</dd>
                        </div>
                    </dl>
                    {selection.reservation && (
                        <p className="previous-booking">
                            기존 일정　{dateLabel(selection.reservation.startAt)}{' '}
                            {timeLabel(selection.reservation.startAt)}
                        </p>
                    )}
                    <label className="check-label">
                        <input
                            type="checkbox"
                            checked={confirmed}
                            disabled={!slot || locked}
                            onChange={(event) => setConfirmed(event.target.checked)}
                        />
                        <span>병원과 의료진, 예약 일정을 확인했어요.</span>
                    </label>
                    {slotId && slots.isSuccess && !slot && !uncertain && (
                        <Notice tone="warning">
                            선택한 시간의 예약이 마감됐어요. 다른 일정을 골라 주세요.
                        </Notice>
                    )}
                    {save.isError && <Notice tone="error">{save.error.message}</Notice>}
                    {uncertain ? (
                        <>
                            <Notice tone="warning">
                                예약 결과가 아직 확인되지 않았어요. 다른 일정을 선택하기 전에 같은
                                요청으로 결과를 확인해 주세요.
                            </Notice>
                            <button
                                className="button primary full"
                                type="button"
                                disabled={save.isPending}
                                onClick={retryUncertain}
                            >
                                {save.isPending ? '예약 결과 확인 중' : '같은 예약 결과 확인'}
                            </button>
                        </>
                    ) : user?.role === 'HOSPITAL' ? (
                        <Notice tone="warning">
                            개인 회원으로 로그인하면 진료를 예약할 수 있어요.
                        </Notice>
                    ) : user ? (
                        <button
                            className="button primary full"
                            disabled={
                                !doctor ||
                                !slot ||
                                !confirmed ||
                                locked ||
                                slots.isFetching ||
                                hospitalQuery.isError
                            }
                            onClick={submit}
                        >
                            {save.isPending ? (
                                <>
                                    <LoaderCircle size={18} className="spin" />
                                    예약 처리 중
                                </>
                            ) : selection.reservation ? (
                                '일정 변경 확정'
                            ) : (
                                '예약 확정'
                            )}
                        </button>
                    ) : (
                        <button className="button primary full" onClick={login}>
                            로그인하고 예약하기
                        </button>
                    )}
                    {chat && (
                        <button
                            type="button"
                            className="text-button"
                            disabled={locked}
                            onClick={() => {
                                setConfirmed(false);
                                setStep('schedule');
                            }}
                        >
                            날짜·시간 다시 선택
                        </button>
                    )}
                </aside>
            )}
            {chat && onCancel && (
                <button
                    className="text-button chat-booking-cancel"
                    type="button"
                    onClick={onCancel}
                    disabled={locked}
                >
                    다른 병원 선택
                </button>
            )}
        </div>
    );
    return chat ? (
        <section className="chat-booking" aria-label="채팅에서 진료 예약">
            {hospitalQuery.isError && (
                <ErrorState error={hospitalQuery.error} retry={() => hospitalQuery.refetch()} />
            )}{' '}
            {content(() => {})}
        </section>
    ) : (
        <HospitalDetailLayout
            key={hospital.id}
            hospital={hospital}
            onBack={onBack || (() => {})}
            user={user}
            onLogin={login}
            detailFailed={hospitalQuery.isError}
            rescheduling={!!selection.reservation}
        >
            {(openDoctorReviews) => content(openDoctorReviews)}
        </HospitalDetailLayout>
    );
}
