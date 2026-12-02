package kr.dmu.hospital.integration;

import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.bson.Document;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.data.mongodb.core.MongoTemplate;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@EnabledIfEnvironmentVariable(
    named = "MONGODB_TEST_URI",
    matches = "^mongodb://(?:127\\.0\\.0\\.1|localhost)(?::\\d+)?/.*$"
)
class HospitalRecommendationMongoTest {

    private MongoClient client;
    private MongoTemplate mongo;
    private HospitalExpertiseSearchService web;
    private HospitalRecommendationService service;

    @BeforeEach
    void setUp() {
        client = MongoClients.create(System.getenv("MONGODB_TEST_URI"));
        mongo = new MongoTemplate(client, "recommendation_test_" + UUID.randomUUID().toString().replace("-", ""));
        web = mock(HospitalExpertiseSearchService.class);
        service = new HospitalRecommendationService(mongo, web);
    }

    @AfterEach
    void clean() {
        if (mongo != null)
            mongo.getDb().drop();
        if (client != null)
            client.close();
    }

    @Test
    void nearestClinicBeatsAlphabeticOrderAndExcludesInactiveAndTertiaryHospitals() {
        save(hospital("far", "가나다의원", "경기도 수원시 영통구 영통로 10", "의원", 37.28, 127.08));
        save(hospital("near", "하늘의원", "경기도 수원시 영통구 영통로 11", "의원", 37.25, 127.05));
        save(hospital("tertiary", "큰대학병원", "경기도 수원시 영통구 영통로 12", "상급종합", 37.251, 127.051));
        save(
            hospital("closed", "폐원의원", "경기도 수원시 영통구 영통로 13", "의원", 37.25, 127.05).append(
                "active",
                false
            )
        );
        Map<String, Object> result = service.recommend("01", "내과", "수원", "NEARBY", false, 37.25, 127.05);
        List<?> items = (List<?>) result.get("items");
        assertEquals(2, items.size());
        Map<?, ?> first = (Map<?, ?>) items.getFirst();
        assertEquals("near", first.get("id"));
        assertEquals(0.0, first.get("distanceKm"));
        assertFalse(first.containsKey("apiFields"));
        assertFalse(first.containsKey("externalId"));
        assertTrue(result.get("notice").toString().contains("직선거리"));
        verifyNoInteractions(web);
        assertEquals(0, mongo.getCollection("hospitalDetails").countDocuments());
    }

    @Test
    void coordinateOnlySearchWorksWithoutInventingLocationOrOpeningHours() {
        save(hospital("near", "하늘의원", "경기도 수원시 영통구 영통로 11", "의원", 37.25, 127.05));
        assertEquals(
            1,
            ((List<?>) service.recommend("01", "내과", "", "NEARBY", true, 37.25, 127.05).get("items")).size()
        );
        Map<String, Object> noLocation = service.recommend("01", "내과", "", "NEARBY", false, null, null);
        assertTrue(((List<?>) noLocation.get("items")).isEmpty());
        assertThrows(kr.dmu.hospital.common.ApiException.class, () ->
            service.recommend("01", "", "서울", "NEARBY", false, Double.NaN, 127.0)
        );
    }

    @Test
    void matchesOfficialBranchAndPreservesItsDatabaseId() {
        save(hospital("main", "한빛대학교병원", "서울특별시 종로구 대학로 101", "상급종합", 37.58, 127.0));
        save(hospital("branch", "한빛대학교분당병원", "경기도 성남시 분당구 구미로 173", "상급종합", 37.35, 127.12));
        when(web.search("소화기내과", "전국")).thenReturn(
            webResult(candidate("한빛대학교병원", "서울 종로구 대학로 101", "https://hospital.example.org/gastro"))
        );
        List<?> items = (List<?>) service
            .recommend("01", "소화기내과", "전국", "SPECIALIST", false, null, null)
            .get("items");
        assertEquals(1, items.size());
        assertEquals("main", ((Map<?, ?>) items.getFirst()).get("id"));
        assertEquals(1, ((List<?>) ((Map<?, ?>) items.getFirst()).get("recommendationSources")).size());
    }

    @Test
    void labelsPublicBlogEvidenceButExcludesInventedHospital() {
        save(hospital("real", "한빛대학교병원", "서울특별시 종로구 대학로 101", "상급종합", 37.58, 127.0));
        when(web.search("내분비내과", "서울")).thenReturn(
            webResult(
                candidate("한빛대학교병원", "서울 종로구 대학로 101", "https://blog.naver.com/test"),
                candidate("존재하지않는병원", "서울 종로구 대학로 101", "https://hospital.example.org/info")
            )
        );
        List<?> items = (List<?>) service
            .recommend("01", "내분비내과", "서울", "SPECIALIST", false, null, null)
            .get("items");
        assertEquals(1, items.size());
        List<?> sources = (List<?>) ((Map<?, ?>) items.getFirst()).get("recommendationSources");
        assertEquals("EXPERIENCE", ((Map<?, ?>) sources.getFirst()).get("kind"));
    }

    @Test
    void ambiguousAddressAndDifferentRegionDoNotSilentlyMatch() {
        save(hospital("a", "한빛병원", "서울특별시 종로구 대학로 101", "종합병원", 37.58, 127.0));
        save(hospital("b", "한빛병원", "서울특별시 종로구 대학로 101", "종합병원", 37.58, 127.0));
        when(web.search("관절", "서울")).thenReturn(
            webResult(candidate("한빛병원", "서울 종로구 대학로 101", "https://hospital.example.org/info"))
        );
        assertTrue(
            ((List<?>) service.recommend("05", "관절", "서울", "SPECIALIST", false, null, null).get("items")).isEmpty()
        );
        assertFalse(HospitalRecommendationService.addressesMatch("서울 종로구", "서울특별시 종로구 대학로 101"));
        assertFalse(
            HospitalRecommendationService.addressesMatch("서울 종로구 대학로 101", "서울특별시 종로구 대학로 1010")
        );
        assertTrue(
            HospitalRecommendationService.addressesMatch(
                "서울 송파구 올림픽로43길 88",
                "서울특별시 송파구 올림픽로43길 88, 서울아산병원 (풍납동)"
            )
        );
        assertFalse(HospitalRecommendationService.regionMatches("서울", "경기도 고양시 일산동구 일산로 323"));
        assertTrue(HospitalRecommendationService.regionMatches("수도권", "경기도 고양시 일산동구 일산로 323"));
    }

    @Test
    void normalizedProvinceNamesMatchBothCurrentAndLegacyStoredAddresses() {
        save(hospital("gangwon-old", "강원기존의원", "강원도 춘천시 중앙로 1", "의원", 37.88, 127.73));
        save(hospital("gangwon-current", "강원현재의원", "강원특별자치도 춘천시 중앙로 2", "의원", 37.88, 127.73));
        save(hospital("jeonbuk-old", "전북기존의원", "전라북도 전주시 완산구 중앙로 1", "의원", 35.82, 127.15));
        save(
            hospital("jeonbuk-current", "전북현재의원", "전북특별자치도 전주시 완산구 중앙로 2", "의원", 35.82, 127.15)
        );
        save(hospital("jeju-old", "제주기존의원", "제주도 제주시 중앙로 1", "의원", 33.50, 126.52));
        save(hospital("jeju-current", "제주현재의원", "제주특별자치도 제주시 중앙로 2", "의원", 33.50, 126.52));
        for (String area : List.of("강원도", "강원특별자치도"))
            assertEquals(
                Set.of("gangwon-old", "gangwon-current"),
                Set.copyOf(
                    ids((List<?>) service.recommendRegistered("01", area, "CLINIC", false, null, null).get("items"))
                )
            );
        for (String area : List.of("전북", "전라북도", "전북특별자치도"))
            assertEquals(
                Set.of("jeonbuk-old", "jeonbuk-current"),
                Set.copyOf(
                    ids((List<?>) service.recommendRegistered("01", area, "CLINIC", false, null, null).get("items"))
                )
            );
        for (String area : List.of("제주도", "제주특별자치도"))
            assertEquals(
                Set.of("jeju-old", "jeju-current"),
                Set.copyOf(
                    ids((List<?>) service.recommendRegistered("01", area, "CLINIC", false, null, null).get("items"))
                )
            );
    }

    @Test
    void unsafeOrLookalikeSourceDomainsAreRejected() {
        Document hospital = hospital("real", "한빛병원", "서울특별시 종로구 대학로 101", "종합병원", 37.58, 127.0);
        for (String url : List.of(
            "javascript:alert(1)",
            "https://hospital.example.org.evil.com/a",
            "https://hospital.example.org@evil.com/a",
            "http://127.0.0.1/info"
        ))
            assertTrue(
                HospitalRecommendationService.recommendationSources(
                    candidate("", "", url).get("sources"),
                    hospital
                ).isEmpty()
            );
        assertEquals(
            "OFFICIAL",
            HospitalRecommendationService.recommendationSources(
                candidate("", "", "https://www.hira.or.kr/assessment").get("sources"),
                hospital
            )
                .getFirst()
                .get("kind")
        );
        assertEquals(
            "EXPERIENCE",
            HospitalRecommendationService.recommendationSources(
                candidate("", "", "https://www.instagram.com/p/hospital").get("sources"),
                hospital
            )
                .getFirst()
                .get("kind")
        );
        assertEquals(
            "NEWS",
            HospitalRecommendationService.recommendationSources(
                candidate("", "", "https://www.dailymedi.com/news/item").get("sources"),
                hospital
            )
                .getFirst()
                .get("kind")
        );
        assertEquals(
            "WEB",
            HospitalRecommendationService.recommendationSources(
                candidate("", "", "https://health-reference.org/item").get("sources"),
                hospital
            )
                .getFirst()
                .get("kind")
        );
    }

    @Test
    void explicitProvinceDoesNotMatchAnotherCityOrRoadName() {
        assertTrue(HospitalRecommendationService.regionMatches("광주광역시", "광주광역시 동구 제봉로 42"));
        assertFalse(HospitalRecommendationService.regionMatches("광주광역시", "경기도 광주시 중앙로 10"));
        assertFalse(HospitalRecommendationService.regionMatches("서울", "경기도 양주시 서울로 101"));
        save(hospital("gwangju", "가나다의원", "광주광역시 동구 제봉로 42", "의원", 35.14, 126.92));
        save(hospital("gyeonggi", "가나다의원", "경기도 광주시 중앙로 10", "의원", 37.4, 127.2));
        List<?> items = (List<?>) service
            .recommend("01", "내과", "광주광역시", "NEARBY", false, null, null)
            .get("items");
        assertEquals(1, items.size());
        assertEquals("gwangju", ((Map<?, ?>) items.getFirst()).get("id"));
    }

    @Test
    void unregisteredHospitalsAreExcludedFromNearbyAndWebRecommendations() {
        save(hospital("registered", "등록의원", "서울특별시 종로구 대학로 101", "의원", 37.58, 127.0));
        mongo.insert(
            hospital("hidden", "미등록병원", "서울특별시 종로구 대학로 102", "의원", 37.58, 127.0),
            HospitalCatalog.COLLECTION
        );
        List<?> nearby = (List<?>) service.recommend("01", "내과", "서울", "NEARBY", false, null, null).get("items");
        assertEquals(1, nearby.size());
        assertEquals("registered", ((Map<?, ?>) nearby.getFirst()).get("id"));
        when(web.search("내과", "서울")).thenReturn(
            webResult(candidate("미등록병원", "서울 종로구 대학로 102", "https://hospital.example.org/info"))
        );
        assertTrue(
            ((List<?>) service.recommend("01", "내과", "서울", "SPECIALIST", false, null, null).get("items")).isEmpty()
        );
        assertEquals(2, mongo.getCollection(HospitalCatalog.COLLECTION).countDocuments());
    }

    @Test
    void dentalAndKoreanMedicineSpecialtiesUseManagedDepartmentsAndCorrectHospitalTypes() {
        for (String code : List.of("55", "61", "86")) {
            String type = code.equals("86") ? "한방병원" : "치과병원";
            Document hospital = hospital(
                code,
                "등록 " + type + code,
                "서울특별시 종로구 대학로 101",
                type,
                37.58,
                127.0
            )
                .append("departmentCodes", List.of())
                .append("departments", List.of());
            save(
                hospital
                    .append("departmentCodes", List.of(code))
                    .append("departments", List.of(new Document("code", code).append("name", Departments.name(code))))
            );
            List<?> items = (List<?>) service
                .recommend(code, Departments.name(code), "서울", "NEARBY", false, null, null)
                .get("items");
            assertEquals(1, items.size(), code);
            assertEquals(code, ((Map<?, ?>) items.getFirst()).get("id"));
            assertEquals(code, ((Map<?, ?>) items.getFirst()).get("departmentCode"));
        }
        assertTrue(
            ((List<?>) service.recommend("01", "내과", "서울", "NEARBY", false, null, null).get("items")).isEmpty()
        );
        verifyNoInteractions(web);
    }

    @Test
    void registeredRankingConsidersAllEligibleHospitalsBeforeSelectingThree() {
        for (int i = 0; i < 25; i++) {
            String id = "ordinary-" + i;
            save(hospital(id, "가병원" + i, "서울특별시 종로구 대학로 " + (100 + i), "의원", 37.58, 127.0));
            rate(id, 4, 5);
        }
        save(hospital("best", "하늘의원", "서울특별시 종로구 대학로 199", "의원", 37.60, 127.02));
        rate("best", 5, 40);
        for (Double lat : new Double[] { null, 37.58 }) {
            Map<String, Object> result = service.recommendRegistered(
                "01",
                "서울",
                "CLINIC",
                false,
                lat,
                lat == null ? null : 127.0
            );
            List<?> items = (List<?>) result.get("items");
            assertEquals(3, items.size());
            Map<?, ?> first = (Map<?, ?>) items.getFirst();
            assertEquals("best", first.get("id"));
            assertEquals(5.0, first.get("averageRating"));
            assertEquals(40, first.get("reviewCount"));
            assertTrue(result.get("notice").toString().contains("리뷰 수"));
            assertTrue(result.get("notice").toString().contains("보장하지"));
        }
        verifyNoInteractions(web);
    }

    @Test
    void previousHospitalsAreExcludedBeforeRankingTheNextThreeEligibleCandidates() {
        for (String id : List.of("previous", "best-other", "second-other", "third-other"))
            save(hospital(id, id, "서울특별시 종로구 대학로 101", "의원", 37.58, 127.0));
        rate("previous", 5, 100);
        rate("best-other", 4, 40);
        rate("second-other", 3, 40);
        rate("third-other", 2, 40);

        Map<String, Object> result = service.recommendRegistered(
            "01",
            "서울",
            "CLINIC",
            false,
            null,
            null,
            Set.of("previous", "unknown-id")
        );
        List<?> items = (List<?>) result.get("items");
        assertEquals(List.of("best-other", "second-other", "third-other"), ids(items));
        assertEquals(4.0, ((Map<?, ?>) items.getFirst()).get("averageRating"));
        assertEquals(40, ((Map<?, ?>) items.getFirst()).get("reviewCount"));
        assertEquals("CACHE", result.get("source"));
        verifyNoInteractions(web);
    }

    @Test
    void excludedHospitalsNeverFillShortOrEmptyResults() {
        save(hospital("previous", "이전의원", "서울특별시 종로구 대학로 101", "의원", 37.58, 127.0));
        save(hospital("other", "다른의원", "서울특별시 종로구 대학로 102", "의원", 37.58, 127.0));
        save(hospital("outside", "다른지역의원", "부산광역시 해운대구 해운대로 101", "의원", 35.16, 129.16));
        rate("previous", 5, 40);

        assertEquals(
            List.of("other"),
            ids(
                (List<?>) service
                    .recommendRegistered("01", "서울", "CLINIC", false, 37.58, 127.0, Set.of("previous"))
                    .get("items")
            )
        );
        Map<String, Object> empty = service.recommendRegistered(
            "01",
            "서울",
            "CLINIC",
            false,
            null,
            null,
            Set.of("previous", "other")
        );
        assertTrue(((List<?>) empty.get("items")).isEmpty());
        assertTrue(empty.get("notice").toString().contains("찾지 못했어요"));
        assertEquals(3, mongo.getCollection("hospitals").countDocuments());
        verifyNoInteractions(web);
    }

    @Test
    void originalRegisteredOverloadKeepsItsRankingAndDoesNotRetainExclusions() {
        save(hospital("previous", "이전의원", "서울특별시 종로구 대학로 101", "의원", 37.58, 127.0));
        save(hospital("other", "다른의원", "서울특별시 종로구 대학로 102", "의원", 37.58, 127.0));
        rate("previous", 5, 40);
        rate("other", 4, 40);

        assertEquals(
            List.of("other"),
            ids(
                (List<?>) service
                    .recommendRegistered("01", "서울", "ANY", false, null, null, Set.of("previous"))
                    .get("items")
            )
        );
        List<String> expected = List.of("previous", "other");
        assertEquals(
            expected,
            ids((List<?>) service.recommendRegistered("01", "서울", "ANY", false, null, null).get("items"))
        );
        assertEquals(
            expected,
            ids((List<?>) service.recommendRegistered("01", "서울", "ANY", false, null, null, Set.of()).get("items"))
        );
        assertEquals(
            expected,
            ids((List<?>) service.recommendRegistered("01", "서울", "ANY", false, null, null, null).get("items"))
        );
        verifyNoInteractions(web);
    }

    @Test
    void reviewCountCorrectsSinglePerfectRatingWithoutChangingDisplayedStars() {
        save(hospital("one", "한건의원", "서울특별시 종로구 대학로 101", "의원", 37.58, 127.0));
        save(hospital("many", "여러건의원", "서울특별시 종로구 대학로 102", "의원", 37.58, 127.0));
        save(hospital("none", "미평가의원", "서울특별시 종로구 대학로 103", "의원", 37.58, 127.0));
        rate("one", 5, 1);
        rate("many", 4, 40);
        mongo.insert(new Document("hospitalId", "none").append("doctorRating", 5), "reviews");
        mongo.insert(new Document("hospitalId", "other").append("hospitalRating", 5), "reviews");
        List<?> items = (List<?>) service.recommendRegistered("01", "서울", "ANY", false, null, null).get("items");
        assertEquals(List.of("many", "one", "none"), ids(items));
        assertEquals(4.0, ((Map<?, ?>) items.get(0)).get("averageRating"));
        assertEquals(5.0, ((Map<?, ?>) items.get(1)).get("averageRating"));
        assertNull(((Map<?, ?>) items.get(2)).get("averageRating"));
        assertEquals(0, ((Map<?, ?>) items.get(2)).get("reviewCount"));
        verifyNoInteractions(web);
    }

    @Test
    void registeredFacilityChoiceSeparatesClinicsFromAllSupportedLargeTypes() {
        save(hospital("clinic", "가의원", "서울특별시 종로구 대학로 100", "의원", 37.58, 127.0));
        save(hospital("hospital", "나병원", "서울특별시 종로구 대학로 101", "병원", 37.58, 127.0));
        save(hospital("general", "다종합병원", "서울특별시 종로구 대학로 102", "종합병원", 37.58, 127.0));
        save(hospital("tertiary", "라상급병원", "서울특별시 종로구 대학로 103", "상급종합", 37.58, 127.0));
        save(hospital("tertiary-long", "마상급병원", "서울특별시 종로구 대학로 104", "상급종합병원", 37.58, 127.0));
        save(hospital("nursing", "바요양병원", "서울특별시 종로구 대학로 105", "요양병원", 37.58, 127.0));
        assertEquals(
            Set.of("clinic", "hospital"),
            Set.copyOf(
                ids((List<?>) service.recommendRegistered("01", "서울", "CLINIC", false, null, null).get("items"))
            )
        );
        Map<String, Object> large = service.recommendRegistered("01", "서울", "LARGE", false, null, null);
        assertEquals(Set.of("general", "tertiary", "tertiary-long"), Set.copyOf(ids((List<?>) large.get("items"))));
        assertTrue(large.get("notice").toString().contains("대학병원 여부를 뜻하지"));
        assertEquals(
            ids((List<?>) service.recommendRegistered("01", "서울", "ANY", false, null, null).get("items")),
            ids((List<?>) service.recommendRegistered("01", "서울", "UNDECIDED", false, null, null).get("items"))
        );
        verifyNoInteractions(web);
    }

    @Test
    void nationwideLargeSearchWithoutCoordinatesRanksAcrossSeoulSuwonAndBusan() {
        save(hospital("seoul", "서울평점병원", "서울특별시 종로구 대학로 101", "종합병원", 37.58, 127.0));
        save(hospital("suwon", "수원평점병원", "경기도 수원시 영통구 영통로 101", "상급종합", 37.25, 127.05));
        save(hospital("busan", "부산평점병원", "부산광역시 해운대구 해운대로 101", "상급종합병원", 35.16, 129.16));
        save(hospital("lower-rated", "서울다른병원", "서울특별시 종로구 대학로 102", "종합병원", 37.58, 127.0));
        save(hospital("clinic", "서울인기의원", "서울특별시 종로구 대학로 103", "의원", 37.58, 127.0));
        rate("seoul", 5, 1);
        rate("suwon", 4, 40);
        rate("busan", 5, 40);
        rate("lower-rated", 3, 30);
        rate("clinic", 5, 80);

        // Chat's nationwide scope must pass null coordinates, even after a prior GPS search.
        Map<String, Object> result = service.recommendRegistered("01", "전국", "LARGE", false, null, null);
        List<?> items = (List<?>) result.get("items");
        assertEquals(List.of("busan", "suwon", "seoul"), ids(items));
        assertEquals(
            List.of(5.0, 4.0, 5.0),
            items
                .stream()
                .map(item -> ((Map<?, ?>) item).get("averageRating"))
                .toList()
        );
        assertEquals(
            List.of(40, 40, 1),
            items
                .stream()
                .map(item -> ((Map<?, ?>) item).get("reviewCount"))
                .toList()
        );
        for (Object item : items)
            assertFalse(((Map<?, ?>) item).containsKey("distanceKm"));
        assertEquals("CACHE", result.get("source"));
        assertFalse(result.get("notice").toString().contains("30km"));
        verifyNoInteractions(web);
    }

    @Test
    void largeSearchKeepsExplicitRegionAndProvidedCoordinateRestrictions() {
        save(hospital("seoul", "서울등록병원", "서울특별시 종로구 대학로 101", "종합병원", 37.58, 127.0));
        save(hospital("suwon", "수원등록병원", "경기도 수원시 영통구 영통로 101", "상급종합", 37.25, 127.05));
        save(hospital("busan", "부산등록병원", "부산광역시 해운대구 해운대로 101", "상급종합병원", 35.16, 129.16));
        rate("seoul", 3, 1);
        rate("suwon", 4, 40);
        rate("busan", 5, 40);

        assertEquals(
            List.of("seoul"),
            ids((List<?>) service.recommendRegistered("01", "서울", "LARGE", false, null, null).get("items"))
        );
        assertEquals(
            List.of("suwon"),
            ids((List<?>) service.recommendRegistered("01", "수원", "LARGE", false, null, null).get("items"))
        );
        assertEquals(
            List.of("busan"),
            ids((List<?>) service.recommendRegistered("01", "부산", "LARGE", false, null, null).get("items"))
        );
        // The service retains its existing intersection semantics; scope decisions belong to ChatService.
        Map<String, Object> located = service.recommendRegistered("01", "전국", "LARGE", false, 37.58, 127.0);
        assertEquals(List.of("seoul"), ids((List<?>) located.get("items")));
        assertTrue(located.get("notice").toString().contains("30km"));
        assertTrue(
            ((List<?>) service.recommendRegistered("01", "부산", "LARGE", false, 37.58, 127.0).get("items")).isEmpty()
        );
        verifyNoInteractions(web);
    }

    @Test
    void registeredClinicChoiceKeepsDentalAndKoreanMedicineTypesInTheirDepartments() {
        for (String[] selection : List.of(
            new String[] { "55", "치과의원" },
            new String[] { "86", "한방병원" },
            new String[] { "03", "정신병원" }
        )) {
            String department = selection[0],
                type = selection[1];
            save(
                hospital(department, "등록" + type, "서울특별시 종로구 대학로 101", type, 37.58, 127.0)
                    .append("departmentCodes", List.of(department))
                    .append(
                        "departments",
                        List.of(new Document("code", department).append("name", Departments.name(department)))
                    )
            );
            List<?> items = (List<?>) service
                .recommendRegistered(department, "서울", "CLINIC", false, null, null)
                .get("items");
            assertEquals(List.of(department), ids(items));
            assertEquals(department, ((Map<?, ?>) items.getFirst()).get("departmentCode"));
        }
        assertTrue(
            ((List<?>) service.recommendRegistered("01", "서울", "CLINIC", false, null, null).get("items")).isEmpty()
        );
        verifyNoInteractions(web);
    }

    @Test
    void registeredRankingFiltersInactiveWrongDepartmentRegionAndOutsideActualRadiusBeforeReviews() {
        save(hospital("valid", "정상의원", "서울특별시 종로구 대학로 100", "의원", 37.58, 127.0));
        save(
            hospital("inactive", "휴원의원", "서울특별시 종로구 대학로 101", "의원", 37.58, 127.0).append(
                "active",
                false
            )
        );
        save(hospital("withdrawn", "탈퇴의원", "서울특별시 종로구 대학로 102", "의원", 37.58, 127.0));
        mongo
            .getCollection("hospitals")
            .updateOne(new Document("_id", "withdrawn"), new Document("$set", new Document("status", "WITHDRAWN")));
        save(
            hospital("wrong-department", "다른과의원", "서울특별시 종로구 대학로 103", "의원", 37.58, 127.0).append(
                "departments",
                List.of(new Document("code", "05").append("name", "정형외과"))
            )
        );
        save(hospital("other-region", "다른지역의원", "경기도 양주시 서울로 101", "의원", 37.58, 127.0));
        save(hospital("corner", "범위밖의원", "서울특별시 종로구 대학로 105", "의원", 37.87, 127.39));
        save(hospital("missing-coordinate", "좌표없는의원", "서울특별시 종로구 대학로 106", "의원", 37.58, 127.0));
        mongo
            .getCollection("hospitals")
            .updateOne(new Document("_id", "missing-coordinate"), new Document("$unset", new Document("latitude", "")));
        for (String id : List.of(
            "inactive",
            "withdrawn",
            "wrong-department",
            "other-region",
            "corner",
            "missing-coordinate"
        ))
            rate(id, 5, 30);
        assertEquals(
            List.of("valid"),
            ids((List<?>) service.recommendRegistered("01", "서울", "ANY", false, 37.58, 127.0).get("items"))
        );
        verifyNoInteractions(web);
    }

    @Test
    void registeredRankingHasStableDistanceNameAndIdTieBreakers() {
        save(hospital("b", "같은의원", "서울특별시 종로구 대학로 102", "의원", 37.58, 127.0));
        save(hospital("a", "같은의원", "서울특별시 종로구 대학로 101", "의원", 37.58, 127.0));
        save(hospital("far", "가까운이름의원", "서울특별시 종로구 대학로 103", "의원", 37.60, 127.02));
        assertEquals(
            List.of("a", "b", "far"),
            ids((List<?>) service.recommendRegistered("01", "서울", "ANY", false, 37.58, 127.0).get("items"))
        );
        assertEquals(
            List.of("far", "a", "b"),
            ids((List<?>) service.recommendRegistered("01", "서울", "ANY", false, null, null).get("items"))
        );
    }

    @Test
    void previousHospitalChecksCurrentRegistrationAndManagedDepartmentAndAddsOnlyPublicRatings() {
        save(hospital("previous", "이전병원", "서울특별시 종로구 대학로 101", "종합병원", 37.58, 127.0));
        rate("previous", 4, 2);
        Map<String, Object> card = service.previousHospital("previous", "01", 35.15, 126.85);
        assertNotNull(card);
        assertEquals("01", card.get("departmentCode"));
        assertEquals(4.0, card.get("averageRating"));
        assertEquals(2, card.get("reviewCount"));
        assertTrue(
            ((Number) card.get("distanceKm")).doubleValue() > 30,
            "history availability is not a nearby-radius restriction"
        );
        for (String privateField : List.of("userId", "externalId", "apiFields", "_id"))
            assertFalse(card.containsKey(privateField));
        assertNull(
            service.previousHospital("previous", "05", null, null),
            "declared code without a managed department is not enough"
        );
        assertNull(service.previousHospital("missing", "01", null, null));
        assertNull(service.previousHospital("previous", "99", null, null));
        mongo
            .getCollection("hospitals")
            .updateOne(new Document("_id", "previous"), new Document("$set", new Document("status", "WITHDRAWN")));
        assertNull(service.previousHospital("previous", "01", null, null));
        verifyNoInteractions(web);
    }

    @Test
    void registeredSearchRequiresAValidLocationOrExplicitRegionAndNeverCallsWeb() {
        save(hospital("valid", "정상의원", "서울특별시 종로구 대학로 101", "의원", 37.58, 127.0));
        assertTrue(((List<?>) service.recommendRegistered("01", "", "ANY", false, null, null).get("items")).isEmpty());
        assertEquals(
            List.of("valid"),
            ids((List<?>) service.recommendRegistered("01", "전국", "ANY", false, null, null).get("items"))
        );
        assertEquals(
            List.of("valid"),
            ids((List<?>) service.recommendRegistered("01", "", "ANY", false, 37.58, 127.0).get("items"))
        );
        assertThrows(kr.dmu.hospital.common.ApiException.class, () ->
            service.recommendRegistered("01", "서울", "LARGEST", false, null, null)
        );
        assertThrows(kr.dmu.hospital.common.ApiException.class, () ->
            service.recommendRegistered("01", "서울", "ANY", false, Double.NaN, 127.0)
        );
        verifyNoInteractions(web);
    }

    private void rate(String hospitalId, int rating, int count) {
        for (int i = 0; i < count; i++)
            mongo.insert(
                new Document("hospitalId", hospitalId).append("hospitalRating", rating),
                "reviews"
            );
    }

    private List<String> ids(List<?> items) {
        return items
            .stream()
            .map(item -> String.valueOf(((Map<?, ?>) item).get("id")))
            .toList();
    }

    private void save(Document hospital) {
        mongo.save(
            hospital
                .append("storageVersion", 2)
                .append("status", "ACTIVE")
                .append("userId", "owner-" + hospital.getString("_id")),
            "hospitals"
        );
    }

    private Document hospital(String id, String name, String address, String type, double lat, double lon) {
        return new Document("_id", id)
            .append("provider", "HIRA")
            .append("active", true)
            .append("externalId", "not-public-" + id)
            .append("name", name)
            .append("address", address)
            .append("tel", "02-123-4567")
            .append("latitude", lat)
            .append("longitude", lon)
            .append("basicFetchedAt", new Date())
            .append("apiFields", new Document("clCdNm", type).append("hospUrl", "http://hospital.example.org"))
            .append("departmentCodes", List.of("01", "05"))
            .append("departments", List.of(new Document("code", "01").append("name", "내과")));
    }

    private Map<String, Object> candidate(String name, String address, String url) {
        return Map.of(
            "name",
            name,
            "address",
            address,
            "reason",
            "공식 홈페이지에 해당 분야 전문센터 운영이 안내되어 있어요.",
            "sources",
            List.of(Map.of("url", url, "title", "전문센터 안내", "checkedAt", "2026-11-21T00:00:00Z"))
        );
    }

    @SafeVarargs
    private final Map<String, Object> webResult(Map<String, Object>... candidates) {
        return Map.of("candidates", List.of(candidates), "source", "WEB");
    }
}
