import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import {
    CalendarDays,
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    ClipboardList,
    Clock3,
    Info,
    LoaderCircle,
    LogOut,
    MapPin,
    Menu,
    Phone,
    Plus,
    Search,
    Settings2,
    ShieldCheck,
    Sparkles,
    Star,
    MessageSquare,
    UserRound,
    X,
    AlertCircle,
    RefreshCw,
    CalendarCheck2,
    ExternalLink,
    Building2
} from 'lucide-react';
import {
    api,
    ApiError,
    clearToken,
    dateLabel,
    DEPARTMENTS,
    fetchedLabel,
    getToken,
    normalizePhone,
    queryString,
    reservationDepartmentCode,
    setToken,
    timeLabel,
    today
} from './api';
import MedipickHome from './medipick/MedipickHome';
import type { BookingDraft, HomeRecommendation } from './medipick/flow';
import { HOME_HOSPITAL_FILTERS, homeHospitalCandidates } from './medipick/flow';
import BookingForm from './BookingForm';
import type { BookingSelection } from './BookingForm';
import MyReviewsPage, { MyReviewLinks } from './MyReviewsPage';
import ReviewRatingSummary from './ReviewRatingSummary';
import ServicePageHeading from './ServicePageHeading';
import Dialog from './Dialog';
import MotionSettingsNotice from './MotionSettingsNotice';
import { CompletedReviewAction } from './HospitalReviews';
import PhoneInput from './PhoneInput';
import PasswordChange from './PasswordChange';
import SignupPasswordFields from './SignupPasswordFields';
import SignupSteps from './SignupSteps';
import EmailChange from './EmailChange';
import PhoneVerification from './PhoneVerification';
import HospitalAuthForm, { formatBusinessNumber } from './HospitalAuthForm';
import HospitalManagement from './HospitalManagement';
import HospitalRefreshPage, { AdminPageLinks } from './HospitalRefreshPage';
import EmailVerification from './EmailVerification';
import MemberConflictNotice from './MemberConflictNotice';
import PasswordRecovery from './PasswordRecovery';
import LoginIdRecovery from './LoginIdRecovery';
import type { RecoveredAccount } from './LoginIdRecovery';
import { validMobilePhone } from './contactVerification';
import { safeRecommendationSources, straightLineDistance } from './chatPresentation';
import ChatPage from './ChatPage';
import './chatRecommendations.css';
import { formatPhone } from './phoneFormatting';
import {
    loginMethod,
    SocialLoginButtons,
    SocialLoginCallback,
    socialErrorMessage,
    useSocialLoginStarter
} from './SocialLogin';
import SocialProfile, { needsSocialProfile } from './SocialProfile';
import type {
    AuthProvider,
    AuthResult,
    DeleteMemberResult,
    Doctor,
    Hospital,
    HospitalResult,
    Member,
    MemberPage,
    Meta,
    Reservation,
    Slot,
    User
} from './api';
import {
    hospitalDetailRoute,
    isAuthReturnRoute,
    isHospitalDetailPath,
    isSearchRoute,
    parseHospitalDetailRoute,
    readLastSearchRoute,
    readSearchFilters,
    readSearchPage,
    readSearchSort,
    readSearchScroll,
    rememberSearchRoute,
    resolveSearchEntryRoute,
    saveSearchScroll,
    searchRoute
} from './hospitalNavigation';
import type { HospitalSearchSort } from './hospitalNavigation';
import {
    fetchAllHospitalPages,
    HOSPITAL_SEARCH_PAGE_SIZE,
    hospitalPageNumbers
} from './hospitalSearch';
import './hospitalSearch.css';
import { currentPath, currentRoute, go, NAVIGATION_EVENT, replaceRoute } from './navigation';
import { restoreStoredSession } from './sessionRecovery';
import { ReservationDateFilter, ReservationPagination } from './ReservationListControls';
import { availableReservationPage, reservationListParams } from './reservationList';
import type { ReservationDateRange } from './reservationList';
import type { ReservationPage } from './api';

const brandMarkUrl = '/medipick-mark.svg?v=365f96';

function clearMemberQueries(client: QueryClient) {
    for (const key of [
        'reservations',
        'admin-members',
        'admin-hospital-refreshes',
        'hospital-manage',
        'my-reviews',
        'hospital-reviews'
    ]) {
        client.removeQueries({ queryKey: [key] });
    }
}
function navigationStorage() {
    try {
        return window.sessionStorage;
    } catch {
        return { getItem: (_key: string) => null, setItem: (_key: string, _value: string) => {} };
    }
}
function searchReturnRoute() {
    const route = window.history.state?.medipickSearchReturn;
    return typeof route === 'string' && isSearchRoute(route)
        ? route
        : readLastSearchRoute(navigationStorage());
}
function useRoute() {
    const [route, setRoute] = useState(currentRoute);
    useEffect(() => {
        const changed = () => setRoute(currentRoute());
        const previousRestoration = window.history.scrollRestoration;
        window.history.scrollRestoration = 'manual';
        window.addEventListener(NAVIGATION_EVENT, changed);
        window.addEventListener('popstate', changed);
        // A child can canonicalize its address in a layout effect before this listener exists.
        changed();
        return () => {
            window.history.scrollRestoration = previousRestoration;
            window.removeEventListener(NAVIGATION_EVENT, changed);
            window.removeEventListener('popstate', changed);
        };
    }, []);
    return route;
}
const SOCIAL_RETURN = 'hospital-social-return';
function readSocialReturn(): {
    route: string;
    booking: BookingSelection | null;
    searchReturn?: string;
} {
    try {
        const stored = JSON.parse(sessionStorage.getItem(SOCIAL_RETURN) || 'null');
        if (!stored || typeof stored.route !== 'string' || !isAuthReturnRoute(stored.route))
            return { route: '/mypage', booking: null };
        const selection = stored.booking;
        const booking =
            selection &&
            typeof selection.department === 'string' &&
            typeof selection.hospital?.id === 'string' &&
            typeof selection.hospital?.name === 'string'
                ? (selection as BookingSelection)
                : null;
        const searchReturn =
            typeof stored.searchReturn === 'string' && isSearchRoute(stored.searchReturn)
                ? stored.searchReturn
                : undefined;
        return {
            route: stored.route === '/booking' && !booking ? '/mypage' : stored.route,
            booking,
            searchReturn
        };
    } catch {
        return { route: '/mypage', booking: null };
    }
}
export default function App() {
    const route = useRoute();
    const pagePath = route.split('?')[0];
    const hospitalDetail = isHospitalDetailPath(route);
    const personalReviewScope =
        pagePath === '/mypage/reviews' ? 'WRITTEN' : pagePath === '/mypage/likes' ? 'LIKED' : null;
    const isHome = route.split('?')[0] === '/';
    const homeScene = isHome
        ? new URLSearchParams(route.split('?')[1]).get('scene') || undefined
        : undefined;
    const [viewedRecommendation, setViewedRecommendation] = useState<
        HomeRecommendation & { chatRoute: string }
    >();
    const [headerHidden, setHeaderHidden] = useState(false);
    const queryClient = useQueryClient();
    const [user, setUser] = useState<User | null>(null);
    const [authReady, setAuthReady] = useState(
        !getToken() || currentPath() === '/auth/social/callback'
    );
    const [authError, setAuthError] = useState('');
    const [sessionAttempt, setSessionAttempt] = useState(0);
    const [authMode, setAuthMode] = useState<'login' | 'register' | null>(() => {
        if (window.location.pathname !== '/login') return null;
        return new URLSearchParams(window.location.search).get('mode') === 'register'
            ? 'register'
            : 'login';
    });
    const [preferredLogin, setPreferredLogin] = useState<AuthProvider | undefined>();
    const [socialError, setSocialError] = useState(() => {
        const code = new URLSearchParams(window.location.search).get('socialError');
        return code ? socialErrorMessage(code) : '';
    });
    const [mobileMenu, setMobileMenu] = useState(false);
    const [booking, setBooking] = useState<BookingSelection | null>(null);
    const [chatLoginMessage, setChatLoginMessage] = useState('');
    const [toast, setToast] = useState('');
    const [withdrawalReturn, setWithdrawalReturn] = useState(() =>
        window.location.pathname === '/mypage'
            ? new URLSearchParams(window.location.search).get('withdrawal') || ''
            : ''
    );
    const profilePending = needsSocialProfile(user);
    const existingSocialLogin = useSocialLoginStarter({
        context: profilePending ? `${user?.id}|${route}` : 'inactive',
        prepare: async (signal) => {
            try {
                await api('/auth/logout', { method: 'POST', signal });
            } catch (reason) {
                if (!(reason instanceof ApiError && reason.status === 401)) throw reason;
            }
        },
        beforeStart: () => {
            const saved = readSocialReturn();
            sessionStorage.setItem(SOCIAL_RETURN, JSON.stringify(saved));
            clearToken();
            setUser(null);
            setBooking(null);
            setViewedRecommendation(undefined);
            setWithdrawalReturn('');
            clearMemberQueries(queryClient);
            setPreferredLogin(undefined);
            setSocialError('');
            setToast('');
            setAuthMode(null);
        }
    });
    const homeVisible = isHome && !profilePending;
    const chatRoute =
        pagePath === '/chat'
            ? route
            : homeScene && viewedRecommendation
              ? viewedRecommendation.chatRoute
              : undefined;
    const previousScrollRoute = useRef(route);
    useLayoutEffect(() => {
        const previous = previousScrollRoute.current;
        previousScrollRoute.current = route;
        if (homeScene || isSearchRoute(route)) return;
        const detail = parseHospitalDetailRoute(route);
        if (
            detail &&
            detail.hospitalId === parseHospitalDetailRoute(previous)?.hospitalId &&
            previous !== route
        )
            return;
        const top = () => window.scrollTo({ top: 0, behavior: 'instant' });
        top();
        // Navigation and the outgoing scroll animation settle after React commits the new page.
        const frame = requestAnimationFrame(top);
        return () => cancelAnimationFrame(frame);
    }, [route, homeScene]);
    useEffect(() => {
        const update = (event: Event) => {
            const hidden = (event as CustomEvent<boolean>).detail;
            setHeaderHidden(hidden);
            if (hidden) setMobileMenu(false);
        };
        window.addEventListener('medipick-header-visibility', update);
        return () => window.removeEventListener('medipick-header-visibility', update);
    }, []);
    useEffect(() => {
        if (!homeVisible) setHeaderHidden(false);
    }, [homeVisible]);
    const meta = useQuery({ queryKey: ['meta'], queryFn: () => api<Meta>('/meta') });
    useEffect(() => {
        const token = getToken();
        if (!token || currentPath() === '/auth/social/callback') return;
        const controller = new AbortController();
        setAuthError('');
        setAuthReady(false);
        void restoreStoredSession(token, controller.signal).then((result) => {
            if (controller.signal.aborted || getToken() !== token || result.kind === 'superseded')
                return;
            if (result.kind === 'unavailable') {
                setAuthError(result.message);
                return;
            }
            if (result.kind === 'authenticated') {
                setUser(result.user);
            } else {
                clearToken();
                if (withdrawalReturn) {
                    setWithdrawalReturn('');
                    setSocialError(
                        '로그인 정보를 확인하지 못했어요. 다시 로그인한 뒤 회원 탈퇴를 진행해 주세요.'
                    );
                    setAuthMode('login');
                }
                if (currentPath() === '/complete-profile') {
                    setSocialError('가입 인증 시간이 지났어요. 소셜 로그인을 다시 진행해 주세요.');
                    setAuthMode('login');
                    go('/login');
                }
            }
            setAuthReady(true);
        });
        return () => controller.abort();
    }, [sessionAttempt]);
    useEffect(() => {
        const expired = () => {
            setAuthError('');
            setAuthReady(true);
            setUser(null);
            setBooking(null);
            setChatLoginMessage('');
            setViewedRecommendation(undefined);
            setWithdrawalReturn('');
            setAuthMode('login');
            if (currentPath() === '/chat') replaceRoute('/chat');
            clearMemberQueries(queryClient);
        };
        window.addEventListener('auth-expired', expired);
        return () => window.removeEventListener('auth-expired', expired);
    }, [queryClient]);
    useEffect(() => {
        if (!toast) return;
        const timer = setTimeout(() => setToast(''), 5000);
        return () => clearTimeout(timer);
    }, [toast]);
    useEffect(() => setMobileMenu(false), [route]);
    useEffect(() => {
        if (
            window.location.pathname === '/mypage' &&
            new URLSearchParams(window.location.search).has('withdrawal')
        ) {
            replaceRoute('/mypage');
        }
    }, []);
    useEffect(() => {
        if (authReady && profilePending) {
            setAuthMode(null);
            if (pagePath !== '/complete-profile') go('/complete-profile');
        } else if (
            authReady &&
            user &&
            pagePath === '/complete-profile' &&
            currentPath() === '/complete-profile'
        )
            go('/mypage');
    }, [authReady, profilePending, route, user]);
    function startBooking(
        hospital: Hospital,
        department?: string,
        reservation?: Reservation,
        draft?: BookingDraft
    ) {
        if (user?.role === 'HOSPITAL') {
            go('/hospital');
            setToast('병원 계정에서는 우리 병원의 예약 관리 메뉴를 이용해 주세요.');
            return;
        }
        if (isSearchRoute(route)) {
            rememberSearchRoute(navigationStorage(), route);
            saveSearchScroll(navigationStorage(), route, window.scrollY);
        }
        const selectedDepartment =
            department || hospital.departmentCode || hospital.departments?.[0]?.code || '01';
        setBooking({ hospital, department: selectedDepartment, reservation, draft });
        // Reservation changes retain their private flow; public hospital links never contain a reservation ID.
        if (reservation) go('/booking');
        else
            go(hospitalDetailRoute(hospital.id, selectedDepartment), {
                medipickSearchReturn: isSearchRoute(route)
                    ? route
                    : readLastSearchRoute(navigationStorage())
            });
    }
    function showRecommendation(hospital: Hospital, department?: string) {
        setViewedRecommendation({ hospital, department, chatRoute: route });
        go('/?scene=reasons');
    }
    function beforeSocialLogin() {
        const previous = readSocialReturn();
        const destination =
            pagePath === '/chat'
                ? '/chat'
                : isAuthReturnRoute(route)
                  ? route
                  : pagePath === '/login' || pagePath === '/auth/social/callback'
                    ? previous.route
                    : '/mypage';
        const searchReturn = hospitalDetail ? searchReturnRoute() : previous.searchReturn;
        const savedBooking = destination === '/chat' ? null : booking || previous.booking;
        sessionStorage.setItem(
            SOCIAL_RETURN,
            JSON.stringify({ route: destination, booking: savedBooking, searchReturn })
        );
        setSocialError('');
    }
    function completeLogin(result: AuthResult, destination?: string, searchReturn?: string) {
        if (booking?.origin === 'chat' && user?.id !== result.user.id) setBooking(null);
        setToken(result.token);
        setUser(result.user);
        setViewedRecommendation(undefined);
        setAuthError('');
        setAuthReady(true);
        setAuthMode(null);
        setSocialError('');
        setPreferredLogin(undefined);
        setWithdrawalReturn('');
        clearMemberQueries(queryClient);
        if (needsSocialProfile(result.user)) {
            setToast('');
            replaceRoute('/complete-profile', null);
            return;
        }
        let next =
            destination ||
            (pagePath === '/chat' ? '/chat' : isAuthReturnRoute(route) ? route : '/mypage');
        if (!destination && (pagePath === '/login' || pagePath === '/auth/social/callback')) {
            const saved = readSocialReturn();
            setBooking(saved.route === '/chat' ? null : saved.booking);
            next = saved.route;
            searchReturn = saved.searchReturn;
        }
        sessionStorage.removeItem(SOCIAL_RETURN);
        if (result.user.role !== 'ADMIN' && next.startsWith('/admin')) next = '/mypage';
        if (result.user.role !== 'HOSPITAL' && next === '/hospital') next = '/mypage';
        if (result.user.role === 'HOSPITAL') {
            next = '/hospital';
            setBooking(null);
            void queryClient.invalidateQueries({ queryKey: ['hospitals'] });
        }
        const returnState =
            parseHospitalDetailRoute(next) && searchReturn && isSearchRoute(searchReturn)
                ? { medipickSearchReturn: searchReturn }
                : undefined;
        if (['/auth/social/callback', '/login', '/complete-profile'].includes(pagePath))
            replaceRoute(next, returnState ?? null);
        else go(next, returnState);
        setToast(`${result.user.name}님, 반가워요.`);
    }
    function completeSocialLogin(result: AuthResult) {
        const saved = readSocialReturn();
        setBooking(saved.route === '/chat' ? null : saved.booking);
        completeLogin(result, saved.route, saved.searchReturn);
    }
    function completePasswordChange(result: AuthResult, previousToken: string) {
        if (getToken() !== previousToken) return;
        setToken(result.token);
        setUser(result.user);
    }
    function completeWithdrawal(result: DeleteMemberResult) {
        clearToken();
        sessionStorage.removeItem(SOCIAL_RETURN);
        setUser(null);
        setBooking(null);
        setChatLoginMessage('');
        setViewedRecommendation(undefined);
        setAuthMode(null);
        setPreferredLogin(undefined);
        setSocialError('');
        setWithdrawalReturn('');
        queryClient.clear();
        go('/');
        setToast(result.message);
    }
    async function logout() {
        existingSocialLogin.cancel();
        try {
            await api('/auth/logout', { method: 'POST' });
        } catch {
            /* Local session still ends. */
        }
        clearToken();
        sessionStorage.removeItem(SOCIAL_RETURN);
        setUser(null);
        setBooking(null);
        setChatLoginMessage('');
        setViewedRecommendation(undefined);
        setWithdrawalReturn('');
        clearMemberQueries(queryClient);
        go('/');
        setToast(
            profilePending
                ? '가입을 중단했어요. 다시 진행하려면 소셜 로그인을 시작해 주세요.'
                : '로그아웃했어요.'
        );
    }
    async function existingAccountLogin(provider: AuthProvider) {
        if (provider !== 'LOCAL') {
            await existingSocialLogin.start(provider);
            return;
        }
        const saved = readSocialReturn();
        await logout();
        sessionStorage.setItem(SOCIAL_RETURN, JSON.stringify(saved));
        setPreferredLogin(provider);
        setSocialError('');
        setToast('');
        go('/login');
        setAuthMode('login');
    }
    const inMyPage = pagePath === '/mypage' || personalReviewScope !== null;
    const active =
        pagePath === '/chat'
            ? 'chat'
            : route.startsWith('/reservations') || (pagePath === '/booking' && booking?.reservation)
              ? 'reservations'
              : pagePath === '/hospital' || (inMyPage && user?.role === 'HOSPITAL')
                ? 'hospital'
                : inMyPage
                  ? 'mypage'
                  : pagePath === '/admin/members'
                    ? 'members'
                    : pagePath === '/admin' || pagePath === '/admin/hospital-refreshes'
                      ? 'admin'
                      : isSearchRoute(route) || hospitalDetail || pagePath === '/booking'
                        ? 'search'
                        : 'home';
    return (
        <>
            <a
                className="skip-link"
                href="#main-content"
                onClick={(e) => {
                    e.preventDefault();
                    document.getElementById('main-content')?.focus();
                }}
            >
                본문으로 이동
            </a>
            <header
                className={homeVisible ? 'site-header home-header' : 'site-header'}
                inert={homeVisible && headerHidden}
                aria-hidden={(homeVisible && headerHidden) || undefined}
            >
                <div className="header-inner">
                    <a href="/" className="brand" aria-label="메디픽 홈">
                        <img
                            className="brand-mark"
                            src={brandMarkUrl}
                            width="30"
                            height="30"
                            alt=""
                        />
                        <span>메디픽</span>
                    </a>
                    <nav className={mobileMenu ? 'nav open' : 'nav'} aria-label="주 메뉴">
                        {profilePending ? (
                            <a href="/complete-profile" className="active">
                                가입 정보 입력
                            </a>
                        ) : (
                            <>
                                <a href="/search" className={active === 'search' ? 'active' : ''}>
                                    병원 찾기
                                </a>
                                <a href="/chat" className={active === 'chat' ? 'active' : ''}>
                                    AI 상담
                                </a>
                                {user?.role !== 'HOSPITAL' && (
                                    <a
                                        href="/reservations"
                                        className={active === 'reservations' ? 'active' : ''}
                                    >
                                        내 예약
                                    </a>
                                )}
                                {user?.role === 'HOSPITAL' ? (
                                    <a
                                        href="/hospital"
                                        className={active === 'hospital' ? 'active' : ''}
                                    >
                                        우리 병원 관리
                                    </a>
                                ) : (
                                    user && (
                                        <a
                                            href="/mypage"
                                            className={active === 'mypage' ? 'active' : ''}
                                        >
                                            마이페이지
                                        </a>
                                    )
                                )}
                                {user?.role === 'ADMIN' && (
                                    <>
                                        <a
                                            href="/admin"
                                            className={active === 'admin' ? 'active' : ''}
                                        >
                                            일정 관리
                                        </a>
                                        <a
                                            href="/admin/members"
                                            className={active === 'members' ? 'active' : ''}
                                        >
                                            회원목록
                                        </a>
                                    </>
                                )}
                            </>
                        )}
                    </nav>
                    <div className="header-actions">
                        {profilePending ? (
                            <>
                                <span className="user-name signup-header-status">
                                    가입 정보 입력 중
                                </span>
                                <button
                                    className="icon-button logout"
                                    onClick={logout}
                                    aria-label="가입 인증 종료"
                                >
                                    <LogOut size={19} />
                                </button>
                            </>
                        ) : user ? (
                            <>
                                <a
                                    href={user.role === 'HOSPITAL' ? '/hospital' : '/mypage'}
                                    className="user-name"
                                >
                                    {user.role === 'HOSPITAL' ? (
                                        <Building2 size={16} />
                                    ) : (
                                        <UserRound size={16} />
                                    )}
                                    <span>
                                        {user.name}
                                        {user.role === 'HOSPITAL' ? '' : '님'}
                                    </span>
                                </a>
                                <button
                                    className="icon-button logout"
                                    onClick={logout}
                                    aria-label="로그아웃"
                                >
                                    <LogOut size={19} />
                                </button>
                            </>
                        ) : (
                            <button
                                className="button small dark"
                                disabled={!authReady && !authError}
                                onClick={() =>
                                    authError
                                        ? setSessionAttempt((attempt) => attempt + 1)
                                        : setAuthMode('login')
                                }
                            >
                                {authReady ? '로그인' : authError ? '다시 확인' : '로그인 확인 중'}
                            </button>
                        )}
                        <button
                            className="icon-button menu-button"
                            aria-label={mobileMenu ? '메뉴 닫기' : '메뉴 열기'}
                            aria-expanded={mobileMenu}
                            onClick={() => setMobileMenu(!mobileMenu)}
                        >
                            {mobileMenu ? <X /> : <Menu />}
                        </button>
                    </div>
                </div>
            </header>
            <main id="main-content" tabIndex={-1}>
                {authError && (
                    <div className="page-wrap session-recovery">
                        <Notice tone="error">
                            <span>{authError}</span>
                            <button
                                className="button outline small"
                                onClick={() => setSessionAttempt((attempt) => attempt + 1)}
                            >
                                <RefreshCw size={16} /> 로그인 다시 확인
                            </button>
                        </Notice>
                    </div>
                )}
                {!authReady && !isHome && pagePath !== '/auth/social/callback' ? (
                    authError ? null : (
                        <div className="page-wrap">
                            <Loading text="로그인 정보를 확인하고 있어요" />
                        </div>
                    )
                ) : profilePending && user ? (
                    <SocialProfile
                        key={user.id}
                        user={user}
                        onSuccess={completeSocialLogin}
                        onCancel={logout}
                        onExistingLogin={existingAccountLogin}
                        existingLoginBusy={existingSocialLogin.busy}
                        existingLoginError={existingSocialLogin.error}
                        onCancelExistingLogin={
                            existingSocialLogin.canCancel ? existingSocialLogin.cancel : undefined
                        }
                    />
                ) : (
                    <>
                        {isHome && (
                            <>
                                <MedipickHome
                                    user={user}
                                    onLogin={() => setAuthMode('login')}
                                    recommendation={homeScene ? viewedRecommendation : undefined}
                                    initialScene={homeScene}
                                    onBooking={(h, d, draft) =>
                                        startBooking(h, d, undefined, draft)
                                    }
                                    onAccount={() =>
                                        go(user?.role === 'HOSPITAL' ? '/hospital' : '/mypage')
                                    }
                                />
                                <FeaturedHospitals onBooking={startBooking} />
                            </>
                        )}
                        {isSearchRoute(route) && (
                            <SearchPage key={route} route={route} onBooking={startBooking} />
                        )}
                        {chatRoute && (
                            <div hidden={!(pagePath === '/chat')}>
                                <ChatPage
                                    key={chatRoute + '|' + (user?.id || 'guest')}
                                    route={chatRoute}
                                    user={user}
                                    ready={authReady}
                                    initialMessage={chatLoginMessage}
                                    onInitialMessageUsed={() => setChatLoginMessage('')}
                                    login={() => {
                                        setChatLoginMessage(
                                            (
                                                new URLSearchParams(chatRoute.split('?')[1]).get(
                                                    'message'
                                                ) || ''
                                            ).slice(0, 1500)
                                        );
                                        setAuthMode('login');
                                    }}
                                    selection={booking?.origin === 'chat' ? booking : null}
                                    onSelection={setBooking}
                                    onExplore={showRecommendation}
                                />
                            </div>
                        )}
                        {pagePath === '/booking' &&
                            (user?.role === 'HOSPITAL' ? (
                                <EmptyPage
                                    icon={<Building2 />}
                                    title="병원 예약 관리 메뉴를 이용해 주세요"
                                    body="병원 계정에서는 소속 병원으로 들어온 예약을 확인하고 관리할 수 있어요."
                                    action="우리 병원 관리"
                                    onAction={() => go('/hospital')}
                                />
                            ) : booking ? (
                                <BookingPage
                                    selection={booking}
                                    onDraft={(department, draft) =>
                                        setBooking(
                                            (previous) =>
                                                previous && { ...previous, department, draft }
                                        )
                                    }
                                    user={user}
                                    login={() => setAuthMode('login')}
                                    onDone={() => {
                                        setToast(
                                            booking.reservation
                                                ? '예약 일정을 변경했어요.'
                                                : '예약이 완료되었어요.'
                                        );
                                        queryClient.invalidateQueries({
                                            queryKey: ['reservations']
                                        });
                                        go('/reservations');
                                    }}
                                />
                            ) : (
                                <EmptyPage
                                    icon={<CalendarDays />}
                                    title="예약할 병원을 먼저 선택해 주세요"
                                    body="병원을 검색하거나 AI 상담에서 안내받은 병원의 예약을 시작할 수 있어요."
                                    action="병원 찾기"
                                    onAction={() => go('/search')}
                                />
                            ))}
                        {hospitalDetail &&
                            (user?.role === 'HOSPITAL' ? (
                                <EmptyPage
                                    icon={<Building2 />}
                                    title="병원 예약 관리 메뉴를 이용해 주세요"
                                    body="병원 계정에서는 소속 병원으로 들어온 예약을 확인하고 관리할 수 있어요."
                                    action="우리 병원 관리"
                                    onAction={() => go('/hospital')}
                                />
                            ) : (
                                <HospitalBookingRoute
                                    key={parseHospitalDetailRoute(route)?.hospitalId || route}
                                    route={route}
                                    selection={booking}
                                    onSelection={(selection) => {
                                        setBooking(selection);
                                        const next = hospitalDetailRoute(
                                            selection.hospital.id,
                                            selection.department
                                        );
                                        if (next !== route) replaceRoute(next);
                                    }}
                                    user={user}
                                    login={() => setAuthMode('login')}
                                    onDone={() => {
                                        setToast('예약이 완료되었어요.');
                                        void queryClient.invalidateQueries({
                                            queryKey: ['reservations']
                                        });
                                        go('/reservations');
                                    }}
                                />
                            ))}
                        {pagePath === '/reservations' && user?.role !== 'HOSPITAL' && (
                            <ReservationsPage
                                user={user}
                                ready={authReady}
                                login={() => setAuthMode('login')}
                                onBooking={startBooking}
                                notify={setToast}
                            />
                        )}
                        {pagePath === '/mypage' && user?.role !== 'HOSPITAL' && (
                            <MyPage
                                user={user}
                                ready={authReady}
                                login={() => setAuthMode('login')}
                                withdrawalReturn={withdrawalReturn}
                                onWithdrawalReturnHandled={() => setWithdrawalReturn('')}
                                onWithdrawn={completeWithdrawal}
                                onPasswordChanged={completePasswordChange}
                            />
                        )}
                        {personalReviewScope &&
                            (user?.role === 'HOSPITAL' ? (
                                <EmptyPage
                                    icon={<Building2 />}
                                    title="개인 회원의 리뷰 내역이에요"
                                    body="병원 계정에서는 우리 병원의 예약을 관리할 수 있어요."
                                    action="우리 병원 관리"
                                    onAction={() => go('/hospital')}
                                />
                            ) : user ? (
                                <MyReviewsPage
                                    key={user.id + personalReviewScope}
                                    user={user}
                                    scope={personalReviewScope}
                                />
                            ) : (
                                <EmptyPage
                                    icon={<UserRound />}
                                    title="로그인 후 내 리뷰를 확인해 주세요"
                                    body="마이페이지에서 작성한 리뷰와 좋아요한 리뷰를 확인할 수 있어요."
                                    action="로그인하기"
                                    onAction={() => setAuthMode('login')}
                                />
                            ))}
                        {(pagePath === '/hospital' ||
                            (user?.role === 'HOSPITAL' &&
                                (pagePath === '/mypage' || pagePath === '/reservations'))) && (
                            <HospitalManagement
                                user={user}
                                login={() => setAuthMode('login')}
                                notify={setToast}
                                onPasswordChanged={completePasswordChange}
                                onWithdrawn={completeWithdrawal}
                            />
                        )}
                        {pagePath === '/admin' && (
                            <AdminPage
                                user={user}
                                login={() => setAuthMode('login')}
                                notify={setToast}
                            />
                        )}
                        {pagePath === '/admin/members' && (
                            <AdminMembersPage
                                user={user}
                                ready={authReady}
                                login={() => setAuthMode('login')}
                                notify={setToast}
                            />
                        )}
                        {pagePath === '/admin/hospital-refreshes' && (
                            <HospitalRefreshPage user={user} login={() => setAuthMode('login')} />
                        )}
                        {pagePath === '/auth/social/callback' && (
                            <SocialLoginCallback
                                onSuccess={completeSocialLogin}
                                onRetry={() => {
                                    replaceRoute('/login', null);
                                    setAuthMode('login');
                                }}
                            />
                        )}
                        {pagePath === '/login' && (
                            <EmptyPage
                                icon={<UserRound />}
                                title="로그인하고 시작하세요"
                                body="개인은 아이디·소셜 계정으로, 병원은 사업자등록번호로 로그인해 주세요."
                                action="로그인하기"
                                onAction={() => setAuthMode('login')}
                            />
                        )}
                        {pagePath === '/complete-profile' && !user && (
                            <EmptyPage
                                icon={<UserRound />}
                                title="로그인 후 가입을 이어서 진행해 주세요"
                                body="소셜 계정으로 인증한 뒤 이름, 이메일, 전화번호를 입력할 수 있어요."
                                action="로그인하기"
                                onAction={() => setAuthMode('login')}
                            />
                        )}
                        {!isHome &&
                            !personalReviewScope &&
                            !hospitalDetail &&
                            ![
                                '/hospital',
                                '/booking',
                                '/reservations',
                                '/mypage',
                                '/admin',
                                '/admin/members',
                                '/admin/hospital-refreshes',
                                '/login',
                                '/auth/social/callback',
                                '/complete-profile'
                            ].includes(pagePath) &&
                            !isSearchRoute(route) &&
                            !(pagePath === '/chat') && (
                                <EmptyPage
                                    icon={<Search />}
                                    title="페이지를 찾을 수 없어요"
                                    body="홈에서 다시 시작해 주세요."
                                    action="홈으로"
                                    onAction={() => go('/')}
                                />
                            )}
                    </>
                )}
            </main>
            <footer className="site-footer">
                <div className="footer-inner">
                    <div>
                        <strong>
                            <img src={brandMarkUrl} width="22" height="22" alt="" /> 메디픽
                        </strong>
                        <p>내 증상과 진료 목적에 맞는 병원 찾기</p>
                    </div>
                    <div className="footer-note">
                        <span>백엔드 실무 프로젝트 · 김도형 · 박다윗</span>
                        <p>등록한 병원의 의료진과 진료 일정으로 예약을 관리합니다.</p>
                    </div>
                </div>
            </footer>
            {toast && (
                <div className="toast" role="status">
                    <CheckCircle2 size={19} />
                    {toast}
                    <button
                        className="icon-button"
                        onClick={() => setToast('')}
                        aria-label="알림 닫기"
                    >
                        <X size={16} />
                    </button>
                </div>
            )}
            {authMode && authReady && !profilePending && (
                <AuthDialog
                    mode={authMode}
                    setMode={setAuthMode}
                    close={() => {
                        setAuthMode(null);
                        setPreferredLogin(undefined);
                    }}
                    onSuccess={(result) => completeLogin(result)}
                    beforeSocialLogin={beforeSocialLogin}
                    socialError={socialError}
                    initialPreferredProvider={preferredLogin}
                />
            )}
            <MotionSettingsNotice enabled={homeVisible && !authMode} />
            <div className="sr-only">AI 모델: {meta.data?.model || 'gpt-6.1-sol'}</div>
        </>
    );
}

function Notice({
    children,
    tone = 'info'
}: {
    children: ReactNode;
    tone?: 'info' | 'warning' | 'error' | 'success';
}) {
    return (
        <div className={`notice ${tone}`} role={tone === 'error' ? 'alert' : undefined}>
            {tone === 'success' ? (
                <CheckCircle2 size={19} />
            ) : tone === 'error' ? (
                <AlertCircle size={19} />
            ) : (
                <Info size={19} />
            )}
            <div>{children}</div>
        </div>
    );
}
function Loading({ text = '불러오는 중이에요' }: { text?: string }) {
    return (
        <div className="loading" role="status">
            <LoaderCircle className="spin" size={25} />
            <span>{text}</span>
        </div>
    );
}
function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
    return (
        <div className="error-state" role="alert">
            <AlertCircle />
            <p>{error instanceof Error ? error.message : '정보를 불러오지 못했어요.'}</p>
            {retry && (
                <button className="button secondary small" onClick={retry}>
                    <RefreshCw size={16} />
                    다시 시도
                </button>
            )}
        </div>
    );
}
function EmptyPage({
    icon,
    title,
    body,
    action,
    onAction
}: {
    icon: ReactNode;
    title: string;
    body: string;
    action: string;
    onAction: () => void;
}) {
    return (
        <div className="page-wrap">
            <div className="empty-page">
                <div className="empty-icon">{icon}</div>
                <h1>{title}</h1>
                <p>{body}</p>
                <button className="button primary" onClick={onAction}>
                    {action}
                </button>
            </div>
        </div>
    );
}
function SourceBadge({ source }: { source: Hospital['source'] }) {
    return (
        <span className={`source-badge ${source?.toLowerCase()}`}>
            {source === 'LIVE'
                ? '공공데이터'
                : source === 'CACHE'
                  ? '저장된 공공데이터'
                  : '시연용 샘플'}
        </span>
    );
}
function HospitalCard({
    hospital,
    onBooking,
    onExplore,
    compact = false,
    department
}: {
    hospital: Hospital;
    onExplore?: (hospital: Hospital, department?: string) => void;
    onBooking: (hospital: Hospital, department?: string) => void;
    compact?: boolean;
    department?: string;
}) {
    const sources = safeRecommendationSources(hospital.recommendationSources);
    const distance = straightLineDistance(hospital.distanceKm);
    return (
        <article className={`hospital-card ${compact ? 'compact' : ''}`}>
            <div className="hospital-card-top">
                <div className="hospital-symbol">
                    <Building2 size={24} />
                </div>
                <SourceBadge source={hospital.source} />
            </div>
            <div className="hospital-category">
                {hospital.departmentName ||
                    hospital.departments
                        ?.slice(0, 2)
                        .map((d) => d.name)
                        .join(' · ') ||
                    '진료과 정보 확인'}
            </div>
            <h3>{hospital.name}</h3>
            {hospital.reviewCount !== undefined && <ReviewRatingSummary {...hospital} />}
            {(hospital.hospitalType || hospital.specialty) && (
                <div className="hospital-care-tags">
                    {hospital.hospitalType && <span>{hospital.hospitalType}</span>}
                    {hospital.specialty && <span>상담 분야 · {hospital.specialty}</span>}
                </div>
            )}
            <p className="icon-text">
                <MapPin size={16} />
                <span>{hospital.address || '주소 정보 미제공'}</span>
            </p>
            {distance && (
                <p className="hospital-distance">
                    <MapPin size={14} />
                    <span>
                        {distance}
                        <small>이동 시간·실제 이동 거리와 달라요.</small>
                    </span>
                </p>
            )}
            {hospital.tel && (
                <p className="icon-text">
                    <Phone size={15} />
                    <a href={`tel:${hospital.tel}`}>{hospital.tel}</a>
                </p>
            )}
            {hospital.recommendationReason && (
                <p className="recommendation-reason">
                    <Sparkles size={14} />
                    {hospital.recommendationReason}
                </p>
            )}
            {sources.length > 0 && (
                <div className="recommendation-sources">
                    <strong>추천에 참고한 자료</strong>
                    <p className="recommendation-source-note">
                        AI가 검색 자료를 요약한 안내예요. 후기·SNS는 개인 경험이며 치료 성적을
                        보장하지 않아요.
                    </p>
                    <ul>
                        {sources.map((source) => (
                            <li key={source.url}>
                                <div className="recommendation-source-link">
                                    <span
                                        className={`recommendation-source-kind ${(source.kind || 'WEB').toLowerCase()}`}
                                    >
                                        {source.label}
                                    </span>
                                    <a href={source.url} target="_blank" rel="noopener noreferrer">
                                        {source.title}
                                        <ExternalLink size={12} />
                                    </a>
                                </div>
                                <span>조회 · {fetchedLabel(source.checkedAt)}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            {hospital.notice && <p className="hospital-notice">{hospital.notice}</p>}
            <div className="hospital-card-bottom">
                <span>
                    <ShieldCheck size={14} />
                    {hospital.source === 'SAMPLE' ? '가상 병원 데이터' : '심평원 제공 정보'}
                </span>
                <div className="hospital-card-actions">
                    {onExplore && (
                        <button
                            className="button secondary small"
                            onClick={() => onExplore(hospital, department)}
                        >
                            추천 이유·지도 보기
                        </button>
                    )}
                    <button
                        className="button outline small"
                        onClick={() => onBooking(hospital, department)}
                    >
                        상세·예약
                    </button>
                </div>
            </div>
        </article>
    );
}

function FeaturedHospitals({
    onBooking
}: {
    onBooking: (hospital: Hospital, department?: string) => void;
}) {
    const section = useRef<HTMLElement>(null);
    const [visible, setVisible] = useState(false);
    useEffect(() => {
        if (!section.current) return;
        const observer = new IntersectionObserver(
            ([entry]) => {
                if (entry.isIntersecting) {
                    setVisible(true);
                    observer.disconnect();
                }
            },
            { rootMargin: '500px' }
        );
        observer.observe(section.current);
        return () => observer.disconnect();
    }, []);
    const hospitals = useQuery({
        queryKey: ['hospitals', 'home', 'registered', 'NAME'],
        queryFn: () => api<HospitalResult>('/hospitals?sort=NAME'),
        enabled: visible,
        staleTime: 120_000
    });
    const defaultHospital = useQuery({
        queryKey: ['hospitals', 'search', HOME_HOSPITAL_FILTERS, 'NAME'],
        queryFn: () =>
            api<HospitalResult>(
                '/hospitals?' + queryString({ ...HOME_HOSPITAL_FILTERS, sort: 'NAME' })
            ),
        enabled: visible,
        staleTime: 120_000
    });
    const firstHospital = homeHospitalCandidates(defaultHospital.data?.items || [])[0];
    const featuredItems = [
        ...(firstHospital ? [firstHospital] : []),
        ...(hospitals.data?.items || []).filter((h) => h.id !== firstHospital?.id)
    ].slice(0, 3);
    return (
        <section ref={section} className="featured-hospitals">
            <div className="section-heading">
                <div>
                    <h2>메디픽에 등록한 병원</h2>
                    <p>병원이 직접 등록한 의료진과 진료 일정을 확인해 보세요.</p>
                </div>
                <a className="text-button" href="/search">
                    전체 병원 찾기
                </a>
            </div>
            {!visible || hospitals.isLoading || defaultHospital.isLoading ? (
                <Loading text="병원 정보를 확인하고 있어요" />
            ) : hospitals.isError ? (
                <ErrorState error={hospitals.error} retry={() => hospitals.refetch()} />
            ) : (
                <>
                    {hospitals.data?.message && (
                        <Notice tone={hospitals.data.source === 'SAMPLE' ? 'warning' : 'info'}>
                            {hospitals.data.message}
                        </Notice>
                    )}
                    <div className="hospital-grid">
                        {featuredItems.map((h) => (
                            <HospitalCard hospital={h} key={h.id} onBooking={onBooking} />
                        ))}
                    </div>
                    {featuredItems.length === 0 && (
                        <p className="empty-inline">
                            아직 메디픽에 등록한 병원이 없어요. 병원 회원가입을 완료하면 이곳에
                            표시돼요.
                        </p>
                    )}
                </>
            )}
        </section>
    );
}
function SearchPage({
    route,
    onBooking
}: {
    route: string;
    onBooking: (hospital: Hospital, department?: string) => void;
}) {
    const searchAddress = resolveSearchEntryRoute(route, navigationStorage());
    const filters = readSearchFilters(searchAddress);
    const requestedPage = readSearchPage(searchAddress);
    const sort = readSearchSort(searchAddress);
    const [query, setQuery] = useState(filters.query);
    const [region, setRegion] = useState(filters.region);
    const [department, setDepartment] = useState(filters.department);
    const hospitals = useQuery({
        queryKey: ['hospitals', 'search', filters, sort, requestedPage, HOSPITAL_SEARCH_PAGE_SIZE],
        queryFn: ({ signal }) =>
            api<HospitalResult>(
                `/hospitals?${queryString({ ...filters, sort, page: String(requestedPage), pageSize: String(HOSPITAL_SEARCH_PAGE_SIZE) })}`,
                { signal }
            ),
        enabled: searchAddress === route
    });
    const currentPage = hospitals.data?.page ?? requestedPage;
    const total = hospitals.data?.total ?? hospitals.data?.items.length ?? 0;
    const totalPages =
        hospitals.data?.totalPages ?? Math.max(1, Math.ceil(total / HOSPITAL_SEARCH_PAGE_SIZE));
    const savedTop = useRef(readSearchScroll(navigationStorage(), route));
    const restored = useRef(false);
    useLayoutEffect(() => {
        restored.current = false;
        if (searchAddress !== route) {
            if (searchAddress === '/search?region=')
                saveSearchScroll(
                    navigationStorage(),
                    searchAddress,
                    readSearchScroll(navigationStorage(), route)
                );
            replaceRoute(searchAddress);
            return;
        }
        rememberSearchRoute(navigationStorage(), route);
        window.scrollTo({ top: 0, behavior: 'instant' });
    }, [route, searchAddress]);
    useEffect(() => {
        if (hospitals.isSuccess && currentPage !== requestedPage) {
            const next = searchRoute(filters, currentPage, sort);
            saveSearchScroll(navigationStorage(), next, 0);
            replaceRoute(next);
        }
    }, [
        hospitals.isSuccess,
        currentPage,
        requestedPage,
        filters.query,
        filters.region,
        filters.department,
        sort
    ]);
    useEffect(() => {
        if (!hospitals.isSuccess) return;
        // Wait for the result cards to create enough page height before restoring a cold reload.
        let secondFrame = 0;
        const firstFrame = requestAnimationFrame(() => {
            secondFrame = requestAnimationFrame(() => {
                window.scrollTo({ top: savedTop.current, behavior: 'instant' });
                restored.current = true;
            });
        });
        return () => {
            cancelAnimationFrame(firstFrame);
            cancelAnimationFrame(secondFrame);
        };
    }, [route, hospitals.isSuccess]);
    useEffect(() => {
        const remember = () => {
            if (restored.current && currentRoute() === route)
                saveSearchScroll(navigationStorage(), route, window.scrollY);
        };
        window.addEventListener('scroll', remember, { passive: true });
        window.addEventListener('pagehide', remember);
        return () => {
            window.removeEventListener('scroll', remember);
            window.removeEventListener('pagehide', remember);
        };
    }, [route]);
    function search(event: FormEvent) {
        event.preventDefault();
        const next = searchRoute({ query, region, department }, 1, sort);
        saveSearchScroll(navigationStorage(), next, 0);
        rememberSearchRoute(navigationStorage(), next);
        if (next === route) {
            savedTop.current = 0;
            void hospitals.refetch();
        }
        go(next);
    }
    function changePage(page: number) {
        if (page < 1 || page > totalPages || page === currentPage) return;
        const next = searchRoute(filters, page, sort);
        saveSearchScroll(navigationStorage(), next, 0);
        rememberSearchRoute(navigationStorage(), next);
        go(next);
    }
    function changeSort(nextSort: HospitalSearchSort) {
        if (nextSort === sort) return;
        const next = searchRoute(filters, 1, nextSort);
        saveSearchScroll(navigationStorage(), next, 0);
        rememberSearchRoute(navigationStorage(), next);
        go(next);
    }
    return (
        <div className="page-wrap service-page hospital-search-page">
            <ServicePageHeading
                eyebrow="FIND A HOSPITAL"
                title="나에게 맞는 병원 찾기"
                description="메디픽에 등록한 병원을 이름, 지역, 진료과로 찾아보세요."
            />
            <form className="search-filters panel" onSubmit={search}>
                <label className="field search-query">
                    병원명
                    <div className="input-icon">
                        <Search size={19} />
                        <input
                            placeholder="병원 이름을 입력해 주세요"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                        />
                    </div>
                </label>
                <label className="field">
                    희망 지역
                    <div className="input-icon">
                        <MapPin size={18} />
                        <input
                            placeholder="예) 서울, 종로구"
                            value={region}
                            onChange={(e) => setRegion(e.target.value)}
                        />
                    </div>
                </label>
                <label className="field">
                    진료과
                    <select value={department} onChange={(e) => setDepartment(e.target.value)}>
                        <option value="">전체 진료과</option>
                        {DEPARTMENTS.map((d) => (
                            <option key={d.code} value={d.code}>
                                {d.name}
                            </option>
                        ))}
                    </select>
                </label>
                <button className="button primary" type="submit">
                    <Search size={18} />
                    검색
                </button>
            </form>
            <div className="search-results-heading">
                <div className="hospital-search-title">
                    <h2>
                        검색 결과 <span>{total.toLocaleString()}</span>
                    </h2>
                    {hospitals.data && (
                        <div className="hospital-search-summary">
                            {total > 0 && (
                                <span>
                                    {currentPage} / {totalPages} 페이지
                                </span>
                            )}
                            <SourceBadge source={hospitals.data.source} />
                        </div>
                    )}
                </div>
                <div className="hospital-search-sort" role="group" aria-label="병원 정렬">
                    <button
                        type="button"
                        aria-pressed={sort === 'RATING'}
                        onClick={() => changeSort('RATING')}
                    >
                        <Star size={15} aria-hidden="true" />
                        평점 높은순
                    </button>
                    <button
                        type="button"
                        aria-pressed={sort === 'REVIEWS'}
                        onClick={() => changeSort('REVIEWS')}
                    >
                        <MessageSquare size={15} aria-hidden="true" />
                        리뷰 많은순
                    </button>
                </div>
            </div>
            {hospitals.isLoading ? (
                <Loading text="조건에 맞는 병원을 찾고 있어요" />
            ) : hospitals.isError ? (
                <ErrorState error={hospitals.error} retry={() => hospitals.refetch()} />
            ) : (
                <>
                    {hospitals.data?.message && (
                        <Notice tone={hospitals.data.source === 'SAMPLE' ? 'warning' : 'info'}>
                            {hospitals.data.message}
                        </Notice>
                    )}
                    {hospitals.data?.items.length ? (
                        <div className="hospital-grid">
                            {hospitals.data.items.map((h) => (
                                <HospitalCard
                                    key={h.id}
                                    hospital={h}
                                    onBooking={onBooking}
                                    department={filters.department}
                                />
                            ))}
                        </div>
                    ) : (
                        <div className="empty-inline">
                            <Search size={32} />
                            <h3>조건에 맞는 병원을 찾지 못했어요</h3>
                            <p>병원명 일부를 입력하거나 지역·진료과 조건을 줄여 보세요.</p>
                        </div>
                    )}
                    {totalPages > 1 && (
                        <nav className="hospital-pagination" aria-label="병원 검색 결과 페이지">
                            <button
                                type="button"
                                className="hospital-page-direction"
                                aria-label="이전 페이지"
                                disabled={currentPage <= 1}
                                onClick={() => changePage(currentPage - 1)}
                            >
                                <ChevronLeft size={17} />
                                <span>이전</span>
                            </button>
                            {hospitalPageNumbers(currentPage, totalPages).map((page, index) =>
                                page === 'gap' ? (
                                    <span
                                        key={`gap-${index}`}
                                        className="hospital-pagination-gap"
                                        aria-hidden="true"
                                    >
                                        …
                                    </span>
                                ) : (
                                    <button
                                        type="button"
                                        key={page}
                                        aria-label={`${page}페이지`}
                                        aria-current={page === currentPage ? 'page' : undefined}
                                        onClick={() => changePage(page)}
                                    >
                                        {page}
                                    </button>
                                )
                            )}
                            <button
                                type="button"
                                className="hospital-page-direction"
                                aria-label="다음 페이지"
                                disabled={currentPage >= totalPages}
                                onClick={() => changePage(currentPage + 1)}
                            >
                                <span>다음</span>
                                <ChevronRight size={17} />
                            </button>
                        </nav>
                    )}
                </>
            )}
            <p className="source-footnote">
                병원 정보는 건강보험심사평가원 제공 자료를 사용합니다. 실제 방문 전 진료 여부를
                병원에 확인해 주세요.
            </p>
        </div>
    );
}

function HospitalBookingRoute({
    route,
    selection,
    onSelection,
    user,
    login,
    onDone
}: {
    route: string;
    selection: BookingSelection | null;
    onSelection: (selection: BookingSelection) => void;
    user: User | null;
    login: () => void;
    onDone: () => void;
}) {
    const detail = parseHospitalDetailRoute(route);
    const selected =
        detail &&
        selection &&
        !selection.reservation &&
        selection.hospital.id === detail.hospitalId &&
        (!detail.department || selection.department === detail.department)
            ? selection
            : null;
    const hospital = useQuery({
        queryKey: ['hospital', detail?.hospitalId],
        queryFn: ({ signal }) =>
            api<Hospital>(`/hospitals/${encodeURIComponent(detail!.hospitalId)}`, { signal }),
        enabled: !!detail && !selected,
        retry: (attempt, error) =>
            !(error instanceof ApiError && error.status === 404) && attempt < 1
    });
    const back = () => go(searchReturnRoute());
    if (!detail)
        return (
            <EmptyPage
                icon={<Search />}
                title="병원 주소를 확인해 주세요"
                body="올바르지 않은 병원 주소예요. 병원 목록에서 다시 선택해 주세요."
                action="병원 목록"
                onAction={back}
            />
        );
    if (!selected && hospital.isPending)
        return (
            <div className="page-wrap">
                <Loading text="병원 정보를 확인하고 있어요" />
            </div>
        );
    if (!selected && (hospital.isError || !hospital.data))
        return (
            <div className="page-wrap">
                <button className="text-button" onClick={back}>
                    <ChevronLeft size={16} />
                    병원 목록
                </button>
                <ErrorState
                    error={hospital.error || new Error('병원 정보를 찾을 수 없어요.')}
                    retry={() => void hospital.refetch()}
                />
            </div>
        );
    const currentHospital = selected?.hospital || hospital.data!;
    const requestedDepartment = detail.department;
    const initialDepartment =
        requestedDepartment &&
        currentHospital.departments?.some((item) => item.code === requestedDepartment)
            ? requestedDepartment
            : currentHospital.departmentCode || currentHospital.departments?.[0]?.code || '01';
    const currentSelection = selected || {
        hospital: currentHospital,
        department: initialDepartment
    };
    return (
        <BookingPage
            selection={currentSelection}
            onDraft={(department, draft) => onSelection({ ...currentSelection, department, draft })}
            user={user}
            login={login}
            onDone={onDone}
        />
    );
}

function BookingPage({
    selection,
    onDraft,
    user,
    login,
    onDone
}: {
    selection: BookingSelection;
    onDraft: (department: string, draft: BookingDraft) => void;
    user: User | null;
    login: () => void;
    onDone: () => void;
}) {
    return (
        <BookingForm
            selection={selection}
            onDraft={onDraft}
            user={user}
            login={login}
            onDone={onDone}
            onBack={() => go(searchReturnRoute())}
        />
    );
}

function ReservationsPage({
    user,
    ready,
    login,
    onBooking,
    notify
}: {
    user: User | null;
    ready: boolean;
    login: () => void;
    onBooking: (hospital: Hospital, department?: string, reservation?: Reservation) => void;
    notify: (message: string) => void;
}) {
    const queryClient = useQueryClient();
    const [tab, setTab] = useState<Reservation['status']>(() =>
        new URLSearchParams(window.location.search).get('tab') === 'completed'
            ? 'COMPLETED'
            : 'RESERVED'
    );
    const [cancelTarget, setCancelTarget] = useState<Reservation | null>(null);
    const [page, setPage] = useState(0);
    const [dateRange, setDateRange] = useState<ReservationDateRange>({ from: '', to: '' });
    const [changeError, setChangeError] = useState('');
    const [changing, setChanging] = useState('');
    const reservations = useQuery({
        queryKey: ['reservations', user?.id, tab, dateRange, page],
        queryFn: ({ signal }) =>
            api<ReservationPage>('/reservations?' + reservationListParams(tab, page, dateRange), {
                signal
            }),
        enabled: !!user
    });
    useEffect(() => {
        if (reservations.data && !reservations.isFetching)
            setPage((current) => availableReservationPage(current, reservations.data.totalPages));
    }, [reservations.data, reservations.isFetching]);
    function changeStatus(status: Reservation['status']) {
        setTab(status);
        setPage(0);
    }
    const cancel = useMutation({
        mutationFn: (r: Reservation) =>
            api<Reservation>(`/reservations/${r.id}`, {
                method: 'DELETE',
                headers: { 'Idempotency-Key': `cancel-${r.id}` }
            }),
        onSuccess: () => {
            setCancelTarget(null);
            queryClient.invalidateQueries({ queryKey: ['reservations'] });
            queryClient.invalidateQueries({ queryKey: ['slots'] });
            notify('예약을 취소했어요.');
        }
    });
    async function change(r: Reservation) {
        setChanging(r.id);
        setChangeError('');
        try {
            const hospital = await api<Hospital>(`/hospitals/${r.hospitalId}`);
            const dept = reservationDepartmentCode(r, hospital.departments);
            if (!dept)
                throw new Error('기존 예약의 진료과를 확인할 수 없어요. 병원에 문의해 주세요.');
            onBooking(hospital, dept, r);
        } catch (e) {
            setChangeError(e instanceof Error ? e.message : '병원 정보를 불러오지 못했어요.');
        } finally {
            setChanging('');
        }
    }
    if (!ready)
        return (
            <div className="page-wrap">
                <Loading />
            </div>
        );
    if (!user)
        return (
            <EmptyPage
                icon={<ClipboardList />}
                title="내 예약을 한눈에 확인하세요"
                body="로그인하면 예약한 일정을 확인하고 변경하거나 취소할 수 있어요."
                action="로그인하기"
                onAction={login}
            />
        );
    const items = reservations.data?.items || [];
    const counts = reservations.data?.statusCounts;
    const upcoming = counts?.RESERVED ?? 0;
    const completed = counts?.COMPLETED ?? 0;
    const canceled = counts?.CANCELED ?? 0;
    const statusLabels = { RESERVED: '예약 중', COMPLETED: '진료 완료', CANCELED: '취소 완료' };
    const emptyTitles = {
        RESERVED: '아직 예약한 일정이 없어요',
        COMPLETED: '완료한 진료가 없어요',
        CANCELED: '취소한 예약이 없어요'
    };
    const emptyDescriptions = {
        RESERVED: '원하는 병원과 시간을 선택해 첫 예약을 해보세요.',
        COMPLETED: '병원에서 진료 완료로 처리한 예약이 여기에 표시됩니다.',
        CANCELED: '취소한 예약은 여기에 표시됩니다.'
    };
    return (
        <div className="page-wrap service-page reservations-page">
            <ServicePageHeading
                eyebrow="MY APPOINTMENTS"
                title={`${user.name}님의 예약`}
                description="예약한 일정을 확인하고, 필요한 경우 변경하거나 취소하세요."
            />
            <div className="reservation-overview">
                <span className="overview-icon">
                    <CalendarCheck2 size={30} />
                </span>
                <div>
                    <span>
                        {dateRange.from || dateRange.to ? '선택한 기간의 예약' : '나의 예약'}
                    </span>
                    <h2>
                        예약 중인 일정 <strong>{upcoming}건</strong>
                    </h2>
                </div>
                <button className="button secondary" onClick={() => go('/search')}>
                    <Plus size={17} />새 예약
                </button>
            </div>
            <div className="tabs" role="tablist" aria-label="예약 상태">
                <button
                    role="tab"
                    aria-selected={tab === 'RESERVED'}
                    className={tab === 'RESERVED' ? 'selected' : ''}
                    onClick={() => changeStatus('RESERVED')}
                >
                    예약 중 <span>{upcoming}</span>
                </button>
                <button
                    role="tab"
                    aria-selected={tab === 'COMPLETED'}
                    className={tab === 'COMPLETED' ? 'selected' : ''}
                    onClick={() => changeStatus('COMPLETED')}
                >
                    완료 내역 <span>{completed}</span>
                </button>
                <button
                    role="tab"
                    aria-selected={tab === 'CANCELED'}
                    className={tab === 'CANCELED' ? 'selected' : ''}
                    onClick={() => changeStatus('CANCELED')}
                >
                    취소 내역 <span>{canceled}</span>
                </button>
            </div>
            <div className="reservation-filters">
                <ReservationDateFilter
                    range={dateRange}
                    onChange={(range) => {
                        setDateRange(range);
                        setPage(0);
                    }}
                />
            </div>
            {changeError && <Notice tone="error">{changeError}</Notice>}
            {reservations.isLoading ? (
                <Loading text="예약 내역을 불러오고 있어요" />
            ) : reservations.isError ? (
                <ErrorState error={reservations.error} retry={() => reservations.refetch()} />
            ) : items.length ? (
                <div className="reservation-list">
                    {items.map((r) => (
                        <article className="reservation-card panel" key={r.id}>
                            <div className="reservation-date">
                                <span>
                                    {new Date(r.startAt).toLocaleDateString('ko-KR', {
                                        month: 'short',
                                        timeZone: 'Asia/Seoul'
                                    })}
                                </span>
                                <strong>
                                    {new Date(r.startAt)
                                        .toLocaleDateString('ko-KR', {
                                            day: 'numeric',
                                            timeZone: 'Asia/Seoul'
                                        })
                                        .replace('일', '')}
                                </strong>
                                <small>
                                    {new Date(r.startAt).toLocaleDateString('ko-KR', {
                                        weekday: 'long',
                                        timeZone: 'Asia/Seoul'
                                    })}
                                </small>
                            </div>
                            <div className="reservation-detail">
                                <span
                                    className={`status-badge ${r.status === 'CANCELED' ? 'canceled' : r.status === 'COMPLETED' ? 'completed' : ''}`}
                                >
                                    {statusLabels[r.status]}
                                </span>
                                <h2>{r.hospitalName}</h2>
                                <p>
                                    {r.departmentName} · {r.doctorName}
                                </p>
                                <p className="icon-text">
                                    <Clock3 size={15} />
                                    {dateLabel(r.startAt)} {timeLabel(r.startAt)}
                                </p>
                                {r.status === 'COMPLETED' && r.completedAt && (
                                    <p className="reservation-completed-time">
                                        완료 처리 · {dateLabel(r.completedAt)}{' '}
                                        {timeLabel(r.completedAt)}
                                    </p>
                                )}
                                <small className="reservation-number">
                                    예약 번호 {r.id.slice(0, 8).toUpperCase()}
                                </small>
                            </div>
                            {r.status === 'COMPLETED' && (
                                <CompletedReviewAction
                                    reservation={r}
                                    userId={user.id}
                                    notify={notify}
                                />
                            )}
                            {r.status === 'RESERVED' && Date.parse(r.startAt) > Date.now() && (
                                <div className="reservation-actions">
                                    <button
                                        className="button outline small"
                                        onClick={() => change(r)}
                                        disabled={!!changing}
                                    >
                                        {changing === r.id ? (
                                            <LoaderCircle className="spin" size={16} />
                                        ) : (
                                            <CalendarDays size={16} />
                                        )}
                                        일정 변경
                                    </button>
                                    <button
                                        className="button quiet small"
                                        onClick={() => {
                                            cancel.reset();
                                            setCancelTarget(r);
                                        }}
                                    >
                                        예약 취소
                                    </button>
                                </div>
                            )}
                        </article>
                    ))}
                </div>
            ) : (
                <div className="empty-inline reservation-empty">
                    <CalendarDays size={39} />
                    <h3>
                        {dateRange.from || dateRange.to
                            ? '선택한 기간에 예약 내역이 없어요'
                            : emptyTitles[tab]}
                    </h3>
                    <p>
                        {dateRange.from || dateRange.to
                            ? '기간이나 예약 상태를 바꿔 확인해 주세요.'
                            : emptyDescriptions[tab]}
                    </p>
                    {tab === 'RESERVED' && (
                        <button className="button primary" onClick={() => go('/search')}>
                            병원 찾기
                        </button>
                    )}
                </div>
            )}
            {!reservations.isError && (
                <ReservationPagination
                    result={reservations.data}
                    page={page}
                    pending={reservations.isFetching}
                    onChange={setPage}
                />
            )}
            <Notice>
                병원에서 예약을 변경·취소하거나 진료 완료로 처리할 수 있어요. 방문 전에 최신 예약
                상태를 확인해 주세요.
            </Notice>
            {cancelTarget && (
                <Dialog
                    title="예약을 취소할까요?"
                    close={() => {
                        if (!cancel.isPending) setCancelTarget(null);
                    }}
                >
                    <p className="dialog-copy">
                        {cancelTarget.hospitalName}
                        <br />
                        {dateLabel(cancelTarget.startAt)} {timeLabel(cancelTarget.startAt)}
                    </p>
                    <p className="muted">취소한 예약은 다시 예약해야 이용할 수 있어요.</p>
                    {cancel.isError && <Notice tone="error">{cancel.error.message}</Notice>}
                    <div className="dialog-actions">
                        <button
                            className="button secondary"
                            onClick={() => setCancelTarget(null)}
                            disabled={cancel.isPending}
                        >
                            유지하기
                        </button>
                        <button
                            className="button danger"
                            onClick={() => cancel.mutate(cancelTarget)}
                            disabled={cancel.isPending}
                        >
                            {cancel.isPending ? '취소 중' : '예약 취소'}
                        </button>
                    </div>
                </Dialog>
            )}
        </div>
    );
}

function MyPage({
    user,
    ready,
    login,
    withdrawalReturn,
    onWithdrawalReturnHandled,
    onWithdrawn,
    onPasswordChanged
}: {
    user: User | null;
    ready: boolean;
    login: () => void;
    withdrawalReturn: string;
    onWithdrawalReturnHandled: () => void;
    onWithdrawn: (result: DeleteMemberResult) => void;
    onPasswordChanged: (result: AuthResult, previousToken: string) => void;
}) {
    if (!ready)
        return (
            <div className="page-wrap">
                <Loading text="내 정보를 확인하고 있어요" />
            </div>
        );
    if (!user)
        return (
            <EmptyPage
                icon={<UserRound />}
                title="로그인 후 내 정보를 확인해 주세요"
                body="마이페이지에서 가입한 아이디와 회원 정보를 확인할 수 있어요."
                action="로그인하기"
                onAction={login}
            />
        );
    return (
        <div className="page-wrap service-page my-page">
            <ServicePageHeading
                eyebrow="MY ACCOUNT"
                title="마이페이지"
                description={`${user.name}님의 회원 정보를 확인해 보세요.`}
            />
            <div className="profile-layout">
                <section className="panel profile-panel" aria-labelledby="profile-title">
                    <div className="profile-heading">
                        <span className="profile-icon">
                            <UserRound size={28} />
                        </span>
                        <div>
                            <h2 id="profile-title">내 회원 정보</h2>
                            <p>가입한 계정으로 예약을 관리할 수 있어요.</p>
                        </div>
                    </div>
                    <dl className="profile-details">
                        <div>
                            <dt>이름</dt>
                            <dd>{user.name}</dd>
                        </div>
                        <div>
                            <dt>아이디</dt>
                            <dd>{user.loginId}</dd>
                        </div>
                        <div>
                            <dt>로그인 방식</dt>
                            <dd>
                                <span
                                    className={`login-method ${(user.authProvider || 'LOCAL').toLowerCase()}`}
                                >
                                    {loginMethod(user.authProvider)}
                                </span>
                            </dd>
                        </div>
                        <div>
                            <dt>이메일</dt>
                            <dd>{user.email || <span className="muted">등록하지 않음</span>}</dd>
                        </div>
                        <div>
                            <dt>전화번호</dt>
                            <dd>
                                {user.phone ? (
                                    formatPhone(user.phone)
                                ) : (
                                    <span className="muted">미등록</span>
                                )}
                            </dd>
                        </div>
                        <div>
                            <dt>회원 구분</dt>
                            <dd>{user.role === 'ADMIN' ? '관리자' : '일반 회원'}</dd>
                        </div>
                    </dl>
                    <div className="profile-actions">
                        <a className="button primary" href="/reservations">
                            <CalendarDays size={18} />내 예약 보기
                        </a>
                        {user.role === 'ADMIN' && (
                            <>
                                <a className="button secondary" href="/admin/members">
                                    회원목록 보기
                                </a>
                                <a className="button secondary" href="/admin/hospital-refreshes">
                                    병원 갱신 기록 보기
                                </a>
                            </>
                        )}
                    </div>
                    <MyReviewLinks />
                </section>
                <section
                    className="panel profile-settings-panel"
                    aria-labelledby="account-settings-title"
                >
                    <div className="profile-heading">
                        <span className="profile-icon">
                            <Settings2 size={28} />
                        </span>
                        <div>
                            <h2 id="account-settings-title">계정 관리</h2>
                            <p>비밀번호와 연락 정보를 관리하세요.</p>
                        </div>
                    </div>
                    <PasswordChange key={user.id} user={user} onChanged={onPasswordChanged} />
                    {user.role === 'USER' && (
                        <EmailChange
                            key={'email-' + user.id}
                            user={user}
                            onChanged={onPasswordChanged}
                        />
                    )}
                    {user.role === 'USER' && (
                        <MembershipWithdrawal
                            key={user.id}
                            user={user}
                            returnCode={withdrawalReturn}
                            onReturnHandled={onWithdrawalReturnHandled}
                            onSuccess={onWithdrawn}
                        />
                    )}
                </section>
            </div>
        </div>
    );
}

function MembershipWithdrawal({
    user,
    returnCode,
    onReturnHandled,
    onSuccess
}: {
    user: User;
    returnCode: string;
    onReturnHandled: () => void;
    onSuccess: (result: DeleteMemberResult) => void;
}) {
    const social = user.authProvider === 'GOOGLE' || user.authProvider === 'KAKAO';
    const [open, setOpen] = useState(!!returnCode);
    const [password, setPassword] = useState('');
    const [phoneVerificationToken, setPhoneVerificationToken] = useState('');
    const [verifying, setVerifying] = useState(false);
    const [error, setError] = useState('');
    const busy = useRef(false);
    const remove = useMutation({
        mutationFn: () =>
            api<DeleteMemberResult>('/members/me', {
                method: 'DELETE',
                body: JSON.stringify({ password, phoneVerificationToken })
            }),
        onSuccess: (result) => {
            setPassword('');
            setPhoneVerificationToken('');
            onSuccess(result);
        },
        onError: (reason) => {
            setError(reason.message);
        },
        onSettled: () => {
            busy.current = false;
        }
    });
    useEffect(() => {
        if (returnCode) onReturnHandled();
    }, [returnCode, onReturnHandled]);
    function close() {
        if (busy.current || verifying) return;
        setOpen(false);
        setPassword('');
        setError('');
        setPhoneVerificationToken('');
        remove.reset();
    }
    function submit(event: FormEvent) {
        event.preventDefault();
        if (busy.current || verifying) return;
        if (!social && !password) {
            setError('현재 비밀번호를 입력해 주세요.');
            return;
        }
        if (!phoneVerificationToken) {
            setError('가입한 휴대전화 번호로 문자 인증을 완료해 주세요.');
            return;
        }
        busy.current = true;
        setError('');
        remove.mutate();
    }
    return (
        <div className="profile-withdrawal">
            <p>서비스 이용을 마치려면 회원 탈퇴를 진행할 수 있어요.</p>
            <button
                className="text-button withdrawal-link"
                type="button"
                onClick={() => {
                    setPassword('');
                    setError('');
                    setPhoneVerificationToken('');
                    setOpen(true);
                }}
            >
                회원 탈퇴
            </button>
            {open && (
                <Dialog title="회원 탈퇴" close={close}>
                    <p className="dialog-copy">
                        탈퇴하면 회원 정보가 삭제되고 예약 중인 예약이 모두 취소돼요. 탈퇴한 계정과
                        예약은 복구할 수 없어요.
                    </p>
                    <form className="auth-form withdrawal-form" onSubmit={submit}>
                        <div className="field">
                            <span>가입한 휴대전화</span>
                            <span>
                                {user.phone ? formatPhone(user.phone) : '등록된 전화번호가 없어요.'}
                            </span>
                            <PhoneVerification
                                purpose="WITHDRAWAL"
                                phone={user.phone || ''}
                                onVerified={setPhoneVerificationToken}
                                onBusy={setVerifying}
                                disabled={remove.isPending}
                            />
                        </div>
                        {!social && (
                            <label className="field">
                                현재 비밀번호
                                <input
                                    name="currentPassword"
                                    type="password"
                                    autoComplete="current-password"
                                    value={password}
                                    onChange={(event) => setPassword(event.target.value)}
                                    required
                                    maxLength={100}
                                    disabled={remove.isPending}
                                    placeholder="현재 비밀번호를 입력해 주세요"
                                />
                            </label>
                        )}
                        {error && <Notice tone="error">{error}</Notice>}
                        <div className="dialog-actions withdrawal-actions">
                            <button
                                className="button secondary"
                                type="button"
                                onClick={close}
                                disabled={remove.isPending || verifying}
                            >
                                취소
                            </button>
                            <button
                                className="button danger"
                                type="submit"
                                disabled={
                                    remove.isPending ||
                                    verifying ||
                                    !phoneVerificationToken ||
                                    (!social && !password)
                                }
                            >
                                {remove.isPending ? (
                                    <>
                                        <LoaderCircle size={17} className="spin" />
                                        탈퇴 처리 중
                                    </>
                                ) : (
                                    '탈퇴하기'
                                )}
                            </button>
                        </div>
                    </form>
                </Dialog>
            )}
        </div>
    );
}

function AdminMembersPage({
    user,
    ready,
    login,
    notify
}: {
    user: User | null;
    ready: boolean;
    login: () => void;
    notify: (message: string) => void;
}) {
    const queryClient = useQueryClient();
    const [memberType, setMemberType] = useState<'personal' | 'hospital'>('personal');
    const [searchInput, setSearchInput] = useState('');
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);
    const [deleteTarget, setDeleteTarget] = useState<Member | null>(null);
    const members = useQuery({
        queryKey: ['admin-members', user?.id, memberType, search, page],
        queryFn: ({ signal }) =>
            api<MemberPage>(
                `/admin/members?${queryString({ type: memberType, q: search, page: String(page), pageSize: '50' })}`,
                { signal }
            ),
        enabled: ready && user?.role === 'ADMIN'
    });
    useEffect(() => {
        if (members.data && members.data.page !== page) setPage(members.data.page);
    }, [members.data, page]);
    function selectType(type: 'personal' | 'hospital') {
        if (type === memberType) return;
        setMemberType(type);
        setSearchInput('');
        setSearch('');
        setPage(1);
    }
    function resetSearch() {
        setSearchInput('');
        setSearch('');
        setPage(1);
    }
    function submitSearch(event: FormEvent) {
        event.preventDefault();
        const next = searchInput.trim();
        setSearchInput(next);
        setSearch(next);
        setPage(1);
        if (next === search && page === 1) members.refetch();
    }
    const remove = useMutation({
        mutationFn: (member: Member) => {
            if (
                user?.role !== 'ADMIN' ||
                member.id === user.id ||
                !['USER', 'HOSPITAL'].includes(member.role)
            )
                throw new Error('본인과 관리자 계정은 삭제할 수 없어요.');
            return api<DeleteMemberResult>(`/admin/members/${encodeURIComponent(member.id)}`, {
                method: 'DELETE'
            });
        },
        onSuccess: (result) => {
            queryClient.setQueryData<MemberPage>(
                ['admin-members', user?.id, memberType, search, page],
                (current) =>
                    current
                        ? {
                              ...current,
                              items: current.items.filter(
                                  (member) => member.id !== result.deletedUserId
                              ),
                              total: Math.max(0, current.total - 1)
                          }
                        : current
            );
            if (page > 1 && members.data?.items.length === 1) setPage(page - 1);
            queryClient.invalidateQueries({ queryKey: ['admin-members'] });
            queryClient.invalidateQueries({ queryKey: ['reservations'] });
            queryClient.invalidateQueries({ queryKey: ['slots'] });
            queryClient.invalidateQueries({ queryKey: ['admin-slots'] });
            queryClient.invalidateQueries({ queryKey: ['hospitals'] });
            queryClient.invalidateQueries({ queryKey: ['hospital'] });
            queryClient.invalidateQueries({ queryKey: ['doctors'] });
            queryClient.invalidateQueries({ queryKey: ['hospital-manage'] });
            queryClient.invalidateQueries({ queryKey: ['hospital-reviews'] });
            queryClient.invalidateQueries({ queryKey: ['my-reviews'] });
            setDeleteTarget(null);
            notify(
                result.canceledReservations > 0
                    ? `회원을 삭제하고 진행 중인 예약 ${result.canceledReservations}건을 취소했어요.`
                    : result.message
            );
        }
    });
    const hospitalTab = memberType === 'hospital';
    const visibleMembers = members.data?.items || [];
    const resultPage = members.data?.page || page;
    const pageSize = members.data?.pageSize || 50;
    const total = members.data?.total || 0;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    if (!ready)
        return (
            <div className="page-wrap">
                <Loading text="관리자 권한을 확인하고 있어요" />
            </div>
        );
    if (!user)
        return (
            <EmptyPage
                icon={<ShieldCheck />}
                title="관리자 로그인이 필요해요"
                body="관리자 계정으로 개인 회원과 병원 회원을 관리할 수 있어요."
                action="로그인하기"
                onAction={login}
            />
        );
    if (user.role !== 'ADMIN')
        return (
            <EmptyPage
                icon={<ShieldCheck />}
                title="관리자 전용 메뉴예요"
                body="내 회원 정보는 마이페이지에서 확인해 주세요."
                action="마이페이지로"
                onAction={() => go('/mypage')}
            />
        );
    return (
        <div className="page-wrap members-page">
            <AdminPageLinks active="members" />
            <div className="page-heading compact-heading">
                <div>
                    <span className="eyebrow">MEMBER MANAGEMENT</span>
                    <h1>회원목록</h1>
                    <p>개인 회원과 병원 회원을 구분해 계정을 관리해요.</p>
                </div>
                <span className="admin-badge">
                    <ShieldCheck size={17} />
                    관리자
                </span>
            </div>
            <div
                className="tabs"
                role="tablist"
                aria-label="회원 유형"
                onKeyDown={(event) => {
                    if (
                        remove.isPending ||
                        !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)
                    )
                        return;
                    event.preventDefault();
                    const next =
                        event.key === 'Home'
                            ? 'personal'
                            : event.key === 'End'
                              ? 'hospital'
                              : hospitalTab
                                ? 'personal'
                                : 'hospital';
                    selectType(next);
                    document.getElementById('member-tab-' + next)?.focus();
                }}
            >
                {(['personal', 'hospital'] as const).map((type) => (
                    <button
                        id={'member-tab-' + type}
                        key={type}
                        role="tab"
                        type="button"
                        className={memberType === type ? 'selected' : ''}
                        aria-selected={memberType === type}
                        aria-controls="member-list-panel"
                        tabIndex={memberType === type ? 0 : -1}
                        disabled={remove.isPending}
                        onClick={() => selectType(type)}
                    >
                        {type === 'personal' ? '개인 회원' : '병원 회원'}
                        {members.data && (
                            <span>
                                {(type === 'personal'
                                    ? members.data.personalCount
                                    : members.data.hospitalCount
                                ).toLocaleString()}
                            </span>
                        )}
                    </button>
                ))}
            </div>
            <section
                id="member-list-panel"
                className="panel members-panel"
                role="tabpanel"
                aria-labelledby={'member-tab-' + memberType}
                tabIndex={0}
            >
                <div className="section-heading">
                    <div>
                        <h2 id="member-list-title">
                            {hospitalTab ? '병원 회원' : '개인 회원'}{' '}
                            {members.data && (
                                <span className="member-count">
                                    {search ? '검색 결과 ' : ''}
                                    {total.toLocaleString()}
                                    {hospitalTab ? '곳' : '명'}
                                </span>
                            )}
                        </h2>
                        <p>
                            {hospitalTab
                                ? '사업자등록번호로 가입한 병원 계정을 관리해요.'
                                : '본인과 관리자 계정은 삭제할 수 없어요.'}
                        </p>
                    </div>
                    <button
                        className="button secondary small"
                        onClick={() => members.refetch()}
                        disabled={members.isFetching || remove.isPending}
                    >
                        <RefreshCw size={16} className={members.isFetching ? 'spin' : ''} />
                        새로고침
                    </button>
                </div>
                <form
                    className="member-search"
                    role="search"
                    aria-label={hospitalTab ? '병원 회원 검색' : '개인 회원 검색'}
                    onSubmit={submitSearch}
                >
                    <label className="field" htmlFor="member-search-input">
                        {hospitalTab ? '사업자등록번호' : '이름 또는 연락처'}
                        <input
                            id="member-search-input"
                            type="search"
                            value={searchInput}
                            maxLength={100}
                            autoComplete="off"
                            inputMode={hospitalTab ? 'tel' : 'text'}
                            placeholder={
                                hospitalTab
                                    ? '예: 110-82-00472'
                                    : '이름 또는 연락처를 입력해 주세요'
                            }
                            aria-describedby="member-search-help"
                            disabled={remove.isPending}
                            onChange={(event) => setSearchInput(event.target.value)}
                        />
                    </label>
                    <div className="member-search-actions">
                        <button
                            className="button primary"
                            type="submit"
                            disabled={remove.isPending}
                        >
                            <Search size={17} />
                            검색
                        </button>
                        <button
                            className="button secondary"
                            type="button"
                            onClick={resetSearch}
                            disabled={remove.isPending || (!searchInput && !search)}
                        >
                            초기화
                        </button>
                    </div>
                    <p id="member-search-help">
                        {hospitalTab
                            ? '사업자등록번호의 일부로도 검색할 수 있어요.'
                            : '이름이나 연락처의 일부로도 검색할 수 있어요.'}
                        {' 번호는 하이픈 없이 입력해도 돼요.'}
                    </p>
                </form>
                <p className="member-result-status" role="status">
                    {members.isFetching
                        ? '회원목록을 조회하고 있어요.'
                        : members.data
                          ? `${search ? '검색 결과' : '전체'} ${total.toLocaleString()}${hospitalTab ? '곳' : '명'}${total ? ` · ${(resultPage - 1) * pageSize + 1}–${Math.min(resultPage * pageSize, total)}${hospitalTab ? '번째 병원' : '번째 회원'} 표시` : ''}`
                          : ''}
                </p>
                {members.isLoading ? (
                    <Loading text="회원목록을 불러오고 있어요" />
                ) : members.isError ? (
                    <ErrorState error={members.error} retry={() => members.refetch()} />
                ) : visibleMembers.length ? (
                    <div className="member-table-wrap">
                        <table className="member-table">
                            <thead>
                                <tr>
                                    <th scope="col">{hospitalTab ? '병원명' : '이름'}</th>
                                    <th scope="col">{hospitalTab ? '사업자등록번호' : '아이디'}</th>
                                    {!hospitalTab && (
                                        <>
                                            <th scope="col">로그인 방식</th>
                                            <th scope="col">이메일</th>
                                        </>
                                    )}
                                    <th scope="col">전화번호</th>
                                    {!hospitalTab && <th scope="col">회원 구분</th>}
                                    <th scope="col">가입일</th>
                                    <th scope="col">관리</th>
                                </tr>
                            </thead>
                            <tbody>
                                {visibleMembers.map((member) => (
                                    <tr key={member.id}>
                                        <td data-label={hospitalTab ? '병원명' : '이름'}>
                                            <strong>{member.name}</strong>
                                            {member.id === user.id && (
                                                <span className="self-badge">본인</span>
                                            )}
                                            {member.testUser && (
                                                <span className="test-member-badge">임시 회원</span>
                                            )}
                                        </td>
                                        <td data-label={hospitalTab ? '사업자등록번호' : '아이디'}>
                                            {hospitalTab
                                                ? formatBusinessNumber(member.businessNumber || '')
                                                : member.loginId}
                                        </td>
                                        {!hospitalTab && (
                                            <>
                                                <td data-label="로그인 방식">
                                                    <span
                                                        className={`login-method ${(member.authProvider || 'LOCAL').toLowerCase()}`}
                                                    >
                                                        {loginMethod(member.authProvider)}
                                                    </span>
                                                </td>
                                                <td data-label="이메일">
                                                    {member.email || (
                                                        <span className="muted">등록하지 않음</span>
                                                    )}
                                                </td>
                                            </>
                                        )}
                                        <td data-label="전화번호">
                                            {member.phone ? (
                                                formatPhone(member.phone)
                                            ) : (
                                                <span className="muted">미등록</span>
                                            )}
                                        </td>
                                        {!hospitalTab && (
                                            <td data-label="회원 구분">
                                                {member.role === 'ADMIN' ? '관리자' : '일반 회원'}
                                            </td>
                                        )}
                                        <td data-label="가입일">
                                            {member.createdAt ? (
                                                <time dateTime={member.createdAt}>
                                                    {fetchedLabel(member.createdAt)}
                                                </time>
                                            ) : (
                                                '확인 불가'
                                            )}
                                        </td>
                                        <td data-label="관리">
                                            {['USER', 'HOSPITAL'].includes(member.role) &&
                                            member.id !== user.id ? (
                                                <button
                                                    className="button quiet small"
                                                    aria-label={`${member.name} (${hospitalTab ? formatBusinessNumber(member.businessNumber || '') : member.loginId}) 회원 삭제`}
                                                    onClick={() => {
                                                        remove.reset();
                                                        setDeleteTarget(member);
                                                    }}
                                                    disabled={remove.isPending}
                                                >
                                                    회원 삭제
                                                </button>
                                            ) : (
                                                <span className="protected-member">
                                                    <ShieldCheck size={14} />
                                                    삭제 불가
                                                </span>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <div className="empty-inline">
                        {search ? (
                            <Search size={35} />
                        ) : hospitalTab ? (
                            <Building2 size={35} />
                        ) : (
                            <UserRound size={35} />
                        )}
                        <h3>
                            {search
                                ? '검색된 회원이 없어요'
                                : hospitalTab
                                  ? '등록된 병원 회원이 없어요'
                                  : '등록된 개인 회원이 없어요'}
                        </h3>
                        <p>
                            {search
                                ? '검색어를 확인하거나 초기화해 전체 회원을 확인해 주세요.'
                                : hospitalTab
                                  ? '병원이 가입하면 이곳에 표시돼요.'
                                  : '새 회원이 가입하면 이곳에 표시돼요.'}
                        </p>
                    </div>
                )}
                {members.data && !members.isError && total > 0 && (
                    <nav className="member-pagination" aria-label="회원 목록 페이지">
                        <button
                            className="button secondary small"
                            type="button"
                            disabled={resultPage <= 1 || members.isFetching || remove.isPending}
                            onClick={() => setPage(resultPage - 1)}
                        >
                            <ChevronLeft size={17} />
                            이전
                        </button>
                        <span aria-current="page">
                            {resultPage.toLocaleString()} / {totalPages.toLocaleString()} 페이지
                        </span>
                        <button
                            className="button secondary small"
                            type="button"
                            disabled={
                                resultPage >= totalPages || members.isFetching || remove.isPending
                            }
                            onClick={() => setPage(resultPage + 1)}
                        >
                            다음
                            <ChevronRight size={17} />
                        </button>
                    </nav>
                )}
            </section>
            {deleteTarget && (
                <Dialog
                    title={
                        deleteTarget.role === 'HOSPITAL'
                            ? '병원 회원을 탈퇴 처리할까요?'
                            : '회원 계정을 삭제할까요?'
                    }
                    close={() => {
                        if (!remove.isPending) setDeleteTarget(null);
                    }}
                >
                    <p className="dialog-copy">
                        <strong>{deleteTarget.name}</strong>
                        {' · '}
                        {deleteTarget.role === 'HOSPITAL'
                            ? `사업자등록번호 ${formatBusinessNumber(deleteTarget.businessNumber || '')}`
                            : `아이디 ${deleteTarget.loginId}`}
                    </p>
                    <Notice tone="warning">
                        {deleteTarget.role === 'HOSPITAL'
                            ? '병원 계정의 로그인이 차단되고 병원 검색과 새 예약 접수가 중지돼요. 이 병원의 예약 중인 예약은 모두 취소되며 의료진과 시간표도 예약을 받지 않는 상태로 바뀌어요. 기존 예약 이력과 병원 기본정보는 보관돼요.'
                            : '계정을 삭제하면 이 회원은 더 이상 로그인할 수 없어요. 진행 중인 예약은 모두 취소되고, 해당 시간대의 예약 가능 인원이 복구돼요.'}
                        {' 삭제한 계정은 되돌릴 수 없어요.'}
                    </Notice>
                    {remove.isError && <Notice tone="error">{remove.error.message}</Notice>}
                    <div className="dialog-actions">
                        <button
                            className="button secondary"
                            onClick={() => setDeleteTarget(null)}
                            disabled={remove.isPending}
                        >
                            취소
                        </button>
                        <button
                            className="button danger"
                            onClick={() => remove.mutate(deleteTarget)}
                            disabled={remove.isPending}
                        >
                            {remove.isPending ? (
                                <>
                                    <LoaderCircle size={17} className="spin" />
                                    삭제 중
                                </>
                            ) : (
                                '회원 삭제'
                            )}
                        </button>
                    </div>
                </Dialog>
            )}
        </div>
    );
}

function AdminPage({
    user,
    login,
    notify
}: {
    user: User | null;
    login: () => void;
    notify: (message: string) => void;
}) {
    const queryClient = useQueryClient();
    const [hospitalId, setHospitalId] = useState('');
    const [department, setDepartment] = useState('01');
    const [doctorId, setDoctorId] = useState('');
    const [date, setDate] = useState(today(1));
    const [editing, setEditing] = useState<Slot | null>(null);
    const [capacity, setCapacity] = useState(4);
    const [closed, setClosed] = useState(false);
    const [generate, setGenerate] = useState(false);
    const [startTime, setStartTime] = useState('09:00');
    const [endTime, setEndTime] = useState('17:00');
    const [interval, setInterval] = useState(30);
    const [newCapacity, setNewCapacity] = useState(4);
    const hospitals = useQuery({
        queryKey: ['hospitals', 'admin', 'all', 'NAME'],
        queryFn: ({ signal }) =>
            fetchAllHospitalPages((page, pageSize) =>
                api<HospitalResult>(`/hospitals?sort=NAME&page=${page}&pageSize=${pageSize}`, {
                    signal
                })
            ),
        enabled: user?.role === 'ADMIN'
    });
    const doctors = useQuery({
        queryKey: ['doctors', hospitalId, department],
        queryFn: () =>
            api<{ items: Doctor[] }>(`/hospitals/${hospitalId}/doctors?department=${department}`),
        enabled: !!hospitalId && user?.role === 'ADMIN'
    });
    const slots = useQuery({
        queryKey: ['admin-slots', doctorId, date],
        queryFn: () => api<{ items: Slot[] }>(`/admin/slots?${queryString({ doctorId, date })}`),
        enabled: !!doctorId && user?.role === 'ADMIN'
    });
    const update = useMutation({
        mutationFn: () =>
            api<Slot>(`/admin/slots/${editing!.id}`, {
                method: 'PATCH',
                body: JSON.stringify({ capacity, closed })
            }),
        onSuccess: () => {
            setEditing(null);
            queryClient.invalidateQueries({ queryKey: ['admin-slots'] });
            queryClient.invalidateQueries({ queryKey: ['slots'] });
            notify('진료 일정을 저장했어요.');
        }
    });
    const create = useMutation({
        mutationFn: () =>
            api<{ items: Slot[] }>('/admin/slots', {
                method: 'POST',
                body: JSON.stringify({
                    doctorId,
                    date,
                    startTime,
                    endTime,
                    intervalMinutes: interval,
                    capacity: newCapacity
                })
            }),
        onSuccess: () => {
            setGenerate(false);
            queryClient.invalidateQueries({ queryKey: ['admin-slots'] });
            queryClient.invalidateQueries({ queryKey: ['slots'] });
            notify('새 시간표를 생성했어요.');
        }
    });
    if (!user)
        return (
            <EmptyPage
                icon={<Settings2 />}
                title="관리자 로그인이 필요해요"
                body="관리자 계정으로 진료 일정과 정원을 관리할 수 있어요."
                action="로그인하기"
                onAction={login}
            />
        );
    if (user.role !== 'ADMIN')
        return (
            <EmptyPage
                icon={<ShieldCheck />}
                title="관리자 전용 메뉴예요"
                body="일반 회원은 내 예약에서 본인의 예약을 관리해 주세요."
                action="내 예약 보기"
                onAction={() => go('/reservations')}
            />
        );
    return (
        <div className="page-wrap admin-page">
            <AdminPageLinks active="schedule" />
            <div className="page-heading compact-heading">
                <div>
                    <span className="eyebrow">SCHEDULE MANAGEMENT</span>
                    <h1>진료 일정 관리</h1>
                    <p>등록된 의료진의 시간표, 예약 정원, 휴진 여부를 관리해요.</p>
                </div>
                <span className="admin-badge">
                    <ShieldCheck size={17} />
                    관리자
                </span>
            </div>
            <div className="admin-filters panel">
                <label className="field">
                    병원
                    <select
                        value={hospitalId}
                        onChange={(e) => {
                            setHospitalId(e.target.value);
                            setDoctorId('');
                        }}
                    >
                        <option value="">병원 선택</option>
                        {hospitals.data?.items.map((h) => (
                            <option value={h.id} key={h.id}>
                                {h.name}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="field">
                    진료과
                    <select
                        value={department}
                        onChange={(e) => {
                            setDepartment(e.target.value);
                            setDoctorId('');
                        }}
                    >
                        {DEPARTMENTS.map((d) => (
                            <option key={d.code} value={d.code}>
                                {d.name}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="field">
                    의료진
                    <select
                        value={doctorId}
                        disabled={!hospitalId}
                        onChange={(e) => setDoctorId(e.target.value)}
                    >
                        <option value="">의료진 선택</option>
                        {doctors.data?.items.map((d) => (
                            <option key={d.id} value={d.id}>
                                {d.name}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="field">
                    날짜
                    <input
                        type="date"
                        value={date}
                        min={today()}
                        max={today(90)}
                        onChange={(e) => setDate(e.target.value)}
                    />
                </label>
            </div>
            {(hospitals.isError || doctors.isError) && (
                <ErrorState error={hospitals.error || doctors.error} />
            )}
            <section className="panel admin-schedule">
                <div className="section-heading">
                    <div>
                        <h2>{dateLabel(`${date}T12:00:00+09:00`)} 진료 일정</h2>
                        <p>시간대를 선택하면 정원과 휴진 여부를 수정할 수 있어요.</p>
                    </div>
                    <button
                        className="button primary small"
                        disabled={!doctorId}
                        onClick={() => {
                            create.reset();
                            setGenerate(true);
                        }}
                    >
                        <Plus size={17} />
                        시간표 생성
                    </button>
                </div>
                {!doctorId ? (
                    <div className="empty-inline">
                        <CalendarDays size={35} />
                        <h3>병원과 의료진을 선택해 주세요</h3>
                        <p>선택한 의료진의 진료 시간표가 표시됩니다.</p>
                    </div>
                ) : slots.isLoading ? (
                    <Loading />
                ) : slots.isError ? (
                    <ErrorState error={slots.error} retry={() => slots.refetch()} />
                ) : (
                    <>
                        <div className="schedule-legend">
                            <span>
                                <i className="legend-open" />
                                예약 가능
                            </span>
                            <span>
                                <i className="legend-full" />
                                정원 마감
                            </span>
                            <span>
                                <i className="legend-closed" />
                                휴진
                            </span>
                        </div>
                        <div className="admin-slots">
                            {slots.data?.items.map((s) => (
                                <button
                                    key={s.id}
                                    className={`admin-slot ${s.closed ? 'closed' : s.remaining <= 0 ? 'full' : ''}`}
                                    onClick={() => {
                                        update.reset();
                                        setEditing(s);
                                        setCapacity(s.capacity);
                                        setClosed(s.closed);
                                    }}
                                >
                                    <span>{timeLabel(s.startAt)}</span>
                                    <strong>
                                        {s.closed ? '휴진' : `${s.reservedCount} / ${s.capacity}`}
                                    </strong>
                                    <small>
                                        {s.closed ? '예약 불가' : `잔여 ${s.remaining}명`}
                                    </small>
                                    <Settings2 size={15} />
                                </button>
                            ))}
                        </div>
                        {slots.data?.items.length === 0 && (
                            <div className="empty-inline">
                                등록된 시간이 없어요. 시간표를 생성해 주세요.
                            </div>
                        )}
                    </>
                )}
            </section>
            <Notice>
                기존 예약 수보다 정원을 줄일 수 없으며, 예약이 있는 시간은 휴진으로 변경할 수
                없어요.
            </Notice>
            {editing && (
                <Dialog
                    title={`${timeLabel(editing.startAt)} 일정 수정`}
                    close={() => {
                        if (!update.isPending) setEditing(null);
                    }}
                >
                    <p className="dialog-copy">
                        현재 예약 {editing.reservedCount}명 / 정원 {editing.capacity}명
                    </p>
                    <label className="field">
                        총 정원
                        <input
                            type="number"
                            min={Math.max(1, editing.reservedCount)}
                            max={100}
                            value={capacity}
                            onChange={(e) => setCapacity(Number(e.target.value))}
                        />
                    </label>
                    <label className="check-label">
                        <input
                            type="checkbox"
                            checked={closed}
                            onChange={(e) => setClosed(e.target.checked)}
                        />
                        <span>이 시간대를 휴진으로 설정</span>
                    </label>
                    {update.isError && <Notice tone="error">{update.error.message}</Notice>}
                    <div className="dialog-actions">
                        <button
                            className="button secondary"
                            onClick={() => setEditing(null)}
                            disabled={update.isPending}
                        >
                            닫기
                        </button>
                        <button
                            className="button primary"
                            onClick={() => update.mutate()}
                            disabled={
                                update.isPending ||
                                !Number.isFinite(capacity) ||
                                capacity < 1 ||
                                capacity > 100
                            }
                        >
                            {update.isPending ? '저장 중' : '변경 저장'}
                        </button>
                    </div>
                </Dialog>
            )}
            {generate && (
                <Dialog
                    title="진료 시간표 생성"
                    close={() => {
                        if (!create.isPending) setGenerate(false);
                    }}
                >
                    <p className="dialog-copy">
                        {doctors.data?.items.find((d) => d.id === doctorId)?.name}
                        {' · '}
                        {dateLabel(`${date}T12:00:00+09:00`)}
                    </p>
                    <div className="form-grid">
                        <label className="field">
                            시작 시간
                            <input
                                type="time"
                                value={startTime}
                                onChange={(e) => setStartTime(e.target.value)}
                            />
                        </label>
                        <label className="field">
                            종료 시간
                            <input
                                type="time"
                                value={endTime}
                                onChange={(e) => setEndTime(e.target.value)}
                            />
                        </label>
                        <label className="field">
                            시간 간격
                            <select
                                value={interval}
                                onChange={(e) => setInterval(Number(e.target.value))}
                            >
                                <option value={15}>15분</option>
                                <option value={30}>30분</option>
                                <option value={60}>60분</option>
                            </select>
                        </label>
                        <label className="field">
                            시간당 정원
                            <input
                                type="number"
                                min={1}
                                max={100}
                                value={newCapacity}
                                onChange={(e) => setNewCapacity(Number(e.target.value))}
                            />
                        </label>
                    </div>
                    <p className="muted">
                        이미 등록된 시간과 중복되는 경우 서버의 처리 결과를 안내해요.
                    </p>
                    {create.isError && <Notice tone="error">{create.error.message}</Notice>}
                    <div className="dialog-actions">
                        <button
                            className="button secondary"
                            onClick={() => setGenerate(false)}
                            disabled={create.isPending}
                        >
                            닫기
                        </button>
                        <button
                            className="button primary"
                            onClick={() => create.mutate()}
                            disabled={
                                create.isPending ||
                                startTime >= endTime ||
                                newCapacity < 1 ||
                                newCapacity > 100
                            }
                        >
                            {create.isPending ? '생성 중' : '시간표 생성'}
                        </button>
                    </div>
                </Dialog>
            )}
        </div>
    );
}

function AuthDialog({
    mode,
    setMode,
    close,
    onSuccess,
    beforeSocialLogin,
    socialError,
    initialPreferredProvider
}: {
    mode: 'login' | 'register';
    setMode: (mode: 'login' | 'register') => void;
    close: () => void;
    onSuccess: (result: AuthResult) => void;
    beforeSocialLogin: () => void;
    socialError: string;
    initialPreferredProvider?: AuthProvider;
}) {
    const [accountType, setAccountType] = useState<'personal' | 'hospital'>('personal');
    const [hospitalBusy, setHospitalBusy] = useState(false);
    const [emailToken, setEmailToken] = useState('');
    const [phoneToken, setPhoneToken] = useState('');
    const [existingProvider, setExistingProvider] = useState<AuthProvider>();
    const [preferredProvider, setPreferredProvider] = useState(initialPreferredProvider);
    const [emailBusy, setEmailBusy] = useState(false);
    const [phoneBusy, setPhoneBusy] = useState(false);
    const [recovery, setRecovery] = useState<'loginId' | 'password' | null>(null);
    const [recoveryBusy, setRecoveryBusy] = useState(false);
    const [name, setName] = useState('');
    const [loginId, setLoginId] = useState('');
    const [password, setPassword] = useState('');
    const [passwordConfirmation, setPasswordConfirmation] = useState('');
    const [signupStep, setSignupStep] = useState<1 | 2>(1);
    const [email, setEmail] = useState('');
    const [phone, setPhone] = useState('');
    const [validationError, setValidationError] = useState('');
    const registering = mode === 'register';
    const passwordsMatch = passwordConfirmation.length > 0 && password === passwordConfirmation;
    const contactsReady = Boolean(name.trim() && phoneToken && emailToken && !existingProvider);
    const mutation = useMutation({
        mutationFn: () =>
            api<AuthResult>('/auth/' + mode, {
                method: 'POST',
                body: JSON.stringify(
                    registering
                        ? {
                              name,
                              loginId: loginId.trim(),
                              password,
                              email: email.trim(),
                              phone: normalizePhone(phone),
                              emailVerificationToken: emailToken,
                              phoneVerificationToken: phoneToken
                          }
                        : { loginId: loginId.trim(), password }
                )
            }),
        onSuccess
    });
    const directSocialLogin = useSocialLoginStarter({
        beforeStart: beforeSocialLogin,
        context: `${currentRoute()}|${mode}|${accountType}|${recovery || ''}|${existingProvider || ''}`
    });
    const busy =
        mutation.isPending ||
        hospitalBusy ||
        emailBusy ||
        phoneBusy ||
        recoveryBusy ||
        directSocialLogin.busy;

    function resetCredentials() {
        setSignupStep(1);
        mutation.reset();
        setValidationError('');
        setPassword('');
        setPasswordConfirmation('');
        setEmailToken('');
        setPhoneToken('');
        setExistingProvider(undefined);
    }
    function selectAccount(type: 'personal' | 'hospital') {
        if (busy || type === accountType) return;
        setAccountType(type);
        setRecovery(null);
        setPreferredProvider(undefined);
        resetCredentials();
    }
    function switchMode() {
        setMode(registering ? 'login' : 'register');
        setPreferredProvider(undefined);
        resetCredentials();
    }
    function existingLogin() {
        if (!existingProvider || busy) return;
        if (existingProvider !== 'LOCAL') {
            void directSocialLogin.start(existingProvider);
            return;
        }
        setPreferredProvider(existingProvider);
        setMode('login');
        resetCredentials();
    }
    function recoveredLogin(account: RecoveredAccount) {
        if (account.authProvider !== 'LOCAL') {
            void directSocialLogin.start(account.authProvider);
            return;
        }
        setPreferredProvider(account.authProvider);
        setLoginId(account.loginId);
        setRecovery(null);
        setMode('login');
        resetCredentials();
    }
    function submit(event: FormEvent) {
        event.preventDefault();
        if (busy) return;
        if (registering) {
            if (!name.trim()) {
                setValidationError('이름을 입력해 주세요.');
                return;
            }
            if (!email.trim() || email.trim().length > 254) {
                setValidationError('이메일 주소를 254자 이내로 입력해 주세요.');
                return;
            }
            if (!validMobilePhone(phone)) {
                setValidationError('문자를 받을 수 있는 휴대전화번호를 입력해 주세요.');
                return;
            }
            if (!emailToken || !phoneToken) {
                setValidationError('이메일 인증과 휴대전화 인증을 완료해 주세요.');
                return;
            }
            if (existingProvider) return;
            if (signupStep === 1) {
                setName(name.trim());
                setValidationError('');
                setSignupStep(2);
                return;
            }
            if (!passwordsMatch) {
                setValidationError('비밀번호 확인란에 같은 비밀번호를 입력해 주세요.');
                return;
            }
        }
        setValidationError('');
        mutation.mutate();
    }
    const idField = (
        <label className="field">
            아이디
            <input
                name="loginId"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                onBlur={() => setLoginId(loginId.trim())}
                required
                minLength={4}
                maxLength={30}
                pattern={'[A-Za-z0-9_\\-]{4,30}'}
                disabled={busy}
                placeholder="아이디 입력"
            />
        </label>
    );
    const formTitle =
        recovery === 'loginId'
            ? '아이디 찾기'
            : recovery === 'password'
              ? '비밀번호 찾기'
              : registering
                ? '회원가입'
                : '로그인';
    const formClass = recovery ? 'recovery' : registering ? 'register' : 'login';

    return (
        <Dialog
            title={formTitle}
            className={
                'auth-dialog auth-dialog--' +
                formClass +
                (registering && !recovery ? ' auth-dialog--stepped-signup' : '')
            }
            headingBrand={
                <span className="auth-brand">
                    <img className="brand-mark" src={brandMarkUrl} width="21" height="21" alt="" />
                    메디픽
                </span>
            }
            close={() => {
                if (!busy) close();
            }}
        >
            {!recovery && (
                <div
                    className="auth-account-tabs"
                    role="tablist"
                    aria-label="회원 유형"
                    onKeyDown={(event) => {
                        if (busy || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key))
                            return;
                        event.preventDefault();
                        const next =
                            event.key === 'Home'
                                ? 'personal'
                                : event.key === 'End'
                                  ? 'hospital'
                                  : accountType === 'personal'
                                    ? 'hospital'
                                    : 'personal';
                        selectAccount(next);
                        document.getElementById('auth-tab-' + next)?.focus();
                    }}
                >
                    {(['personal', 'hospital'] as const).map((type) => (
                        <button
                            key={type}
                            id={'auth-tab-' + type}
                            type="button"
                            role="tab"
                            aria-selected={type === accountType}
                            aria-controls="auth-panel"
                            tabIndex={type === accountType ? 0 : -1}
                            disabled={busy}
                            onClick={() => selectAccount(type)}
                        >
                            {type === 'personal' ? (
                                <UserRound size={17} aria-hidden="true" />
                            ) : (
                                <Building2 size={17} aria-hidden="true" />
                            )}
                            {type === 'personal' ? '개인' : '병원'}
                        </button>
                    ))}
                </div>
            )}
            {recovery === 'loginId' ? (
                <LoginIdRecovery
                    onBack={() => setRecovery(null)}
                    onLogin={recoveredLogin}
                    onBusy={setRecoveryBusy}
                    loginBusy={directSocialLogin.busy}
                    loginError={directSocialLogin.error}
                    onCancelLogin={
                        directSocialLogin.canCancel ? directSocialLogin.cancel : undefined
                    }
                />
            ) : recovery === 'password' ? (
                <PasswordRecovery onBack={() => setRecovery(null)} onBusy={setRecoveryBusy} />
            ) : (
                <div id="auth-panel" role="tabpanel" aria-labelledby={'auth-tab-' + accountType}>
                    {accountType === 'hospital' ? (
                        <HospitalAuthForm
                            key={mode}
                            mode={mode}
                            onSuccess={onSuccess}
                            onBusy={setHospitalBusy}
                        />
                    ) : (
                        <>
                            {socialError && <Notice tone="error">{socialError}</Notice>}
                            {preferredProvider && (
                                <Notice>{loginMethod(preferredProvider)}로 로그인해 주세요.</Notice>
                            )}
                            {preferredProvider && preferredProvider !== 'LOCAL' && (
                                <SocialLoginButtons
                                    key={mode}
                                    beforeStart={beforeSocialLogin}
                                    disabled={busy}
                                    preferredProvider={preferredProvider}
                                />
                            )}
                            <form
                                onSubmit={submit}
                                className={
                                    'auth-form ' +
                                    (registering
                                        ? 'auth-signup-form personal-signup-form'
                                        : 'auth-login-form')
                                }
                            >
                                {registering ? (
                                    <>
                                        <SignupSteps
                                            step={signupStep}
                                            first="본인 정보"
                                            second="계정 설정"
                                        />
                                        {/* Keep the verification timers alive while the user fills out step two. */}
                                        <fieldset
                                            className="signup-step-fields"
                                            aria-label="본인 정보"
                                            hidden={signupStep !== 1}
                                            disabled={signupStep !== 1}
                                        >
                                            <label className="field">
                                                이름
                                                <input
                                                    name="name"
                                                    autoComplete="name"
                                                    value={name}
                                                    onChange={(e) => setName(e.target.value)}
                                                    required
                                                    maxLength={40}
                                                    disabled={busy}
                                                    placeholder="이름 입력"
                                                />
                                            </label>
                                            <div className="auth-contact-block">
                                                <label className="field">
                                                    휴대전화번호
                                                    <PhoneInput
                                                        className={
                                                            phoneToken
                                                                ? 'contact-locked'
                                                                : undefined
                                                        }
                                                        name="phone"
                                                        value={phone}
                                                        onValueChange={(value) => {
                                                            setPhone(value);
                                                            setPhoneToken('');
                                                            setExistingProvider(undefined);
                                                        }}
                                                        required
                                                        placeholder="010-1234-5678"
                                                        disabled={busy || !!phoneToken}
                                                    />
                                                </label>
                                                <PhoneVerification
                                                    compact
                                                    purpose="SIGNUP"
                                                    phone={phone}
                                                    onVerified={(token) => {
                                                        setPhoneToken(token);
                                                        if (!token) setSignupStep(1);
                                                    }}
                                                    onBusy={setPhoneBusy}
                                                    onExistingAccount={setExistingProvider}
                                                    disabled={mutation.isPending || emailBusy}
                                                />
                                                {existingProvider && (
                                                    <MemberConflictNotice
                                                        provider={existingProvider}
                                                        onLogin={existingLogin}
                                                        disabled={busy}
                                                        loading={directSocialLogin.busy}
                                                        error={directSocialLogin.error}
                                                        onCancelLogin={
                                                            directSocialLogin.canCancel
                                                                ? directSocialLogin.cancel
                                                                : undefined
                                                        }
                                                    />
                                                )}
                                            </div>
                                            <div className="auth-contact-block">
                                                <label className="field">
                                                    이메일
                                                    <input
                                                        className={
                                                            emailToken
                                                                ? 'contact-locked'
                                                                : undefined
                                                        }
                                                        name="email"
                                                        type="email"
                                                        autoComplete="email"
                                                        autoCapitalize="none"
                                                        spellCheck={false}
                                                        value={email}
                                                        onChange={(e) => {
                                                            setEmail(e.target.value);
                                                            setEmailToken('');
                                                        }}
                                                        onBlur={() => setEmail(email.trim())}
                                                        required
                                                        maxLength={254}
                                                        placeholder="name@example.com"
                                                        disabled={busy || !!emailToken}
                                                    />
                                                </label>
                                                <EmailVerification
                                                    compact
                                                    purpose="SIGNUP"
                                                    email={email}
                                                    onVerified={(token) => {
                                                        setEmailToken(token);
                                                        if (!token) setSignupStep(1);
                                                    }}
                                                    onBusy={setEmailBusy}
                                                    disabled={mutation.isPending || phoneBusy}
                                                />
                                            </div>
                                        </fieldset>
                                        {signupStep === 2 && (
                                            <div className="signup-step-fields">
                                                <section
                                                    className="signup-identity-summary"
                                                    aria-labelledby="signup-summary-title"
                                                >
                                                    <h3 id="signup-summary-title">
                                                        확인한 가입 정보
                                                    </h3>
                                                    <dl>
                                                        <div>
                                                            <dt>이름</dt>
                                                            <dd>{name}</dd>
                                                        </div>
                                                        <div>
                                                            <dt>휴대전화번호</dt>
                                                            <dd>{formatPhone(phone)}</dd>
                                                        </div>
                                                        <div>
                                                            <dt>이메일</dt>
                                                            <dd>{email.trim()}</dd>
                                                        </div>
                                                    </dl>
                                                </section>
                                                {idField}
                                                <SignupPasswordFields
                                                    password={password}
                                                    confirmation={passwordConfirmation}
                                                    maxLength={100}
                                                    disabled={busy}
                                                    onPasswordChange={(value) => {
                                                        setPassword(value);
                                                        setValidationError('');
                                                    }}
                                                    onConfirmationChange={(value) => {
                                                        setPasswordConfirmation(value);
                                                        setValidationError('');
                                                    }}
                                                />
                                            </div>
                                        )}
                                    </>
                                ) : (
                                    <>
                                        {idField}
                                        <div className="field">
                                            <label htmlFor="personal-login-password">
                                                비밀번호
                                            </label>
                                            <input
                                                id="personal-login-password"
                                                type="password"
                                                name="password"
                                                autoComplete="current-password"
                                                value={password}
                                                onChange={(e) => setPassword(e.target.value)}
                                                minLength={8}
                                                maxLength={100}
                                                required
                                                disabled={busy}
                                                placeholder="비밀번호 입력"
                                            />
                                        </div>
                                    </>
                                )}
                                {(validationError || mutation.isError) && (
                                    <Notice tone="error">
                                        {validationError || mutation.error?.message}
                                    </Notice>
                                )}
                                {registering ? (
                                    <div className="signup-step-actions">
                                        {signupStep === 2 && (
                                            <button
                                                type="button"
                                                className="button secondary"
                                                disabled={busy}
                                                onClick={() => {
                                                    setSignupStep(1);
                                                    setValidationError('');
                                                    mutation.reset();
                                                }}
                                            >
                                                이전
                                            </button>
                                        )}
                                        <button
                                            className="button primary auth-submit"
                                            type="submit"
                                            disabled={
                                                busy ||
                                                !contactsReady ||
                                                (signupStep === 2 && !passwordsMatch)
                                            }
                                        >
                                            {mutation.isPending ? (
                                                <>
                                                    <LoaderCircle className="spin" size={18} />
                                                    가입 중
                                                </>
                                            ) : signupStep === 1 ? (
                                                '다음'
                                            ) : (
                                                '회원가입'
                                            )}
                                        </button>
                                    </div>
                                ) : (
                                    <button
                                        className="button primary full auth-submit"
                                        type="submit"
                                        disabled={busy}
                                    >
                                        {mutation.isPending ? (
                                            <>
                                                <LoaderCircle className="spin" size={18} />
                                                처리 중
                                            </>
                                        ) : (
                                            '로그인'
                                        )}
                                    </button>
                                )}
                            </form>
                            {!registering && (
                                <div className="auth-recovery-links" aria-label="계정 찾기">
                                    <button
                                        className="text-button"
                                        type="button"
                                        disabled={busy}
                                        onClick={() => {
                                            setRecovery('loginId');
                                            resetCredentials();
                                        }}
                                    >
                                        아이디 찾기
                                    </button>
                                    <span aria-hidden="true">·</span>
                                    <button
                                        className="text-button"
                                        type="button"
                                        disabled={busy}
                                        onClick={() => {
                                            setRecovery('password');
                                            resetCredentials();
                                        }}
                                    >
                                        비밀번호 찾기
                                    </button>
                                </div>
                            )}
                            {(!registering || signupStep === 1) &&
                                (!preferredProvider || preferredProvider === 'LOCAL') &&
                                (!registering || !existingProvider) && (
                                    <SocialLoginButtons
                                        key={mode}
                                        beforeStart={beforeSocialLogin}
                                        disabled={busy}
                                    />
                                )}
                        </>
                    )}
                    <div className="auth-switch">
                        {registering ? '이미 계정이 있으신가요?' : '처음 방문하셨나요?'}
                        <button
                            type="button"
                            className="text-button"
                            disabled={busy}
                            onClick={switchMode}
                        >
                            {registering ? '로그인' : '회원가입'}
                        </button>
                    </div>
                </div>
            )}
        </Dialog>
    );
}
