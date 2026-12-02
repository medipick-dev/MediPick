package kr.dmu.hospital.auth;

import org.bson.Document;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import static org.junit.jupiter.api.Assertions.*;

class HospitalNameTest {

    @ParameterizedTest
    @CsvSource({
        "의료법인 자산의료재단 제천서울병원, 제천서울병원",
        "(의)나사렛의료재단 나사렛국제병원, 나사렛국제병원",
        "학교법인가톨릭학원가톨릭대학교서울성모병원, 가톨릭대학교서울성모병원",
        "학교법인 연세대학교 세브란스병원, 연세대학교 세브란스병원",
        "학교법인 테스트학원 테스트대학교병원, 테스트대학교병원",
        "(의료법인 샘물의료재단) 새봄의원 동부분원, 새봄의원 동부분원",
        "새봄의원 동부분원(의료법인 샘물의료재단), 새봄의원 동부분원",
        "좋은병원（의료법인 테스트재단）, 좋은병원",
        "（의）샘물의료재단 솔빛Ⅲ의원 (제2분원), 솔빛Ⅲ의원 (제2분원)",
        "학교법인)동의병원, 동의병원",
        "사단법인 )누가 선교회 누가한의원, 누가한의원",
        "의료법인 강릉동인병원, 강릉동인병원",
        "의료법인 테스트재단 병원, 테스트재단 병원",
        "의료법인 자산의료재단, 의료법인 자산의료재단",
        "(의료법인 자산의료재단), (의료법인 자산의료재단)",
        "학교법인 가톨릭학원, 학교법인 가톨릭학원",
        "국민건강보험공단일산병원, 국민건강보험공단일산병원",
        "강남세브란스병원, 강남세브란스병원",
        "대진의료재단 분당제생병원, 분당제생병원",
        "인산의료재단 메트로병원, 메트로병원",
        "대명의료재단서대구병원, 서대구병원",
        "아산사회복지재단 보성아산병원, 보성아산병원",
        "대아의료재단한도병원, 한도병원",
        "효산의료재단 지샘병원, 지샘병원",
        "효산의료재단 안양샘병원, 안양샘병원",
        "성애의료재단 성애병원, 성애병원",
        "순천의료재단 성남정병원, 성남정병원",
        "성심의료재단강동성심병원, 강동성심병원",
        "의산의료재단 강릉고려병원, 강릉고려병원",
        "대원교육재단 세명대학교 부속한방병원, 세명대학교 부속한방병원",
        "정빈의료재단 합덕아산병원, 합덕아산병원",
        "메디픽의료재단 솔빛의원 동부분원, 솔빛의원 동부분원",
        "메디픽의료재단, 메디픽의료재단",
        "메디픽의료재단 병원, 메디픽의료재단 병원",
        "메디픽의료재단 지원센터, 메디픽의료재단 지원센터",
        "사회복지법인 성가소비녀회 성가복지병원, 성가복지병원",
        "사회복지법인 성화 대전재활병원, 대전재활병원",
        "사회복지법인천성원신탄진한일병원, 신탄진한일병원",
        "성가소비녀회 성가복지병원, 성가복지병원",
        "사회복지법인 성가소비녀회 다른병원, 성가소비녀회 다른병원",
        "의료법인 거붕 백병원, 거붕 백병원"
    })
    void displayRetainsFacilityCampusAndBranchWithoutInventingNames(String official, String expected) {
        assertEquals(expected, HospitalName.displayName(official));
        assertEquals(expected, HospitalName.displayName(expected));
    }

    @Test
    void displayDoesNotWeakenLegalOperatorMatching() {
        String first = "의료법인 샘물의료재단 새봄의원";
        String second = "의료법인 다른의료재단 새봄의원";
        assertEquals(HospitalName.displayName(first), HospitalName.displayName(second));
        assertFalse(HospitalName.matches(first, second));
        assertFalse(HospitalName.matches("샘물의료재단 새봄의원", "다른의료재단 새봄의원"));
        assertTrue(HospitalName.identifiesOperator("의료법인 샘물의료재단", first));
        assertEquals("", HospitalName.displayName(null));
        assertEquals("", HospitalName.displayName("  "));
    }

    @Test
    void hospitalSessionDisplayDoesNotChangePersonalNamesOrIdentity() {
        Document raw = new Document("_id", "owner-id")
            .append("name", "대진의료재단 분당제생병원")
            .append("loginId", "hospital-account")
            .append("role", "HOSPITAL")
            .append("hospitalId", "hospital-id")
            .append("businessNumber", "1234567890");
        UserPrincipal hospital = new UserPrincipal(raw);
        assertEquals("분당제생병원", hospital.getName());
        assertEquals("분당제생병원", hospital.toPublic().get("name"));
        assertEquals("owner-id", hospital.getId());
        assertEquals("hospital-id", hospital.getHospitalId());
        assertEquals("hospital-account", hospital.getLoginId());
        assertEquals("대진의료재단 분당제생병원", raw.getString("name"));
        assertEquals(raw.getString("name"), new UserPrincipal(new Document(raw).append("role", "USER")).getName());
    }
}
