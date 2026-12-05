import { useQuery } from '@tanstack/react-query';
import {
    AlertCircle,
    ChevronLeft,
    Clock3,
    ExternalLink,
    LoaderCircle,
    RefreshCw,
    ShieldCheck
} from 'lucide-react';
import { api, ApiError } from './api';
import type {
    HospitalRefreshDay,
    HospitalRefreshHistory,
    HospitalRefreshRecord,
    HospitalRefreshStatus,
    User
} from './api';
import ServicePageHeading from './ServicePageHeading';
import { go } from './navigation';
import {
    latestAppliedRefresh,
    orderedRefreshRecords,
    refreshCount,
    refreshNeedsPolling,
    refreshReason,
    refreshRegions,
    refreshRunUrl,
    refreshStatus,
    refreshTimestamp
} from './hospitalRefresh';
import './hospitalRefresh.css';

export function AdminPageLinks({ active }: { active: 'schedule' | 'members' | 'refreshes' }) {
    return (
        <nav className="admin-page-links" aria-label="관리자 메뉴">
            <a href="/admin" aria-current={active === 'schedule' ? 'page' : undefined}>
                일정 관리
            </a>
            <a href="/admin/members" aria-current={active === 'members' ? 'page' : undefined}>
                회원목록 보기
            </a>
            <a
                href="/admin/hospital-refreshes"
                aria-current={active === 'refreshes' ? 'page' : undefined}
            >
                병원 갱신 기록 보기
            </a>
        </nav>
    );
}

function RefreshStatus({ status }: { status: HospitalRefreshStatus }) {
    const presentation = refreshStatus(status);
    return (
        <span className={`refresh-status ${presentation.tone}`}>
            {status === 'RUNNING' && <LoaderCircle size={14} className="spin" aria-hidden="true" />}
            {presentation.label}
        </span>
    );
}

function RefreshCounts({ record }: { record: HospitalRefreshRecord }) {
    return (
        <>
            <dl className="refresh-counts">
                <div>
                    <dt>갱신 대상</dt>
                    <dd>{refreshCount(record.targetCount)}</dd>
                </div>
                <div className="refresh-count-complete">
                    <dt>이번 완료</dt>
                    <dd>{refreshCount(record.updatedCount)}</dd>
                </div>
                <div className={record.failedCount ? 'refresh-count-failed' : ''}>
                    <dt>이번 실패</dt>
                    <dd>{refreshCount(record.failedCount)}</dd>
                </div>
                <div>
                    <dt>이번 제외</dt>
                    <dd>{refreshCount(record.skippedCount)}</dd>
                </div>
                <div>
                    <dt>처리 대기</dt>
                    <dd>{refreshCount(record.remainingCount)}</dd>
                </div>
            </dl>
            <dl className="refresh-counts refresh-plan-state">
                <div className={record.unresolvedCount ? 'refresh-count-failed' : ''}>
                    <dt>계획 미해결</dt>
                    <dd>{refreshCount(record.unresolvedCount)}</dd>
                </div>
                <div>
                    <dt>재시도 대기</dt>
                    <dd>{refreshCount(record.pendingRetryCount)}</dd>
                </div>
            </dl>
            <p className="refresh-state-note">
                미해결은 이전 실행을 포함한 계획의 상태이며, 재시도 대기도 포함해요.
            </p>
        </>
    );
}

function RefreshRun({ record }: { record: HospitalRefreshRecord }) {
    const runUrl = refreshRunUrl(record.runUrl);
    const reason = refreshReason(record);
    const stages: Record<string, string> = {
        PLAN: '대상 준비',
        INSTALL: '실행 준비',
        REFRESH: '병원 정보 갱신',
        FINISHED: '실행 종료'
    };
    const stage = stages[record.stage || ''];
    return (
        <li className="refresh-run">
            <div className="refresh-run-heading">
                <strong>
                    {record.event === 'schedule'
                        ? '정기 실행'
                        : record.event === 'workflow_dispatch'
                          ? '수동 실행'
                          : '갱신 실행'}
                    {record.runNumber != null && ` #${record.runNumber}`}
                    {record.attempt != null &&
                        record.attempt > 1 &&
                        ` · ${record.attempt}번째 시도`}
                </strong>
                <RefreshStatus status={record.status} />
            </div>
            <p className="refresh-run-regions">{refreshRegions(record.regions, record.day)}</p>
            <dl className="refresh-run-times">
                <div>
                    <dt>예약 시각</dt>
                    <dd>
                        {record.scheduledDate || '날짜 미확인'}{' '}
                        {record.scheduledTime || '시각 미확인'}
                    </dd>
                </div>
                <div>
                    <dt>시작</dt>
                    <dd>{refreshTimestamp(record.startedAt)}</dd>
                </div>
                <div>
                    <dt>종료</dt>
                    <dd>
                        {record.status === 'RUNNING'
                            ? '진행 중'
                            : refreshTimestamp(record.completedAt)}
                    </dd>
                </div>
                <div>
                    <dt>마지막 기록</dt>
                    <dd>{refreshTimestamp(record.updatedAt)}</dd>
                </div>
            </dl>
            <RefreshCounts record={record} />
            {reason && <p className="refresh-reason">{reason}</p>}
            <div className="refresh-run-footer">
                <p>
                    API 요청 {refreshCount(record.requestCount)} · 재시도{' '}
                    {refreshCount(record.retryCount)}
                    {stage && <span> · {stage}</span>}
                </p>
                {runUrl && (
                    <a href={runUrl} target="_blank" rel="noopener noreferrer">
                        GitHub 실행 기록 <ExternalLink size={14} aria-hidden="true" />
                        <span className="sr-only"> (새 창)</span>
                    </a>
                )}
            </div>
        </li>
    );
}

function RefreshDay({ day }: { day: HospitalRefreshDay }) {
    const records = orderedRefreshRecords(day.records);
    const latest = latestAppliedRefresh(records);
    const reason = latest ? refreshReason(latest) : '';
    return (
        <section className="panel refresh-day" aria-labelledby={`refresh-day-${day.date}`}>
            <div className="refresh-day-heading">
                <div>
                    <h2 id={`refresh-day-${day.date}`}>
                        <time dateTime={day.date}>{day.date}</time> <span>({day.weekday})</span>
                    </h2>
                    <p>
                        <Clock3 size={14} aria-hidden="true" /> 예약 {day.scheduledTime}{' '}
                        <span>·</span> {refreshRegions(day.regions, day.weekday)}
                    </p>
                </div>
                <RefreshStatus status={day.status} />
            </div>
            {latest ? (
                <>
                    <div className="refresh-latest">
                        <p className="refresh-latest-label">
                            {latest.apply === false || latest.status === 'DRY_RUN'
                                ? '최근 사전 점검'
                                : '최근 갱신 실행'}
                            <span>시작 {refreshTimestamp(latest.startedAt)}</span>
                        </p>
                        <RefreshCounts record={latest} />
                        {reason && <p className="refresh-reason">{reason}</p>}
                    </div>
                    <details className="refresh-records">
                        <summary>
                            실행 기록 {records.length}건 <span>상세 보기</span>
                        </summary>
                        <ol>
                            {records.map((record) => (
                                <RefreshRun key={record.id} record={record} />
                            ))}
                        </ol>
                    </details>
                </>
            ) : (
                <p className="refresh-empty">
                    {day.status === 'WAITING'
                        ? `정기 실행을 기다리고 있어요. 예약 시각은 ${day.scheduledTime}예요.`
                        : '이 날짜에 저장된 실행 기록이 없어요.'}
                </p>
            )}
        </section>
    );
}

export default function HospitalRefreshPage({
    user,
    login
}: {
    user: User | null;
    login: () => void;
}) {
    const history = useQuery({
        queryKey: ['admin-hospital-refreshes', user?.id],
        queryFn: ({ signal }) =>
            api<HospitalRefreshHistory>('/admin/hospital-refreshes', { signal }),
        enabled: user?.role === 'ADMIN',
        staleTime: 30_000,
        refetchOnWindowFocus: true,
        refetchIntervalInBackground: false,
        refetchInterval: (query) => {
            if (query.state.error) return false;
            return query.state.data && refreshNeedsPolling(query.state.data.days) ? 30_000 : false;
        },
        retry: (count, error) =>
            count < 1 && !(error instanceof ApiError && [401, 403].includes(error.status))
    });
    const forbidden =
        history.error instanceof ApiError && [401, 403].includes(history.error.status);
    if (!user || user.role !== 'ADMIN' || forbidden) {
        return (
            <div className="page-wrap">
                <div className="empty-page">
                    <div className="empty-icon">
                        <ShieldCheck />
                    </div>
                    <h1>{!user ? '관리자 로그인이 필요해요' : '관리자 전용 메뉴예요'}</h1>
                    <p>관리자 계정으로 병원 정보의 갱신 기록을 확인할 수 있어요.</p>
                    <button
                        className="button primary"
                        onClick={!user ? login : () => go('/mypage')}
                    >
                        {!user ? '로그인하기' : '마이페이지로'}
                    </button>
                </div>
            </div>
        );
    }
    const days = [...(history.data?.days || [])].sort((a, b) => b.date.localeCompare(a.date));
    const polling = !history.isError && refreshNeedsPolling(days);
    return (
        <div className="page-wrap service-page hospital-refresh-page">
            <a className="refresh-back" href="/mypage">
                <ChevronLeft size={16} />
                마이페이지
            </a>
            <ServicePageHeading
                eyebrow="HOSPITAL REFRESH HISTORY"
                title="병원 갱신 기록"
                description="최근 7일 동안의 병원 정보 갱신 현황을 날짜별로 확인해요."
                action={
                    <span className="admin-badge">
                        <ShieldCheck size={17} />
                        관리자
                    </span>
                }
            />
            <AdminPageLinks active="refreshes" />
            <div className="refresh-toolbar panel">
                <div>
                    <strong>
                        <Clock3 size={18} aria-hidden="true" />
                        매일 {history.data?.scheduledTime || '18:00'} 정기 갱신
                    </strong>
                    <p>모든 날짜·시각은 한국 시간(KST) 기준이에요.</p>
                </div>
                <button
                    className="button secondary small"
                    disabled={history.isFetching}
                    onClick={() => void history.refetch()}
                >
                    <RefreshCw
                        size={16}
                        className={history.isFetching ? 'spin' : ''}
                        aria-hidden="true"
                    />
                    {history.isFetching ? '조회 중' : '새로고침'}
                </button>
            </div>
            {history.isPending && (
                <div className="loading" role="status">
                    <LoaderCircle className="spin" size={24} />
                    갱신 기록을 불러오고 있어요.
                </div>
            )}
            {history.isError && (
                <div className="notice error" role="alert">
                    <AlertCircle size={19} />
                    <div>
                        {history.error.message}
                        {history.data && <p>아래에는 마지막으로 조회한 기록을 표시해요.</p>}
                    </div>
                </div>
            )}
            {history.data && (
                <>
                    <div className="refresh-range">
                        <p>
                            {history.data.fromDate} ~ {history.data.toDate}
                            <span>최근 날짜순</span>
                        </p>
                        <p role="status">
                            {polling
                                ? '화면을 보는 동안 30초마다 확인해요.'
                                : '마지막 조회 ' +
                                  refreshTimestamp(new Date(history.dataUpdatedAt).toISOString())}
                        </p>
                    </div>
                    <p className="refresh-guide">
                        날짜별 집계는 가장 최근 갱신 실행 기준이에요. 이전 날짜의 미처리 작업을
                        이어간 경우 함께 집계해요. 당시 집계가 없는 항목은 ‘미확인’으로 표시해요.
                    </p>
                    <div className="refresh-days">
                        {days.map((day) => (
                            <RefreshDay key={day.date} day={day} />
                        ))}
                    </div>
                </>
            )}
        </div>
    );
}
