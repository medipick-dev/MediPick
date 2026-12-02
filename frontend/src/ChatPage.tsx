import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
    Building2,
    CalendarCheck2,
    ChevronRight,
    LoaderCircle,
    MapPin,
    Plus,
    RefreshCw,
    Send,
    ShieldCheck,
    Sparkles
} from 'lucide-react';
import { api, dateLabel, queryString, timeLabel, today } from './api';
import type {
    ChatAction,
    ChatLocation,
    ChatRequest,
    ChatResult,
    ChatVisitContext,
    Doctor,
    Hospital,
    Message,
    Reservation,
    Slot,
    User
} from './api';
import BookingForm from './BookingForm';
import type { BookingSelection } from './BookingForm';
import ReviewRatingSummary from './ReviewRatingSummary';
import ServicePageHeading from './ServicePageHeading';
import {
    CHAT_MESSAGE_LIMIT,
    chatBookingDraft,
    chatConversationLimit,
    chatFollowUpActions,
    chatFollowUpOptions,
    chatLocation,
    chatLocationSelection,
    chatPreviousVisits,
    chatRecommendations,
    chatRequest,
    chatSuggestedDate,
    isEmergencyResult,
    straightLineDistance
} from './chatPresentation';
import { go } from './navigation';
import './chatRecommendations.css';

type Turn = Message & { id: string; result?: ChatResult };
type Pending = { request: ChatRequest; turns: Turn[]; revision: number };
type Props = {
    route: string;
    user: User | null;
    ready: boolean;
    login: () => void;
    initialMessage?: string;
    onInitialMessageUsed: () => void;
    selection: BookingSelection | null;
    onSelection: (selection: BookingSelection | null) => void;
    onExplore: (hospital: Hospital, department?: string) => void;
};
function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
    return (
        <p className={'notice' + (error ? ' error' : '')} role={error ? 'alert' : 'status'}>
            {children}
        </p>
    );
}

export default function ChatPage({
    route,
    user,
    ready,
    login,
    initialMessage = '',
    onInitialMessageUsed,
    selection,
    onSelection,
    onExplore
}: Props) {
    const [input, setInput] = useState(() =>
        (new URLSearchParams(route.split('?')[1]).get('message') || initialMessage).slice(
            0,
            CHAT_MESSAGE_LIMIT
        )
    );
    const [turns, setTurns] = useState<Turn[]>([]);
    const [result, setResult] = useState<ChatResult | null>(null);
    const [visitContext, setVisitContext] = useState<ChatVisitContext>();
    const [contextToken, setContextToken] = useState<string>();
    const [activeTurn, setActiveTurn] = useState<string | null>(null);
    const [selectionTurn, setSelectionTurn] = useState<string | null>(
        selection?.origin === 'chat' ? 'resume' : null
    );
    const [preparingTurn, setPreparingTurn] = useState<string | null>(null);
    const [bookingNotice, setBookingNotice] = useState<{ turnId: string; message: string } | null>(
        null
    );
    const preparationAbort = useRef<AbortController | null>(null);
    const [bookingBusy, setBookingBusy] = useState(false);
    const bookingActive = useRef(false);
    const [completed, setCompleted] = useState<Record<string, Reservation[]>>({});
    const [location, setLocation] = useState<ChatLocation | null>(null);
    const [locationPending, setLocationPending] = useState(false);
    const [locationMessage, setLocationMessage] = useState('');
    const [conversationNotice, setConversationNotice] = useState('');
    const alive = useRef(true);
    const revision = useRef(0);
    const requestActive = useRef(false);
    const requestAbort = useRef<AbortController | null>(null);
    const lastRequest = useRef<Pending | null>(null);
    const endRef = useRef<HTMLDivElement>(null);
    const messages = turns.map(({ role, content }) => ({ role, content }));
    const allowed = !!user && user.role !== 'HOSPITAL';
    const mutation = useMutation({
        mutationFn: ({ request }: Pending) => {
            const controller = new AbortController();
            requestAbort.current = controller;
            return api<ChatResult>('/chat', {
                method: 'POST',
                body: JSON.stringify(request),
                signal: controller.signal
            });
        },
        onSuccess: (data, pending) => {
            if (!alive.current || revision.current !== pending.revision) return;
            const id = crypto.randomUUID();
            setTurns([
                ...pending.turns,
                { id, role: 'assistant', content: data.reply, result: data }
            ]);
            setResult(data);
            setVisitContext(data.visitContext);
            setContextToken(data.contextToken);
            setActiveTurn(id);
        },
        onSettled: () => {
            requestActive.current = false;
        }
    });
    const busy = mutation.isPending || locationPending || bookingBusy;
    const emergency = isEmergencyResult(result);
    const capacityNotice = chatConversationLimit(messages, input) || conversationNotice;
    useEffect(() => {
        alive.current = true;
        return () => {
            alive.current = false;
            revision.current++;
            requestAbort.current?.abort();
            preparationAbort.current?.abort();
        };
    }, []);
    useEffect(() => {
        if (allowed) onInitialMessageUsed();
    }, []);
    useEffect(() => {
        endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, [turns, mutation.isPending, selectionTurn, completed]);
    function clearSelection() {
        preparationAbort.current?.abort();
        preparationAbort.current = null;
        setPreparingTurn(null);
        setBookingNotice(null);
        onSelection(null);
        setSelectionTurn(null);
    }
    function cancelSelection() {
        clearSelection();
        setVisitContext((previous) =>
            previous
                ? { ...previous, selectedHospitalId: '', selectedDoctorId: '', selectedDate: '' }
                : previous
        );
    }
    function sendText(
        text: string,
        action?: ChatAction,
        nextLocation: ChatLocation | null = location
    ) {
        if (!allowed) {
            login();
            return;
        }
        const content = text.trim();
        if (
            !content ||
            content.length > CHAT_MESSAGE_LIMIT ||
            busy ||
            bookingActive.current ||
            requestActive.current
        )
            return;
        const limit = chatConversationLimit(messages, content);
        if (limit) {
            setConversationNotice(limit);
            return;
        }
        if (action?.type === 'CHOOSE_REGION') {
            nextLocation = null;
            setLocation(null);
            setLocationMessage(
                '이전 위치를 해제했어요. 원하는 지역을 입력하거나 현재 위치를 선택해 주세요.'
            );
        }
        const nextTurns: Turn[] = [...turns, { id: crypto.randomUUID(), role: 'user', content }];
        const pending = {
            request: chatRequest(
                nextTurns.map(({ role, content }) => ({ role, content })),
                nextLocation,
                visitContext,
                action,
                contextToken
            ),
            turns: nextTurns,
            revision: ++revision.current
        };
        requestActive.current = true;
        setTurns(nextTurns);
        setResult(null);
        setActiveTurn(null);
        clearSelection();
        setInput('');
        setConversationNotice('');
        lastRequest.current = pending;
        mutation.mutate(pending);
    }
    function send(event: FormEvent) {
        event.preventDefault();
        sendText(input);
    }
    function retry() {
        if (!lastRequest.current || busy || requestActive.current || !allowed) return;
        requestActive.current = true;
        mutation.mutate(lastRequest.current);
    }
    function reset() {
        if (busy) return;
        revision.current++;
        requestAbort.current?.abort();
        setTurns([]);
        setResult(null);
        setVisitContext(undefined);
        setContextToken(undefined);
        setActiveTurn(null);
        clearSelection();
        setCompleted({});
        setInput('');
        setLocation(null);
        setLocationMessage('');
        setConversationNotice('');
        lastRequest.current = null;
        mutation.reset();
    }
    function removeLocation() {
        setLocation(null);
        setActiveTurn(null);
        clearSelection();
        setLocationMessage('위치를 해제했어요. 원하는 지역을 알려주세요.');
        if (lastRequest.current) {
            const request = { ...lastRequest.current.request };
            delete request.location;
            lastRequest.current = { ...lastRequest.current, request };
        }
    }
    function useCurrentLocation() {
        if (busy || !allowed) return;
        if (!navigator.geolocation) {
            setLocationMessage('위치를 사용할 수 없어요. 원하는 시·구·동을 직접 입력해 주세요.');
            return;
        }
        const requested = revision.current;
        setLocationPending(true);
        setLocationMessage('브라우저에서 위치 사용을 허용해 주세요.');
        navigator.geolocation.getCurrentPosition(
            (position) => {
                if (!alive.current || requested !== revision.current) return;
                setLocationPending(false);
                const next = chatLocation(position.coords.latitude, position.coords.longitude);
                if (!next) {
                    setLocationMessage('국내 지역명을 직접 입력해 주세요.');
                    return;
                }
                const choice = chatLocationSelection(result);
                setLocation(next);
                setLocationMessage(choice.message);
                if (choice.reply) sendText(choice.reply, undefined, next);
            },
            (reason) => {
                if (alive.current && requested === revision.current) {
                    setLocationPending(false);
                    setLocationMessage(
                        reason.code === 1
                            ? '위치 사용을 허용하지 않았어요. 지역을 직접 입력해 주세요.'
                            : '위치를 가져오지 못했어요. 지역을 직접 입력하거나 다시 시도해 주세요.'
                    );
                }
            },
            { enableHighAccuracy: false, maximumAge: 300000, timeout: 10000 }
        );
    }
    async function chooseHospital(hospital: Hospital, turnId: string, department?: string) {
        if (
            busy ||
            bookingActive.current ||
            requestActive.current ||
            preparationAbort.current ||
            turnId !== activeTurn ||
            emergency
        )
            return;
        const selectedDepartment =
            department || hospital.departmentCode || hospital.departments?.[0]?.code || '';
        const suggestion = result?.bookingSuggestion;
        clearSelection();
        function open(draft?: BookingSelection['draft']) {
            onSelection({ hospital, department: selectedDepartment, origin: 'chat', draft });
            setSelectionTurn(turnId);
            setVisitContext((previous) => ({
                ...previous,
                visitType: previous?.visitType || 'UNKNOWN',
                hospitalChoice: previous?.hospitalChoice || 'UNDECIDED',
                facilityPreference: previous?.facilityPreference || 'UNDECIDED',
                departmentCode: selectedDepartment,
                selectedHospitalId: hospital.id,
                selectedDoctorId: draft?.doctorId || '',
                selectedDate: draft?.date || ''
            }));
        }
        if (!suggestion || suggestion.hospitalId !== hospital.id) {
            open();
            return;
        }
        const date = chatSuggestedDate(suggestion.date, today(1), today(), today(365));
        if (!date) {
            open();
            setBookingNotice({
                turnId,
                message: '제안된 날짜를 확인할 수 없어요. 의료진과 일정을 직접 선택해 주세요.'
            });
            return;
        }
        const controller = new AbortController();
        preparationAbort.current = controller;
        setPreparingTurn(turnId);
        const requested = revision.current;
        try {
            const doctors = suggestion.doctorId
                ? await api<{ items: Doctor[] }>(
                      `/hospitals/${encodeURIComponent(hospital.id)}/doctors?department=${encodeURIComponent(selectedDepartment)}`,
                      { signal: controller.signal }
                  )
                : { items: [] };
            const data = {
                hospitalId: hospital.id,
                department: selectedDepartment,
                date,
                doctors: doctors.items,
                slots: [] as Slot[]
            };
            let draft = chatBookingDraft(suggestion, data);
            if (draft?.doctorId && suggestion.slotId) {
                const slots = await api<{ items: Slot[] }>(
                    `/slots?${queryString({ doctorId: draft.doctorId, date })}`,
                    { signal: controller.signal }
                );
                draft = chatBookingDraft(suggestion, { ...data, slots: slots.items });
            }
            if (
                !alive.current ||
                controller.signal.aborted ||
                revision.current !== requested ||
                preparationAbort.current !== controller
            )
                return;
            open(draft);
            if (!draft || (suggestion.slotId && !draft.slotId))
                setBookingNotice({
                    turnId,
                    message:
                        '제안된 의료진이나 시간을 확인할 수 없어요. 현재 예약 가능한 항목에서 선택해 주세요.'
                });
        } catch (error) {
            if (
                alive.current &&
                !controller.signal.aborted &&
                revision.current === requested &&
                preparationAbort.current === controller
            )
                setBookingNotice({
                    turnId,
                    message:
                        error instanceof Error
                            ? error.message
                            : '예약 정보를 확인하지 못했어요. 병원을 다시 선택해 주세요.'
                });
        } finally {
            if (alive.current && preparationAbort.current === controller) {
                preparationAbort.current = null;
                setPreparingTurn(null);
            }
        }
    }
    function booking(turnId: string) {
        if (selectionTurn !== turnId || selection?.origin !== 'chat') return null;
        return (
            <BookingForm
                key={turnId + '|' + selection.hospital.id}
                variant="chat"
                selection={selection}
                user={user}
                login={login}
                onDraft={(department, draft) => {
                    onSelection({ ...selection, department, draft });
                    setVisitContext((previous) =>
                        previous
                            ? {
                                  ...previous,
                                  departmentCode: department,
                                  selectedHospitalId: selection.hospital.id,
                                  selectedDoctorId: draft.doctorId,
                                  selectedDate: draft.date
                              }
                            : previous
                    );
                }}
                onCancel={cancelSelection}
                onBusy={(value) => {
                    bookingActive.current = value;
                    setBookingBusy(value);
                }}
                onDone={(reservation) => {
                    setCompleted((previous) => ({
                        ...previous,
                        [turnId]: [...(previous[turnId] || []), reservation]
                    }));
                    clearSelection();
                    setBookingBusy(false);
                }}
            />
        );
    }
    function confirmations(turnId: string) {
        return completed[turnId]?.map((reservation) => (
            <div className="chat-booking-complete" role="status" key={reservation.id}>
                <h3>
                    <CalendarCheck2 size={20} />
                    예약이 완료됐어요.
                </h3>
                <p>
                    {reservation.hospitalName} · {reservation.departmentName}
                </p>
                <p>
                    {reservation.doctorName} · {dateLabel(reservation.startAt)}{' '}
                    {timeLabel(reservation.startAt)}
                </p>
                <a className="text-button" href="/reservations">
                    내 예약에서 확인하기
                </a>
            </div>
        ));
    }
    if (!ready)
        return (
            <div className="page-wrap chat-page">
                <p className="loading" role="status">
                    <LoaderCircle className="spin" />
                    로그인 정보를 확인하고 있어요.
                </p>
            </div>
        );
    if (!user)
        return (
            <div className="page-wrap chat-page">
                <section className="empty-page">
                    <div className="empty-icon">
                        <Sparkles />
                    </div>
                    <h1>로그인하고 AI 상담을 시작하세요</h1>
                    <p>증상·진료 이력에 맞는 병원을 예약해요.</p>
                    <button className="button primary" type="button" onClick={login}>
                        로그인하고 상담하기
                    </button>
                </section>
            </div>
        );
    if (user.role === 'HOSPITAL')
        return (
            <div className="page-wrap chat-page">
                <section className="empty-page">
                    <h1>개인 회원을 위한 상담이에요</h1>
                    <p>병원 계정에서는 병원 관리 메뉴를 이용해 주세요.</p>
                    <button className="button primary" onClick={() => go('/hospital')}>
                        우리 병원 관리
                    </button>
                </section>
            </div>
        );
    return (
        <div className="page-wrap service-page chat-page chat-page--inline">
            <ServicePageHeading
                eyebrow="AI CONSULTATION"
                title="편하게 이야기해 주세요"
                description="증상부터 병원 선택과 진료 예약까지 대화에서 이어가요."
                action={
                    <button className="button secondary small" onClick={reset} disabled={busy}>
                        <RefreshCw size={16} />새 상담
                    </button>
                }
            />
            <section className="chat-panel panel">
                <div className="chat-panel-heading">
                    <span className="assistant-icon">
                        <Sparkles size={22} />
                    </span>
                    <div>
                        <strong>AI 진료과 안내</strong>
                        <small>현재 증상과 원하는 진료를 먼저 살펴봐요.</small>
                    </div>
                </div>
                <div className="messages" aria-live="polite" aria-busy={mutation.isPending}>
                    <div className="message assistant">
                        <span className="message-avatar">
                            <Plus size={20} />
                        </span>
                        <div className="chat-assistant-content">
                            <div className="message-bubble">
                                <strong>어디가 불편하신가요?</strong>
                                <p>
                                    증상이 시작된 때와 달라진 점을 알려주세요. 필요한 내용을 하나씩
                                    확인할게요.
                                </p>
                            </div>
                            {booking('resume')}
                            {confirmations('resume')}
                        </div>
                    </div>
                    {turns.map((turn) => {
                        const turnResult = turn.result;
                        const current = turn.id === activeTurn && !busy;
                        const recommendations = chatRecommendations(turnResult || null);
                        const previousVisits = chatPreviousVisits(turnResult || null);
                        const selectedPreviousHospital =
                            turnResult?.visitContext?.hospitalChoice === 'SAME_HOSPITAL';
                        const actions = chatFollowUpActions(turnResult || null);
                        const options = actions.length
                            ? []
                            : chatFollowUpOptions(turnResult || null);
                        return (
                            <div className={`message ${turn.role}`} key={turn.id}>
                                {turn.role === 'assistant' && (
                                    <span className="message-avatar">
                                        <Plus size={20} />
                                    </span>
                                )}
                                <div
                                    className={
                                        turn.role === 'assistant'
                                            ? 'chat-assistant-content'
                                            : 'chat-user-content'
                                    }
                                >
                                    <div className="message-bubble">{turn.content}</div>
                                    {isEmergencyResult(turnResult || null) &&
                                        turnResult?.careGuidance &&
                                        !turn.content.includes(turnResult.careGuidance) && (
                                            <Notice>{turnResult.careGuidance}</Notice>
                                        )}
                                    {previousVisits.length > 0 && (
                                        <div
                                            className="chat-previous-visits"
                                            aria-label="최근 완료한 진료"
                                        >
                                            <p>상담에서 확인한 이전 진료</p>
                                            {previousVisits.map((visit) => (
                                                <article key={visit.reservationId}>
                                                    <strong>{visit.hospitalName}</strong>
                                                    <span>
                                                        {visit.departmentName}
                                                        {' · '}
                                                        {dateLabel(visit.startAt)}
                                                    </span>
                                                    {!visit.hospitalAvailable && (
                                                        <small>
                                                            현재 이 병원은 예약할 수 없어요.
                                                        </small>
                                                    )}
                                                    {turnResult?.stage === 'RETURN_VISIT' &&
                                                        visit.hospitalAvailable && (
                                                            <button
                                                                className="chat-choice"
                                                                type="button"
                                                                disabled={!current}
                                                                onClick={() =>
                                                                    sendText('같은 병원 보기', {
                                                                        type: 'SAME_HOSPITAL',
                                                                        reservationId:
                                                                            visit.reservationId
                                                                    })
                                                                }
                                                            >
                                                                이 병원에서 다시 진료받기
                                                                <ChevronRight size={14} />
                                                            </button>
                                                        )}
                                                </article>
                                            ))}
                                        </div>
                                    )}
                                    {!!(actions.length || options.length) && (
                                        <div className="chat-follow-up">
                                            <span>
                                                {current
                                                    ? '선택하거나 아래에 자유롭게 답해 주세요.'
                                                    : '이전 답변의 선택지예요.'}
                                            </span>
                                            <div>
                                                {actions
                                                    .filter(
                                                        (action) =>
                                                            !(
                                                                action.type === 'SAME_HOSPITAL' &&
                                                                turnResult?.stage ===
                                                                    'RETURN_VISIT' &&
                                                                previousVisits.length
                                                            )
                                                    )
                                                    .map((action, index) => (
                                                        <button
                                                            className="chat-choice"
                                                            type="button"
                                                            key={action.type + '|' + index}
                                                            disabled={!current}
                                                            onClick={() =>
                                                                sendText(action.label, {
                                                                    type: action.type,
                                                                    ...(action.reservationId
                                                                        ? {
                                                                              reservationId:
                                                                                  action.reservationId
                                                                          }
                                                                        : {})
                                                                })
                                                            }
                                                        >
                                                            {action.label}
                                                            <ChevronRight size={14} />
                                                        </button>
                                                    ))}
                                                {options.map((option) => (
                                                    <button
                                                        className="chat-choice"
                                                        type="button"
                                                        key={option}
                                                        disabled={!current}
                                                        onClick={() => sendText(option)}
                                                    >
                                                        {option}
                                                        <ChevronRight size={14} />
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                    {recommendations.length > 0 && (
                                        <div
                                            className="chat-inline-hospitals"
                                            aria-label={
                                                selectedPreviousHospital
                                                    ? '선택한 이전 병원'
                                                    : '상담에서 추천한 병원'
                                            }
                                        >
                                            <p className="chat-hospitals-heading">
                                                {selectedPreviousHospital
                                                    ? '선택한 이전 병원'
                                                    : `추천 병원 ${recommendations.length}곳`}
                                            </p>
                                            <div
                                                className="chat-hospital-grid"
                                                tabIndex={
                                                    recommendations.length > 1 ? 0 : undefined
                                                }
                                                role="group"
                                                aria-label="병원 카드"
                                            >
                                                {recommendations.map((hospital, index) => (
                                                    <article
                                                        className={
                                                            'chat-hospital-card' +
                                                            (!selectedPreviousHospital &&
                                                            index === 0
                                                                ? ' chat-hospital-card--first'
                                                                : '')
                                                        }
                                                        key={hospital.id}
                                                    >
                                                        {!selectedPreviousHospital && (
                                                            <span className="chat-hospital-rank">
                                                                {index + 1}순위
                                                            </span>
                                                        )}
                                                        <div className="chat-hospital-title">
                                                            <Building2 size={22} />
                                                            <div>
                                                                <h3>{hospital.name}</h3>
                                                                <span>
                                                                    {hospital.departmentName ||
                                                                        turnResult?.departmentName}
                                                                    {hospital.hospitalType &&
                                                                        ' · ' +
                                                                            hospital.hospitalType}
                                                                </span>
                                                            </div>
                                                        </div>
                                                        {hospital.source === 'SAMPLE' && (
                                                            <span className="source-badge sample">
                                                                시연용 가상 병원
                                                            </span>
                                                        )}
                                                        <ReviewRatingSummary {...hospital} />
                                                        <p className="icon-text">
                                                            <MapPin size={15} />
                                                            {hospital.address}
                                                        </p>
                                                        {straightLineDistance(
                                                            hospital.distanceKm
                                                        ) && (
                                                            <p className="hospital-distance">
                                                                {straightLineDistance(
                                                                    hospital.distanceKm
                                                                )}
                                                            </p>
                                                        )}
                                                        {hospital.recommendationReason && (
                                                            <p className="recommendation-reason">
                                                                {hospital.recommendationReason}
                                                            </p>
                                                        )}
                                                        <div className="chat-hospital-actions">
                                                            <button
                                                                className="button primary small"
                                                                type="button"
                                                                disabled={
                                                                    !current || !!preparingTurn
                                                                }
                                                                onClick={() =>
                                                                    chooseHospital(
                                                                        hospital,
                                                                        turn.id,
                                                                        hospital.departmentCode ||
                                                                            turnResult?.departmentCode
                                                                    )
                                                                }
                                                            >
                                                                이 병원 선택
                                                            </button>
                                                            <button
                                                                className="text-button"
                                                                type="button"
                                                                disabled={
                                                                    !current || !!preparingTurn
                                                                }
                                                                onClick={() =>
                                                                    onExplore(
                                                                        hospital,
                                                                        hospital.departmentCode ||
                                                                            turnResult?.departmentCode
                                                                    )
                                                                }
                                                            >
                                                                병원 정보·지도
                                                            </button>
                                                        </div>
                                                    </article>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                    {preparingTurn === turn.id && (
                                        <div className="chat-error">
                                            <Notice>
                                                <LoaderCircle className="spin" size={16} /> 제안된
                                                예약 정보를 확인하고 있어요.
                                            </Notice>
                                            <button
                                                className="text-button"
                                                type="button"
                                                onClick={cancelSelection}
                                            >
                                                확인 취소
                                            </button>
                                        </div>
                                    )}
                                    {bookingNotice?.turnId === turn.id && (
                                        <Notice>{bookingNotice.message}</Notice>
                                    )}
                                    {booking(turn.id)}
                                    {confirmations(turn.id)}
                                </div>
                            </div>
                        );
                    })}
                    {mutation.isPending && (
                        <div className="message assistant">
                            <span className="message-avatar">
                                <Plus size={20} />
                            </span>
                            <div className="message-bubble" role="status">
                                <LoaderCircle className="spin" size={17} /> 상담 내용과 등록 병원
                                정보를 확인하고 있어요.
                            </div>
                        </div>
                    )}
                    {mutation.isError && (
                        <div className="chat-error">
                            <Notice error>{mutation.error.message}</Notice>
                            <button className="text-button" disabled={busy} onClick={retry}>
                                같은 내용으로 다시 시도
                            </button>
                        </div>
                    )}
                    {capacityNotice && (
                        <Notice>{capacityNotice} 현재 대화와 입력은 그대로 남아 있어요.</Notice>
                    )}
                    <div ref={endRef} />
                </div>
                {!emergency && (
                    <div className="chat-location-control">
                        <div>
                            <button
                                type="button"
                                className="text-button"
                                disabled={busy}
                                onClick={useCurrentLocation}
                            >
                                {locationPending ? (
                                    <LoaderCircle className="spin" size={14} />
                                ) : (
                                    <MapPin size={14} />
                                )}{' '}
                                {location ? '현재 위치 다시 확인' : '현재 위치 사용'}
                            </button>
                            {location && (
                                <button
                                    type="button"
                                    className="text-button"
                                    disabled={busy}
                                    onClick={removeLocation}
                                >
                                    위치 해제
                                </button>
                            )}
                        </div>
                        <p role="status">
                            {locationMessage ||
                                '위치 사용은 선택이에요. 원하는 지역을 직접 입력해도 돼요.'}
                        </p>
                    </div>
                )}
                <form className="chat-compose" onSubmit={send}>
                    <label htmlFor="chat-input" className="sr-only">
                        상담 메시지
                    </label>
                    <textarea
                        id="chat-input"
                        rows={2}
                        maxLength={CHAT_MESSAGE_LIMIT}
                        value={input}
                        disabled={bookingBusy}
                        onChange={(event) => {
                            setInput(event.target.value);
                            setConversationNotice('');
                        }}
                        placeholder="증상, 달라진 점, 원하는 지역을 이야기해 주세요"
                        onKeyDown={(event) => {
                            if (
                                event.key === 'Enter' &&
                                !event.shiftKey &&
                                !event.nativeEvent.isComposing
                            ) {
                                event.preventDefault();
                                send(event);
                            }
                        }}
                    />
                    <button
                        className="button primary send-button"
                        disabled={!input.trim() || busy || !!capacityNotice}
                        type="submit"
                        aria-label="메시지 보내기"
                    >
                        {mutation.isPending ? (
                            <LoaderCircle className="spin" size={20} />
                        ) : (
                            <Send size={20} />
                        )}
                    </button>
                </form>
                <p className="chat-privacy">
                    <ShieldCheck size={14} />
                    증상 원문과 현재 위치는 서버에 기본 저장하지 않아요.
                </p>
            </section>
        </div>
    );
}
