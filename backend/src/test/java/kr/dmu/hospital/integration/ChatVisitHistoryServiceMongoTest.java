package kr.dmu.hospital.integration;

import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.bson.Document;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.data.mongodb.core.MongoTemplate;
import static org.junit.jupiter.api.Assertions.*;

@EnabledIfEnvironmentVariable(
    named = "MONGODB_TEST_URI",
    matches = "^mongodb://(?:127\\.0\\.0\\.1|localhost)(?::\\d+)?/.*$"
)
class ChatVisitHistoryServiceMongoTest {

    // March 31 in Seoul: six calendar months earlier is September 30, not 180 days ago.
    private static final Instant NOW = Instant.parse("2026-03-30T15:30:00Z");
    private static final Instant SIX_MONTHS_AGO = Instant.parse("2025-09-29T15:30:00Z");
    private static final String MEMBER = "history-test-member";
    private MongoClient client;
    private MongoTemplate mongo;
    private ChatVisitHistoryService service;

    @BeforeEach
    void setUp() {
        client = MongoClients.create(System.getenv("MONGODB_TEST_URI"));
        mongo = new MongoTemplate(client, "chat_history_test_" + UUID.randomUUID().toString().replace("-", ""));
        service = new ChatVisitHistoryService(mongo, Clock.fixed(NOW, ZoneOffset.UTC));
    }

    @AfterEach
    void clean() {
        try {
            if (mongo != null)
                mongo.getDb().drop();
        } finally {
            if (client != null)
                client.close();
        }
    }

    @Test
    void recentOnlyIncludesOwnCompletedVisitsWithinSixCalendarMonthsIncludingBoundaries() {
        save(visit("oldest-included", "hospital-oldest", "01", SIX_MONTHS_AGO));
        save(visit("now-included", "hospital-now", "01", NOW));
        save(
            visit("recent", "hospital-recent", "05", NOW.minusSeconds(3600)).append(
                "completedAt",
                Date.from(SIX_MONTHS_AGO.minusSeconds(86400))
            )
        );
        save(
            visit("too-old", "hospital-old", "01", SIX_MONTHS_AGO.minusMillis(1)).append("completedAt", Date.from(NOW))
        );
        save(visit("future-completed", "hospital-future", "01", NOW.plusMillis(1)));
        save(visit("other-member", "hospital-other", "01", NOW).append("userId", "another-member"));
        save(visit("reserved", "hospital-reserved", "01", NOW).append("status", "RESERVED"));
        save(visit("canceled", "hospital-canceled", "01", NOW).append("status", "CANCELED"));
        Document noTime = visit("no-time", "hospital-no-time", "01", NOW);
        noTime.remove("startAt");
        save(noTime);

        assertEquals(List.of("now-included", "recent", "oldest-included"), ids(service.recent(MEMBER)));
        assertEquals(List.of("other-member"), ids(service.recent("another-member")));
    }

    @Test
    void recentReturnsLatestTwentyWithStableDescendingIdTies() {
        for (int i = 24; i >= 0; i--) {
            save(visit("visit-" + String.format("%02d", i), "hospital-" + i, "01", NOW.minusSeconds((i + 1) * 3600L)));
        }
        save(visit("same-time-a", "hospital-a", "01", NOW));
        save(visit("same-time-z", "hospital-z", "01", NOW));
        List<String> expected = new ArrayList<>(List.of("same-time-z", "same-time-a"));
        for (int i = 0; i < 18; i++)
            expected.add("visit-" + String.format("%02d", i));

        assertEquals(expected, ids(service.recent(MEMBER)));
        assertEquals(27, mongo.getCollection("reservations").countDocuments());
    }

    @Test
    void matchingUsesLatestVisitToEachOfThreeHospitalsInSameDepartment() {
        save(visit("other-department", "hospital-a", "05", NOW));
        save(visit("missing-hospital", null, "01", NOW.minusSeconds(1)));
        save(visit("blank-hospital", " ", "01", NOW.minusSeconds(2)));
        save(visit("a-new", "hospital-a", "01", NOW.minusSeconds(3)));
        save(visit("a-old", "hospital-a", "01", NOW.minusSeconds(4)));
        save(visit("b", "hospital-b", "01", NOW.minusSeconds(5)));
        save(visit("c", "hospital-c", "01", NOW.minusSeconds(6)));
        save(visit("d", "hospital-d", "01", NOW.minusSeconds(7)));

        List<Document> recent = service.recent(MEMBER);
        assertEquals(List.of("a-new", "b", "c"), ids(ChatVisitHistoryService.matching(recent, "01")));
        assertEquals(List.of("other-department"), ids(ChatVisitHistoryService.matching(recent, "05")));
        assertTrue(ChatVisitHistoryService.matching(recent, "49").isEmpty());
        assertTrue(ChatVisitHistoryService.matching(recent, "invalid-department").isEmpty());
    }

    @Test
    void selectedRechecksOwnerDepartmentStatusAndVisitTime() {
        save(visit("oldest-included", "hospital-oldest", "01", SIX_MONTHS_AGO));
        save(visit("now-included", "hospital-now", "01", NOW));
        save(visit("other-owner", "hospital-other", "01", NOW).append("userId", "another-member"));
        save(visit("different-department", "hospital-department", "05", NOW));
        save(visit("reserved", "hospital-reserved", "01", NOW).append("status", "RESERVED"));
        save(visit("canceled", "hospital-canceled", "01", NOW).append("status", "CANCELED"));
        save(visit("too-old", "hospital-old", "01", SIX_MONTHS_AGO.minusMillis(1)));
        save(visit("future-completed", "hospital-future", "01", NOW.plusMillis(1)));

        assertEquals("oldest-included", service.selected(MEMBER, "oldest-included", "01").getString("_id"));
        assertEquals("now-included", service.selected(MEMBER, "now-included", "01").getString("_id"));
        for (String id : List.of(
            "other-owner",
            "different-department",
            "reserved",
            "canceled",
            "too-old",
            "future-completed",
            "missing"
        )) {
            assertNull(service.selected(MEMBER, id, "01"), id);
        }
        assertNull(service.selected("another-member", "now-included", "01"));
        assertNull(service.selected(MEMBER, "now-included", "05"));
    }

    @Test
    void readersReturnOnlyHistoryProjectionAndNeverModifyReservations() {
        save(
            visit("private-fields", "hospital-private", "01", NOW)
                .append("patientName", "synthetic-name")
                .append("patientPhone", "synthetic-phone")
                .append("email", "synthetic@example.invalid")
                .append("diagnosis", "synthetic-diagnosis")
                .append("symptoms", "synthetic-symptoms")
                .append("clinicalNotes", "synthetic-note")
                .append("doctorId", "synthetic-doctor")
                .append("completedBy", "synthetic-manager")
                .append("snapshot", new Document("tel", "synthetic-contact"))
        );
        Document before = mongo.getCollection("reservations").find(new Document("_id", "private-fields")).first();
        Set<String> fields = Set.of(
            "_id",
            "hospitalId",
            "hospitalName",
            "departmentCode",
            "departmentName",
            "startAt",
            "completedAt"
        );

        Document recent = service.recent(MEMBER).getFirst();
        Document selected = service.selected(MEMBER, "private-fields", "01");
        assertEquals(fields, recent.keySet());
        assertEquals(fields, selected.keySet());
        assertEquals(recent, selected);
        assertEquals(before, mongo.getCollection("reservations").find(new Document("_id", "private-fields")).first());
        assertEquals(List.of("reservations"), mongo.getDb().listCollectionNames().into(new ArrayList<>()));
        assertEquals(1, mongo.getCollection("reservations").countDocuments());
    }

    @Test
    void legacyCompletedVisitWithoutCompletedAtRemainsReadable() {
        Document legacy = visit("legacy-completed", "hospital-legacy", "01", NOW.minusSeconds(86400));
        legacy.remove("completedAt");
        save(legacy);

        assertEquals(List.of("legacy-completed"), ids(service.recent(MEMBER)));
        Document selected = service.selected(MEMBER, "legacy-completed", "01");
        assertNotNull(selected);
        assertFalse(selected.containsKey("completedAt"));
    }

    @Test
    void blankAndInvalidLookupKeysReturnNoHistory() {
        save(visit("valid", "hospital-valid", "01", NOW));
        assertTrue(service.recent(null).isEmpty());
        assertTrue(service.recent(" ").isEmpty());
        assertTrue(service.recent("unknown-member").isEmpty());
        assertNull(service.selected(null, "valid", "01"));
        assertNull(service.selected(" ", "valid", "01"));
        assertNull(service.selected(MEMBER, null, "01"));
        assertNull(service.selected(MEMBER, " ", "01"));
        assertNull(service.selected(MEMBER, "valid", null));
        assertNull(service.selected(MEMBER, "valid", ""));
        assertNull(service.selected(MEMBER, "valid", "invalid-department"));
    }

    private void save(Document visit) {
        mongo.insert(visit, "reservations");
    }

    private Document visit(String id, String hospitalId, String department, Instant startAt) {
        return new Document("_id", id)
            .append("userId", MEMBER)
            .append("status", "COMPLETED")
            .append("hospitalId", hospitalId)
            .append("hospitalName", "이력 테스트 병원")
            .append("departmentCode", department)
            .append("departmentName", Departments.name(department))
            .append("startAt", Date.from(startAt))
            .append("completedAt", Date.from(NOW));
    }

    private static List<String> ids(List<Document> visits) {
        return visits
            .stream()
            .map(visit -> visit.getString("_id"))
            .toList();
    }
}
