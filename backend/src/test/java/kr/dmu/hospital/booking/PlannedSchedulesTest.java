package kr.dmu.hospital.booking;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import kr.dmu.hospital.common.ApiException;
import org.bson.Document;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class PlannedSchedulesTest {

    private static final LocalDate MONDAY = LocalDate.of(2026, 11, 30);

    static Document plan(LocalDate from) {
        return new Document("version", 1)
            .append("zoneId", "Asia/Seoul")
            .append("dateFrom", from.toString())
            .append("dateTo", from.plusDays(27).toString())
            .append("weekdays", List.of(1, 2, 3, 4, 5))
            .append("intervalMinutes", 30)
            .append("capacity", 1)
            .append(
                "windows",
                List.of(
                    new Document("startMinute", 540).append("endMinute", 720),
                    new Document("startMinute", 780).append("endMinute", 1080)
                )
            );
    }

    private Document doctor() {
        return new Document("_id", "planned-doctor").append("schedulePlan", plan(MONDAY));
    }

    @Test
    void fourWeeksHaveExactly320SlotsWithoutWeekendsOrLunch() {
        Document doctor = doctor();
        int count = 0;
        for (int day = 0; day < 28; day++) {
            LocalDate date = MONDAY.plusDays(day);
            List<Document> slots = PlannedSchedules.slots(doctor, date);
            assertEquals(date.getDayOfWeek().getValue() <= 5 ? 16 : 0, slots.size());
            for (Document slot : slots) {
                var local = slot.getDate("startAt").toInstant().atZone(ZoneId.of("Asia/Seoul"));
                assertTrue(local.getHour() >= 9 && local.getHour() < 18 && local.getHour() != 12);
                assertTrue(local.getMinute() == 0 || local.getMinute() == 30);
                assertEquals(1, slot.getInteger("capacity"));
                assertFalse(slot.getBoolean("isVirtual"));
            }
            count += slots.size();
        }
        assertEquals(320, count);
        assertTrue(PlannedSchedules.slots(doctor, MONDAY.minusDays(1)).isEmpty());
        assertTrue(PlannedSchedules.slots(doctor, MONDAY.plusDays(28)).isEmpty());
        assertFalse(doctor.containsKey("bookingVersion"));
    }

    @Test
    void projectionAliasRoundTripsToTheExistingManualSlotUuidAlgorithm() {
        Document doctor = doctor();
        Document slot = PlannedSchedules.slots(doctor, MONDAY).getFirst();
        String alias = slot.getString("_id");
        assertTrue(alias.length() < 200);
        var target = PlannedSchedules.target(alias);
        assertEquals("planned-doctor", target.doctorId());
        assertEquals(slot.getDate("startAt").toInstant(), target.startAt());
        String legacyId = UUID.nameUUIDFromBytes(
            ("slot\nplanned-doctor\n" + target.startAt()).getBytes(StandardCharsets.UTF_8)
        ).toString();
        assertEquals(legacyId, PlannedSchedules.canonicalId(alias));
        assertEquals(legacyId, PlannedSchedules.requireSlot(doctor, target).getString("_id"));
        assertNull(PlannedSchedules.target(legacyId));
        assertEquals(legacyId, PlannedSchedules.canonicalId(legacyId));
    }

    @Test
    void untrustedAliasesMustHaveCanonicalEncodingAndBoundedValues() {
        String valid = PlannedSchedules.slots(doctor(), MONDAY).getFirst().getString("_id");
        for (String invalid : List.of(
            "ps1.",
            valid + ".extra",
            valid.replace(".1", ".01"),
            "ps1.a.1.1",
            "ps1.YQ.1.2147483648",
            "ps1.YQ.-1.1",
            "ps1.YQ.1.0",
            "ps1." + "a".repeat(201) + ".1.1",
            "ps1.YQ==.1.1",
            "ps1." +
                Base64.getUrlEncoder().withoutPadding().encodeToString("../bad".getBytes(StandardCharsets.UTF_8)) +
                ".1.1"
        )) {
            assertEquals(
                409,
                assertThrows(ApiException.class, () -> PlannedSchedules.target(invalid), invalid).getStatus()
            );
        }
    }

    @Test
    void stalePlansAndUnofferedTimesCannotBeMaterialized() {
        Document doctor = doctor();
        var target = PlannedSchedules.target(PlannedSchedules.slots(doctor, MONDAY).getFirst().getString("_id"));
        for (var invalid : List.of(
            new PlannedSchedules.Target("another-doctor", target.startAt(), 1),
            new PlannedSchedules.Target(target.doctorId(), target.startAt(), 2),
            new PlannedSchedules.Target(target.doctorId(), target.startAt().plusSeconds(1), 1),
            new PlannedSchedules.Target(target.doctorId(), target.startAt().plusSeconds(15 * 60), 1),
            new PlannedSchedules.Target(target.doctorId(), target.startAt().plusSeconds(3 * 3600), 1),
            new PlannedSchedules.Target(target.doctorId(), target.startAt().plusSeconds(5 * 86400), 1),
            new PlannedSchedules.Target(target.doctorId(), target.startAt().plusSeconds(28 * 86400), 1)
        )) {
            assertThrows(ApiException.class, () -> PlannedSchedules.requireSlot(doctor, invalid));
        }
    }

    @Test
    void invalidPlansFailClosedAndDoctorsWithoutPlansRemainUnchanged() {
        assertTrue(PlannedSchedules.slots(new Document("_id", "legacy-doctor"), MONDAY).isEmpty());
        List<Document> invalidPlans = List.of(
            plan(MONDAY).append("dateTo", MONDAY.plusDays(31).toString()),
            plan(MONDAY).append("dateFrom", "invalid"),
            plan(MONDAY).append("zoneId", "UTC"),
            plan(MONDAY).append("intervalMinutes", 0),
            plan(MONDAY).append("capacity", 1.5),
            plan(MONDAY).append("weekdays", List.of(1, 1)),
            plan(MONDAY).append("windows", List.of(new Document("startMinute", 540).append("endMinute", 541))),
            plan(MONDAY).append(
                "windows",
                List.of(
                    new Document("startMinute", 540).append("endMinute", 720),
                    new Document("startMinute", 690).append("endMinute", 780)
                )
            )
        );
        for (Document plan : invalidPlans) {
            Document doctor = new Document("_id", "planned-doctor").append("schedulePlan", plan);
            assertTrue(PlannedSchedules.slots(doctor, MONDAY).isEmpty(), plan.toJson());
            assertThrows(ApiException.class, () ->
                PlannedSchedules.requireSlot(
                    doctor,
                    new PlannedSchedules.Target("planned-doctor", Instant.parse("2026-11-30T00:00:00Z"), 1)
                )
            );
        }
    }
}
