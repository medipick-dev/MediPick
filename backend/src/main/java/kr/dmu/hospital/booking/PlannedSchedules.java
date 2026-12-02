package kr.dmu.hospital.booking;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import kr.dmu.hospital.common.ApiException;
import org.bson.Document;

/** Fixed, bounded plans project availability without creating database rows on reads. */
final class PlannedSchedules {

    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private static final String PREFIX = "ps1.";

    private PlannedSchedules() {
    }

    record Target(String doctorId, Instant startAt, int version) {}

    private record Window(int start, int end) {}

    private record Plan(
        int version,
        LocalDate from,
        LocalDate to,
        Set<Integer> weekdays,
        List<Window> windows,
        int interval,
        int capacity
    ) {}

    static List<Document> slots(Document doctor, LocalDate date) {
        Plan plan = read(doctor);
        if (plan == null || !includes(plan, date))
            return List.of();
        List<Document> result = new ArrayList<>();
        for (Window window : plan.windows()) {
            for (int minute = window.start(); minute < window.end(); minute += plan.interval()) {
                Instant startAt = date
                    .atTime(LocalTime.of(minute / 60, minute % 60))
                    .atZone(SEOUL)
                    .toInstant();
                Target target = new Target(doctor.getString("_id"), startAt, plan.version());
                result.add(slot(target, plan.capacity()).append("_id", alias(target)));
            }
        }
        return result;
    }

    static Target target(String id) {
        if (id == null || !id.startsWith(PREFIX))
            return null;
        try {
            if (id.length() > 200)
                throw unavailable();
            String[] parts = id.split("\\.", -1);
            if (
                parts.length != 4 ||
                !parts[1].matches("[A-Za-z0-9_-]{1,134}") ||
                !parts[2].matches("[1-9][0-9]{0,12}") ||
                !parts[3].matches("[1-9][0-9]{0,9}")
            )
                throw unavailable();
            String doctorId = new String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8);
            if (!validDoctorId(doctorId))
                throw unavailable();
            Target target = new Target(
                doctorId,
                Instant.ofEpochMilli(Long.parseLong(parts[2])),
                Integer.parseInt(parts[3])
            );
            if (target.version() < 1 || !alias(target).equals(id))
                throw unavailable();
            return target;
        } catch (IllegalArgumentException invalid) {
            throw unavailable();
        }
    }

    static String canonicalId(String id) {
        Target target = target(id);
        return target == null ? id : canonicalId(target);
    }

    static String canonicalId(Target target) {
        String value = "slot\n" + target.doctorId() + "\n" + target.startAt();
        return UUID.nameUUIDFromBytes(value.getBytes(StandardCharsets.UTF_8)).toString();
    }

    static Document requireSlot(Document doctor, Target target) {
        Plan plan = read(doctor);
        if (
            plan == null || !target.doctorId().equals(doctor.getString("_id")) || plan.version() != target.version()
        )
            throw unavailable();
        var local = target.startAt().atZone(SEOUL);
        if (!includes(plan, local.toLocalDate()) || local.getSecond() != 0 || local.getNano() != 0)
            throw unavailable();
        int minute = local.getHour() * 60 + local.getMinute();
        boolean offered = plan
            .windows()
            .stream()
            .anyMatch(
                window ->
                    minute >= window.start() &&
                    minute < window.end() &&
                    (minute - window.start()) % plan.interval() == 0
            );
        if (!offered)
            throw unavailable();
        return slot(target, plan.capacity());
    }

    private static Document slot(Target target, int capacity) {
        return new Document("_id", canonicalId(target))
            .append("doctorId", target.doctorId())
            .append("startAt", Date.from(target.startAt()))
            .append("capacity", capacity)
            .append("reservedCount", 0)
            .append("closed", false)
            .append("isVirtual", false);
    }

    private static String alias(Target target) {
        return PREFIX +
            Base64.getUrlEncoder().withoutPadding().encodeToString(target.doctorId().getBytes(StandardCharsets.UTF_8)) +
            "." +
            target.startAt().toEpochMilli() +
            "." +
            target.version();
    }

    private static boolean includes(Plan plan, LocalDate date) {
        return !date.isBefore(plan.from()) &&
            !date.isAfter(plan.to()) &&
            plan.weekdays().contains(date.getDayOfWeek().getValue());
    }

    private static boolean validDoctorId(String id) {
        return id != null && id.matches("[A-Za-z0-9_-]{1,100}");
    }

    private static Plan read(Document doctor) {
        if (
            !(doctor.get("_id") instanceof String id) ||
            !validDoctorId(id) ||
            !(doctor.get("schedulePlan") instanceof Document raw)
        )
            return null;
        try {
            if (!"Asia/Seoul".equals(raw.getString("zoneId")))
                return null;
            int version = integer(raw.get("version"), 1, Integer.MAX_VALUE);
            int interval = integer(raw.get("intervalMinutes"), 15, 120);
            int capacity = integer(raw.get("capacity"), 1, 100);
            LocalDate from = date(raw.get("dateFrom")),
                to = date(raw.get("dateTo"));
            long duration = ChronoUnit.DAYS.between(from, to);
            if (duration < 0 || duration > 30)
                return null;
            if (!(raw.get("weekdays") instanceof List<?> days) || days.isEmpty() || days.size() > 7)
                return null;
            Set<Integer> weekdays = new HashSet<>();
            for (Object day : days)
                if (!weekdays.add(integer(day, 1, 7)))
                    return null;
            if (!(raw.get("windows") instanceof List<?> values) || values.isEmpty() || values.size() > 8)
                return null;
            List<Window> windows = new ArrayList<>();
            for (Object value : values) {
                if (!(value instanceof Document window))
                    return null;
                int start = integer(window.get("startMinute"), 0, 1439),
                    end = integer(window.get("endMinute"), 1, 1440);
                if (start >= end || (end - start) % interval != 0)
                    return null;
                windows.add(new Window(start, end));
            }
            windows.sort(Comparator.comparingInt(Window::start));
            for (int i = 1; i < windows.size(); i++)
                if (windows.get(i - 1).end() > windows.get(i).start())
                    return null;
            return new Plan(version, from, to, weekdays, windows, interval, capacity);
        } catch (IllegalArgumentException | ClassCastException | DateTimeException invalid) {
            return null;
        }
    }

    private static int integer(Object value, int min, int max) {
        if (
            !(value instanceof Number number) ||
            number.doubleValue() != number.intValue() ||
            number.intValue() < min ||
            number.intValue() > max
        )
            throw new IllegalArgumentException("Invalid schedule value");
        return number.intValue();
    }

    private static LocalDate date(Object value) {
        if (
            !(value instanceof String text) || !text.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")
        )
            throw new IllegalArgumentException("Invalid schedule date");
        return LocalDate.parse(text);
    }

    static ApiException unavailable() {
        return new ApiException(409, "선택한 진료 일정이 변경됐거나 예약할 수 없어요. 일정을 다시 확인해 주세요.");
    }
}
