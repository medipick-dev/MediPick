import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEPARTMENTS, departmentName, reservationDepartmentCode } from './api.ts';

test('backend and frontend preserve the complete HIRA clinical department codes', () => {
    const java = readFileSync(
        new URL(
            '../../backend/src/main/java/kr/dmu/hospital/integration/Departments.java',
            import.meta.url
        ),
        'utf8'
    );
    const backend = [...java.matchAll(/NAMES\.put\("(\d{2})", "([^"]+)"\)/g)].map(
        ([, code, name]) => ({ code, name })
    );
    assert.deepEqual(DEPARTMENTS, backend);
    assert.equal(DEPARTMENTS.length, 47);
    assert.equal(departmentName('55'), '치과보존과');
    assert.equal(departmentName('61'), '통합치의학과');
    assert.equal(departmentName('86'), '한방재활의학과');
});

test('reservation change preserves the stored specialty code even when its label is outdated', () => {
    assert.equal(reservationDepartmentCode({ departmentCode: '55', departmentName: '치과' }), '55');
    assert.equal(
        reservationDepartmentCode({ departmentCode: '07', departmentName: '흉부외과' }),
        '07'
    );
});

test('legacy reservations resolve actual hospital departments without defaulting to internal medicine', () => {
    assert.equal(reservationDepartmentCode({ departmentName: '치과보존과' }), '55');
    assert.equal(
        reservationDepartmentCode({ departmentName: '구강내과' }, [
            { code: '56', name: '구강내과' }
        ]),
        '56'
    );
    assert.equal(reservationDepartmentCode({ departmentName: '확인되지 않은 진료과' }), undefined);
});
