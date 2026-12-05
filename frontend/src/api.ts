export type Department = { code: string; name: string };
export type Evidence = {
    kind: string;
    label?: string;
    value: string;
    sourceUrl?: string;
    basePeriod?: string;
    fetchedAt?: string;
};
export type RecommendationSourceKind = 'OFFICIAL' | 'NEWS' | 'EXPERIENCE' | 'WEB';
export type RecommendationSource = {
    url: string;
    title: string;
    checkedAt: string;
    kind?: RecommendationSourceKind;
    label?: string;
};
export type ReviewRating = { averageRating?: number | null; reviewCount?: number };
export type ReviewTarget = 'HOSPITAL' | 'DOCTOR';
export type ReviewSort = 'LATEST' | 'LIKES';
export type ReviewLike = {
    id: string;
    target: ReviewTarget;
    likeCount: number;
    likedByMe: boolean;
};
export type VisitReview = ReviewLike & {
    authorNameMasked: string;
    doctorId?: string;
    doctorName?: string;
    hospitalId?: string;
    hospitalName?: string;
    hospitalAvailable?: boolean;
    rating: number;
    isCombinedReview?: boolean;
    comment: string;
    createdAt: string;
    likedAt?: string;
};
export type ReviewPage = { items: VisitReview[]; page: number; hasNext: boolean };
export type Hospital = ReviewRating & {
    id: string;
    name: string;
    address: string;
    tel?: string;
    departmentCode?: string;
    departmentName?: string;
    departments?: Department[];
    evidence?: Evidence[];
    source: 'LIVE' | 'CACHE' | 'SAMPLE';
    fetchedAt?: string;
    latitude?: number;
    longitude?: number;
    recommendationReason?: string;
    notice?: string;
    hospitalType?: string;
    distanceKm?: number;
    recommendationSources?: RecommendationSource[];
    specialty?: string;
};
export type HospitalResult = {
    items: Hospital[];
    source: 'LIVE' | 'CACHE' | 'SAMPLE';
    message?: string;
    fetchedAt?: string;
    total?: number;
    page?: number;
    pageSize?: number;
    totalPages?: number;
    hasNext?: boolean;
    sort?: 'RATING' | 'REVIEWS' | 'NAME';
};
export type AuthProvider = 'LOCAL' | 'GOOGLE' | 'KAKAO';
export type User = {
    id: string;
    name: string;
    loginId: string;
    role: 'USER' | 'ADMIN' | 'HOSPITAL';
    authProvider?: AuthProvider;
    profileComplete?: boolean;
    emailVerified?: boolean;
    email?: string;
    phone?: string;
    hospitalId?: string;
    businessNumber?: string;
};
export type SocialProvider = { id: 'google' | 'kakao'; enabled: boolean; authorizationUrl: string };
export type Member = User & { createdAt: string | null; testUser?: boolean };
export type MemberPage = {
    items: Member[];
    total: number;
    page: number;
    pageSize: number;
    personalCount: number;
    hospitalCount: number;
};
export type DeleteMemberResult = {
    message: string;
    deletedUserId: string;
    canceledReservations: number;
};
export type HospitalRefreshStatus =
    | 'RUNNING'
    | 'COMPLETED'
    | 'PARTIAL'
    | 'FAILED'
    | 'CANCELED'
    | 'QUOTA_STOPPED'
    | 'DRY_RUN'
    | 'WAITING'
    | 'NO_RECORD';
export type HospitalRefreshRecord = {
    id: string;
    runId: string | null;
    runNumber: number | null;
    attempt: number | null;
    event: string | null;
    status: HospitalRefreshStatus;
    displayDate: string;
    scheduledDate: string | null;
    scheduledTime: string | null;
    day: string | null;
    regions: string[];
    regionCodes: string[];
    startedAt: string | null;
    completedAt: string | null;
    updatedAt: string | null;
    targetCount: number | null;
    updatedCount: number | null;
    failedCount: number | null;
    skippedCount: number | null;
    remainingCount: number | null;
    unresolvedCount: number | null;
    pendingRetryCount: number | null;
    requestCount: number | null;
    retryCount: number | null;
    batchCount: number | null;
    apply: boolean | null;
    reason: string | null;
    stage: string | null;
    source: string | null;
    runUrl: string | null;
};
export type HospitalRefreshDay = {
    date: string;
    weekday: string;
    scheduledTime: string;
    regions: string[];
    status: HospitalRefreshStatus;
    records: HospitalRefreshRecord[];
};
export type HospitalRefreshHistory = {
    timezone: 'Asia/Seoul';
    scheduledTime: string;
    fromDate: string;
    toDate: string;
    days: HospitalRefreshDay[];
};
export type AuthResult = { token: string; user: User };
export type Doctor = ReviewRating & {
    id: string;
    hospitalId: string;
    departmentCode: string;
    name: string;
    specialty: string;
    isVirtual: boolean;
    active?: boolean;
};
export type HospitalAccountInfo = {
    id: string;
    name: string;
    address: string;
    postalCode: string;
    tel: string;
    businessNumber?: string;
    departments?: Department[];
};
export type VerifiedHospitalLookup = {
    businessNumber: string;
    hospital: HospitalAccountInfo;
    verificationToken: string;
};
export type HospitalLookup =
    | VerifiedHospitalLookup
    | { businessNumber: string; candidates: HospitalAccountInfo[]; selectionToken: string };
export type HospitalLoginLookup = { businessNumber: string; candidates: HospitalAccountInfo[] };
export type HospitalReservation = Reservation & { patientName: string; patientPhone: string };
export type Slot = {
    id: string;
    doctorId: string;
    startAt: string;
    capacity: number;
    reservedCount: number;
    remaining: number;
    closed: boolean;
};
export type Reservation = {
    id: string;
    status: 'RESERVED' | 'COMPLETED' | 'CANCELED';
    startAt: string;
    slotId: string;
    doctorId: string;
    hospitalId: string;
    hospitalName: string;
    departmentCode?: string;
    departmentName: string;
    doctorName: string;
    createdAt: string;
    completedAt?: string | null;
    reviewSubmitted?: boolean;
    hospitalReviewSubmitted?: boolean;
    doctorReviewSubmitted?: boolean;
};
export type ReservationPage<T = Reservation> = {
    items: T[];
    total: number;
    page: number;
    size: number;
    totalPages: number;
    hasNext: boolean;
    hasPrevious: boolean;
    statusCounts: Record<Reservation['status'], number>;
};
export type Message = { role: 'user' | 'assistant'; content: string };
export type ChatLocation = { latitude: number; longitude: number };
export type ChatActionType =
    | 'FIRST_VISIT'
    | 'FOLLOW_UP'
    | 'SAME_HOSPITAL'
    | 'OTHER_HOSPITAL'
    | 'CLINIC'
    | 'LARGE'
    | 'ANY'
    | 'KEEP_REGION'
    | 'NATIONWIDE'
    | 'CHOOSE_REGION';
export type ChatAction = { type: ChatActionType; reservationId?: string };
export type ChatFollowUpAction = ChatAction & { label: string };
export type ChatVisitContext = {
    visitType: 'UNKNOWN' | 'FIRST_VISIT' | 'FOLLOW_UP';
    hospitalChoice: 'UNDECIDED' | 'SAME_HOSPITAL' | 'OTHER_HOSPITAL';
    reservationId?: string;
    departmentCode?: string;
    facilityPreference: 'UNDECIDED' | 'CLINIC' | 'LARGE' | 'ANY';
    searchScope?: 'UNDECIDED' | 'LOCAL' | 'NATIONWIDE';
    searchRegion?: string;
    scopeConfirmationRequired?: boolean;
    recommendationIds?: string[];
    selectedHospitalId?: string;
    selectedDoctorId?: string;
    selectedDate?: string;
};
export type ChatBookingSuggestion = {
    hospitalId: string;
    doctorId?: string;
    date?: string;
    slotId?: string;
};
export type ChatPreviousVisit = {
    reservationId: string;
    hospitalId: string;
    hospitalName: string;
    departmentCode: string;
    departmentName: string;
    startAt: string;
    completedAt?: string;
    hospitalAvailable: boolean;
};
export type ChatRequest = {
    messages: Message[];
    location?: ChatLocation;
    action?: ChatAction;
    visitContext?: ChatVisitContext;
    contextToken?: string;
};
export type CarePreference = 'NEARBY' | 'SPECIALIST' | 'UNDECIDED';
export type ChatResult = {
    reply: string;
    hospitals: Hospital[];
    departmentCode?: string;
    departmentName?: string;
    needsMoreInfo: boolean;
    emergency: boolean;
    mode: 'AI' | 'FALLBACK';
    source?: string;
    notice?: string;
    carePreference: CarePreference;
    careGuidance?: string;
    followUpOptions?: string[];
    followUpActions?: ChatFollowUpAction[];
    previousVisits?: ChatPreviousVisit[];
    visitContext?: ChatVisitContext;
    contextToken?: string;
    bookingSuggestion?: ChatBookingSuggestion;
    specialty?: string;
    stage?:
        | 'CONTEXT'
        | 'VISIT_TYPE'
        | 'RETURN_VISIT'
        | 'PREFERENCE'
        | 'SEARCH_SCOPE'
        | 'LOCATION'
        | 'RESULTS'
        | 'EMERGENCY';
    promptCare?: boolean;
};
export type Meta = {
    serviceName: string;
    model: string;
    virtualReservation: boolean;
    departments: Department[];
    integrations: { openai: boolean; hira: boolean };
};
// HIRA hospital department codes: https://www.data.go.kr/data/15051059/fileData.do
export const DEPARTMENTS: Department[] = [
    { code: '01', name: '내과' },
    { code: '02', name: '신경과' },
    { code: '03', name: '정신건강의학과' },
    { code: '04', name: '외과' },
    { code: '05', name: '정형외과' },
    { code: '06', name: '신경외과' },
    { code: '07', name: '심장혈관흉부외과' },
    { code: '08', name: '성형외과' },
    { code: '09', name: '마취통증의학과' },
    { code: '10', name: '산부인과' },
    { code: '11', name: '소아청소년과' },
    { code: '12', name: '안과' },
    { code: '13', name: '이비인후과' },
    { code: '14', name: '피부과' },
    { code: '15', name: '비뇨의학과' },
    { code: '16', name: '영상의학과' },
    { code: '17', name: '방사선종양학과' },
    { code: '18', name: '병리과' },
    { code: '19', name: '진단검사의학과' },
    { code: '20', name: '결핵과' },
    { code: '21', name: '재활의학과' },
    { code: '22', name: '핵의학과' },
    { code: '23', name: '가정의학과' },
    { code: '24', name: '응급의학과' },
    { code: '25', name: '직업환경의학과' },
    { code: '26', name: '예방의학과' },
    { code: '49', name: '치과' },
    { code: '50', name: '구강악안면외과' },
    { code: '51', name: '치과보철과' },
    { code: '52', name: '치과교정과' },
    { code: '53', name: '소아치과' },
    { code: '54', name: '치주과' },
    { code: '55', name: '치과보존과' },
    { code: '56', name: '구강내과' },
    { code: '57', name: '영상치의학과' },
    { code: '58', name: '구강병리과' },
    { code: '59', name: '예방치과' },
    { code: '61', name: '통합치의학과' },
    { code: '80', name: '한방내과' },
    { code: '81', name: '한방부인과' },
    { code: '82', name: '한방소아과' },
    { code: '83', name: '한방안·이비인후·피부과' },
    { code: '84', name: '한방신경정신과' },
    { code: '85', name: '침구과' },
    { code: '86', name: '한방재활의학과' },
    { code: '87', name: '사상체질과' },
    { code: '88', name: '한방응급' }
];
export function reservationDepartmentCode(
    reservation: Pick<Reservation, 'departmentCode' | 'departmentName'>,
    departments: Department[] = []
) {
    return (
        reservation.departmentCode ||
        departments.find((d) => d.name === reservation.departmentName)?.code ||
        DEPARTMENTS.find((d) => d.name === reservation.departmentName)?.code
    );
}
const TOKEN = 'hospital-session-token';
const sessionRenewals = new Map<string, number>();
export function getToken() {
    return sessionStorage.getItem(TOKEN);
}
export function setToken(token: string) {
    sessionStorage.setItem(TOKEN, token);
}
export function clearToken() {
    sessionStorage.removeItem(TOKEN);
}
export function beginSessionRenewal(token: string) {
    sessionRenewals.set(token, (sessionRenewals.get(token) || 0) + 1);
    let active = true;
    return () => {
        if (!active) return;
        active = false;
        const remaining = (sessionRenewals.get(token) || 1) - 1;
        if (remaining) sessionRenewals.set(token, remaining);
        else sessionRenewals.delete(token);
    };
}
export function normalizePhone(value: string) {
    return value.replace(/[ -]/g, '');
}
export function validPhone(value: string) {
    return /^0[0-9]{8,10}$/.test(normalizePhone(value));
}
export class ApiError extends Error {
    status: number;
    code?: string;
    existingAuthProvider?: AuthProvider;
    constructor(
        status: number,
        message: string,
        code?: string,
        existingAuthProvider?: AuthProvider
    ) {
        super(message);
        this.status = status;
        this.code = code;
        this.existingAuthProvider = existingAuthProvider;
    }
}
function apiFailureMessage(status: number): string {
    if (status === 401) return '로그인 후 다시 이용해 주세요.';
    if (status === 403) return '이 요청을 처리할 권한이 없어요.';
    if (status === 408 || status === 504)
        return '서버 응답 시간이 길어졌어요. 잠시 후 같은 내용으로 다시 시도해 주세요.';
    if (status === 429) return '요청이 많아 잠시 기다린 뒤 다시 시도해 주세요.';
    if (status === 502 || status === 503)
        return '서버를 일시적으로 이용할 수 없어요. 잠시 후 다시 시도해 주세요.';
    if (status >= 500) return '서버에 일시적인 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
    return '요청을 처리하지 못했어요. 다시 시도해 주세요.';
}
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
    const headers = new Headers(options.headers);
    if (options.body) headers.set('Content-Type', 'application/json');
    const token = getToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    let response: Response;
    try {
        response = await fetch(`/api${path}`, { ...options, headers });
    } catch {
        throw new ApiError(0, '서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.');
    }
    let text: string;
    try {
        text = await response.text();
    } catch {
        throw new ApiError(response.status, apiFailureMessage(response.status));
    }
    let data: unknown,
        validJson = true;
    try {
        data = text ? JSON.parse(text) : {};
    } catch {
        validJson = false;
    }
    if (!response.ok) {
        const message =
            data &&
            typeof data === 'object' &&
            'message' in data &&
            typeof data.message === 'string'
                ? data.message
                : apiFailureMessage(response.status);
        if (
            response.status === 401 &&
            !path.startsWith('/auth/') &&
            getToken() === token &&
            (!token || !sessionRenewals.has(token))
        ) {
            clearToken();
            window.dispatchEvent(new Event('auth-expired'));
        }
        const details =
            data && typeof data === 'object'
                ? (data as { code?: unknown; existingAuthProvider?: unknown })
                : {};
        const provider = details.existingAuthProvider;
        throw new ApiError(
            response.status,
            message,
            typeof details.code === 'string' ? details.code : undefined,
            provider === 'LOCAL' || provider === 'GOOGLE' || provider === 'KAKAO'
                ? provider
                : undefined
        );
    }
    if (!validJson)
        throw new ApiError(
            response.status,
            '서버 응답을 확인할 수 없어요. 잠시 후 다시 시도해 주세요.'
        );
    return data as T;
}
export function queryString(values: Record<string, string | undefined>) {
    const q = new URLSearchParams();
    Object.entries(values).forEach(([key, value]) => {
        if (value) q.set(key, value);
    });
    return q.toString();
}
export function today(offset = 0) {
    const d = new Date(Date.now() + offset * 86400000);
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(d);
}
export function dateLabel(value: string) {
    return new Intl.DateTimeFormat('ko-KR', {
        timeZone: 'Asia/Seoul',
        month: 'long',
        day: 'numeric',
        weekday: 'short'
    }).format(new Date(value));
}
export function timeLabel(value: string) {
    return new Intl.DateTimeFormat('ko-KR', {
        timeZone: 'Asia/Seoul',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    }).format(new Date(value));
}
export function fetchedLabel(value?: string) {
    if (!value) return '조회 시각 미확인';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return value;
    return new Intl.DateTimeFormat('ko-KR', {
        timeZone: 'Asia/Seoul',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
    }).format(d);
}
export function departmentName(code?: string) {
    return DEPARTMENTS.find((d) => d.code === code)?.name || '진료과';
}
