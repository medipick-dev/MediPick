import assert from 'node:assert/strict';
import test from 'node:test';
import { HOME_HOSPITAL_FILTERS, homeHospitalCandidates } from './medipick/flow.ts';

test('home selects the registered Seoul National University Hospital even when other hospitals precede it', () => {
    const branch = { id: 'bundang', name: '분당서울대학교병원', source: 'CACHE' };
    const other = { id: 'nazarene', name: '(의)나사렛의료재단 나사렛국제병원', source: 'CACHE' };
    const seoul = { id: 'seoul', name: '서울대학교병원', source: 'CACHE' };
    assert.deepEqual(homeHospitalCandidates([other, branch, seoul]), [seoul]);
    const request = new URLSearchParams(HOME_HOSPITAL_FILTERS);
    assert.equal(request.get('query'), seoul.name);
    assert.equal(request.get('exactName'), 'true');
    assert.equal(request.get('region'), '서울특별시');
});

test('home does not replace a missing registered default with a branch, unrelated hospital, or demo record', () => {
    assert.deepEqual(
        homeHospitalCandidates([
            { id: 'bundang', name: '분당서울대학교병원', source: 'CACHE' },
            { id: 'nazarene', name: '(의)나사렛의료재단 나사렛국제병원', source: 'CACHE' },
            { id: 'sample', name: '서울대학교병원', source: 'SAMPLE' }
        ]),
        []
    );
    assert.deepEqual(homeHospitalCandidates([]), []);
});
