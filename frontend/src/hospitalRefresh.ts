import type { HospitalRefreshDay, HospitalRefreshRecord, HospitalRefreshStatus } from './api.ts';

export function refreshStatus(status: HospitalRefreshStatus) {
    const labels: Record<HospitalRefreshStatus, { label: string; tone: string }> = {
        RUNNING: { label: '진행 중', tone: 'running' },
        COMPLETED: { label: '완료', tone: 'success' },
        PARTIAL: { label: '일부 미완료', tone: 'warning' },
        FAILED: { label: '실패', tone: 'error' },
        CANCELED: { label: '취소됨', tone: 'neutral' },
        QUOTA_STOPPED: { label: '호출 한도로 중단', tone: 'warning' },
        DRY_RUN: { label: '사전 점검', tone: 'neutral' },
        NO_RECORD: { label: '기록 없음', tone: 'neutral' }
    };
    return labels[status] || { label: '상태 미확인', tone: 'neutral' };
}

export function refreshCount(value: number | null | undefined) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? value.toLocaleString('ko-KR')
        : '미확인';
}

export function refreshTimestamp(value: string | null | undefined) {
    if (!value) return '미확인';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '미확인';
    return new Intl.DateTimeFormat('ko-KR', {
        timeZone: 'Asia/Seoul',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    }).format(date);
}

export function refreshRunUrl(value: string | null | undefined) {
    if (!value) return null;
    try {
        const url = new URL(value);
        if (
            url.protocol === 'https:' &&
            url.hostname === 'github.com' &&
            !url.port &&
            !url.username &&
            !url.password &&
            /^\/medipick-dev\/MediPick\/actions\/runs\/\d{1,24}(\/attempts\/\d{1,8})?\/?$/.test(
                url.pathname
            )
        )
            return url.origin + url.pathname;
    } catch {
        return null;
    }
    return null;
}

export function orderedRefreshRecords(records: HospitalRefreshRecord[]) {
    return [...records].sort((left, right) => {
        const leftTime = Date.parse(left.startedAt || left.updatedAt || '') || 0;
        const rightTime = Date.parse(right.startedAt || right.updatedAt || '') || 0;
        const dateOrder = rightTime - leftTime;
        return dateOrder || (right.attempt || 0) - (left.attempt || 0);
    });
}

export function latestAppliedRefresh(records: HospitalRefreshRecord[]) {
    const ordered = orderedRefreshRecords(records);
    return (
        ordered.find((record) => record.apply !== false && record.status !== 'DRY_RUN') ||
        ordered[0]
    );
}

export function refreshRegions(regions: string[], day: string | null) {
    if (regions.length) return regions.join(' · ');
    return day === 'sunday' || day === '일' ? '실패 요청 재시도' : '대상 지역 미확인';
}

export function refreshNeedsPolling(days: HospitalRefreshDay[]) {
    return days.some((day) => day.records.some((record) => record.status === 'RUNNING'));
}

export function refreshReason(record: Pick<HospitalRefreshRecord, 'status' | 'reason' | 'apply'>) {
    if (record.apply === false || record.status === 'DRY_RUN')
        return '대상을 확인한 사전 점검이에요. 병원 정보에는 반영하지 않았어요.';
    const reasons: Record<string, string> = {
        execution_budget_reached: '이번 실행의 처리 한도에 도달해 일부 대상이 남았어요.',
        batch_made_no_progress: '추가로 처리할 수 없는 대상이 있어 실행을 멈췄어요.',
        upstream_call_limit: '공공데이터 API의 호출 한도에 도달했어요.',
        daily_request_budget_exceeded: '오늘 사용할 수 있는 API 호출 한도에 도달했어요.',
        upstream_timeout: '공공데이터 API의 응답 시간이 초과됐어요.',
        worker_timeout: '병원 정보를 확인하는 데 시간이 오래 걸려 중단됐어요.',
        upstream_service_unavailable: '공공데이터 API를 일시적으로 이용할 수 없었어요.',
        upstream_transport_failed: '공공데이터 API 연결에 실패했어요.',
        upstream_http_rejected: '공공데이터 API에서 요청을 처리하지 못했어요.',
        refresh_plan_failed: '갱신 대상과 일정을 준비하는 중 문제가 생겼어요.',
        plan_selection_failed: '갱신할 날짜와 대상을 선택하는 중 문제가 생겼어요.',
        refresh_run_metadata_unavailable: '실행 정보를 확인하지 못해 갱신을 시작하지 못했어요.',
        registered_refresh_failed: '갱신을 처리하는 중 문제가 생겼어요.',
        hospital_requests_failed: '일부 병원의 정보 조회에 실패했어요.',
        hospital_failures_pending: '이전 실행에서 실패한 병원이 남아 있어요. 자동으로 재시도하지 않아요.',
        refresh_incomplete: '계획에 미해결 대상이 남아 있어요. 이번 실행의 실패 수와 별도로 확인해 주세요.',
        refresh_result_unavailable: '실행 결과의 상세 집계를 확인할 수 없어요.',
        workflow_setup_failed: '갱신 실행을 준비하는 중 문제가 생겼어요.',
        workflow_canceled: '완료 전에 실행이 취소됐어요.',
        workflow_timed_out: '실행 제한 시간을 초과해 중단됐어요.',
        workflow_failed: '갱신 실행 중 문제가 생겼어요.'
    };
    if (record.reason && reasons[record.reason]) return reasons[record.reason];
    if (record.status === 'QUOTA_STOPPED') return 'API 호출 한도에 도달해 갱신을 중단했어요.';
    if (record.status === 'FAILED')
        return '실행 중 오류가 발생했어요. 실행 기록에서 원인을 확인해 주세요.';
    if (record.status === 'PARTIAL') return '일부 대상의 갱신이 완료되지 않았어요.';
    if (record.status === 'CANCELED') return '완료 전에 실행이 취소됐어요.';
    if (record.reason) return '자세한 내용은 실행 기록에서 확인해 주세요.';
    return '';
}
