package kr.dmu.hospital.integration;

import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import kr.dmu.hospital.booking.BookingController;
import kr.dmu.hospital.booking.BookingService;
import kr.dmu.hospital.common.ApiException;
import org.bson.Document;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.data.mongodb.MongoTransactionManager;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.SimpleMongoClientDatabaseFactory;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import static org.junit.jupiter.api.Assertions.*;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** No external API calls; only an explicitly configured local replica set is used. */
@EnabledIfEnvironmentVariable(
    named = "MONGODB_TEST_URI",
    matches = "^mongodb://(?:127\\.0\\.0\\.1|localhost)(?::\\d+)?/.*$"
)
class HospitalCacheMongoTest {

    private MongoClient client;
    private MongoTemplate mongo;
    private HospitalService service;
    private HiraClient hira;

    @BeforeEach
    void setUp() {
        client = MongoClients.create(System.getenv("MONGODB_TEST_URI"));
        var factory = new SimpleMongoClientDatabaseFactory(
            client,
            "hospital_catalog_test_" + UUID.randomUUID().toString().replace("-", "")
        );
        mongo = new MongoTemplate(factory);
        new HospitalIndexes(mongo).run(new DefaultApplicationArguments());
        new HospitalCatalogIndexes(mongo).run(new DefaultApplicationArguments());
        hira = mock(HiraClient.class);
        service = new HospitalService(mongo, hira, new MongoTransactionManager(factory));
    }

    @AfterEach
    void tearDown() {
        if (mongo != null)
            mongo.getDb().drop();
        if (client != null)
            client.close();
    }

    @Test
    void catalogFiltersNameRegionAndDepartmentWithoutAnyExternalRequest() {
        insert(basic("match", "우리 병원", "경기도 수원시 영통구", "01"));
        insert(basic("region", "우리 병원", "서울특별시 강남구", "01"));
        insert(basic("department", "우리 병원", "경기도 수원시 영통구", "13"));
        insert(basic("name", "다른 병원", "경기도 수원시 영통구", "01"));
        insert(basic("inactive", "우리 병원", "경기도 수원시 영통구", "01").append("active", false));
        Document unverified = basic("unverified", "우리 병원", "경기도 수원시 영통구", "01");
        unverified.remove("active");
        insert(unverified);
        Map<String, Object> result = service.search("우리", "수원 영통", "01");
        List<?> items = (List<?>) result.get("items");
        assertEquals("CACHE", result.get("source"));
        assertTrue(result.get("message").toString().contains("가입 시 공공 API로 확인"));
        assertEquals(1, items.size());
        Map<?, ?> hospital = (Map<?, ?>) items.getFirst();
        assertEquals(id("match"), hospital.get("id"));
        assertEquals("1970-01-01T00:00:00Z", hospital.get("fetchedAt"));
        assertFalse(hospital.containsKey("apiFields"));
        assertFalse(hospital.containsKey("userId"));
        assertFalse(hospital.containsKey("businessNumber"));
        assertFalse(hospital.containsKey("externalId"));
        assertEquals(0, mongo.getCollection("hospitalDetails").countDocuments());
        verifyNoInteractions(hira);
    }

    @Test
    void ordinarySearchIgnoresWhitespaceInBothNamesWhileExactSearchKeepsCatalogSpellingAndFilters() throws Exception {
        String name = "서울대학교병원";
        String storedWithSpaces = "서울\u00a0대학\u3000교  병원";
        String address = "서울특별시 종로구";
        insert(basic("main", name, address, "05"));
        insert(basic("spaced", storedWithSpaces, address, "05"));
        insert(basic("branch", name + " 분원", address, "05"));
        insert(basic("other-region", name, "경기도 성남시", "05"));
        insert(basic("other-department", name, address, "01"));
        insert(basic("retired", name, address, "05").append("active", false));
        insert(basic("other-provider", name, address, "05").append("provider", "OTHER"));
        mongo.insert(basic("unregistered", name, address, "05"), HospitalCatalog.COLLECTION);

        var mvc = MockMvcBuilders.standaloneSetup(new HospitalController(service)).build();
        for (String query : List.of(
            name,
            "서울 대학교 병원",
            "  서울\u00a0대\t학\u3000교   병원  ",
            "서울 대학교 병"
        )) {
            mvc.perform(
                get("/api/hospitals").param("query", query).param("region", "서울특별시").param("department", "05")
            )
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].id", containsInAnyOrder(id("main"), id("spaced"), id("branch"))));
        }
        mvc.perform(
            get("/api/hospitals")
                .param("query", name)
                .param("region", "서울특별시")
                .param("department", "05")
                .param("exactName", "true")
        )
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.source").value("CACHE"))
            .andExpect(jsonPath("$.items.length()").value(1))
            .andExpect(jsonPath("$.items[0].id").value(id("main")));
        mvc.perform(
            get("/api/hospitals")
                .param("query", storedWithSpaces)
                .param("region", "서울특별시")
                .param("department", "05")
                .param("exactName", "true")
        )
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.items.length()").value(1))
            .andExpect(jsonPath("$.items[0].id").value(id("spaced")));
        mvc.perform(get("/api/hospitals").param("query", "서울 대학교 병원").param("exactName", "true"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.items.length()").value(0));
        assertEquals(0, mongo.getCollection("hospitalDetails").countDocuments());
        verifyNoInteractions(hira);
    }

    @Test
    void publicSearchAndDoctorListShowSeparateRoundedRatingsAndUnratedEntries() throws Exception {
        insert(basic("rated", "가병원", "서울", "01"));
        insert(basic("unrated", "나병원", "서울", "01"));
        String hospitalId = id("rated");
        for (int order = 1; order <= 3; order++) {
            mongo.insert(
                new Document("_id", "doctor-" + order)
                    .append("hospitalId", hospitalId)
                    .append("name", "김서진")
                    .append("departmentCode", "01")
                    .append("displayOrder", order)
                    .append("active", true)
                    .append("isVirtual", false),
                "doctors"
            );
        }
        insertRating(hospitalId, "doctor-1", 4, 2);
        insertRating(hospitalId, "doctor-1", 3, null);
        insertRating(hospitalId, "doctor-1", null, 2);
        insertRating(hospitalId, "doctor-1", 5, 4);
        insertRating(hospitalId, "doctor-2", 5, 5);
        insertRating("another-hospital", "doctor-1", 1, 1);

        var booking = new BookingService(mongo, new MongoTransactionManager(mongo.getMongoDatabaseFactory()));
        var mvc = MockMvcBuilders.standaloneSetup(
            new HospitalController(service),
            new BookingController(booking)
        ).build();
        mvc.perform(get("/api/hospitals"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.items[0].id").value(hospitalId))
            .andExpect(jsonPath("$.items[0].averageRating").value(4.3))
            .andExpect(jsonPath("$.items[0].reviewCount").value(4))
            .andExpect(jsonPath("$.items[1].id").value(id("unrated")))
            .andExpect(jsonPath("$.items[1].averageRating").value(org.hamcrest.Matchers.nullValue()))
            .andExpect(jsonPath("$.items[1].reviewCount").value(0));
        mvc.perform(get("/api/hospitals/{id}/doctors", hospitalId))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.items[0].id").value("doctor-1"))
            .andExpect(jsonPath("$.items[0].averageRating").value(2.7))
            .andExpect(jsonPath("$.items[0].reviewCount").value(3))
            .andExpect(jsonPath("$.items[1].averageRating").value(5.0))
            .andExpect(jsonPath("$.items[1].reviewCount").value(1))
            .andExpect(jsonPath("$.items[2].averageRating").value(org.hamcrest.Matchers.nullValue()))
            .andExpect(jsonPath("$.items[2].reviewCount").value(0));
        mvc.perform(get("/api/hospitals/{id}", hospitalId))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.averageRating").value(4.3))
            .andExpect(jsonPath("$.reviewCount").value(4));
    }

    private void insertRating(String hospitalId, String doctorId, Integer hospitalRating, Integer doctorRating) {
        Document row = new Document("hospitalId", hospitalId).append("doctorId", doctorId);
        if (hospitalRating != null)
            row.append("hospitalRating", hospitalRating);
        if (doctorRating != null)
            row.append("doctorRating", doctorRating);
        mongo.insert(row, "reviews");
    }

    @Test
    void searchExposesAllMatchesAcrossFifteenItemPagesWithoutMaterializingThem() throws Exception {
        for (int i = 41; i >= 0; i--)
            insert(basic("row" + i, "병원" + String.format("%02d", i), "서울", "01"));
        Map<String, Object> first = service.search("", "", "");
        List<?> firstItems = (List<?>) first.get("items");
        assertEquals(15, firstItems.size());
        assertEquals(42L, first.get("total"));
        assertEquals(1, first.get("page"));
        assertEquals(15, first.get("pageSize"));
        assertEquals(3L, first.get("totalPages"));
        assertEquals(true, first.get("hasNext"));
        assertEquals("병원00", ((Map<?, ?>) firstItems.getFirst()).get("name"));
        assertEquals("병원14", ((Map<?, ?>) firstItems.getLast()).get("name"));
        List<Object> allIds = new ArrayList<>();
        for (int page = 1; page <= 3; page++) {
            Map<String, Object> result = service.search("", "", "", false, page, 15);
            for (Object item : (List<?>) result.get("items"))
                allIds.add(((Map<?, ?>) item).get("id"));
            assertEquals(42L, result.get("total"));
        }
        assertEquals(42, allIds.size());
        assertEquals(42, new HashSet<>(allIds).size());
        assertEquals(id("row41"), allIds.getLast());
        Map<String, Object> last = service.search("", "", "", false, Integer.MAX_VALUE, 15);
        assertEquals(3, last.get("page"));
        assertEquals(12, ((List<?>) last.get("items")).size());
        assertEquals(false, last.get("hasNext"));
        assertEquals(42, ((List<?>) service.search("", "", "", false, 1, 100).get("items")).size());
        var mvc = MockMvcBuilders.standaloneSetup(new HospitalController(service)).build();
        mvc.perform(get("/api/hospitals").param("page", "2"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.page").value(2))
            .andExpect(jsonPath("$.pageSize").value(15))
            .andExpect(jsonPath("$.total").value(42))
            .andExpect(jsonPath("$.totalPages").value(3))
            .andExpect(jsonPath("$.hasNext").value(true))
            .andExpect(jsonPath("$.items.length()").value(15))
            .andExpect(jsonPath("$.items[0].name").value("병원15"))
            .andExpect(jsonPath("$.items[14].name").value("병원29"));
        assertEquals(0, mongo.getCollection("hospitalDetails").countDocuments());
        verifyNoInteractions(hira);
    }

    @Test
    void paginatedCountUsesAllFiltersAndPreservesReviewsAndIdOrderForMatchingNames() throws Exception {
        List<String> expectedIds = new ArrayList<>();
        for (int i = 36; i >= 0; i--) {
            String external = "filtered-" + i;
            insert(basic(external, "서울 대학 병원", "서울특별시 종로구", "01"));
            expectedIds.add(id(external));
        }
        expectedIds.sort(String::compareTo);
        insert(basic("other-region", "서울 대학 병원", "부산광역시 중구", "01"));
        insert(basic("other-department", "서울 대학 병원", "서울특별시 종로구", "05"));
        insert(basic("other-name", "다른 병원", "서울특별시 종로구", "01"));
        insert(basic("inactive", "서울 대학 병원", "서울특별시 종로구", "01").append("active", false));
        insert(basic("other-provider", "서울 대학 병원", "서울특별시 종로구", "01").append("provider", "OTHER"));
        mongo.insert(basic("unregistered", "서울 대학 병원", "서울특별시 종로구", "01"), "hospitals");
        insert(basic("suspended", "서울 대학 병원", "서울특별시 종로구", "01"));
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is(id("suspended"))),
            new Update().set("status", "INACTIVE"),
            "hospitals"
        );
        String ratedId = expectedIds.get(30);
        insertRating(ratedId, "doctor", 4, null);
        insertRating(ratedId, "doctor", 5, null);
        var mvc = MockMvcBuilders.standaloneSetup(new HospitalController(service)).build();
        mvc.perform(
            get("/api/hospitals")
                .param("query", "서울대학병원")
                .param("region", "서울 종로")
                .param("department", "01")
                .param("page", "3")
                .param("sort", "NAME")
        )
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.total").value(37))
            .andExpect(jsonPath("$.page").value(3))
            .andExpect(jsonPath("$.items.length()").value(7))
            .andExpect(jsonPath("$.items[0].id").value(ratedId))
            .andExpect(jsonPath("$.items[0].averageRating").value(4.5))
            .andExpect(jsonPath("$.items[0].reviewCount").value(2))
            .andExpect(jsonPath("$.items[6].id").value(expectedIds.getLast()));
        Map<String, Object> exact = service.search("서울 대학 병원", "서울 종로", "01", true, 2, 15, "NAME");
        assertEquals(37L, exact.get("total"));
        assertEquals(expectedIds.get(15), ((Map<?, ?>) ((List<?>) exact.get("items")).getFirst()).get("id"));
        Map<String, Object> miss = service.search("서울대학병원", "서울 종로", "01", true, 2, 15);
        assertEquals(0L, miss.get("total"));
        assertEquals(1, miss.get("page"));
        assertEquals(1L, miss.get("totalPages"));
        assertEquals(false, miss.get("hasNext"));
        assertTrue(((List<?>) miss.get("items")).isEmpty());
        verifyNoInteractions(hira);
    }

    @Test
    void ratingAndReviewSortRankEveryMatchBeforePaginationAndKeepNameSortForSelectors() throws Exception {
        for (int i = 41; i >= 0; i--) {
            String external = "ranked-" + i;
            insert(basic(external, "병원" + String.format("%02d", i), "서울", "01"));
            insertRating(id(external), "doctor", i == 41 ? 5 : i == 40 ? 4 : 3, null);
        }
        insertRating(id("ranked-40"), "doctor", 4, null);
        insertRating(id("ranked-40"), "doctor", 4, null);
        insert(basic("outside-region", "가장 높은 병원", "부산", "01"));
        insertRating(id("outside-region"), "doctor", 5, null);
        insertRating(id("outside-region"), "doctor", 5, null);
        var mvc = MockMvcBuilders.standaloneSetup(new HospitalController(service)).build();
        mvc.perform(get("/api/hospitals").param("region", "서울"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.sort").value("RATING"))
            .andExpect(jsonPath("$.total").value(42))
            .andExpect(jsonPath("$.items.length()").value(15))
            .andExpect(jsonPath("$.items[0].id").value(id("ranked-41")))
            .andExpect(jsonPath("$.items[1].id").value(id("ranked-40")));
        mvc.perform(get("/api/hospitals").param("region", "서울").param("sort", "REVIEWS"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.sort").value("REVIEWS"))
            .andExpect(jsonPath("$.items[0].id").value(id("ranked-40")))
            .andExpect(jsonPath("$.items[0].reviewCount").value(3))
            .andExpect(jsonPath("$.items[1].id").value(id("ranked-41")));
        for (String sort : List.of("RATING", "REVIEWS")) {
            List<Object> all = new ArrayList<>();
            for (int page = 1; page <= 3; page++) {
                Map<String, Object> result = service.search("", "서울", "01", false, page, 15, sort);
                List<?> pageItems = (List<?>) result.get("items");
                assertEquals(page == 3 ? 12 : 15, pageItems.size());
                assertEquals(42L, result.get("total"));
                for (Object item : pageItems)
                    all.add(((Map<?, ?>) item).get("id"));
            }
            assertEquals(42, new HashSet<>(all).size());
            assertEquals(id("ranked-13"), all.get(15));
            assertEquals(id("ranked-39"), all.getLast());
        }
        Map<String, Object> alphabetic = service.search("", "서울", "01", false, 1, 15, "NAME");
        Map<?, ?> first = (Map<?, ?>) ((List<?>) alphabetic.get("items")).getFirst();
        assertEquals(id("ranked-0"), first.get("id"));
        assertEquals(3.0, first.get("averageRating"));
        verifyNoInteractions(hira);
    }

    @Test
    void rankedRatingsIncludeStarsAndLegacyCombinedReviewsAndIgnoreDoctorOnlyAndNonNumericRatings() {
        insert(basic("mixed", "나 병원", "서울", "01"));
        insert(basic("unrated", "가 병원", "서울", "01"));
        insertRating(id("mixed"), "doctor", 4, 1);
        mongo.insert(
            new Document("hospitalId", id("mixed"))
                .append("target", "HOSPITAL")
                .append("hospitalRating", 5)
                .append("comment", ""),
            "reviews"
        );
        mongo.insert(
            new Document("hospitalId", id("mixed")).append("target", "DOCTOR").append("doctorRating", 5),
            "reviews"
        );
        mongo.insert(new Document("hospitalId", id("mixed")).append("hospitalRating", "5"), "reviews");
        mongo.insert(new Document("hospitalId", id("mixed")).append("hospitalRating", null), "reviews");
        insertRating(id("unrated"), "doctor", null, 5);
        Map<?, ?> displayed = ((List<?>) service.search("나", "서울", "01", false, 1, 15, "NAME").get("items"))
            .stream()
            .map(item -> (Map<?, ?>) item)
            .findFirst()
            .orElseThrow();
        for (String sort : List.of("RATING", "REVIEWS")) {
            List<?> items = (List<?>) service.search("", "서울", "01", false, 1, 15, sort).get("items");
            Map<?, ?> rated = (Map<?, ?>) items.getFirst(),
                unrated = (Map<?, ?>) items.getLast();
            assertEquals(id("mixed"), rated.get("id"));
            assertEquals(4.5, rated.get("averageRating"));
            assertEquals(2, rated.get("reviewCount"));
            assertEquals(displayed.get("averageRating"), rated.get("averageRating"));
            assertEquals(displayed.get("reviewCount"), rated.get("reviewCount"));
            assertEquals(id("unrated"), unrated.get("id"));
            assertNull(unrated.get("averageRating"));
            assertEquals(0, unrated.get("reviewCount"));
        }
        verifyNoInteractions(hira);
    }

    @Test
    void ratingTiesUseTheDisplayedRoundedAverageThenReviewCountNameAndId() {
        insert(basic("rounded-20", "나 병원", "서울", "01"));
        insert(basic("rounded-10", "가 병원", "서울", "01"));
        for (int i = 0; i < 20; i++)
            insertRating(id("rounded-20"), "doctor", i == 0 ? 5 : 4, null);
        for (int i = 0; i < 10; i++)
            insertRating(id("rounded-10"), "doctor", i == 0 ? 5 : 4, null);
        insert(basic("tie-b", "다 병원", "서울", "01"));
        insert(basic("tie-a", "다 병원", "서울", "01"));
        insertRating(id("tie-b"), "doctor", 4, null);
        insertRating(id("tie-a"), "doctor", 4, null);
        List<?> items = (List<?>) service.search("", "서울", "01").get("items");
        assertEquals(id("rounded-20"), ((Map<?, ?>) items.get(0)).get("id"));
        assertEquals(4.1, ((Map<?, ?>) items.get(0)).get("averageRating"));
        assertEquals(id("rounded-10"), ((Map<?, ?>) items.get(1)).get("id"));
        assertEquals(4.1, ((Map<?, ?>) items.get(1)).get("averageRating"));
        assertEquals(
            List.of(id("tie-a"), id("tie-b")).stream().sorted().toList(),
            items
                .subList(2, 4)
                .stream()
                .map(item -> ((Map<?, ?>) item).get("id"))
                .toList()
        );
        List<?> alphabetic = (List<?>) service.search("나", "서울", "01", false, 1, 15, "NAME").get("items");
        assertEquals(
            ((Map<?, ?>) alphabetic.getFirst()).get("averageRating"),
            ((Map<?, ?>) items.getFirst()).get("averageRating")
        );
        assertEquals(
            400,
            assertThrows(ApiException.class, () -> service.search("", "", "", false, 1, 15, "LATEST")).getStatus()
        );
        assertEquals(
            400,
            assertThrows(ApiException.class, () -> service.search("", "", "", false, 1, 15, null)).getStatus()
        );
        verifyNoInteractions(hira);
    }

    @Test
    void paginationValidatesBoundsAndKeepsSmallExistingSearchCallsCompatible() throws Exception {
        insert(basic("single", "우리 병원", "서울", "01"));
        assertEquals(1, ((List<?>) service.search("우리", "서울", "01", false).get("items")).size());
        for (int[] values : List.of(
            new int[] { 0, 15 },
            new int[] { -1, 15 },
            new int[] { 1, 0 },
            new int[] { 1, 101 }
        )) {
            assertEquals(
                400,
                assertThrows(ApiException.class, () ->
                    service.search("", "", "", false, values[0], values[1])
                ).getStatus()
            );
        }
        var mvc = MockMvcBuilders.standaloneSetup(new HospitalController(service)).build();
        mvc.perform(get("/api/hospitals").param("page", "not-a-number")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/hospitals").param("pageSize", "100"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.pageSize").value(100))
            .andExpect(jsonPath("$.items.length()").value(1));
        verifyNoInteractions(hira);
    }

    @Test
    void missingSearchDoesNotCallApiOrFallBackToAnOldRealHospital() {
        mongo.insert(basic("old", "이전 병원", "서울", "01").append("source", "LIVE"), "hospitalDetails");
        assertTrue(((List<?>) service.search("", "", "").get("items")).isEmpty());
        assertEquals(404, assertThrows(ApiException.class, () -> service.detail(id("old"))).getStatus());
        verifyNoInteractions(hira);
    }

    @Test
    void nextSearchSeesCatalogChangesImmediatelyAndQuotesRegexInput() {
        insert(basic("edited", "이전 병원", "서울", "01"));
        service.search("이전", "서울", "01");
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is(id("edited"))),
            new Update().set("name", "[새] 병원").set("address", "수원 영통"),
            HospitalCatalog.COLLECTION
        );
        List<?> items = (List<?>) service.search("[ 새 ]병원", "수원 영통", "01").get("items");
        assertEquals(1, items.size());
        assertTrue(((List<?>) service.search(". *", "", "").get("items")).isEmpty());
        verifyNoInteractions(hira);
    }

    @Test
    void provinceAbbreviationsAndRenamedProvincesMatchStoredAddresses() {
        insert(basic("chungbuk", "청주 병원", "충청북도 청주시 흥덕구", "01"));
        insert(basic("jeonbuk", "전주 병원", "전북특별자치도 전주시", "01"));
        insert(basic("gangwon", "춘천 병원", "강원특별자치도 춘천시", "01"));
        assertEquals(1, ((List<?>) service.search("", "충북 청주", "01").get("items")).size());
        assertEquals(1, ((List<?>) service.search("", "전라북도 전주", "01").get("items")).size());
        assertEquals(1, ((List<?>) service.search("", "강원도 춘천", "01").get("items")).size());
        verifyNoInteractions(hira);
    }

    @Test
    void provinceFilterRejectsHospitalAndRoadNamesOutsideTheAddressProvinceInEverySort() throws Exception {
        for (int i = 0; i < 31; i++)
            insert(
                basic("seoul-" + i, "서울 병원 " + i, "서울특별시 종로구 대학로 " + i, "01")
            );
        insert(
            basic("jecheon-seoul", "의료법인 자산의료재단 제천서울병원", "충청북도 제천시 숭문로 57-0, 서울병원", "01")
        );
        insert(basic("seoul-road", "서울로 병원", "경기도 양주시 서울로 101", "01"));
        insert(basic("seoul-prefix", "서울 접두 병원", "서울병원 건물 1층", "01"));
        for (String external : List.of("jecheon-seoul", "seoul-road", "seoul-prefix")) {
            for (int i = 0; i < 3; i++)
                insertRating(id(external), "doctor", 5, null);
        }
        var mvc = MockMvcBuilders.standaloneSetup(new HospitalController(service)).build();
        for (String sort : List.of("RATING", "REVIEWS", "NAME")) {
            mvc.perform(get("/api/hospitals").param("region", "서울").param("sort", sort))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(31))
                .andExpect(jsonPath("$.totalPages").value(3))
                .andExpect(jsonPath("$.items.length()").value(15));
            List<Object> ids = new ArrayList<>();
            for (int page = 1; page <= 3; page++) {
                Map<String, Object> result = service.search("", "서울", "01", false, page, 15, sort);
                assertEquals(31L, result.get("total"));
                for (Object item : (List<?>) result.get("items")) {
                    Map<?, ?> hospital = (Map<?, ?>) item;
                    assertTrue(hospital.get("address").toString().startsWith("서울특별시 "));
                    ids.add(hospital.get("id"));
                }
            }
            assertEquals(31, new HashSet<>(ids).size());
        }
        // Name lookup still finds the real Jecheon hospital when the selected province is correct.
        Map<String, Object> named = service.search("제천 서울 병원", "충북 제천", "01");
        assertEquals(1L, named.get("total"));
        assertEquals(id("jecheon-seoul"), ((Map<?, ?>) ((List<?>) named.get("items")).getFirst()).get("id"));
        verifyNoInteractions(hira);
    }

    @Test
    void allSeventeenProvinceAliasGroupsMatchOnlyACompleteLeadingAdministrativeToken() {
        List<List<String>> groups = List.of(
            List.of("서울", "서울시", "서울특별시"),
            List.of("부산", "부산시", "부산광역시"),
            List.of("대구", "대구시", "대구광역시"),
            List.of("인천", "인천시", "인천광역시"),
            List.of("광주", "광주광역시"),
            List.of("대전", "대전시", "대전광역시"),
            List.of("울산", "울산시", "울산광역시"),
            List.of("세종", "세종시", "세종특별자치시"),
            List.of("경기", "경기도"),
            List.of("강원", "강원도", "강원특별자치도"),
            List.of("충북", "충청북도"),
            List.of("충남", "충청남도"),
            List.of("전북", "전라북도", "전북특별자치도"),
            List.of("전남", "전라남도", "전남광주통합특별시"),
            List.of("경북", "경상북도"),
            List.of("경남", "경상남도"),
            List.of("제주", "제주도", "제주특별자치도")
        );
        for (int group = 0; group < groups.size(); group++) {
            String name = "지역검증" + String.format("%02d", group);
            List<String> expected = new ArrayList<>();
            for (String alias : groups.get(group)) {
                String key = name + "-" + alias;
                insert(basic(key, name, alias + " 검증구 검증로 1", "01"));
                expected.add(id(key));
                insert(basic(key + "-tail", name, "다른지역 검증구 검증로 1, " + alias + "병원", "01"));
                insert(basic(key + "-prefix", name, alias + "병원 검증로 1", "01"));
            }
            for (String query : groups.get(group)) {
                Map<String, Object> found = service.search(name, query, "01", true, 1, 100, "NAME");
                assertEquals((long) expected.size(), found.get("total"), query);
                assertEquals(
                    new HashSet<>(expected),
                    new HashSet<>(
                        ((List<?>) found.get("items"))
                            .stream()
                            .map(item -> (String) ((Map<?, ?>) item).get("id"))
                            .toList()
                    ),
                    query
                );
            }
        }
        verifyNoInteractions(hira);
    }

    @Test
    void provinceBoundaryPreservesGyeonggiGwangjuAndLocalFragmentsAndAddressWhitespace() {
        insert(basic("gyeonggi-city", "경기 광주 병원", "경기도 광주시 중앙로 10", "01"));
        insert(basic("gwangju-province", "광주 병원", "광주광역시 동구 제봉로 42", "01"));
        insert(basic("jeonnam-current", "보성 병원", "전남광주통합특별시 보성군 미력면 가평길 36-17", "01"));
        insert(basic("seoul-local", "종로 병원", "서울특별시 종로구 청운동 11", "01"));
        insert(basic("suwon-local", "수원 병원", "경기도 수원시 영통구 12", "01"));
        for (String region : List.of("경기 광주", "경기도 광주시", "광주시")) {
            Map<String, Object> found = service.search("", region, "01");
            assertEquals(1L, found.get("total"), region);
            assertEquals(id("gyeonggi-city"), ((Map<?, ?>) ((List<?>) found.get("items")).getFirst()).get("id"));
        }
        for (String region : List.of("광주", "광주광역시")) {
            Map<String, Object> found = service.search("", region, "01");
            assertEquals(1L, found.get("total"));
            assertEquals(id("gwangju-province"), ((Map<?, ?>) ((List<?>) found.get("items")).getFirst()).get("id"));
        }
        for (String region : List.of("전남", "전라남도", "전남광주통합특별시")) {
            Map<String, Object> found = service.search("", region, "01");
            assertEquals(1L, found.get("total"));
            assertEquals(id("jeonnam-current"), ((Map<?, ?>) ((List<?>) found.get("items")).getFirst()).get("id"));
        }
        for (String region : List.of("서울 종로", " \t서울   종로  ", "종로구", "청운동", "수원시", "수원 영통"))
            assertEquals(1L, service.search("", region, "01").get("total"), region);
        for (String region : List.of("서울.*", "종로(구)"))
            assertEquals(0L, service.search("", region, "01").get("total"), region);
        for (String prefix : List.of(" ", "\t", "\u00a0", "\u3000"))
            insert(basic("whitespace-" + prefix, "공백 주소 병원", prefix + "서울특별시 종로구 대학로 5", "01"));
        for (String region : List.of("서울", "서울시", "서울특별시"))
            assertEquals(4L, service.search("공백 주소 병원", region, "01").get("total"), region);
        verifyNoInteractions(hira);
    }

    @Test
    void firstDetailMaterializesOnlyThatHospitalAndRepeatedReadDoesNotRewriteIt() {
        Document originalBasic = basic("opened", "선택 병원", "서울", "01");
        insert(originalBasic);
        insert(basic("other", "미선택 병원", "부산", "01"));
        assertEquals("선택 병원", service.detail(id("opened")).get("name"));
        Document before = cached("opened");
        assertEquals(1, mongo.getCollection("hospitalDetails").countDocuments());
        assertEquals(2, mongo.getCollection("hospitals").countDocuments());
        assertEquals(originalBasic, mongo.findById(id("opened"), Document.class, "hospitals"));
        assertEquals(1, mongo.getCollection("hospitalEvidence").countDocuments());
        service.detail(id("opened"));
        assertEquals(before, cached("opened"));
        assertEquals(originalBasic, mongo.findById(id("opened"), Document.class, "hospitals"));
        verify(hira, never()).search(anyString(), anyString(), anyString());
        verify(hira, never()).detail(anyString(), anyString());
    }

    @Test
    void cachedDetailsUseLatestBasicFactsWithoutLosingDetailedFactsOrCallingApi() {
        insert(basic("cached", "새 병원명", "새 주소", "01"));
        Date detailTime = new Date();
        mongo.insert(
            basic("cached", "이전 병원명", "이전 주소", "13")
                .append("latitude", 37.0)
                .append("longitude", 127.0)
                .append("location", new Document("latitude", 37.0).append("longitude", 127.0))
                .append("detailFetchedAt", detailTime)
                .append("detailComplete", true)
                .append("evidence", List.of(fact(id("cached"), "SPECIAL", "투석", detailTime))),
            "hospitalDetails"
        );
        Map<String, Object> view = service.detail(id("cached"));
        assertEquals("새 병원명", view.get("name"));
        assertEquals("새 주소", view.get("address"));
        assertNull(view.get("location"));
        assertFalse(view.containsKey("latitude"));
        assertEquals("01", ((Map<?, ?>) ((List<?>) view.get("departments")).getFirst()).get("code"));
        assertTrue(view.get("evidence").toString().contains("투석"));
        assertEquals(detailTime.toInstant().toString(), view.get("fetchedAt"));
        verifyNoInteractions(hira);
    }

    @Test
    void threeDetailApisStillRefreshAndReuseTheirOneHourCache() {
        insert(basic("detail", "상세 병원", "서울", "01"));
        when(hira.detailsConfigured()).thenReturn(true);
        when(hira.detail("getDgsbjtInfo2.8", "detail")).thenReturn(
            List.of(Map.of("dgsbjtCd", "13", "dgsbjtCdNm", "이비인후과"))
        );
        when(hira.detail("getSpclDiagInfo2.8", "detail")).thenReturn(List.of(Map.of("srchCdNm", "투석")));
        when(hira.detail("getSpclHospAsgFldList2.8", "detail")).thenReturn(List.of(Map.of("spclHospAsgFldNm", "관절")));
        Map<String, Object> first = service.detail(id("detail"));
        assertEquals("LIVE", first.get("source"));
        assertTrue(first.get("evidence").toString().contains("투석"));
        assertTrue(first.get("evidence").toString().contains("관절"));
        assertEquals("CACHE", service.detail(id("detail")).get("source"));
        for (String endpoint : List.of("getDgsbjtInfo2.8", "getSpclDiagInfo2.8", "getSpclHospAsgFldList2.8")) {
            verify(hira, times(1)).detail(endpoint, "detail");
        }
        assertEquals(
            List.of("01"),
            mongo.findById(id("detail"), Document.class, HospitalCatalog.COLLECTION).get("departmentCodes")
        );
        verify(hira, never()).search(anyString(), anyString(), anyString());
    }

    @Test
    void slowPartialDetailCannotOverwriteConcurrentCatalogUpdateOrDropExistingFacts() throws Exception {
        insert(basic("race", "이전 병원명", "이전 주소", "01"));
        mongo.insert(
            basic("race", "이전 병원명", "이전 주소", "01")
                .append("detailFetchedAt", new Date(0))
                .append("evidence", List.of(fact(id("race"), "SPECIAL", "이전 특수진료", new Date(0)))),
            "hospitalDetails"
        );
        when(hira.detailsConfigured()).thenReturn(true);
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch finish = new CountDownLatch(1);
        when(hira.detail("getDgsbjtInfo2.8", "race")).thenAnswer(invocation -> {
            started.countDown();
            assertTrue(finish.await(10, TimeUnit.SECONDS));
            return List.of(Map.of("dgsbjtCd", "01", "dgsbjtCdNm", "내과"));
        });
        when(hira.detail("getSpclDiagInfo2.8", "race")).thenThrow(new HiraClient.UpstreamUnavailable());
        when(hira.detail("getSpclHospAsgFldList2.8", "race")).thenReturn(List.of());
        try (var executor = Executors.newSingleThreadExecutor()) {
            var future = executor.submit(() -> service.detail(id("race")));
            try {
                assertTrue(started.await(10, TimeUnit.SECONDS));
                mongo.updateFirst(
                    Query.query(Criteria.where("_id").is(id("race"))),
                    new Update().set("name", "새 병원명").set("address", "새 주소"),
                    HospitalCatalog.COLLECTION
                );
            } finally {
                finish.countDown();
            }
            Map<String, Object> result = future.get(15, TimeUnit.SECONDS);
            assertEquals("새 병원명", result.get("name"));
            assertEquals("새 주소", result.get("address"));
            assertEquals("CACHE", result.get("source"));
            assertTrue(result.containsKey("notice"));
            assertTrue(result.get("evidence").toString().contains("이전 특수진료"));
            assertFalse(cached("race").getBoolean("detailComplete"));
            service.detail(id("race"));
            verify(hira, times(2)).detail("getDgsbjtInfo2.8", "race");
        }
    }

    @Test
    void detailResponseArrivingDuringMigrationCannotUpdateCacheOrEvidence() throws Exception {
        String hospitalId = id("cutover");
        insert(basic("cutover", "전환 대상 병원", "서울", "01"));
        Document oldFact = fact(hospitalId, "SPECIAL", "기존 진료", new Date(0));
        Document oldCache = basic("cutover", "전환 대상 병원", "서울", "01")
            .append("detailFetchedAt", new Date(0))
            .append("evidence", List.of(oldFact));
        mongo.insert(oldCache, "hospitalDetails");
        mongo.insert(oldFact, "hospitalEvidence");
        when(hira.detailsConfigured()).thenReturn(true);
        CountDownLatch requested = new CountDownLatch(1);
        CountDownLatch respond = new CountDownLatch(1);
        when(hira.detail("getDgsbjtInfo2.8", "cutover")).thenAnswer(invocation -> {
            requested.countDown();
            assertTrue(respond.await(10, TimeUnit.SECONDS));
            return List.of(Map.of("dgsbjtCd", "13", "dgsbjtCdNm", "이비인후과"));
        });

        try (var executor = Executors.newSingleThreadExecutor()) {
            var failure = executor.submit(() -> assertThrows(ApiException.class, () -> service.detail(hospitalId)));
            try {
                assertTrue(requested.await(10, TimeUnit.SECONDS));
                mongo.insert(
                    new Document("_id", HospitalStorage.STATE_ID).append("phase", "MIGRATING"),
                    HospitalStorage.STATE_COLLECTION
                );
            } finally {
                respond.countDown();
            }
            assertEquals(503, failure.get(15, TimeUnit.SECONDS).getStatus());
        }
        assertEquals(oldCache, cached("cutover"));
        assertEquals(List.of(oldFact), mongo.findAll(Document.class, "hospitalEvidence"));
    }

    @Test
    void failedDetailKeepsCatalogBasicInformationAvailable() {
        insert(basic("failure", "기본 병원", "서울", "01"));
        when(hira.detailsConfigured()).thenReturn(true);
        when(hira.detail(anyString(), eq("failure"))).thenThrow(new HiraClient.UpstreamUnavailable());
        Map<String, Object> result = service.detail(id("failure"));
        assertEquals("기본 병원", result.get("name"));
        assertEquals("CACHE", result.get("source"));
        assertTrue(result.containsKey("notice"));
        verify(hira, never()).search(anyString(), anyString(), anyString());
    }

    @Test
    void retiredHospitalCannotBeOpenedAndItsExistingCacheRemains() {
        insert(basic("retired", "종료 병원", "서울", "01").append("active", false));
        mongo.insert(basic("retired", "종료 병원", "서울", "01"), "hospitalDetails");
        assertEquals(410, assertThrows(ApiException.class, () -> service.detail(id("retired"))).getStatus());
        assertTrue(((List<?>) service.search("", "", "").get("items")).isEmpty());
        assertNotNull(cached("retired"));
        verifyNoInteractions(hira);
    }

    @Test
    void samplesAreNotExposedAsRegisteredHospitals() {
        mongo.insert(basic("sample", "체험 병원", "서울", "01").append("source", "SAMPLE"), "hospitalDetails");
        assertTrue(((List<?>) service.search("체험", "", "").get("items")).isEmpty());
        assertTrue(((List<?>) service.search("체험", "", "", true).get("items")).isEmpty());
        assertTrue(((List<?>) service.search("체험 병원", "서울", "01", true).get("items")).isEmpty());
        assertEquals(404, assertThrows(ApiException.class, () -> service.detail(id("sample"))).getStatus());
        insert(basic("real", "실제 병원", "서울", "01"));
        assertTrue(((List<?>) service.search("체험", "", "").get("items")).isEmpty());
        assertTrue(((List<?>) service.search("체험 병원", "", "", true).get("items")).isEmpty());
        verifyNoInteractions(hira);
    }

    @Test
    void unsupportedDepartmentIsRejectedWithoutApiCall() {
        assertEquals(400, assertThrows(ApiException.class, () -> service.search("", "", "99")).getStatus());
        verifyNoInteractions(hira);
    }

    private Document basic(String external, String name, String address, String department) {
        return new Document("_id", id(external))
            .append("provider", "HIRA")
            .append("externalId", external)
            .append("name", name)
            .append("address", address)
            .append("tel", "")
            .append("location", null)
            .append("departmentCodes", List.of(department))
            .append(
                "departments",
                List.of(new Document("code", department).append("name", Departments.name(department)))
            )
            .append("active", true)
            .append("basicFetchedAt", new Date(0))
            .append("fetchedAt", new Date(0))
            .append("apiFields", new Document("ykiho", external).append("yadmNm", name));
    }

    @Test
    void unregisteredAndSuspendedHospitalsAreNeverVisible() {
        mongo.insert(basic("unregistered", "미등록 병원", "서울", "01"), HospitalCatalog.COLLECTION);
        insert(basic("registered", "등록 병원", "서울", "01"));
        insert(basic("suspended", "중지 병원", "서울", "01"));
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is(id("suspended"))),
            new Update().set("status", "INACTIVE"),
            "hospitals"
        );
        List<?> items = (List<?>) service.search("", "서울", "").get("items");
        assertEquals(1, items.size());
        assertEquals(id("registered"), ((Map<?, ?>) items.getFirst()).get("id"));
        assertEquals(404, assertThrows(ApiException.class, () -> service.detail(id("unregistered"))).getStatus());
        assertEquals(404, assertThrows(ApiException.class, () -> service.detail(id("suspended"))).getStatus());
        assertEquals(3, mongo.getCollection(HospitalCatalog.COLLECTION).countDocuments());
        assertEquals(0, mongo.getCollection("hospitalDetails").countDocuments());
        verifyNoInteractions(hira);
    }

    @Test
    void managedDepartmentChangesUpdateTheSameHospitalAndPreserveRawBasicData() {
        insert(basic("managed", "등록 병원", "서울", "01"));
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is(id("managed"))),
            new Update()
                .set("departmentCodes", List.of("05"))
                .set("departments", List.of(new Document("code", "05").append("name", "정형외과"))),
            "hospitals"
        );
        assertTrue(((List<?>) service.search("", "", "01").get("items")).isEmpty());
        List<?> items = (List<?>) service.search("", "", "05").get("items");
        assertEquals(1, items.size());
        assertEquals("05", ((Map<?, ?>) items.getFirst()).get("departmentCode"));
        Document updated = mongo.findById(id("managed"), Document.class, "hospitals");
        assertEquals(List.of("05"), updated.get("departmentCodes"));
        assertEquals("등록 병원", updated.get("apiFields", Document.class).getString("yadmNm"));
    }

    @Test
    void managedDentalSpecialtyIsSearchableWhenBasicCatalogHasNoDepartment() {
        insert(
            basic("dental", "등록 치과병원", "서울", "01")
                .append("departmentCodes", List.of())
                .append("departments", List.of())
        );
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is(id("dental"))),
            new Update()
                .set("departmentCodes", List.of("55", "61"))
                .set(
                    "departments",
                    List.of(
                        new Document("code", "55").append("name", "치과보존과"),
                        new Document("code", "61").append("name", "통합치의학과")
                    )
                ),
            "hospitals"
        );
        List<?> items = (List<?>) service.search("", "서울", "55").get("items");
        assertEquals(1, items.size());
        Map<?, ?> hospital = (Map<?, ?>) items.getFirst();
        assertEquals(id("dental"), hospital.get("id"));
        assertEquals("55", hospital.get("departmentCode"));
        assertEquals(2, ((List<?>) hospital.get("departments")).size());
        assertTrue(((List<?>) service.search("", "서울", "49").get("items")).isEmpty());
        assertEquals(
            List.of("55", "61"),
            mongo.findById(id("dental"), Document.class, "hospitals").get("departmentCodes")
        );
        verifyNoInteractions(hira);
    }

    private void insert(Document row) {
        mongo.insert(
            row
                .append("storageVersion", 2)
                .append("status", "ACTIVE")
                .append("userId", "owner-" + row.getString("_id")),
            "hospitals"
        );
    }

    private Document cached(String external) {
        return mongo.findById(id(external), Document.class, "hospitalDetails");
    }

    private static String id(String external) {
        return UUID.nameUUIDFromBytes(("HIRA:" + external).getBytes(StandardCharsets.UTF_8)).toString();
    }

    private static Document fact(String id, String kind, String value, Date time) {
        return new Document("_id", id + kind)
            .append("hospitalId", id)
            .append("kind", kind)
            .append("label", kind)
            .append("value", value)
            .append("fetchedAt", time);
    }
}
