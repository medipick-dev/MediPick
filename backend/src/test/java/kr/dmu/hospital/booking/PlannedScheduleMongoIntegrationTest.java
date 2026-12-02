package kr.dmu.hospital.booking;

import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import kr.dmu.hospital.auth.UserPrincipal;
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
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.support.TransactionTemplate;
import static org.junit.jupiter.api.Assertions.*;

/** All writes are isolated in a new disposable database on the configured test replica set. */
@EnabledIfEnvironmentVariable(named = "MONGODB_TEST_URI", matches = ".+")
class PlannedScheduleMongoIntegrationTest {

    private MongoClient client;
    private MongoTemplate mongo;
    private BookingService booking;
    private TransactionTemplate transaction;
    private String database;
    private LocalDate date;

    @BeforeEach
    void setUp() {
        client = MongoClients.create(System.getenv("MONGODB_TEST_URI"));
        database = "hospital_plan_test_" + UUID.randomUUID().toString().replace("-", "");
        var factory = new SimpleMongoClientDatabaseFactory(client, database);
        mongo = new MongoTemplate(factory);
        var manager = new MongoTransactionManager(factory);
        transaction = new TransactionTemplate(manager);
        booking = new BookingService(mongo, manager);
        new BookingIndexes(mongo).run(new DefaultApplicationArguments(new String[0]));
        date = LocalDate.now(ZoneId.of("Asia/Seoul")).plusDays(1);
        while (date.getDayOfWeek() != DayOfWeek.MONDAY)
            date = date.plusDays(1);
        for (String id : List.of("patient-a", "patient-b"))
            mongo.insert(new Document("_id", id).append("role", "USER"), "users");
        for (String id : List.of("hospital-a", "hospital-b")) {
            mongo.insert(
                new Document("_id", id)
                    .append("provider", "HIRA")
                    .append("externalId", id)
                    .append("name", "Schedule test hospital")
                    .append("address", "Test address")
                    .append("tel", "0000000000")
                    .append("storageVersion", 2)
                    .append("active", true)
                    .append("departmentCodes", List.of("01"))
                    .append("userId", "owner-" + id)
                    .append("status", "ACTIVE")
                    .append("departments", List.of(new Document("code", "01").append("name", "내과"))),
                "hospitals"
            );
            mongo.insert(
                new Document("_id", "owner-" + id)
                    .append("role", "HOSPITAL")
                    .append("hospitalId", id)
                    .append("authProvider", "LOCAL")
                    .append("name", "Test owner"),
                "users"
            );
        }
        mongo.insert(
            doctor("planned-a", "hospital-a")
                .append("schedulePlan", PlannedSchedulesTest.plan(date))
                .append("seedBatchId", "test-batch"),
            "doctors"
        );
        mongo.insert(
            doctor("planned-b", "hospital-b").append("schedulePlan", PlannedSchedulesTest.plan(date)),
            "doctors"
        );
        mongo.insert(doctor("manual-a", "hospital-a"), "doctors");
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
        if (database != null && database.startsWith("hospital_plan_test_"))
            mongo.getDb().drop();
        if (client != null)
            client.close();
    }

    @Test
    void seededDoctorsKeepExplicitAlternatingOrderOnPublicAndManagedLists() {
        mongo.remove(Query.query(Criteria.where("hospitalId").is("hospital-a")), "doctors");
        List<String> names = List.of("하서연", "가민준", "차예린", "나지훈");
        for (int i = 0; i < names.size(); i++) {
            mongo.insert(
                doctor("ordered-" + i, "hospital-a")
                    .append("name", names.get(i))
                    .append("displayOrder", i + 1),
                "doctors"
            );
        }
        assertEquals(
            names,
            booking
                .doctors("hospital-a", "01")
                .stream()
                .map(d -> d.getString("name"))
                .toList()
        );
        authenticate("owner-hospital-a");
        assertEquals(
            names,
            booking
                .managedDoctors()
                .stream()
                .map(d -> d.getString("name"))
                .toList()
        );
        mongo.updateMulti(
            Query.query(Criteria.where("hospitalId").is("hospital-a")),
            new Update().unset("displayOrder"),
            "doctors"
        );
        assertEquals(
            List.of("가민준", "나지훈", "차예린", "하서연"),
            booking
                .doctors("hospital-a", "01")
                .stream()
                .map(d -> d.getString("name"))
                .toList()
        );
    }

    @Test
    void readsProjectAvailabilityWithoutWritesAndExplicitRowsAlwaysWin() {
        List<Document> projected = booking.slots("planned-a", date.toString(), false);
        assertEquals(16, projected.size());
        assertEquals(0, rows("timeSlots"));
        assertFalse(mongo.findById("planned-a", Document.class, "doctors").containsKey("bookingVersion"));
        assertTrue(booking.slots("manual-a", date.toString(), false).isEmpty());

        String first = projected.getFirst().getString("id");
        booking.editSlot(first, 2, true);
        String second = projected.get(1).getString("id");
        booking.editSlot(second, 3, false);
        String virtual = PlannedSchedules.canonicalId(projected.get(2).getString("id"));
        Document legacyVirtual = PlannedSchedules.requireSlot(
            mongo.findById("planned-a", Document.class, "doctors"),
            PlannedSchedules.target(projected.get(2).getString("id"))
        ).append("isVirtual", true);
        mongo.insert(legacyVirtual, "timeSlots");
        List<Document> merged = booking.slots("planned-a", date.toString(), false);
        assertEquals(15, merged.size());
        assertTrue(merged.getFirst().getBoolean("closed"));
        assertEquals(2, merged.getFirst().getInteger("capacity"));
        assertEquals(3, merged.get(1).getInteger("capacity"));
        assertEquals(PlannedSchedules.canonicalId(first), merged.getFirst().getString("id"));
        assertFalse(merged.stream().anyMatch(slot -> virtual.equals(slot.getString("id"))));
        assertEquals(16, booking.slots("planned-a", date.toString(), true).size());
        assertEquals(3, rows("timeSlots"));
        assertThrows(ApiException.class, () -> booking.create("patient-a", "closed-override", first));
        assertEquals(3, rows("timeSlots"));
    }

    @Test
    void bookingMaterializesOnlyOneCanonicalSlotAndCancellationKeepsItsOverride() {
        String alias = alias("planned-a", 0);
        Document created = booking.create("patient-a", "create", alias);
        String canonical = PlannedSchedules.canonicalId(alias);
        assertEquals(canonical, created.getString("slotId"));
        assertEquals(1, rows("timeSlots"));
        assertEquals(1, reserved(canonical));
        assertEquals("test-batch", mongo.findById(canonical, Document.class, "timeSlots").getString("seedBatchId"));
        assertEquals(1, rows("requests"));
        assertEquals(1, rows("reservationEvents"));
        assertEquals(created, booking.create("patient-a", "create", alias));
        assertEquals(1, reserved(canonical));
        booking.createSlots("planned-a", date.toString(), "09:00", "09:30", 30, 4);
        assertEquals(1, mongo.findById(canonical, Document.class, "timeSlots").getInteger("capacity"));
        booking.cancel("patient-a", created.getString("id"), "cancel");
        assertEquals(0, reserved(canonical));
        assertEquals(1, rows("timeSlots"));
        assertEquals(16, booking.slots("planned-a", date.toString(), false).size());
    }

    @Test
    void simultaneousFirstBookingsCannotExceedThePlannedCapacityOfOne() throws Exception {
        String alias = alias("planned-a", 0);
        var executor = Executors.newFixedThreadPool(2);
        CountDownLatch start = new CountDownLatch(1);
        List<Future<Boolean>> outcomes = new ArrayList<>();
        try {
            for (String user : List.of("patient-a", "patient-b"))
                outcomes.add(
                    executor.submit(() -> {
                        start.await();
                        try {
                            booking.create(user, "parallel", alias);
                            return true;
                        } catch (ApiException full) {
                            assertEquals(409, full.getStatus());
                            return false;
                        }
                    })
                );
            start.countDown();
            int accepted = 0;
            for (Future<Boolean> outcome : outcomes)
                if (outcome.get(30, TimeUnit.SECONDS))
                    accepted++;
            assertEquals(1, accepted);
            assertEquals(1, rows("timeSlots"));
            assertEquals(1, rows("reservations"));
            assertEquals(1, rows("requests"));
            assertEquals(1, rows("reservationEvents"));
            assertEquals(1, reserved(PlannedSchedules.canonicalId(alias)));
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void patientAndHospitalChangesNormalizeAliasesAndPreserveCounters() {
        String first = alias("planned-a", 0),
            next = alias("planned-a", 1);
        Document reservation = booking.create("patient-a", "create", first);
        String id = reservation.getString("id");
        assertEquals(reservation, booking.change("patient-a", id, "patient-no-op", first));
        authenticate("owner-hospital-a");
        assertEquals(reservation, booking.changeManagedReservation(id, "hospital-no-op", first));
        assertEquals(1, rows("reservationEvents"));
        Document changed = booking.changeManagedReservation(id, "hospital-change", next);
        assertEquals(PlannedSchedules.canonicalId(next), changed.getString("slotId"));
        assertEquals(0, reserved(PlannedSchedules.canonicalId(first)));
        assertEquals(1, reserved(PlannedSchedules.canonicalId(next)));
        assertEquals(changed, booking.change("patient-a", id, "canonical-no-op", changed.getString("slotId")));
        Document returned = booking.change("patient-a", id, "patient-change", first);
        assertEquals(PlannedSchedules.canonicalId(first), returned.getString("slotId"));
        assertEquals(1, reserved(PlannedSchedules.canonicalId(first)));
        assertEquals(0, reserved(PlannedSchedules.canonicalId(next)));
        booking.cancelManagedReservation(id, "hospital-cancel");
        assertEquals(0, reserved(PlannedSchedules.canonicalId(first)));
        assertEquals(0, reserved(PlannedSchedules.canonicalId(next)));
        assertEquals(4, rows("reservationEvents"));
    }

    @Test
    void managedEditsEnforceOwnershipAndDoNotOverrideBookings() {
        String own = alias("planned-a", 0),
            foreign = alias("planned-b", 0);
        authenticate("owner-hospital-a");
        assertThrows(ApiException.class, () -> booking.editManagedSlot(foreign, 3, false));
        assertEquals(0, rows("timeSlots"));
        Document changed = booking.editManagedSlot(own, 2, false);
        assertEquals(PlannedSchedules.canonicalId(own), changed.getString("id"));
        assertEquals(2, changed.getInteger("capacity"));
        Document reservation = booking.create("patient-a", "create", own);
        assertThrows(ApiException.class, () ->
            booking.changeManagedReservation(reservation.getString("id"), "foreign-change", foreign)
        );
        assertEquals(1, rows("timeSlots"));
        assertThrows(ApiException.class, () -> booking.editManagedSlot(own, 0, false));
        assertThrows(ApiException.class, () -> booking.editManagedSlot(own, 2, true));
        assertEquals(1, reserved(changed.getString("id")));
        assertEquals(2, mongo.findById(changed.getString("id"), Document.class, "timeSlots").getInteger("capacity"));
    }

    @Test
    void staleForgedAndPastAliasesRollBackEveryWrite() {
        String alias = alias("planned-a", 0);
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is("planned-a")),
            new Update().set("schedulePlan.version", 2),
            "doctors"
        );
        assertThrows(ApiException.class, () -> booking.create("patient-a", "stale", alias));
        assertThrows(ApiException.class, () -> booking.create("patient-a", "malformed", "ps1.invalid"));
        Document unknown = doctor("unknown-doctor", "hospital-a").append(
            "schedulePlan",
            PlannedSchedulesTest.plan(date)
        );
        String unknownAlias = PlannedSchedules.slots(unknown, date).getFirst().getString("_id");
        assertThrows(ApiException.class, () -> booking.create("patient-a", "unknown", unknownAlias));
        LocalDate pastDate = date.minusDays(28);
        Document past = doctor("planned-a", "hospital-a").append("schedulePlan", PlannedSchedulesTest.plan(pastDate));
        String pastAlias = PlannedSchedules.slots(past, pastDate).getFirst().getString("_id");
        assertThrows(ApiException.class, () -> booking.create("patient-a", "past", pastAlias));
        assertEquals(0, rows("timeSlots"));
        assertEquals(0, rows("reservations"));
        assertEquals(0, rows("requests"));
        assertFalse(mongo.findById("planned-a", Document.class, "doctors").containsKey("bookingVersion"));
    }

    @Test
    void inactiveDoctorsCanBeManagedButCannotBeBookedAndHospitalClosureStopsPlans() {
        String alias = alias("planned-a", 0);
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is("planned-a")),
            new Update().set("active", false),
            "doctors"
        );
        authenticate("owner-hospital-a");
        booking.editManagedSlot(alias, 2, false);
        assertThrows(ApiException.class, () -> booking.create("patient-a", "inactive", alias));
        assertThrows(ApiException.class, () -> booking.slots("planned-a", date.toString(), false));
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is("planned-a")),
            new Update().set("active", true),
            "doctors"
        );
        Document reserved = booking.create("patient-a", "active", alias);
        transaction.executeWithoutResult(status -> {
            assertEquals(1, booking.closeHospitalBookings("hospital-a", "admin"));
            mongo.remove(Query.query(Criteria.where("_id").is("hospital-a")), "hospitals");
        });
        assertEquals(
            "CANCELED",
            mongo.findById(reserved.getString("id"), Document.class, "reservations").getString("status")
        );
        assertEquals(0, reserved(PlannedSchedules.canonicalId(alias)));
        assertThrows(ApiException.class, () -> booking.create("patient-b", "closed", alias));
        assertThrows(ApiException.class, () -> booking.slots("planned-a", date.toString(), false));
    }

    @Test
    void deletionRacingTheFirstBookingCannotLeaveAReservationForADeletedDoctor() throws Exception {
        String alias = alias("planned-a", 0);
        var executor = Executors.newFixedThreadPool(2);
        CountDownLatch start = new CountDownLatch(1);
        try {
            Future<Boolean> booked = executor.submit(() -> {
                start.await();
                try {
                    booking.create("patient-a", "race", alias);
                    return true;
                } catch (ApiException rejected) {
                    return false;
                }
            });
            Future<Boolean> deleted = executor.submit(() -> {
                start.await();
                authenticate("owner-hospital-a");
                try {
                    booking.deleteDoctor("planned-a");
                    return true;
                } catch (ApiException rejected) {
                    return false;
                } finally {
                    SecurityContextHolder.clearContext();
                }
            });
            start.countDown();
            boolean bookingSucceeded = booked.get(30, TimeUnit.SECONDS),
                deletionSucceeded = deleted.get(30, TimeUnit.SECONDS);
            assertNotEquals(bookingSucceeded, deletionSucceeded);
            Document doctor = mongo.findById("planned-a", Document.class, "doctors");
            assertEquals(deletionSucceeded, Boolean.TRUE.equals(doctor.getBoolean("deleted")));
            assertEquals(bookingSucceeded ? 1 : 0, rows("reservations"));
            assertEquals(bookingSucceeded ? 1 : 0, rows("timeSlots"));
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void legacyManualSchedulesKeepTheirExistingBehavior() {
        List<Document> slots = booking.createSlots("manual-a", date.toString(), "09:00", "10:00", 30, 4);
        assertEquals(2, slots.size());
        assertFalse(slots.getFirst().getString("id").startsWith("ps1."));
        String id = slots.getFirst().getString("id");
        Document reservation = booking.create("patient-a", "manual", id);
        assertEquals(id, reservation.getString("slotId"));
        assertEquals(1, reserved(id));
        booking.cancel("patient-a", reservation.getString("id"), "cancel-manual");
        assertEquals(0, reserved(id));
        assertEquals(2, rows("timeSlots"));
    }

    private Document doctor(String id, String hospitalId) {
        return new Document("_id", id)
            .append("hospitalId", hospitalId)
            .append("departmentCode", "01")
            .append("departmentName", "내과")
            .append("name", "Temporary doctor")
            .append("specialty", "내과")
            .append("sampleCode", id)
            .append("active", true)
            .append("isVirtual", false);
    }

    private String alias(String doctorId, int index) {
        return booking.slots(doctorId, date.toString(), false).get(index).getString("id");
    }

    private long rows(String collection) {
        return mongo.getCollection(collection).countDocuments();
    }

    private int reserved(String id) {
        return mongo.findById(id, Document.class, "timeSlots").getInteger("reservedCount");
    }

    private void authenticate(String id) {
        UserPrincipal principal = new UserPrincipal(mongo.findById(id, Document.class, "users"));
        SecurityContextHolder.getContext().setAuthentication(
            new UsernamePasswordAuthenticationToken(principal, null, List.of())
        );
    }
}
