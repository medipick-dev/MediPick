import { useState } from 'react';
import type { FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
    ArrowRight,
    CalendarDays,
    Check,
    ChevronRight,
    ExternalLink,
    LoaderCircle,
    MapPin,
    Search,
    Send
} from 'lucide-react';
import { api, DEPARTMENTS, fetchedLabel, queryString, timeLabel, today } from '../api';
import { go } from '../navigation';
import { fetchAllHospitalPages } from '../hospitalSearch';
import type { Doctor, Hospital, HospitalResult, Slot } from '../api';
import {
    CHAT_MESSAGE_LIMIT,
    safeRecommendationSources,
    straightLineDistance
} from '../chatPresentation';
import HospitalLocation from '../HospitalLocation';
import { observeFilmHeight } from './filmLayout';
import { DoctorPortrait } from './FilmVisual';
import VisitReviewScenes from './VisitReviewScenes';
import FoldedAtlas from './FoldedAtlas';
import ChatPreviewConversation from './ChatPreviewConversation';
import { HOME_HOSPITAL_FILTERS, homeHospitalCandidates, type HomeProps } from './flow';
import './live-scenes.css';
import './map-journey.css';

type LiveProps = Pick<
    HomeProps,
    'onBooking' | 'onAccount' | 'recommendation' | 'user' | 'onLogin'
> & { phase: number; reviewControlsReady: boolean; goToChapter: (phase: number) => void };

// Measure the card's content and fixed padding independently of its final frame height.
function observeSplitContent(content: HTMLDivElement | null) {
    const panel = content?.parentElement;
    const screen = panel?.closest<HTMLElement>('.film-screen');
    const stage = screen?.closest<HTMLElement>('.film-stage');
    const name = content?.dataset.splitContent;
    if (!content || !panel || !screen || !stage || !name) return;
    const property = '--' + name + '-natural-height';
    const observer = new ResizeObserver(() => {
        const box = getComputedStyle(panel);
        const inset = [
            box.paddingTop,
            box.paddingBottom,
            box.borderTopWidth,
            box.borderBottomWidth
        ].reduce((sum, value) => sum + parseFloat(value), 0);
        const height = Math.max(
            parseFloat(box.minHeight) || 0,
            parseFloat(getComputedStyle(content).height) + inset
        );
        stage.style.setProperty(property, height + 'px');
    });
    observer.observe(content);
    observer.observe(screen);
    return () => {
        observer.disconnect();
        stage.style.removeProperty(property);
    };
}

function observeConsultFocus(camera: HTMLDivElement | null) {
    const panel = camera?.querySelector<HTMLElement>('.ls-chat');
    const question = panel?.querySelector<HTMLElement>('.cp-question');
    if (!camera || !panel || !question) return;
    // Use layout coordinates so the pin stays aimed at the same words while
    // the parent camera moves and the question wraps on smaller screens.
    const observer = new ResizeObserver(() => {
        const x = question.offsetLeft + question.offsetWidth * 0.32 - panel.offsetWidth / 2;
        const y = question.offsetTop + question.offsetHeight / 2;
        camera.style.setProperty('--question-x', x + 'px');
        camera.style.setProperty('--question-y', y + 'px');
    });
    observer.observe(panel);
    observer.observe(question);
    return () => observer.disconnect();
}

function ConsultScene({ onstage }: { onstage: boolean }) {
    const [message, setMessage] = useState('');
    const [editing, setEditing] = useState(false);
    function start(event: FormEvent) {
        event.preventDefault();
        const content = message.trim();
        go(content ? '/chat?message=' + encodeURIComponent(content) : '/chat');
    }
    return (
        <div className="ls-stack ls-chat" ref={observeFilmHeight} data-film-measure="chat-panel">
            <ChatPreviewConversation onstage={onstage} paused={editing} />
            <form className="ls-compose" onSubmit={start} onFocus={() => setEditing(true)}>
                <label htmlFor="medipick-chat" className="sr-only">
                    상담에 가져갈 증상이나 진료 목적
                </label>
                <textarea
                    id="medipick-chat"
                    rows={2}
                    value={message}
                    maxLength={CHAT_MESSAGE_LIMIT}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="예) 서울에서 무릎 진료를 받고 싶어요."
                />
                <button type="submit">
                    <span>상담으로 이동</span>
                    <Send size={16} aria-hidden="true" />
                </button>
            </form>
            <div className="ls-prompts" role="group" aria-label="상담 질문 예시">
                {['목이 붓고 아파요', '허리가 불편해요', '피부가 가려워요'].map((text) => (
                    <button
                        type="button"
                        key={text}
                        onClick={() => {
                            setEditing(true);
                            setMessage(text);
                        }}
                    >
                        {text}
                    </button>
                ))}
            </div>
        </div>
    );
}

function QueryStatus({
    loading,
    error,
    message,
    retry
}: {
    loading?: boolean;
    error?: Error | null;
    message: string;
    retry?: () => void;
}) {
    return (
        <div className="ls-status" role="status">
            {loading && <LoaderCircle className="spin" size={17} />}
            <span>{error?.message || message}</span>
            {error && retry && (
                <button type="button" className="ls-link" onClick={retry}>
                    다시 시도
                </button>
            )}
        </div>
    );
}

function ClinicStages({
    hospital,
    department,
    phase,
    reviewControlsReady,
    goToChapter,
    onBooking,
    onAccount,
    user,
    onLogin
}: Omit<LiveProps, 'recommendation'> & { hospital?: Hospital; department: string }) {
    const [selectedDoctor, setDoctor] = useState('');
    const [date, setDate] = useState(() => {
        const tomorrow = today(1);
        return new Date(tomorrow + 'T00:00:00Z').getUTCDay() === 0 ? today(2) : tomorrow;
    });
    const [selection, setSelection] = useState('');
    const doctors = useQuery({
        queryKey: ['doctors', hospital?.id, department],
        queryFn: () =>
            api<{ items: Doctor[] }>(
                `/hospitals/${encodeURIComponent(hospital!.id)}/doctors?department=${encodeURIComponent(department)}`
            ),
        enabled: !!hospital && !!department && phase >= 3
    });
    const staff = doctors.data?.items || [];
    const doctor = staff.find((d) => d.id === selectedDoctor) || staff[0];
    const slots = useQuery({
        queryKey: ['slots', doctor?.id, date],
        queryFn: () =>
            api<{ items: Slot[] }>(`/slots?${queryString({ doctorId: doctor!.id, date })}`),
        enabled: !!doctor && (phase === 4 || phase === 5)
    });
    const chosen = slots.data?.items.find(
        (s) =>
            s.id === selection && !s.closed && s.remaining > 0 && Date.parse(s.startAt) > Date.now()
    );
    const calendarDay = new Date(date + 'T12:00:00+09:00');
    function continueBooking() {
        if (!hospital || !doctor || !chosen) return;
        if (Date.parse(chosen.startAt) <= Date.now()) {
            setSelection('');
            void slots.refetch();
            return;
        }
        onBooking(hospital, department, { doctorId: doctor.id, date, slotId: chosen.id });
    }
    return (
        <>
            <section
                className="sc-pane sc-doctors-stage"
                data-film-page="doctors"
                inert={phase !== 4}
                aria-label="의료진"
            >
                <div
                    className="ls-stack ls-staff"
                    ref={observeFilmHeight}
                    data-film-measure="doctors-panel"
                >
                    <header className="ls-heading">
                        <small>의료진</small>
                        <h3>{hospital?.name || '진료받을 병원을 선택해 주세요'}</h3>
                    </header>
                    {doctor ? (
                        <>
                            <div className="ls-doctors" role="group" aria-label="의료진 선택">
                                {staff.map((item, i) => (
                                    <button
                                        type="button"
                                        key={item.id}
                                        aria-pressed={item.id === doctor.id}
                                        onClick={() => {
                                            setDoctor(item.id);
                                            setSelection('');
                                        }}
                                    >
                                        <span className="ls-portrait">
                                            <DoctorPortrait index={i} />
                                        </span>
                                        <span className="ls-doctor-caption">
                                            <strong>
                                                <span>{item.name}</span> <small>의사</small>
                                            </strong>
                                            {item.specialty && (
                                                <span className="ls-doctor-specialty">
                                                    {item.specialty}
                                                </span>
                                            )}
                                        </span>
                                        {item.id === doctor.id && (
                                            <i data-film-anchor="doctors">
                                                <Check size={16} />
                                            </i>
                                        )}
                                    </button>
                                ))}
                            </div>
                            <button
                                type="button"
                                className="ls-link"
                                onClick={() => goToChapter(5)}
                            >
                                이 의료진의 진료 일정 보기 <ArrowRight size={16} />
                            </button>
                        </>
                    ) : (
                        <>
                            <QueryStatus
                                loading={doctors.isLoading}
                                error={doctors.error}
                                retry={() => doctors.refetch()}
                                message={
                                    hospital
                                        ? doctors.isLoading
                                            ? '의료진을 불러오는 중이에요.'
                                            : '이 진료과에서 선택할 의료진이 없어요.'
                                        : '병원을 찾으면 해당 진료과의 의료진을 볼 수 있어요.'
                                }
                            />
                            <button
                                type="button"
                                className="ls-link"
                                onClick={() => goToChapter(2)}
                            >
                                병원 선택하기 <ArrowRight size={16} />
                            </button>
                        </>
                    )}
                </div>
            </section>
            <section
                className="sc-pane sc-book-stage"
                data-film-page="booking"
                inert={phase !== 5}
                aria-label="예약 일정"
            >
                <div className="ls-stack ls-ticket">
                    <div className="ls-ticket-stub" aria-hidden="true">
                        <span>
                            {date.slice(0, 4)}년 {Number(date.slice(5, 7))}월
                        </span>
                        <b>{Number(date.slice(8))}</b>
                        <span>
                            {calendarDay.toLocaleDateString('ko-KR', {
                                weekday: 'long',
                                timeZone: 'Asia/Seoul'
                            })}
                        </span>
                    </div>
                    <div className="ls-ticket-body">
                        <div
                            className="split-panel-content"
                            data-split-content="book"
                            ref={observeSplitContent}
                        >
                            <header className="ls-heading">
                                <small>{hospital?.name || '예약'}</small>
                                <h3>
                                    <CalendarDays size={21} data-film-anchor="booking" />
                                    {doctor ? doctor.name + ' 의사 일정' : '일정 선택'}
                                </h3>
                            </header>
                            {doctor ? (
                                <>
                                    <label className="ls-date">
                                        예약 날짜
                                        <input
                                            type="date"
                                            min={today()}
                                            max={today(90)}
                                            value={date}
                                            onChange={(e) => {
                                                if (e.target.validity.valid && e.target.value) {
                                                    setDate(e.target.value);
                                                    setSelection('');
                                                }
                                            }}
                                        />
                                    </label>
                                    {slots.isLoading || slots.isError ? (
                                        <QueryStatus
                                            loading={slots.isLoading}
                                            error={slots.error}
                                            retry={() => slots.refetch()}
                                            message="일정을 확인하고 있어요."
                                        />
                                    ) : slots.data?.items.length ? (
                                        <div
                                            className="ls-times"
                                            role="group"
                                            aria-label="예약 시간"
                                        >
                                            {slots.data.items.map((slot) => {
                                                const elapsed =
                                                    Date.parse(slot.startAt) <= Date.now();
                                                return (
                                                    <button
                                                        key={slot.id}
                                                        type="button"
                                                        aria-pressed={slot.id === chosen?.id}
                                                        disabled={
                                                            slot.closed ||
                                                            slot.remaining < 1 ||
                                                            elapsed
                                                        }
                                                        onClick={() => setSelection(slot.id)}
                                                    >
                                                        {timeLabel(slot.startAt)}
                                                        <small>
                                                            {slot.closed
                                                                ? '휴진'
                                                                : slot.remaining < 1
                                                                  ? '마감'
                                                                  : elapsed
                                                                    ? '지난 시간'
                                                                    : '잔여 ' + slot.remaining}
                                                        </small>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    ) : (
                                        <p className="ls-note">
                                            선택할 수 있는 일정이 없어요. 다른 날짜를 확인해 주세요.
                                        </p>
                                    )}
                                    <button
                                        type="button"
                                        className="ls-primary"
                                        disabled={!chosen}
                                        onClick={continueBooking}
                                    >
                                        선택한 일정으로 예약 확인 <ChevronRight size={17} />
                                    </button>
                                </>
                            ) : (
                                <>
                                    <p className="ls-note">
                                        병원과 의료진을 선택하면 예약 가능한 시간과 잔여 정원이
                                        표시돼요.
                                    </p>
                                    <button
                                        type="button"
                                        className="ls-primary"
                                        onClick={() => goToChapter(hospital ? 4 : 2)}
                                    >
                                        {hospital ? '의료진 선택' : '병원 선택'}{' '}
                                        <ArrowRight size={16} />
                                    </button>
                                </>
                            )}
                            <button type="button" className="ls-link" onClick={onAccount}>
                                마이페이지 <ArrowRight size={14} />
                            </button>
                        </div>
                    </div>
                </div>
            </section>
            <VisitReviewScenes
                hospital={hospital}
                doctor={doctor}
                phase={phase}
                controlsReady={reviewControlsReady}
                user={user}
                onLogin={onLogin}
                goToChapter={goToChapter}
            />
        </>
    );
}

export default function LiveScenes({
    phase,
    goToChapter,
    onBooking,
    onAccount,
    recommendation,
    user,
    onLogin,
    mapControlsReady = true,
    reviewControlsReady
}: LiveProps & { mapControlsReady?: boolean }) {
    const [browseFilters, setBrowseFilters] = useState<{
        query: string;
        region: string;
        department: string;
    }>();
    const filters = browseFilters || HOME_HOSPITAL_FILTERS;
    const [region, setRegion] = useState(HOME_HOSPITAL_FILTERS.region);
    const [departmentFilter, setDepartmentFilter] = useState(HOME_HOSPITAL_FILTERS.department);
    const [hospitalId, setHospitalId] = useState('');
    const consultation = !browseFilters && recommendation;
    const list = useQuery({
        queryKey: ['hospitals', 'all', filters, 'NAME'],
        queryFn: ({ signal }) =>
            fetchAllHospitalPages((page, pageSize) =>
                api<HospitalResult>(
                    '/hospitals?' +
                        queryString({
                            ...filters,
                            sort: 'NAME',
                            page: String(page),
                            pageSize: String(pageSize)
                        }),
                    { signal }
                )
            ),
        enabled: !consultation && phase >= 1,
        staleTime: 120_000
    });
    const results = list.data?.items || [];
    const items = consultation
        ? [consultation.hospital]
        : browseFilters
          ? results
          : homeHospitalCandidates(results);
    const hospital = items.find((h) => h.id === hospitalId) || items[0];
    const department =
        (consultation ? consultation.department : filters.department) ||
        hospital?.departmentCode ||
        hospital?.departments?.[0]?.code ||
        '';
    const departmentLabel =
        hospital?.departments?.find((d) => d.code === department)?.name ||
        DEPARTMENTS.find((d) => d.code === department)?.name ||
        hospital?.departmentName;
    const sources = safeRecommendationSources(hospital?.recommendationSources);
    const distance = straightLineDistance(hospital?.distanceKm);
    const pending = !consultation && list.isLoading;
    const error = !consultation ? list.error : null;
    function browseHospitals() {
        setHospitalId('');
        setBrowseFilters({ query: '', region: region.trim(), department: departmentFilter });
    }
    function candidates() {
        if (!items.length) return null;
        return (
            <label className="ls-candidate">
                병원 선택
                <select value={hospital?.id || ''} onChange={(e) => setHospitalId(e.target.value)}>
                    {items.map((h) => (
                        <option key={h.id} value={h.id}>
                            {h.name}
                        </option>
                    ))}
                </select>
            </label>
        );
    }
    const statusText = pending
        ? '병원 정보를 불러오고 있어요.'
        : '조건에 맞는 등록 병원이 없어요. 다른 조건으로 검색하거나 병원 등록을 진행해 주세요.';
    return (
        <div className="film-panes sc-root">
            <section
                className="sc-pane sc-chat-stage"
                data-film-page="chat"
                inert={phase !== 1}
                aria-label="AI 상담"
            >
                <div className="fv-consult-camera" ref={observeConsultFocus}>
                    <ConsultScene onstage={phase === 1} />
                </div>
            </section>
            <section
                className="sc-pane sc-reasons-stage"
                data-film-page="reasons"
                inert={phase !== 2}
                aria-label="병원과 추천 근거"
            >
                <div className="ls-stack sc-reason-sheet">
                    <div
                        className="split-panel-content"
                        data-split-content="reasons"
                        ref={observeSplitContent}
                    >
                        <header className="ls-heading">
                            <small>
                                {consultation ? '상담에서 선택한 병원' : '희망 지역 · 진료과'}
                            </small>
                            <h3>{hospital?.name || '어디에서 진료받고 싶으세요?'}</h3>
                        </header>
                        {!consultation && (
                            <form
                                className="ls-filter"
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    browseHospitals();
                                }}
                            >
                                <label>
                                    <span>지역</span>
                                    <input
                                        maxLength={80}
                                        value={region}
                                        onChange={(e) => setRegion(e.target.value)}
                                        placeholder="시·구·동"
                                    />
                                </label>
                                <label>
                                    <span>진료과</span>
                                    <select
                                        value={departmentFilter}
                                        onChange={(e) => setDepartmentFilter(e.target.value)}
                                    >
                                        <option value="">전체 진료과</option>
                                        {DEPARTMENTS.map((d) => (
                                            <option key={d.code} value={d.code}>
                                                {d.name}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <button type="submit" aria-label="이 조건으로 병원 검색">
                                    <Search size={18} />
                                </button>
                            </form>
                        )}
                        <div className="ls-reason-info">
                            <span>
                                <i className="fv-pin-source" aria-hidden="true" />
                                {hospital?.address || '병원 위치'}
                            </span>
                            {hospital && (
                                <>
                                    <p className="ls-focal" data-film-anchor="reasons">
                                        {hospital.specialty || departmentLabel || '진료 정보'}
                                    </p>
                                    <p>
                                        {hospital.recommendationReason ||
                                            (hospital.source === 'SAMPLE'
                                                ? '예약 과정을 체험할 수 있는 가상 병원이에요.'
                                                : consultation
                                                  ? '상담에서 선택한 병원의 등록 정보를 살펴보세요.'
                                                  : (filters.region
                                                        ? filters.region + ' 지역의 '
                                                        : '') +
                                                    (departmentLabel || '해당 진료과') +
                                                    ' 등록 의료기관이에요.')}
                                    </p>
                                    {distance && <small>{distance}</small>}
                                    {sources.length > 0 && (
                                        <ul aria-label="추천에 참고한 웹 자료">
                                            {sources.map((source) => (
                                                <li key={source.url}>
                                                    <a
                                                        href={source.url}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                    >
                                                        <small>{source.label}</small> {source.title}{' '}
                                                        <ExternalLink size={12} />
                                                    </a>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                    <small>
                                        {hospital.source === 'SAMPLE'
                                            ? '가상 병원'
                                            : sources.length
                                              ? '자료 조회 · ' + fetchedLabel(sources[0].checkedAt)
                                              : '건강보험심사평가원 병원 정보'}
                                    </small>
                                </>
                            )}
                        </div>
                        {!hospital && (
                            <QueryStatus
                                loading={pending}
                                error={error}
                                message={statusText}
                                retry={() => list.refetch()}
                            />
                        )}
                        {hospital && (
                            <>
                                <div className="ls-reason-choices">{candidates()}</div>
                                <button
                                    type="button"
                                    className="ls-link"
                                    onClick={() => goToChapter(3)}
                                >
                                    이 병원 위치 보기 <ArrowRight size={16} />
                                </button>
                            </>
                        )}
                        {consultation && (
                            <button className="ls-link ls-secondary-link" onClick={browseHospitals}>
                                다른 지역·진료과 찾기
                            </button>
                        )}
                    </div>
                </div>
            </section>
            <section
                className="sc-pane sc-map-stage"
                data-film-page="map"
                inert={phase !== 3 || !mapControlsReady}
                aria-label="선택한 병원의 지도와 길찾기"
            >
                <div className="ls-map">
                    {phase >= 2 && phase <= 4 && <FoldedAtlas />}
                    <div
                        className="ls-map-panel"
                        ref={observeFilmHeight}
                        data-film-measure="map-panel"
                    >
                        {hospital ? (
                            <>
                                {phase >= 2 && phase <= 4 && (
                                    <HospitalLocation hospital={hospital} />
                                )}
                                <div className="ls-map-controls">
                                    {candidates()}
                                    <button
                                        type="button"
                                        className="ls-link"
                                        onClick={() => goToChapter(4)}
                                    >
                                        의료진 보기 <ArrowRight size={15} />
                                    </button>
                                </div>
                            </>
                        ) : (
                            <div className="ls-map-empty">
                                <MapPin size={31} />
                                <QueryStatus
                                    loading={pending}
                                    error={error}
                                    retry={() => list.refetch()}
                                    message={statusText}
                                />
                                <button
                                    type="button"
                                    className="ls-link"
                                    onClick={() => goToChapter(2)}
                                >
                                    병원 찾기 <ArrowRight size={15} />
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </section>
            <ClinicStages
                key={(hospital?.id || 'none') + '-' + department}
                phase={phase}
                reviewControlsReady={reviewControlsReady}
                hospital={hospital}
                department={department}
                goToChapter={goToChapter}
                onBooking={onBooking}
                onAccount={onAccount}
                user={user}
                onLogin={onLogin}
            />
        </div>
    );
}
