import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    CHAT_MESSAGE_LIMIT,
    chatBookingDraft,
    chatConversationLimit,
    chatLocation,
    chatLocationSelection,
    chatRequest,
    chatSuggestedDate,
    safeRecommendationSources,
    straightLineDistance,
    chatRecommendations,
    chatPreviousVisits,
    chatFollowUpActions,
    chatFollowUpOptions,
    isEmergencyResult
} from './chatPresentation.ts';

const hospital = { id: 'hospital-1', name: '병원', address: '서울', source: 'CACHE' };
const result = {
    reply: '안내',
    hospitals: [hospital],
    needsMoreInfo: false,
    emergency: false,
    mode: 'AI',
    carePreference: 'NEARBY',
    stage: 'RESULTS',
    followUpOptions: ['다른 지역으로 찾아주세요']
};

test('source links reject executable, relative, credentialed and control-character URLs', () => {
    const source = (url) => ({ url, title: '병원 안내', checkedAt: '2026-11-21T00:00:00Z' });
    const sources = safeRecommendationSources([
        source('javascript:alert(1)'),
        source('data:text/html,<script>alert(1)</script>'),
        source('//example.org/clinic'),
        source('/clinic'),
        source('https://user:password@example.org/clinic'),
        source('https://exam\nple.org/clinic'),
        source('file:///clinic.html'),
        source('https://example.org/clinic'),
        source('https://example.org/clinic'),
        source('http://example.org/department')
    ]);
    assert.deepEqual(
        sources.map((item) => item.url),
        ['https://example.org/clinic', 'http://example.org/department']
    );
    assert.equal(sources[0].checkedAt, '2026-11-21T00:00:00Z');
    assert.equal(
        safeRecommendationSources([{ url: 'https://example.org/', title: '', checkedAt: '' }])[0]
            .title,
        'example.org'
    );
    assert.deepEqual(safeRecommendationSources(), []);
});

test('source categories remain distinguishable without trusting arbitrary verification labels', () => {
    const kinds = ['OFFICIAL', 'NEWS', 'EXPERIENCE', 'WEB', 'UNVERIFIED', undefined];
    const sources = safeRecommendationSources(
        kinds.slice(0, 5).map((kind, index) => ({
            url: `https://example.org/${index}`,
            title: '참고자료',
            checkedAt: '',
            kind,
            label: '검증 완료·치료 보장'
        }))
    );
    assert.deepEqual(
        sources.map((source) => source.kind),
        ['OFFICIAL', 'NEWS', 'EXPERIENCE', 'WEB', 'WEB']
    );
    assert.deepEqual(
        sources.map((source) => source.label),
        ['병원·공공자료', '기사·보도', '후기·SNS', '웹 참고', '웹 참고']
    );
    assert.equal(
        safeRecommendationSources([
            { url: 'https://example.org/', title: '참고자료', checkedAt: '' }
        ])[0].kind,
        'WEB'
    );
    assert.equal(
        safeRecommendationSources([
            {
                url: 'https://www.instagram.com/example/',
                title: '경험담',
                checkedAt: '',
                kind: 'EXPERIENCE'
            }
        ])[0].label,
        '후기·SNS'
    );
    assert.deepEqual(
        safeRecommendationSources([
            { url: 'javascript:alert(1)', title: '위험 링크', checkedAt: '', kind: 'OFFICIAL' }
        ]),
        []
    );
});

test('request snapshot retains the original question and selected location for a retry', () => {
    const messages = [{ role: 'user', content: '전문 진료 후보를 보고 싶어요' }];
    const location = { latitude: 37.5, longitude: 127.1 };
    const request = chatRequest(messages, location);
    messages[0].content = '수정된 질문';
    messages.push({ role: 'assistant', content: '다른 답변' });
    location.latitude = 35;
    assert.deepEqual(request, {
        messages: [{ role: 'user', content: '전문 진료 후보를 보고 싶어요' }],
        location: { latitude: 37.5, longitude: 127.1 }
    });
    assert.deepEqual(chatRequest(request.messages, null), { messages: request.messages });
    assert.equal(CHAT_MESSAGE_LIMIT, 1500);
});

test('conversation limits reject the next oversized request without discarding clinical history', () => {
    const messages = Array.from({ length: 19 }, (_, index) => ({
        role: index % 2 ? 'assistant' : 'user',
        content: index === 0 ? '처음에 증상이 악화됐다고 말했어요.' : '상담 내용'
    }));
    const before = structuredClone(messages);
    assert.equal(chatConversationLimit(messages, '다음 질문'), null);
    assert.ok(
        chatConversationLimit([...messages, { role: 'assistant', content: '안내' }], '다음 질문')
    );
    assert.deepEqual(messages, before);
    const longHistory = Array.from({ length: 5 }, () => ({
        role: 'user',
        content: '가'.repeat(1500)
    }));
    assert.equal(chatConversationLimit(longHistory, '나'.repeat(1500)), null);
    assert.ok(chatConversationLimit(longHistory, '나'.repeat(1501)));
    assert.ok(
        chatConversationLimit([...longHistory, { role: 'assistant', content: '다'.repeat(1500) }])
    );
    assert.equal(chatConversationLimit(longHistory, '내용을 줄인 질문'), null);
    assert.equal(longHistory.length, 5);
});

test('opaque context tokens stay outside message and visit metadata and preserve the retry snapshot', () => {
    const messages = [{ role: 'user', content: '이전에 확인한 방문을 이어서 볼게요.' }];
    const context = {
        visitType: 'UNKNOWN',
        hospitalChoice: 'UNDECIDED',
        facilityPreference: 'UNDECIDED'
    };
    let token = 'opaque-fixture-evidence-a';
    const snapshot = chatRequest(messages, null, context, undefined, token);
    token = 'opaque-fixture-evidence-b';
    assert.equal(snapshot.contextToken, 'opaque-fixture-evidence-a');
    assert.deepEqual(snapshot.messages, messages);
    assert.deepEqual(snapshot.visitContext, context);
    assert.equal(chatRequest(messages, null, context, undefined, token).contextToken, token);
    assert.equal(Object.hasOwn(chatRequest(messages, null, context), 'contextToken'), false);
    assert.equal(
        Object.hasOwn(chatRequest(messages, null, context, undefined, ''), 'contextToken'),
        false
    );
});

test('only valid domestic coordinates enter a chat request, and typed-region requests have no location', () => {
    assert.deepEqual(chatLocation(37.5, 127.1), { latitude: 37.5, longitude: 127.1 });
    for (const pair of [
        [undefined, undefined],
        [null, null],
        [NaN, 127],
        ['37.5', 127],
        [127, 37],
        [0, 0],
        [51.5, -0.1],
        [37, Infinity]
    ]) {
        assert.equal(chatLocation(...pair), null);
        assert.equal(
            Object.hasOwn(chatRequest([], { latitude: pair[0], longitude: pair[1] }), 'location'),
            false
        );
    }
    assert.equal(
        Object.hasOwn(
            chatRequest([{ role: 'user', content: '수원에서 찾아주세요' }], null),
            'location'
        ),
        false
    );
});

test('current location explicitly answers an active natural conversation without requiring a question stage', () => {
    assert.equal(
        chatLocationSelection({ ...result, stage: 'LOCATION', carePreference: 'NEARBY' }).reply,
        '현재 위치를 기준으로 찾아주세요.'
    );
    const specialist = chatLocationSelection({
        ...result,
        stage: 'LOCATION',
        carePreference: 'SPECIALIST'
    });
    assert.equal(specialist.reply, '현재 위치를 기준으로 찾아주세요.');
    assert.ok(specialist.message.includes('이번 상담에만'));
    assert.equal(
        chatLocationSelection({ ...result, stage: 'SEARCH_SCOPE', carePreference: 'SPECIALIST' })
            .reply,
        '현재 위치를 기준으로 찾아주세요.'
    );
    for (const stage of ['CONTEXT', 'PREFERENCE', 'RESULTS', undefined])
        assert.equal(
            chatLocationSelection({ ...result, stage }).reply,
            '현재 위치를 기준으로 찾아주세요.'
        );
    assert.equal(chatLocationSelection({ ...result, stage: 'EMERGENCY' }).reply, null);
    assert.equal(chatLocationSelection({ ...result, emergency: true }).reply, null);
    assert.equal(chatLocationSelection(null).reply, null);
});

test('new requests, incomplete contexts and emergency results never expose recommendation cards', () => {
    assert.deepEqual(chatRecommendations(result), [hospital]);
    assert.deepEqual(chatRecommendations(null), []);
    for (const changed of [
        { emergency: true },
        { stage: 'EMERGENCY' },
        { needsMoreInfo: true },
        { stage: 'CONTEXT' },
        { stage: 'VISIT_TYPE' },
        { stage: 'RETURN_VISIT' },
        { stage: 'PREFERENCE' },
        { stage: 'SEARCH_SCOPE' },
        { stage: 'LOCATION' },
        { stage: 'UNKNOWN_FUTURE_STAGE' },
        { stage: undefined }
    ]) {
        assert.deepEqual(chatRecommendations({ ...result, ...changed }), []);
    }
    for (const changed of [{ emergency: true }, { stage: 'EMERGENCY' }]) {
        assert.equal(isEmergencyResult({ ...result, ...changed }), true);
        assert.deepEqual(chatFollowUpOptions({ ...result, ...changed }), []);
    }
    assert.deepEqual(chatFollowUpOptions(null), []);
});

test('typed visit actions and context are snapshotted separately from replayed messages', () => {
    const context = {
        visitType: 'FOLLOW_UP',
        hospitalChoice: 'SAME_HOSPITAL',
        reservationId: 'mine-1',
        departmentCode: '01',
        facilityPreference: 'UNDECIDED',
        recommendationIds: ['hospital-1'],
        selectedHospitalId: 'hospital-1',
        selectedDoctorId: 'doctor-1',
        selectedDate: '2026-12-01'
    };
    const action = { type: 'SAME_HOSPITAL', reservationId: 'mine-1' };
    const messages = [{ role: 'user', content: '같은 병원 보기' }];
    const request = chatRequest(messages, null, context, action);
    context.reservationId = 'changed';
    context.recommendationIds.push('changed');
    context.selectedDoctorId = 'changed';
    action.reservationId = 'changed';
    messages[0].content = 'changed';
    assert.equal(request.visitContext.reservationId, 'mine-1');
    assert.equal(request.action.reservationId, 'mine-1');
    assert.deepEqual(request.messages, [{ role: 'user', content: '같은 병원 보기' }]);
    assert.equal(Object.hasOwn(request, 'previousVisits'), false);
    assert.deepEqual(request.visitContext.recommendationIds, ['hospital-1']);
    assert.equal(request.visitContext.selectedHospitalId, 'hospital-1');
    assert.equal(request.visitContext.selectedDoctorId, 'doctor-1');
    assert.equal(request.visitContext.selectedDate, '2026-12-01');
});

test('previous visits appear only when the server offers a returning hospital selection', () => {
    const previousVisits = [
        {
            reservationId: 'mine-1',
            hospitalId: 'hospital-1',
            hospitalName: '지난 병원',
            departmentCode: '01',
            departmentName: '내과',
            startAt: '2026-10-01T01:00:00Z',
            hospitalAvailable: true
        }
    ];
    assert.deepEqual(
        chatPreviousVisits({ ...result, stage: 'RETURN_VISIT', previousVisits }),
        previousVisits
    );
    for (const stage of [
        'CONTEXT',
        'VISIT_TYPE',
        'PREFERENCE',
        'SEARCH_SCOPE',
        'LOCATION',
        'RESULTS',
        'EMERGENCY',
        undefined
    ])
        assert.deepEqual(chatPreviousVisits({ ...result, stage, previousVisits }), []);
    assert.deepEqual(
        chatPreviousVisits({ ...result, stage: 'VISIT_TYPE', previousVisits, emergency: true }),
        []
    );
    assert.deepEqual(chatPreviousVisits({ ...result, stage: 'VISIT_TYPE' }), []);
    assert.deepEqual(chatPreviousVisits(null), []);
});

test('typed actions preserve server identifiers and reject unknown or blank choices', () => {
    const actions = chatFollowUpActions({
        ...result,
        followUpActions: [
            { type: 'SAME_HOSPITAL', label: '  같은 병원 보기  ', reservationId: 'mine-1' },
            { type: 'DELETE_ACCOUNT', label: 'bad' },
            { type: 'CLINIC', label: '' },
            { type: 'OTHER_HOSPITAL', label: '다른 병원 찾기' }
        ]
    });
    assert.deepEqual(actions, [
        { type: 'SAME_HOSPITAL', label: '같은 병원 보기', reservationId: 'mine-1' },
        { type: 'OTHER_HOSPITAL', label: '다른 병원 찾기' }
    ]);
    assert.deepEqual(
        chatFollowUpActions({ ...result, emergency: true, followUpActions: actions }),
        []
    );
});

test('search scope actions keep dynamic server labels and snapshot scope independently of messages', () => {
    const actions = [
        { type: 'KEEP_REGION', label: '서울 종로구에서 찾기' },
        { type: 'NATIONWIDE', label: '전국에서 찾기' },
        { type: 'CHOOSE_REGION', label: '다른 지역 선택' }
    ];
    assert.deepEqual(
        chatFollowUpActions({ ...result, stage: 'SEARCH_SCOPE', followUpActions: actions }),
        actions
    );
    const context = {
        visitType: 'FIRST_VISIT',
        hospitalChoice: 'OTHER_HOSPITAL',
        facilityPreference: 'LARGE',
        searchScope: 'LOCAL',
        searchRegion: '서울 종로구',
        scopeConfirmationRequired: true
    };
    const location = { latitude: 37.57, longitude: 126.98 };
    const request = chatRequest(
        [{ role: 'user', content: actions[1].label }],
        location,
        context,
        actions[1]
    );
    context.searchScope = 'NATIONWIDE';
    context.searchRegion = '';
    context.scopeConfirmationRequired = false;
    location.latitude = 35;
    actions[1].type = 'CHOOSE_REGION';
    assert.equal(request.visitContext.searchScope, 'LOCAL');
    assert.equal(request.visitContext.searchRegion, '서울 종로구');
    assert.equal(request.visitContext.scopeConfirmationRequired, true);
    assert.equal(request.location.latitude, 37.57);
    assert.equal(request.action.type, 'NATIONWIDE');
    assert.deepEqual(request.messages, [{ role: 'user', content: '전국에서 찾기' }]);
});

test('only explicit server choices are shown without inventing a preference questionnaire', () => {
    assert.deepEqual(
        chatFollowUpOptions({ ...result, stage: 'PREFERENCE', followUpOptions: [] }),
        []
    );
    assert.deepEqual(
        chatFollowUpOptions({ ...result, stage: 'PREFERENCE', followUpOptions: undefined }),
        []
    );
    assert.deepEqual(
        chatFollowUpOptions({
            ...result,
            followUpOptions: ['  가까운 병원  ', '가까운 병원', '', 'x'.repeat(1501)]
        }),
        ['가까운 병원']
    );
});

test('suggested dates must be real calendar days within the booking range', () => {
    const choose = (value) => chatSuggestedDate(value, '2026-12-01', '2026-11-30', '2027-02-28');
    assert.equal(choose(undefined), '2026-12-01');
    assert.equal(choose('2027-02-28'), '2027-02-28');
    for (const value of [
        '2026-11-29',
        '2027-03-01',
        '2026-12-32',
        '2027-02-30',
        'tomorrow',
        '2026-12-01T09:00:00Z',
        '',
        null
    ])
        assert.equal(choose(value), null);
});

const suggested = {
    hospitalId: 'hospital-1',
    doctorId: 'doctor-1',
    date: '2026-12-01',
    slotId: 'slot-1'
};
const verified = {
    hospitalId: 'hospital-1',
    department: '01',
    date: '2026-12-01',
    doctors: [{ id: 'doctor-1', hospitalId: 'hospital-1', departmentCode: '01', active: true }],
    slots: [
        {
            id: 'slot-1',
            doctorId: 'doctor-1',
            startAt: '2026-12-01T00:00:00Z',
            closed: false,
            remaining: 1
        }
    ]
};
const now = Date.parse('2026-11-30T00:00:00Z');
test('booking suggestions require the chosen hospital and a currently matching active doctor', () => {
    assert.deepEqual(chatBookingDraft(suggested, verified, now), {
        doctorId: 'doctor-1',
        date: '2026-12-01',
        slotId: 'slot-1'
    });
    assert.equal(chatBookingDraft({ ...suggested, hospitalId: 'other' }, verified, now), undefined);
    for (const changed of [
        { id: 'other' },
        { hospitalId: 'other' },
        { departmentCode: '05' },
        { active: false }
    ])
        assert.equal(
            chatBookingDraft(
                suggested,
                { ...verified, doctors: [{ ...verified.doctors[0], ...changed }] },
                now
            ),
            undefined
        );
    assert.equal(chatBookingDraft(suggested, { ...verified, doctors: [] }, now), undefined);
    assert.equal(
        chatBookingDraft({ hospitalId: 'hospital-1', slotId: 'slot-1' }, verified, now),
        undefined
    );
    assert.deepEqual(
        chatBookingDraft({ hospitalId: 'hospital-1', date: '2026-12-01' }, verified, now),
        { doctorId: '', date: '2026-12-01' }
    );
});

test('invalid, full, past or differently dated slot suggestions return to verified doctor and date selection', () => {
    for (const changed of [
        { id: 'other' },
        { doctorId: 'other' },
        { closed: true },
        { remaining: 0 },
        { startAt: '2026-11-29T00:00:00Z' },
        { startAt: '2026-12-01T15:00:00Z' },
        { startAt: 'invalid' }
    ])
        assert.deepEqual(
            chatBookingDraft(
                suggested,
                { ...verified, slots: [{ ...verified.slots[0], ...changed }] },
                now
            ),
            { doctorId: 'doctor-1', date: '2026-12-01' }
        );
    assert.deepEqual(chatBookingDraft(suggested, { ...verified, slots: [] }, now), {
        doctorId: 'doctor-1',
        date: '2026-12-01'
    });
});

test('distance labels explicitly describe straight-line distance and omit unknown or invalid values', () => {
    for (const value of [undefined, null, NaN, Infinity, -1, '2'])
        assert.equal(straightLineDistance(value), null);
    assert.equal(straightLineDistance(0), '직선거리 100 m 이내');
    assert.equal(straightLineDistance(0.31), '직선거리 약 300 m');
    assert.equal(straightLineDistance(3.24), '직선거리 약 3.2 km');
});
