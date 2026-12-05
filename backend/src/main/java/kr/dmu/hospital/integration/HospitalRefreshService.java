package kr.dmu.hospital.integration;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.bson.Document;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Sort;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.stereotype.Service;

@Service
public class HospitalRefreshService {

    private static final String COLLECTION = "hospitalRefreshHistory";
    private static final ZoneId KST = ZoneId.of("Asia/Seoul");
    private static final String SCHEDULED_TIME = "00:00";
    private static final List<String> WEEKDAYS = List.of("월", "화", "수", "목", "금", "토", "일");
    private static final List<String> DAYS = List.of(
        "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"
    );
    // The same weekday groups as scripts/registered-hospital-schedule.mjs.
    private static final List<List<String>> REGIONS = List.of(
        List.of("110000"),
        List.of("310000"),
        List.of("210000", "360000", "380000"),
        List.of("230000", "220000", "370000"),
        List.of("350000", "340000", "250000"),
        List.of("330000", "320000", "260000", "390000", "410000", "240000"),
        List.of()
    );
    private static final Map<String, String> REGION_NAMES = Map.ofEntries(
        Map.entry("110000", "서울"), Map.entry("210000", "부산"), Map.entry("220000", "인천"),
        Map.entry("230000", "대구"), Map.entry("240000", "광주"), Map.entry("250000", "대전"),
        Map.entry("260000", "울산"), Map.entry("310000", "경기"), Map.entry("320000", "강원"),
        Map.entry("330000", "충북"), Map.entry("340000", "충남"), Map.entry("350000", "전북"),
        Map.entry("360000", "전남"), Map.entry("370000", "경북"), Map.entry("380000", "경남"),
        Map.entry("390000", "제주"), Map.entry("410000", "세종")
    );
    private static final Set<String> STATUSES = Set.of(
        "RUNNING", "COMPLETED", "PARTIAL", "FAILED", "CANCELED", "QUOTA_STOPPED", "DRY_RUN"
    );
    private static final List<String> COUNTS = List.of(
        "targetCount", "updatedCount", "failedCount", "skippedCount", "remainingCount",
        "unresolvedCount", "pendingRetryCount", "requestCount", "retryCount", "batchCount"
    );
    private final MongoTemplate mongo;
    private final Clock clock;

    @Autowired
    public HospitalRefreshService(MongoTemplate mongo) {
        this(mongo, Clock.systemUTC());
    }

    HospitalRefreshService(MongoTemplate mongo, Clock clock) {
        this.mongo = mongo;
        this.clock = clock;
    }

    public Document list() {
        Instant now = clock.instant();
        LocalDate today = now.atZone(KST).toLocalDate();
        LocalDate first = today.minusDays(6);
        Query query = Query.query(
            Criteria.where("displayDate").gte(first.toString()).lte(today.toString())
                .and("expiresAt").gt(Date.from(now))
        ).with(Sort.by(Sort.Direction.DESC, "startedAt", "attempt", "runNumber"));
        query.fields().include(
            "runId", "runNumber", "attempt", "event", "status", "displayDate", "scheduledDate",
            "scheduledTime", "day", "regions", "startedAt", "completedAt", "updatedAt",
            "targetCount", "updatedCount", "failedCount", "skippedCount", "remainingCount",
            "unresolvedCount", "pendingRetryCount", "requestCount", "retryCount", "batchCount",
            "apply", "reason", "stage", "source", "runUrl"
        );
        List<Document> stored = mongo.find(query, Document.class, COLLECTION);
        List<Document> days = new ArrayList<>();
        for (int offset = 0; offset < 7; offset++) {
            LocalDate date = today.minusDays(offset);
            int weekday = date.getDayOfWeek().getValue() - 1;
            List<Document> records = new ArrayList<>();
            for (Document row : stored) {
                if (date.toString().equals(row.get("displayDate")))
                    records.add(record(row));
            }
            String status = date.equals(today) && now.atZone(KST).toLocalTime().isBefore(LocalTime.parse(SCHEDULED_TIME))
                ? "WAITING" : "NO_RECORD";
            String scheduledTime = SCHEDULED_TIME;
            if (!records.isEmpty()) {
                status = "DRY_RUN";
                Document selected = records.getFirst();
                for (Document record : records) {
                    if (!"DRY_RUN".equals(record.get("status")) && !Boolean.FALSE.equals(record.get("apply"))) {
                        status = record.getString("status");
                        selected = record;
                        break;
                    }
                }
                String recordedTime = selected.getString("scheduledTime");
                if (recordedTime != null)
                    scheduledTime = recordedTime;
            }
            days.add(new Document("date", date.toString())
                .append("weekday", WEEKDAYS.get(weekday))
                .append("scheduledTime", scheduledTime)
                .append("regions", regionNames(REGIONS.get(weekday)))
                .append("status", status)
                .append("records", records));
        }
        return new Document("timezone", KST.getId())
            .append("scheduledTime", SCHEDULED_TIME)
            .append("fromDate", first.toString())
            .append("toDate", today.toString())
            .append("days", days);
    }

    private Document record(Document row) {
        String runId = matching(row.get("runId"), "[0-9]{1,24}");
        Long attempt = count(row.get("attempt"));
        List<String> regionCodes = new ArrayList<>();
        if (row.get("regions") instanceof List<?> values) {
            for (Object value : values) {
                if (value instanceof String code && REGION_NAMES.containsKey(code) && !regionCodes.contains(code))
                    regionCodes.add(code);
            }
        }
        String status = choice(row.get("status"), STATUSES);
        if (status == null)
            status = "NO_RECORD";
        Boolean apply = row.get("apply") instanceof Boolean value ? value : null;
        Long failed = count(row.get("failedCount"));
        Long remaining = count(row.get("remainingCount"));
        Long unresolved = count(row.get("unresolvedCount"));
        Long pendingRetry = count(row.get("pendingRetryCount"));
        if ("COMPLETED".equals(status)) {
            if (Boolean.FALSE.equals(apply))
                status = "DRY_RUN";
            else if (
                (failed != null && failed > 0) || (remaining != null && remaining > 0) ||
                (unresolved != null && unresolved > 0) || (pendingRetry != null && pendingRetry > 0)
            )
                status = "PARTIAL";
        }
        Document result = new Document("id", runId == null || attempt == null ? null : "github:" + runId + ":" + attempt)
            .append("runId", runId)
            .append("runNumber", count(row.get("runNumber")))
            .append("attempt", attempt)
            .append("event", choice(row.get("event"), Set.of("schedule", "workflow_dispatch")))
            .append("status", status)
            .append("displayDate", date(row.get("displayDate")))
            .append("scheduledDate", date(row.get("scheduledDate")))
            .append("scheduledTime", choice(row.get("scheduledTime"), Set.of("01:00", "18:00", SCHEDULED_TIME)))
            .append("day", choice(row.get("day"), Set.copyOf(DAYS)))
            .append("regions", regionNames(regionCodes))
            .append("regionCodes", regionCodes)
            .append("startedAt", timestamp(row.get("startedAt")))
            .append("completedAt", timestamp(row.get("completedAt")))
            .append("updatedAt", timestamp(row.get("updatedAt")))
            .append("apply", apply)
            .append("reason", matching(row.get("reason"), "[a-z][a-z0-9_]{0,79}"))
            .append("stage", choice(row.get("stage"), Set.of("PLAN", "INSTALL", "REFRESH", "FINISHED")))
            .append("source", choice(row.get("source"), Set.of("GITHUB_ACTIONS")))
            .append("runUrl", matching(row.get("runUrl"),
                "https://github\\.com/medipick-dev/MediPick/actions/runs/[0-9]{1,24}(/attempts/[0-9]{1,8})?"));
        for (String field : COUNTS)
            result.append(field, count(row.get(field)));
        return result;
    }

    private List<String> regionNames(List<String> codes) {
        List<String> names = new ArrayList<>();
        for (String code : codes)
            names.add(REGION_NAMES.get(code));
        return names;
    }

    private Long count(Object value) {
        if (value instanceof Number number) {
            double decimal = number.doubleValue();
            long integer = number.longValue();
            if (Double.isFinite(decimal) && decimal == integer && integer >= 0)
                return integer;
        }
        return null;
    }

    private String choice(Object value, Set<String> choices) {
        return value instanceof String text && choices.contains(text) ? text : null;
    }

    private String matching(Object value, String pattern) {
        return value instanceof String text && text.matches(pattern) ? text : null;
    }

    private String date(Object value) {
        if (!(value instanceof String text) || !text.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"))
            return null;
        try {
            return LocalDate.parse(text).toString();
        } catch (DateTimeParseException invalid) {
            return null;
        }
    }

    private String timestamp(Object value) {
        if (value instanceof Date date)
            return date.toInstant().toString();
        if (value instanceof Instant instant)
            return instant.toString();
        return null;
    }
}
