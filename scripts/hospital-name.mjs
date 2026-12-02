// Display-only equivalent of auth/HospitalName.displayName. Do not modify apiFields.yadmNm.
const FORMS = '학교법인|의료법인|재단법인|사회복지법인|사단법인';
const TYPES = new Set([
    '병원',
    '의원',
    '치과',
    '치과병원',
    '치과의원',
    '한의원',
    '한방병원',
    '종합병원',
    '상급종합병원',
    '요양병원',
    '정신병원',
    '보건소',
    '보건지소',
    '보건진료소'
]);
const OPERATOR_SUFFIX =
    /(?:사회복지재단|의료재단|교육재단|복지재단|장학재단|재단|학원|선교회|협회|의료원)$/u;
const DISPLAY_FOUNDATION =
    /^[\p{L}\p{N}·\s]+?(?:사회복지재단|의료재단|교육재단|복지재단|장학재단)/u;
const DISPLAY_FACILITY = /.*(?:병원|의원|보건소|보건지소|보건진료소)(?:\s*\([^()]+\)|\s+.*)?$/u;
const key = (value) => value.normalize('NFKC').replace(/\s/gu, '');
// Confirmed operator/facility boundaries: sgbokji.or.kr; karm.or.kr hospital 218;
// work24.go.kr listing K170052611160010. Never use these aliases for business matching.
const DISPLAY_NAMES = new Map([
    ['성가소비녀회성가복지병원', '성가복지병원'],
    ['성화대전재활병원', '대전재활병원'],
    ['천성원신탄진한일병원', '신탄진한일병원']
]);

export function hospitalFacilityName(value) {
    const name = facilityNameWithLegalForm(value),
        foundation = DISPLAY_FOUNDATION.exec(name);
    const confirmedName = DISPLAY_NAMES.get(key(name));
    if (confirmedName) return confirmedName;
    if (foundation) {
        const facility = name.slice(foundation[0].length).trim(),
            normalized = key(facility);
        if (normalized && !TYPES.has(normalized) && DISPLAY_FACILITY.test(facility))
            return facility;
    }
    return name;
}

function facilityNameWithLegalForm(value) {
    const name = value == null ? '' : value.trim(),
        markers = name.replaceAll('（', '(').replaceAll('）', ')');
    const prefix = new RegExp(
        `^(?:\\((${FORMS})([^()]*)\\)|\\(([학의재복사])\\)|(${FORMS})(?:\\s*\\))?)\\s*`,
        'u'
    ).exec(markers);
    if (!prefix) {
        const suffix = new RegExp(`\\((${FORMS})([^()]*)\\)$`, 'u').exec(markers);
        return suffix && suffix.index > 0 ? name.slice(0, suffix.index).trim() : name;
    }
    const remainder = name.slice(prefix[0].length).trim();
    if (!remainder) return name;
    if (prefix[2]?.trim()) return remainder;
    const form =
        prefix[1] ||
        prefix[4] ||
        { 학: '학교법인', 의: '의료법인', 재: '재단법인', 복: '사회복지법인', 사: '사단법인' }[
            prefix[3]
        ];
    const boundary = (
        form === '학교법인'
            ? /^[\p{L}\p{N}·\s]+?(?:학원|교육재단)/u
            : /^[\p{L}\p{N}·\s]+?(?:재단|선교회|협회)/u
    ).exec(remainder);
    if (boundary) {
        const facility = remainder.slice(boundary[0].length).trim(),
            normalized = key(facility);
        if (normalized && !TYPES.has(normalized)) return facility;
    }
    return OPERATOR_SUFFIX.test(key(remainder)) ? name : remainder;
}
