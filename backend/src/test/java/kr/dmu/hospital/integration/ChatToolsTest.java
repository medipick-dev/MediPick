package kr.dmu.hospital.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.IntStream;
import kr.dmu.hospital.auth.UserPrincipal;
import kr.dmu.hospital.booking.BookingService;
import kr.dmu.hospital.common.ApiException;
import org.bson.Document;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** Tool boundary tests only: every database-backed service is mocked, and no AI is called. */
class ChatToolsTest {

    private final ObjectMapper mapper = new ObjectMapper();
    private final Clock clock = Clock.fixed(Instant.parse("2026-11-30T00:00:00Z"), ZoneOffset.UTC);
    private final UserPrincipal member = member("USER", "LOCAL", true);
    private ChatVisitHistoryService history;
    private HospitalRecommendationService recommendations;
    private BookingService booking;
    private ChatTools tools;

    @BeforeEach
    void setUp() {
        history = mock(ChatVisitHistoryService.class);
        recommendations = mock(HospitalRecommendationService.class);
        booking = mock(BookingService.class);
        tools = new ChatTools(history, recommendations, booking, clock);
        when(recommendations.previousHospital(anyString(), anyString(), isNull(), isNull())).thenReturn(null);
    }

    @Test
    void definitionsExposeOnlyStrictReadOnlyToolsWithoutUserOrDatabaseArguments() {
        assertEquals(
            Set.of(
                "get_recent_visits",
                "get_previous_hospital",
                "search_hospitals",
                "get_hospital",
                "get_hospital_doctors",
                "get_doctor_slots"
            ),
            tools
                .definitions()
                .stream()
                .map(item -> item.get("name"))
                .collect(java.util.stream.Collectors.toSet())
        );
        for (Map<String, Object> definition : tools.definitions()) {
            assertEquals("function", definition.get("type"));
            assertEquals(true, definition.get("strict"));
            Map<?, ?> schema = (Map<?, ?>) definition.get("parameters"),
                properties = (Map<?, ?>) schema.get("properties");
            assertEquals(false, schema.get("additionalProperties"));
            assertEquals(properties.keySet(), Set.copyOf((List<?>) schema.get("required")));
            for (String key : List.of("userId", "memberId", "collection", "query", "admin", "latitude", "longitude"))
                assertFalse(properties.containsKey(key));
        }
    }

    @Test
    void completePersonalIdentityIsRequiredBeforeAnyServiceCall() {
        ObjectNode args = mapper.createObjectNode().put("departmentCode", "");
        assertStatus(401, () -> tools.execute("get_recent_visits", args, null));
        for (UserPrincipal denied : List.of(
            member("HOSPITAL", "LOCAL", true),
            member("USER", "GOOGLE", false),
            UserPrincipal.forSignup(new Document("_id", "pending")),
            member(null, "LOCAL", true)
        ))
            assertStatus(403, () -> tools.execute("get_recent_visits", args, denied));
        tools.execute("get_recent_visits", args, member("ADMIN", "LOCAL", true));
        verify(history).recent("own-member");
        verifyNoInteractions(recommendations, booking);
    }

    @Test
    void arbitraryToolNamesInjectedMemberIdsAndOversizedArgumentsAreRejected() {
        assertStatus(400, () -> tools.execute("create_reservation", mapper.createObjectNode(), member));
        assertStatus(400, () ->
            tools.execute(
                "get_recent_visits",
                mapper.createObjectNode().put("departmentCode", "").put("userId", "other"),
                member
            )
        );
        assertStatus(400, () ->
            tools.execute(
                "get_recent_visits",
                mapper.createObjectNode().put("departmentCode", "x".repeat(5000)),
                member
            )
        );
        assertStatus(400, () -> tools.execute("get_recent_visits", mapper.createArrayNode(), member));
        assertStatus(400, () -> tools.execute("get_hospital", hospitalArgs().put("hospitalId", "$where:{}"), member));
        verifyNoInteractions(history, recommendations, booking);
    }

    @Test
    void recentVisitsAreOwnedBoundedAndProjectedWithoutPrivateFields() throws Exception {
        List<Document> rows = IntStream.range(0, 25)
            .mapToObj(i ->
                visit("r" + i, "h" + i, "01")
                    .append("userId", "private-owner")
                    .append("note", "private-note")
                    .append("phone", "private-phone")
            )
            .toList();
        when(history.recent("own-member")).thenReturn(rows);
        when(recommendations.previousHospital(anyString(), eq("01"), isNull(), isNull())).thenAnswer(call ->
            new Document(hospital()).append("id", call.getArgument(0))
        );
        ChatTools.Result result = tools.execute(
            "get_recent_visits",
            mapper.createObjectNode().put("departmentCode", ""),
            member
        );
        assertEquals(20, list(result.facts(), "visits").size());
        assertEquals(20, list(result.ui(), "previousVisits").size());
        assertEquals("r19", ((Map<?, ?>) list(result.ui(), "previousVisits").getLast()).get("reservationId"));
        Map<?, ?> first = (Map<?, ?>) list(result.facts(), "visits").getFirst();
        assertEquals("r0", first.get("reservationId"));
        assertEquals("2026-11-01T01:00:00Z", first.get("startAt"));
        assertFalse(mapper.writeValueAsString(result).contains("private-"));
        verify(history).recent("own-member");
        verify(recommendations, times(20)).previousHospital(anyString(), eq("01"), isNull(), isNull());
        verifyNoInteractions(booking);
    }

    @Test
    void recentVisitsShareRealAvailabilityChecksPerHospitalAndDepartment() {
        when(history.recent("own-member")).thenReturn(
            List.of(visit("r1", "h1", "01"), visit("r2", "h1", "01"), visit("r3", "h2", "01"))
        );
        when(recommendations.previousHospital("h1", "01", null, null)).thenReturn(hospital());
        ChatTools.Result result = tools.execute(
            "get_recent_visits",
            mapper.createObjectNode().put("departmentCode", "01"),
            member
        );
        assertEquals(
            List.of(true, true, false),
            list(result.ui(), "previousVisits")
                .stream()
                .map(item -> ((Map<?, ?>) item).get("hospitalAvailable"))
                .toList()
        );
        assertEquals(list(result.facts(), "visits"), list(result.ui(), "previousVisits"));
        verify(recommendations).previousHospital("h1", "01", null, null);
        verify(recommendations).previousHospital("h2", "01", null, null);
        verifyNoMoreInteractions(recommendations);
    }

    @Test
    void visitToolsDisplayTheFacilityNameWithoutChangingStoredHistoryOrLinkedIds() {
        Document stored = visit("r1", "h1", "01").append("hospitalName", "의료법인 자산의료재단 제천서울병원");
        Document original = new Document(stored);
        when(history.recent("own-member")).thenReturn(List.of(stored));
        when(history.selected("own-member", "r1", "01")).thenReturn(stored);
        when(recommendations.previousHospital("h1", "01", null, null)).thenReturn(hospital());
        ChatTools.Result recent = tools.execute(
            "get_recent_visits",
            mapper.createObjectNode().put("departmentCode", "01"),
            member
        );
        ChatTools.Result previous = tools.execute(
            "get_previous_hospital",
            mapper.createObjectNode().put("reservationId", "r1").put("departmentCode", "01"),
            member
        );
        for (Map<?, ?> visit : List.of(
            (Map<?, ?>) list(recent.facts(), "visits").getFirst(),
            (Map<?, ?>) list(recent.ui(), "previousVisits").getFirst(),
            (Map<?, ?>) previous.facts().get("visit"),
            (Map<?, ?>) list(previous.ui(), "previousVisits").getFirst()
        )) {
            assertEquals("제천서울병원", visit.get("hospitalName"));
            assertEquals("h1", visit.get("hospitalId"));
            assertEquals("r1", visit.get("reservationId"));
            assertEquals("01", visit.get("departmentCode"));
            assertEquals("2026-11-01T01:00:00Z", visit.get("startAt"));
        }
        assertEquals(original, stored);
        verify(history).recent("own-member");
        verify(history).selected("own-member", "r1", "01");
        verifyNoInteractions(booking);
    }

    @Test
    void previousHospitalMustComeFromTheMembersRecentCompletedVisitInThatDepartment() {
        ObjectNode args = mapper
            .createObjectNode()
            .put("reservationId", "other-reservation")
            .put("departmentCode", "01");
        assertStatus(404, () -> tools.execute("get_previous_hospital", args, member));
        verify(history).selected("own-member", "other-reservation", "01");
        verifyNoInteractions(recommendations, booking);
        when(history.selected("own-member", "r1", "01")).thenReturn(visit("r1", "h1", "01"));
        ChatTools.Result inactive = tools.execute("get_previous_hospital", args.put("reservationId", "r1"), member);
        assertEquals(false, inactive.facts().get("available"));
        assertTrue(list(inactive.ui(), "hospitals").isEmpty());
        assertEquals(false, ((Map<?, ?>) list(inactive.ui(), "previousVisits").getFirst()).get("hospitalAvailable"));
        when(recommendations.previousHospital("h1", "01", null, null)).thenReturn(hospital());
        assertEquals(1, list(tools.execute("get_previous_hospital", args, member).ui(), "hospitals").size());
    }

    @Test
    void searchExcludesEveryOwnRecentHospitalInTheRequestedDepartmentAndReturnsAtMostThree() {
        when(history.recent("own-member")).thenReturn(
            List.of(
                visit("r1", "h1", "01"),
                visit("r2", "h2", "01"),
                visit("r3", "h3", "01"),
                visit("r4", "h4", "01"),
                visit("r5", "unrelated", "05"),
                visit("r6", "h1", "01")
            )
        );
        when(
            recommendations.recommendRegistered(
                eq("01"),
                eq("서울"),
                eq("CLINIC"),
                eq(false),
                isNull(),
                isNull(),
                anySet()
            )
        ).thenReturn(Map.of("items", List.of(hospital(), hospital(), hospital(), hospital()), "notice", "등록 정보"));
        ChatTools.Result result = tools.execute(
            "search_hospitals",
            searchArgs().put("excludePreviousHospitals", true),
            member
        );
        assertEquals(3, list(result.facts(), "hospitals").size());
        assertEquals(4, result.facts().get("excludedHospitalCount"));
        verify(recommendations).recommendRegistered(
            "01",
            "서울",
            "CLINIC",
            false,
            null,
            null,
            Set.of("h1", "h2", "h3", "h4")
        );
        verify(history).recent("own-member");
        verifyNoInteractions(booking);
    }

    @Test
    void explicitRegionAndNationwideIgnoreCoordinatesWhileEmptyRegionRequiresServerCoordinates() {
        when(
            recommendations.recommendRegistered(
                anyString(),
                anyString(),
                anyString(),
                anyBoolean(),
                nullable(Double.class),
                nullable(Double.class),
                anySet()
            )
        ).thenReturn(Map.of("items", List.of()));
        tools.execute("search_hospitals", searchArgs(), member, 37.58, 127.0);
        tools.execute("search_hospitals", searchArgs().put("region", "전국"), member, 37.58, 127.0);
        tools.execute("search_hospitals", searchArgs().put("region", ""), member, 37.58, 127.0);
        verify(recommendations).recommendRegistered("01", "서울", "CLINIC", false, null, null, Set.of());
        verify(recommendations).recommendRegistered("01", "전국", "CLINIC", false, null, null, Set.of());
        verify(recommendations).recommendRegistered("01", "", "CLINIC", false, 37.58, 127.0, Set.of());
        verifyNoInteractions(history, booking);
    }

    @Test
    void bareCityNamesOutsideTheSmallAliasDictionaryCanBeSearchedWithoutAnotherQuestion() {
        when(
            recommendations.recommendRegistered(
                anyString(),
                anyString(),
                anyString(),
                anyBoolean(),
                nullable(Double.class),
                nullable(Double.class),
                anySet()
            )
        ).thenReturn(Map.of("items", List.of()));
        for (String city : List.of("전주", "청주", "김포", "창원", "진주")) {
            tools.execute("search_hospitals", searchArgs().put("region", city), member);
            verify(recommendations).recommendRegistered("01", city, "CLINIC", false, null, null, Set.of());
        }
    }

    @Test
    void provinceAndBareCitySearchesRetainEveryExplicitAreaWithoutUsingGps() {
        when(
            recommendations.recommendRegistered(
                anyString(),
                anyString(),
                anyString(),
                anyBoolean(),
                nullable(Double.class),
                nullable(Double.class),
                anySet()
            )
        ).thenReturn(Map.of("items", List.of()));
        Map<String, String> cases = Map.of(
            "경기 화성", "경기도 화성시",
            "충북 청주", "충청북도 청주시",
            "전북 전주", "전북특별자치도 전주시",
            "충북 청주 흥덕구", "충청북도 청주시 흥덕구",
            "경기 화성 동탄동", "경기도 화성시 동탄동"
        );
        cases.forEach((input, expected) -> {
            var result = tools.execute("search_hospitals", searchArgs().put("region", input), member, 37.58, 127.0);
            assertEquals(expected, result.facts().get("region"));
            verify(recommendations).recommendRegistered("01", expected, "CLINIC", false, null, null, Set.of());
        });
        verifyNoMoreInteractions(recommendations);
        verifyNoInteractions(history, booking);
    }

    @Test
    void invalidProvinceCityFragmentsCannotBecomeProvinceOnlyOrGpsSearches() {
        for (String region : List.of(
            "경기 허리 통증",
            "충북 두통",
            "전북 기침",
            "충북 청주에서 찾아주세요",
            "경기 화성 말고",
            "전북 전주 제외",
            "경기 청주"
        ))
            assertStatus(400, () -> tools.execute("search_hospitals", searchArgs().put("region", region), member, 37.58, 127.0));
        verifyNoInteractions(history, recommendations, booking);
    }

    @Test
    void invalidSearchConditionsCannotReachTheDatabaseServices() {
        for (ObjectNode args : List.of(
            searchArgs().put("region", ""),
            searchArgs().put("region", "서울에서 찾아주세요"),
            searchArgs().put("departmentCode", "99"),
            searchArgs().put("facilityPreference", "ALL"),
            searchArgs().put("excludePreviousHospitals", "true")
        ))
            assertStatus(400, () -> tools.execute("search_hospitals", args, member));
        assertStatus(400, () -> tools.execute("search_hospitals", searchArgs(), member, Double.NaN, 127.0));
        assertStatus(400, () -> tools.execute("search_hospitals", searchArgs(), member, 37.58, null));
        verifyNoInteractions(history, recommendations, booking);
    }

    @Test
    void arbitraryPublicHospitalLookupRechecksActiveDepartmentWithoutClaimingAPastVisit() throws Exception {
        assertStatus(404, () -> tools.execute("get_hospital", hospitalArgs(), member));
        when(recommendations.previousHospital("h1", "01", null, null)).thenReturn(
            Map.of("id", "h2", "departmentCode", "01")
        );
        assertStatus(404, () -> tools.execute("get_hospital", hospitalArgs(), member));
        when(recommendations.previousHospital("h1", "01", null, null)).thenReturn(
            Map.of("id", "h1", "departmentCode", "05")
        );
        assertStatus(404, () -> tools.execute("get_hospital", hospitalArgs(), member));
        when(recommendations.previousHospital("h1", "01", null, null)).thenReturn(
            new Document(hospital())
                .append("userId", "private-owner")
                .append("recommendationReason", "이전에 방문한 병원")
        );
        ChatTools.Result result = tools.execute("get_hospital", hospitalArgs(), member);
        String serialized = mapper.writeValueAsString(result);
        assertFalse(serialized.contains("private-owner"));
        assertFalse(serialized.contains("이전에 방문"));
        assertEquals(1, list(result.facts(), "hospitals").size());
        verifyNoInteractions(history, booking);
    }

    @Test
    void doctorResultsAreActiveRelatedBoundedAndDoNotExposePrivateFields() throws Exception {
        when(recommendations.previousHospital("h1", "01", null, null)).thenReturn(hospital());
        List<Document> rows = new ArrayList<>();
        rows.add(doctor("foreign").append("hospitalId", "h2"));
        rows.add(doctor("wrong-dept").append("departmentCode", "05"));
        rows.add(doctor("inactive").append("active", false));
        rows.add(doctor("virtual").append("isVirtual", true));
        rows.add(doctor("deleted").append("deleted", true));
        rows.addAll(
            IntStream.range(0, 35)
                .mapToObj(i -> doctor("d" + i).append("phone", "private-phone"))
                .toList()
        );
        when(booking.doctors("h1", "01")).thenReturn(rows);
        ChatTools.Result result = tools.execute("get_hospital_doctors", hospitalArgs(), member);
        assertEquals(30, list(result.facts(), "doctors").size());
        assertEquals(true, result.facts().get("truncated"));
        assertTrue(
            list(result.facts(), "doctors")
                .stream()
                .allMatch(item -> ((Map<?, ?>) item).get("id").toString().matches("d[0-9]+"))
        );
        assertEquals(1, list(result.facts(), "hospitals").size());
        assertEquals(1, list(result.ui(), "hospitals").size());
        assertFalse(mapper.writeValueAsString(result).contains("private-phone"));
        verify(booking).doctors("h1", "01");
        verifyNoMoreInteractions(booking);
        verifyNoInteractions(history);
    }

    @Test
    void slotsCannotBeLookedUpForAnotherHospitalOrDepartmentDoctor() {
        when(recommendations.previousHospital("h1", "01", null, null)).thenReturn(hospital());
        when(booking.doctors("h1", "01")).thenReturn(
            List.of(doctor("d1"), doctor("foreign").append("hospitalId", "h2"))
        );
        assertStatus(404, () -> tools.execute("get_doctor_slots", slotArgs().put("doctorId", "foreign"), member));
        verify(booking).doctors("h1", "01");
        verifyNoMoreInteractions(booking);
    }

    @Test
    void slotResultsContainOnlyFutureAvailableTimesForTheRequestedDoctorAndDateWithoutBooking() throws Exception {
        when(recommendations.previousHospital("h1", "01", null, null)).thenReturn(hospital());
        when(booking.doctors("h1", "01")).thenReturn(List.of(doctor("d1")));
        List<Document> rows = new ArrayList<>();
        rows.add(slot("closed", "2026-12-01T02:00:00Z").append("closed", true));
        rows.add(slot("full", "2026-12-01T02:00:00Z").append("remaining", 0));
        rows.add(slot("past", "2026-11-29T02:00:00Z"));
        rows.add(slot("wrong-date", "2026-12-02T02:00:00Z"));
        rows.add(slot("foreign", "2026-12-01T02:00:00Z").append("doctorId", "d2"));
        rows.addAll(
            IntStream.range(0, 105)
                .mapToObj(i -> slot("s" + i, "2026-12-01T01:00:00Z").append("userId", "private-patient"))
                .toList()
        );
        when(booking.slots("d1", "2026-12-01", false)).thenReturn(rows);
        ChatTools.Result result = tools.execute("get_doctor_slots", slotArgs(), member);
        assertEquals(100, list(result.facts(), "slots").size());
        assertEquals(true, result.facts().get("truncated"));
        assertTrue(
            list(result.facts(), "slots")
                .stream()
                .allMatch(item -> ((Map<?, ?>) item).get("id").toString().startsWith("s"))
        );
        assertEquals(false, result.facts().get("bookingPerformed"));
        assertEquals(true, result.facts().get("requiresUserConfirmation"));
        assertEquals(true, result.facts().get("readOnly"));
        assertFalse(mapper.writeValueAsString(result).contains("private-patient"));
        Map<?, ?> checkedDoctor = (Map<?, ?>) list(result.ui(), "doctors").getFirst();
        assertEquals("d1", checkedDoctor.get("id"));
        assertEquals("h1", checkedDoctor.get("hospitalId"));
        assertEquals("01", checkedDoctor.get("departmentCode"));
        assertEquals(list(result.facts(), "doctors"), list(result.ui(), "doctors"));
        verify(booking).doctors("h1", "01");
        verify(booking).slots("d1", "2026-12-01", false);
        verifyNoMoreInteractions(booking);
    }

    @Test
    void requestedDateIsStrictAndBoundedToTodayThrough365DaysInSeoul() {
        for (String date : List.of("2026-11-29", "2027-12-01", "2026-02-30", "2026-12-1", "tomorrow"))
            assertStatus(400, () -> tools.execute("get_doctor_slots", slotArgs().put("date", date), member));
        verifyNoInteractions(history, recommendations, booking);
        when(recommendations.previousHospital("h1", "01", null, null)).thenReturn(hospital());
        when(booking.doctors("h1", "01")).thenReturn(List.of(doctor("d1")));
        tools.execute("get_doctor_slots", slotArgs().put("date", "2026-11-30"), member);
        tools.execute("get_doctor_slots", slotArgs().put("date", "2027-11-30"), member);
        verify(booking).slots("d1", "2026-11-30", false);
        verify(booking).slots("d1", "2027-11-30", false);
    }

    private ObjectNode searchArgs() {
        return mapper
            .createObjectNode()
            .put("departmentCode", "01")
            .put("region", "서울")
            .put("facilityPreference", "CLINIC")
            .put("excludePreviousHospitals", false);
    }

    private ObjectNode hospitalArgs() {
        return mapper.createObjectNode().put("hospitalId", "h1").put("departmentCode", "01");
    }

    private ObjectNode slotArgs() {
        return hospitalArgs().put("doctorId", "d1").put("date", "2026-12-01");
    }

    private static UserPrincipal member(String role, String provider, boolean complete) {
        return new UserPrincipal(
            new Document("_id", "own-member")
                .append("role", role)
                .append("authProvider", provider)
                .append("profileComplete", complete)
        );
    }

    private static Document visit(String id, String hospital, String department) {
        return new Document("_id", id)
            .append("hospitalId", hospital)
            .append("hospitalName", "확인된병원")
            .append("departmentCode", department)
            .append("departmentName", Departments.name(department))
            .append("startAt", Date.from(Instant.parse("2026-11-01T01:00:00Z")));
    }

    private static Map<String, Object> hospital() {
        return Map.of(
            "id",
            "h1",
            "name",
            "확인된병원",
            "departmentCode",
            "01",
            "averageRating",
            4.5,
            "reviewCount",
            20
        );
    }

    private static Document doctor(String id) {
        return new Document("id", id)
            .append("hospitalId", "h1")
            .append("departmentCode", "01")
            .append("name", "의료진")
            .append("active", true)
            .append("isVirtual", false);
    }

    private static Document slot(String id, String time) {
        return new Document("id", id)
            .append("doctorId", "d1")
            .append("startAt", time)
            .append("remaining", 1)
            .append("closed", false);
    }

    private static List<?> list(Map<String, Object> map, String key) {
        return (List<?>) map.get(key);
    }

    private static void assertStatus(int status, Runnable call) {
        assertEquals(status, assertThrows(ApiException.class, call::run).getStatus());
    }
}
