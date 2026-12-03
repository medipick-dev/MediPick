package kr.dmu.hospital.integration;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ChatRegionTest {

    @Test
    void specialtyDestinationIsNotPartOfTheSearchRegion() {
        String request = "내과 말고 서울 가정의학과로 찾을래요. 아픈 증상은 따로 없어요.";
        assertEquals("서울", ChatRegion.latestExplicit(request));
        assertTrue(ChatRegion.supports("서울", request));
        assertEquals("", ChatRegion.normalize("서울 가정의학과로"));
        assertFalse(ChatRegion.supports("서울 가정의학과로", request));
        for (Map<String, String> department : Departments.items()) {
            String fragment = "서울 " + department.get("name") + "로";
            assertEquals("", ChatRegion.normalize(fragment), fragment);
            assertEquals("서울", ChatRegion.latestExplicit(fragment + " 찾아주세요"), fragment);
            assertEquals(
                "서울",
                ChatRegion.latestExplicit("서울 " + department.get("name") + "에서 진료받고 싶어요"),
                fragment
            );
        }
        assertEquals("서울", ChatRegion.latestExplicit("서울 침구과로찾아주세요"));
    }

    @Test
    void searchTermsStopAreaExpansionWithoutRemovingRealAdministrativeOrRoadDetail() {
        for (String term : List.of("동네로", "큰규모로", "종합병원으로", "동네병원으로", "진료과로", "근처로")) {
            assertEquals("", ChatRegion.normalize("서울 " + term), term);
            assertEquals("서울", ChatRegion.latestExplicit("서울 " + term + " 찾아주세요"), term);
        }
        assertEquals("경기도 수원시 영통구", ChatRegion.latestExplicit("경기도 수원시 영통구 내과로 찾아주세요"));
        assertEquals("서울 종로구 대학로", ChatRegion.latestExplicit("서울 종로구 대학로 가정의학과로 찾아주세요"));
        for (String fragment : List.of("인천 가정동", "인천 가정로", "서울 테헤란로", "경기도 수원시 광교로")) {
            assertEquals(fragment, ChatRegion.normalize(fragment), fragment);
            assertTrue(ChatRegion.supports(fragment, fragment + "에서 진료받고 싶어요"), fragment);
        }
    }

    @Test
    void naturalAreaParticlesAreSupportedWithoutReadingHospitalNamesAsAreas() {
        String request = "이전 병원은 안 갈래요. 서울의 다른 동네 병원을 찾아주세요.";
        assertEquals("서울", ChatRegion.latestExplicit(request));
        assertTrue(ChatRegion.supports("서울", request));
        for (String phrase : List.of("서울의", "서울의 병원", "서울에서", "서울쪽", "서울 쪽")) {
            assertEquals("서울", ChatRegion.latestExplicit(phrase), phrase);
            assertTrue(ChatRegion.supports("서울", phrase), phrase);
        }
        assertEquals("경기도", ChatRegion.latestExplicit("서울 말고 경기도의 병원을 찾아주세요"));
        assertFalse(ChatRegion.supports("서울", "서울 말고 경기도의 병원을 찾아주세요"));
        assertEquals("", ChatRegion.latestExplicit("서울의료원을 보여주세요"));
        assertFalse(ChatRegion.supports("서울", "서울의료원을 보여주세요"));
        String suwon = "그 병원 대신 수원의 다른 이비인후과 의원을 찾아주세요.";
        assertEquals("수원", ChatRegion.latestExplicit(suwon));
        assertTrue(ChatRegion.supports("수원", suwon));
    }

    @Test
    void aCorrectedRegionCanEndWithANaturalCopula() {
        String correction = "지역을 잘못 말했어요. 서울입니다. 피부과 의원 조건은 그대로 검색해 주세요.";
        assertEquals("서울", ChatRegion.latestExplicit(correction));
        assertTrue(ChatRegion.supports("서울", correction));
        assertFalse(ChatRegion.supports("대전", correction));
        for (String ending : List.of("입니다", "입니다.", "예요.", "이에요.", "이요.")) {
            assertEquals("서울", ChatRegion.latestExplicit("서울" + ending), ending);
            assertTrue(ChatRegion.supports("서울", "서울" + ending), ending);
        }
        assertEquals("", ChatRegion.latestExplicit("서울예술대학교 근처에서 찾아주세요"));
        assertFalse(ChatRegion.supports("서울", "서울예술대학교 근처에서 찾아주세요"));
    }

    @Test
    void scopeAndKeepWordsCannotBecomeRoadNames() {
        for (String request : List.of(
            "서울 범위로 확정하고 찾아주세요.",
            "식후에 더 느껴지고 며칠 정도 됐어요. 진료과와 지역은 방금 말한 내과, 서울 그대로 검색해 주세요."
        )) {
            assertEquals("서울", ChatRegion.latestExplicit(request), request);
            assertTrue(ChatRegion.supports("서울", request), request);
        }
        for (String fragment : List.of("서울 범위로", "서울 그대로")) {
            assertEquals("", ChatRegion.normalize(fragment), fragment);
            assertFalse(ChatRegion.supports(fragment, fragment + " 검색해 주세요"), fragment);
        }
        assertEquals("서울 종로구 대학로", ChatRegion.latestExplicit("서울 종로구 대학로 그대로 찾아주세요"));
    }

    @Test
    void gyeonggiAndSeoulAreaAliasesHaveStableCanonicalNames() {
        for (String alias : List.of("경기", "경기도", "경기권", "경기도권"))
            assertEquals("경기도", ChatRegion.normalize(alias), alias);
        for (String alias : List.of("서울", "서울권", "서울특별시", "서울특별시권"))
            assertEquals("서울", ChatRegion.normalize(alias), alias);
        assertEquals("수도권", ChatRegion.normalize("수도권"));
    }

    @Test
    void provinceAliasesKeepSearchableAdministrativeNames() {
        Map<String, String> cases = Map.ofEntries(
            Map.entry("부산권", "부산"),
            Map.entry("대구광역시", "대구"),
            Map.entry("인천권", "인천"),
            Map.entry("광주광역시", "광주광역시"),
            Map.entry("대전권", "대전"),
            Map.entry("울산광역시", "울산"),
            Map.entry("세종특별자치시", "세종"),
            Map.entry("강원특별자치도", "강원"),
            Map.entry("강원도권", "강원"),
            Map.entry("충북권", "충청북도"),
            Map.entry("충남", "충청남도"),
            Map.entry("전북", "전북특별자치도"),
            Map.entry("전라북도", "전북특별자치도"),
            Map.entry("전남권", "전라남도"),
            Map.entry("경북", "경상북도"),
            Map.entry("경남권", "경상남도"),
            Map.entry("제주도", "제주특별자치도")
        );
        cases.forEach((input, expected) -> assertEquals(expected, ChatRegion.normalize(input), input));
    }

    @Test
    void detailedCityDistrictAndRoadFragmentsAreNotReducedToProvince() {
        for (String fragment : List.of(
            "경기도 수원시",
            "경기도 수원시 영통구",
            "수원 영통구",
            "종로구 대학로",
            "화성시 동탄동"
        ))
            assertEquals(fragment, ChatRegion.normalize(fragment), fragment);
        assertEquals("경기도 수원시", ChatRegion.normalize("경기권 수원시"));
        assertEquals("서울 종로구 대학로", ChatRegion.normalize("서울특별시 종로구 대학로"));
    }

    @Test
    void provinceAndBareCityNamesKeepTheirCityAndFurtherDetails() {
        Map<String, String> cases = Map.ofEntries(
            Map.entry("경기 화성", "경기도 화성시"),
            Map.entry("경기도권 화성", "경기도 화성시"),
            Map.entry("충북 청주", "충청북도 청주시"),
            Map.entry("충청북도 청주 흥덕구", "충청북도 청주시 흥덕구"),
            Map.entry("전북 전주", "전북특별자치도 전주시"),
            Map.entry("전라북도 전주 완산구", "전북특별자치도 전주시 완산구"),
            Map.entry("경기화성", "경기도 화성시"),
            Map.entry("경기 화성 동탄동", "경기도 화성시 동탄동"),
            Map.entry("강원 고성", "강원 고성군"),
            Map.entry("경남 고성", "경상남도 고성군")
        );
        cases.forEach((input, expected) -> {
            assertEquals(expected, ChatRegion.normalize(input), input);
            assertEquals(expected, ChatRegion.latestExplicit(input + "에서 찾아주세요"), input);
            assertTrue(ChatRegion.supports(expected, input + "에서 진료받고 싶어요"), input);
        });
        assertFalse(ChatRegion.supports("경기도 화성시 동탄동", "경기 화성에서 찾아주세요"));
        assertFalse(ChatRegion.supports("강원 고성군", "경남 고성에서 찾아주세요"));
    }

    @Test
    void cityAliasesDoNotAcceptSymptomsRequestsOrDiscardNegation() {
        for (String fragment : List.of(
            "경기 허리 통증",
            "충북 두통",
            "전북 기침",
            "충북 청주에서 찾아주세요",
            "경기 화성 말고",
            "전북 전주 제외",
            "경기 청주"
        ))
            assertEquals("", ChatRegion.normalize(fragment), fragment);
        assertEquals("경기도 화성시", ChatRegion.latestExplicit("충북 청주 말고 경기 화성에서 찾아주세요"));
        assertFalse(ChatRegion.supports("충청북도 청주시", "충북 청주 말고 경기 화성에서 찾아주세요"));
        assertEquals("", ChatRegion.latestExplicit("충북 청주에서는 안 받고 싶어요"));
        assertEquals("광주", ChatRegion.normalize("광주"));
        assertEquals("경기도 광주시", ChatRegion.normalize("경기 광주"));
    }

    @Test
    void latestRequestExtractsExplicitAreaDespiteParticlesAndClinicalText() {
        for (String request : List.of(
            "경기도권에서 받고 싶어",
            "경기권 에서 받고 싶어",
            "경기도 에서 받고 싶어",
            "무릎이 아파요. 경기도권에서 진료받고 싶어요"
        ))
            assertEquals("경기도", ChatRegion.latestExplicit(request), request);
        assertEquals("서울", ChatRegion.latestExplicit("서울권으로 찾아주세요"));
        assertEquals("수도권", ChatRegion.latestExplicit("수도권에서 받고 싶어요"));
        assertEquals("경기도 수원시", ChatRegion.latestExplicit("경기도 수원시에서 받고 싶어요"));
        assertEquals("수원 영통구", ChatRegion.latestExplicit("수원 영통구에서 찾아주세요"));
        assertEquals("종로구 대학로", ChatRegion.latestExplicit("종로구 대학로에서 받고 싶어요"));
    }

    @Test
    void negatedEarlierAreasCannotOverrideTheLatestPositiveChoice() {
        assertEquals("경기도", ChatRegion.latestExplicit("서울 말고 경기도권에서 받고 싶어"));
        assertEquals("경기도", ChatRegion.latestExplicit("서울말고경기도"));
        assertEquals("서울", ChatRegion.latestExplicit("경기도는 아니고 서울에서"));
        assertEquals("경기도", ChatRegion.latestExplicit("전국 말고 경기권에서 찾아주세요"));
        assertEquals("", ChatRegion.latestExplicit("경기도에서 안 받고 전국에서 찾아주세요"));
        assertFalse(ChatRegion.supports("서울", "서울 말고 경기도권에서"));
        assertFalse(ChatRegion.supports("경기도", "경기도는 아니고 서울에서"));
        assertTrue(ChatRegion.supports("경기도", "서울말고경기도"));
    }

    @Test
    void evidenceSupportsAliasesAndExistingUnknownDetailedAreasButNotInventedDetail() {
        assertTrue(ChatRegion.supports("경기도", "경기권에서 진료받고 싶어요"));
        assertTrue(ChatRegion.supports("경기도권", "경기도에서요"));
        assertTrue(ChatRegion.supports("서울특별시", "서울권으로요"));
        assertTrue(ChatRegion.supports("경기도", "경기도 수원시에서요"));
        assertTrue(ChatRegion.supports("수원 영통구", "수원 영통구에서요"));
        assertTrue(ChatRegion.supports("화성시 동탄동", "화성시 동탄동에서 받고 싶어요"));
        assertFalse(ChatRegion.supports("경기도 수원시", "경기권에서요"));
        assertFalse(ChatRegion.supports("서울", "경기도권에서요"));
        assertFalse(ChatRegion.supports("화성시 동탄동", "화성시 동탄동 말고 서울에서요"));
    }

    @Test
    void metropolitanGwangjuAndGyeonggiGwangjuAreDistinctAndBareNameIsAmbiguous() {
        assertEquals("광주광역시", ChatRegion.normalize("광주광역시"));
        for (String fragment : List.of("경기 광주", "경기광주", "경기도 광주시"))
            assertEquals("경기도 광주시", ChatRegion.normalize(fragment), fragment);
        assertEquals("경기도 광주시", ChatRegion.latestExplicit("경기 광주에서 찾아주세요"));
        assertEquals("광주광역시", ChatRegion.latestExplicit("광주광역시에서요"));
        assertFalse(ChatRegion.supports("광주광역시", "경기 광주에서요"));
        assertFalse(ChatRegion.supports("경기도 광주시", "광주광역시에서요"));
        assertEquals("광주", ChatRegion.normalize("광주"));
        assertEquals("", ChatRegion.latestExplicit("광주에서 찾아주세요"));
    }

    @Test
    void wholeRequestsAndNonRegionWordsAreNotAcceptedAsRegionFragments() {
        for (String text : List.of(
            "",
            "어느 지역이 좋아요",
            "경기도권에서 받고 싶어",
            "서울 말고 경기도",
            "무릎이 아파요",
            "친구",
            "말씀해주시면",
            "person@example.com",
            "경기도 12345"
        ))
            assertEquals("", ChatRegion.normalize(text), text);
        for (String text : List.of(
            "무릎이 아파요",
            "어느 지역으로 가면 좋을까요?",
            "축구경기에서 다쳤어요",
            "서울대병원을 알려주세요"
        ))
            assertEquals("", ChatRegion.latestExplicit(text), text);
        assertEquals("", ChatRegion.normalize(null));
        assertEquals("", ChatRegion.latestExplicit(null));
        assertFalse(ChatRegion.supports(null, "경기도"));
    }
}
