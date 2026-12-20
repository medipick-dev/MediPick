package kr.dmu.hospital.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Date;
import java.util.List;
import org.bson.Document;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Query;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class HospitalRefreshServiceTest {

    private MongoTemplate mongo;

    @BeforeEach
    void setUp() {
        mongo = mock(MongoTemplate.class);
        when(mongo.find(any(Query.class), eq(Document.class), eq("hospitalRefreshHistory"))).thenReturn(List.of());
    }

    @Test
    void mondayUsesRollingKstDatesAndRemovesLastMondayBeforeTtlCleanup() {
        Document result = list("2026-12-06T15:00:00Z");
        List<Document> days = result.getList("days", Document.class);
        assertEquals("2026-12-01", result.getString("fromDate"));
        assertEquals("2026-12-07", result.getString("toDate"));
        assertEquals("Asia/Seoul", result.getString("timezone"));
        assertNull(result.getString("scheduledTime"));
        assertEquals(List.of("월", "일", "토", "금", "목", "수", "화"),
            days.stream().map(day -> day.getString("weekday")).toList());
        assertEquals(List.of("2026-12-07", "2026-12-06", "2026-12-05", "2026-12-04",
            "2026-12-03", "2026-12-02", "2026-12-01"),
            days.stream().map(day -> day.getString("date")).toList());
        assertEquals("NO_RECORD", days.getFirst().getString("status"));
        assertNull(days.getFirst().getString("scheduledTime"));
        assertEquals(List.of(), days.getFirst().getList("regions", String.class));
        assertEquals("NO_RECORD", days.get(1).getString("status"));
        assertEquals(List.of(), days.get(1).getList("regions", String.class));
        ArgumentCaptor<Query> captured = ArgumentCaptor.forClass(Query.class);
        verify(mongo).find(captured.capture(), eq(Document.class), eq("hospitalRefreshHistory"));
        Document criteria = captured.getValue().getQueryObject();
        assertEquals(new Document("$gte", "2026-12-01").append("$lte", "2026-12-07"), criteria.get("displayDate"));
        assertEquals(new Document("$gt", Date.from(Instant.parse("2026-12-06T15:00:00Z"))), criteria.get("expiresAt"));
        assertEquals(new Document("startedAt", -1).append("attempt", -1).append("runNumber", -1),
            captured.getValue().getSortObject());
        verifyNoMoreInteractions(mongo);
    }

    @Test
    void midnightDoesNotScheduleAnotherRefresh() {
        Document before = firstDay(list("2026-12-05T14:59:59Z"));
        Document midnight = firstDay(list("2026-12-05T15:00:00Z"));
        assertEquals("2026-12-05", before.getString("date"));
        assertEquals("2026-12-06", midnight.getString("date"));
        assertEquals("NO_RECORD", before.getString("status"));
        assertEquals("NO_RECORD", midnight.getString("status"));
        assertNull(midnight.getString("scheduledTime"));
        assertEquals("NO_RECORD", firstDay(list("2026-12-05T08:59:59Z")).getString("status"));
    }

    @Test
    void storedRecordsKeepTheirOriginalSchedule() {
        for (String recordedTime : List.of("00:00", "01:00", "18:00")) {
            stored(row("COMPLETED", 1).append("scheduledTime", recordedTime));
            Document result = list("2026-12-05T10:00:00Z");
            Document day = firstDay(result);
            assertNull(result.getString("scheduledTime"));
            assertEquals(recordedTime, day.getString("scheduledTime"));
            assertEquals(recordedTime, day.getList("records", Document.class).getFirst().getString("scheduledTime"));
        }
    }

    @Test
    void latestRealAttemptWinsWithoutDiscardingFailedOrDryRunRecords() {
        Document dry = row("DRY_RUN", 4).append("apply", false);
        Document complete = row("COMPLETED", 3).append("scheduledTime", "01:00");
        Document failed = row("FAILED", 2);
        stored(dry, complete, failed);
        Document day = firstDay(list("2026-12-05T10:00:00Z"));
        assertEquals("COMPLETED", day.getString("status"));
        assertEquals("01:00", day.getString("scheduledTime"));
        List<Document> records = day.getList("records", Document.class);
        assertEquals(List.of("DRY_RUN", "COMPLETED", "FAILED"),
            records.stream().map(record -> record.getString("status")).toList());
        stored(failed, complete);
        assertEquals("FAILED", firstDay(list("2026-12-05T10:00:00Z")).getString("status"));
    }

    @Test
    void successWithFailedOrUnfinishedHospitalsIsPartialAndDryRunNeverCompletes() {
        stored(row("COMPLETED", 1).append("failedCount", 1));
        assertEquals("PARTIAL", firstDay(list("2026-12-05T10:00:00Z")).getString("status"));
        stored(row("COMPLETED", 1).append("remainingCount", 2));
        assertEquals("PARTIAL", firstDay(list("2026-12-05T10:00:00Z")).getString("status"));
        stored(row("COMPLETED", 1).append("failedCount", 0).append("remainingCount", 0)
            .append("unresolvedCount", 2).append("pendingRetryCount", 1));
        Document pending = firstDay(list("2026-12-05T10:00:00Z"));
        assertEquals("PARTIAL", pending.getString("status"));
        Document record = pending.getList("records", Document.class).getFirst();
        assertEquals(0L, record.get("failedCount"));
        assertEquals(2L, record.get("unresolvedCount"));
        assertEquals(1L, record.get("pendingRetryCount"));
        stored(row("COMPLETED", 1).append("apply", false));
        assertEquals("DRY_RUN", firstDay(list("2026-12-05T10:00:00Z")).getString("status"));
    }

    @Test
    void unknownCountsStayNullAndTimesSerializeAsIsoWithoutRawDetails() throws Exception {
        stored(row("FAILED", 1)
            .append("scheduledTime", "01:00")
            .append("targetCount", 12)
            .append("updatedCount", 0)
            .append("failedCount", -1)
            .append("requestCount", 1.5)
            .append("retryCount", "12")
            .append("runUrl", "https://github.com/medipick-dev/MediPick/actions/runs/123")
            .append("reason", "refresh_plan_failed")
            .append("regions", List.of("110000", "unknown", "110000"))
            .append("rawError", "secret-database-connection")
            .append("secret", "never-exposed"));
        Document day = firstDay(list("2026-12-05T10:00:00Z"));
        assertEquals("01:00", day.getString("scheduledTime"));
        Document record = day.getList("records", Document.class).getFirst();
        assertEquals(12L, record.get("targetCount"));
        assertEquals(0L, record.get("updatedCount"));
        for (String field : List.of(
            "failedCount", "requestCount", "retryCount", "skippedCount", "remainingCount",
            "unresolvedCount", "pendingRetryCount"
        )) {
            assertTrue(record.containsKey(field));
            assertNull(record.get(field));
        }
        assertEquals(List.of("서울"), day.getList("regions", String.class));
        assertEquals(List.of("서울"), record.getList("regions", String.class));
        assertEquals(List.of("110000"), record.getList("regionCodes", String.class));
        assertEquals("2026-12-05T09:05:00Z", record.getString("startedAt"));
        assertNull(record.get("completedAt"));
        String json = new ObjectMapper().writeValueAsString(day);
        assertTrue(json.contains("\"failedCount\":null"));
        assertFalse(json.contains("secret"));
        assertFalse(json.contains("expiresAt"));
    }

    @Test
    void rawErrorMessagesAndUntrustedRunLinksAreNotReturned() {
        stored(row("FAILED", 1)
            .append("reason", "Connection failed: mongodb://secret@example.invalid")
            .append("runUrl", "https://github.com/another/repo/actions/runs/123"));
        Document record = firstDay(list("2026-12-05T10:00:00Z")).getList("records", Document.class).getFirst();
        assertNull(record.get("reason"));
        assertNull(record.get("runUrl"));
    }

    private void stored(Document... rows) {
        when(mongo.find(any(Query.class), eq(Document.class), eq("hospitalRefreshHistory"))).thenReturn(List.of(rows));
    }

    private Document row(String status, int attempt) {
        return new Document("_id", "github:123:" + attempt)
            .append("runId", "123").append("runNumber", 8).append("attempt", attempt)
            .append("event", "schedule").append("status", status).append("displayDate", "2026-12-05")
            .append("scheduledDate", "2026-12-05").append("scheduledTime", "18:00")
            .append("day", "saturday").append("apply", true)
            .append("startedAt", Date.from(Instant.parse("2026-12-05T09:05:00Z")));
    }

    private Document list(String now) {
        return new HospitalRefreshService(mongo, Clock.fixed(Instant.parse(now), ZoneOffset.UTC)).list();
    }

    private Document firstDay(Document result) {
        return result.getList("days", Document.class).getFirst();
    }
}
