import type {
    ChatAction,
    ChatBookingSuggestion,
    ChatFollowUpAction,
    ChatLocation,
    ChatRequest,
    ChatResult,
    ChatVisitContext,
    Doctor,
    Message,
    RecommendationSource,
    RecommendationSourceKind,
    Slot
} from './api';
import type { BookingDraft } from './medipick/flow';

export const CHAT_MESSAGE_LIMIT = 1500;
export const CHAT_HISTORY_MESSAGE_LIMIT = 20;
export const CHAT_HISTORY_CHARACTER_LIMIT = 9000;

export function chatConversationLimit(messages: Message[], nextContent = ''): string | null {
    if (messages.length + 1 > CHAT_HISTORY_MESSAGE_LIMIT)
        return '이번 상담의 대화 횟수 한도에 도달했어요. 새 상담을 시작해 주세요.';
    const used = messages.reduce((total, message) => total + message.content.trim().length, 0);
    const nextLength = nextContent.trim().length;
    if (used + nextLength > CHAT_HISTORY_CHARACTER_LIMIT || used >= CHAT_HISTORY_CHARACTER_LIMIT)
        return '이번 상담의 글자 수 한도에 도달했어요. 입력을 줄이거나 새 상담을 시작해 주세요.';
    return null;
}

export function chatLocation(latitude: unknown, longitude: unknown): ChatLocation | null {
    if (
        typeof latitude !== 'number' ||
        typeof longitude !== 'number' ||
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude)
    )
        return null;
    if (latitude < 32 || latitude > 40 || longitude < 123 || longitude > 133) return null;
    return { latitude, longitude };
}

export function chatRequest(
    messages: Message[],
    location: ChatLocation | null,
    visitContext?: ChatVisitContext,
    action?: ChatAction,
    contextToken?: string
): ChatRequest {
    const request: ChatRequest = { messages: messages.map((message) => ({ ...message })) };
    const validLocation = location && chatLocation(location.latitude, location.longitude);
    if (validLocation) request.location = validLocation;
    if (visitContext)
        request.visitContext = {
            ...visitContext,
            ...(visitContext.recommendationIds
                ? { recommendationIds: [...visitContext.recommendationIds] }
                : {})
        };
    if (action) request.action = { ...action };
    if (contextToken) request.contextToken = contextToken;
    return request;
}

export function chatLocationSelection(result: ChatResult | null): {
    message: string;
    reply: string | null;
} {
    return {
        message: '현재 위치를 이번 상담에만 사용해요. 위치는 저장하지 않아요.',
        reply: result && !isEmergencyResult(result) ? '현재 위치를 기준으로 찾아주세요.' : null
    };
}

export function safeRecommendationSources(
    sources?: RecommendationSource[]
): RecommendationSource[] {
    if (!Array.isArray(sources)) return [];
    const seen = new Set<string>();
    return sources
        .flatMap((source) => {
            if (
                !source ||
                typeof source.url !== 'string' ||
                /[\u0000-\u001f\u007f]/.test(source.url)
            )
                return [];
            try {
                const url = new URL(source.url);
                if (
                    !['https:', 'http:'].includes(url.protocol) ||
                    url.username ||
                    url.password ||
                    seen.has(url.href)
                )
                    return [];
                seen.add(url.href);
                const kind: RecommendationSourceKind =
                    source.kind === 'OFFICIAL' ||
                    source.kind === 'NEWS' ||
                    source.kind === 'EXPERIENCE'
                        ? source.kind
                        : 'WEB';
                const label = {
                    OFFICIAL: '병원·공공자료',
                    NEWS: '기사·보도',
                    EXPERIENCE: '후기·SNS',
                    WEB: '웹 참고'
                }[kind];
                return [
                    {
                        url: url.href,
                        title:
                            typeof source.title === 'string' && source.title.trim()
                                ? source.title.trim()
                                : url.hostname,
                        checkedAt: typeof source.checkedAt === 'string' ? source.checkedAt : '',
                        kind,
                        label
                    }
                ];
            } catch {
                return [];
            }
        })
        .slice(0, 5);
}

export function straightLineDistance(distanceKm?: number): string | null {
    if (typeof distanceKm !== 'number' || !Number.isFinite(distanceKm) || distanceKm < 0)
        return null;
    if (distanceKm < 0.1) return '직선거리 100 m 이내';
    return `직선거리 약 ${distanceKm < 1 ? `${Math.round(distanceKm * 10) * 100} m` : `${distanceKm.toFixed(1)} km`}`;
}

export function isEmergencyResult(result: ChatResult | null): boolean {
    return !!result && (result.emergency || result.stage === 'EMERGENCY');
}

export function chatRecommendations(result: ChatResult | null) {
    if (!result || isEmergencyResult(result) || result.needsMoreInfo || result.stage !== 'RESULTS')
        return [];
    return result.hospitals || [];
}

export function chatPreviousVisits(result: ChatResult | null) {
    if (!result || isEmergencyResult(result) || result.stage !== 'RETURN_VISIT') return [];
    return result.previousVisits || [];
}

export function chatFollowUpActions(result: ChatResult | null): ChatFollowUpAction[] {
    if (!result || isEmergencyResult(result) || !Array.isArray(result.followUpActions)) return [];
    const types = [
        'FIRST_VISIT',
        'FOLLOW_UP',
        'SAME_HOSPITAL',
        'OTHER_HOSPITAL',
        'CLINIC',
        'LARGE',
        'ANY',
        'KEEP_REGION',
        'NATIONWIDE',
        'CHOOSE_REGION'
    ];
    return result.followUpActions
        .filter(
            (action) =>
                action &&
                types.includes(action.type) &&
                typeof action.label === 'string' &&
                action.label.trim() &&
                action.label.length <= CHAT_MESSAGE_LIMIT
        )
        .map((action) => ({
            type: action.type,
            label: action.label.trim(),
            ...(typeof action.reservationId === 'string'
                ? { reservationId: action.reservationId }
                : {})
        }))
        .slice(0, 8);
}

export function chatFollowUpOptions(result: ChatResult | null): string[] {
    if (!result || isEmergencyResult(result)) return [];
    const options = Array.isArray(result.followUpOptions) ? result.followUpOptions : [];
    return [
        ...new Set(
            options
                .filter(
                    (option) =>
                        typeof option === 'string' &&
                        option.trim() &&
                        option.length <= CHAT_MESSAGE_LIMIT
                )
                .map((option) => option.trim())
        )
    ].slice(0, 5);
}

export function chatSuggestedDate(
    value: unknown,
    fallback: string,
    min: string,
    max: string
): string | null {
    const date = value === undefined ? fallback : value;
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < min || date > max)
        return null;
    const parsed = new Date(date + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
        ? date
        : null;
}

export function chatBookingDraft(
    suggestion: ChatBookingSuggestion,
    data: {
        hospitalId: string;
        department: string;
        date: string;
        doctors: Doctor[];
        slots: Slot[];
    },
    now = Date.now()
): BookingDraft | undefined {
    if (suggestion.hospitalId !== data.hospitalId) return undefined;
    if (!suggestion.doctorId)
        return suggestion.slotId ? undefined : { doctorId: '', date: data.date };
    const doctor = data.doctors.find(
        (item) =>
            item.id === suggestion.doctorId &&
            item.hospitalId === data.hospitalId &&
            item.departmentCode === data.department &&
            item.active !== false
    );
    if (!doctor) return undefined;
    const draft: BookingDraft = { doctorId: doctor.id, date: data.date };
    if (suggestion.slotId) {
        const slot = data.slots.find(
            (item) =>
                item.id === suggestion.slotId &&
                item.doctorId === doctor.id &&
                !item.closed &&
                item.remaining > 0 &&
                new Date(item.startAt).getTime() > now
        );
        if (
            slot &&
            new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(
                new Date(slot.startAt)
            ) === data.date
        )
            draft.slotId = slot.id;
    }
    return draft;
}
