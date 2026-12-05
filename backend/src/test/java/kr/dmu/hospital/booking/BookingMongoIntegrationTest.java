package kr.dmu.hospital.booking;

import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import kr.dmu.hospital.common.ApiException;
import kr.dmu.hospital.auth.UserPrincipal;
import kr.dmu.hospital.integration.HospitalCatalog;
import kr.dmu.hospital.auth.HospitalAccountService;
import kr.dmu.hospital.member.MemberService;
import org.bson.Document;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.data.mongodb.MongoTransactionManager;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.SimpleMongoClientDatabaseFactory;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.*;
import java.util.concurrent.*;
import static org.junit.jupiter.api.Assertions.*;
import static kr.dmu.hospital.booking.VisitReviewInput.Target.DOCTOR;
import static kr.dmu.hospital.booking.VisitReviewInput.Target.HOSPITAL;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Runs against an actual MongoDB replica set; uses a new isolated database for every test. */
@EnabledIfEnvironmentVariable(named = "MONGODB_TEST_URI", matches = ".+")
class BookingMongoIntegrationTest {

    private MongoClient client;
    private MongoTemplate mongo;
    private MongoTransactionManager transactionManager;
    private BookingService booking;
    private String database;
    private String date;
    private List<Document> doctors;

    @BeforeEach
    void setUp() {
        client = MongoClients.create(System.getenv("MONGODB_TEST_URI"));
        database = "hospital_booking_test_" + UUID.randomUUID().toString().replace("-", "");
        SimpleMongoClientDatabaseFactory factory = new SimpleMongoClientDatabaseFactory(client, database);
        mongo = new MongoTemplate(factory);
        new BookingIndexes(mongo).run(new DefaultApplicationArguments(new String[0]));
        for (String id : List.of("user-a", "user-b")) {
            mongo.insert(new Document("_id", id).append("role", "USER"), "users");
        }
        for (int i = 0; i < 12; i++) {
            mongo.insert(new Document("_id", "concurrent-" + i).append("role", "USER"), "users");
        }
        mongo.insert(
            new Document("_id", "test-hospital")
                .append("name", "시험용 가상 병원")
                .append("address", "테스트 주소")
                .append("tel", "000-0000-0000")
                .append("source", "SAMPLE")
                .append("departmentCode", "01")
                .append("departments", List.of(new Document("code", "01").append("name", "내과"))),
            "hospitalDetails"
        );
        mongo.insert(
            catalogHospital("test-hospital")
                .append("name", "시험용 가상 병원")
                .append("address", "테스트 주소")
                .append("userId", "hospital-owner")
                .append("businessNumber", "1234567890")
                .append("status", "ACTIVE"),
            "hospitals"
        );
        mongo.insert(
            new Document("_id", "hospital-owner")
                .append("role", "HOSPITAL")
                .append("hospitalId", "test-hospital")
                .append("authProvider", "LOCAL")
                .append("name", "시험 병원"),
            "users"
        );
        for (int i = 0; i < 3; i++) {
            mongo.insert(
                new Document("_id", "doctor-" + i)
                    .append("hospitalId", "test-hospital")
                    .append("departmentCode", "01")
                    .append("departmentName", "내과")
                    .append("name", "의료진 " + i)
                    .append("specialty", "내과")
                    .append("sampleCode", "managed-" + i)
                    .append("active", true)
                    .append("isVirtual", false),
                "doctors"
            );
        }
        transactionManager = new MongoTransactionManager(factory);
        booking = new BookingService(mongo, transactionManager);
        doctors = booking.doctors("test-hospital", "01");
        LocalDate next = LocalDate.now(ZoneId.of("Asia/Seoul")).plusDays(1);
        if (next.getDayOfWeek() == DayOfWeek.SUNDAY) {
            next = next.plusDays(1);
        }
        date = next.toString();
        for (Document doctor : doctors)
            booking.createSlots(doctor.getString("id"), date, "09:00", "12:00", 30, 4);
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
        if (database != null && database.startsWith("hospital_booking_test_")) {
            mongo.getDb().drop();
        }
        if (client != null) {
            client.close();
        }
    }

    @Test
    void doctorAssignmentIsPersistentAndDepartmentIsValidated() {
        assertEquals(3, doctors.size());
        assertEquals(doctors, booking.doctors("test-hospital", "01"));
        assertTrue(booking.doctors("test-hospital", "13").isEmpty());
        assertThrows(ApiException.class, () -> booking.doctors("test-hospital", "99"));
        assertThrows(ApiException.class, () -> booking.doctors("missing", "01"));
    }

    @Test
    void createCommitsReservationCapacityRequestAndEventTogether() {
        String slot = slot(0, 0);
        Document reservation = booking.create("user-a", "create-1", slot);
        assertEquals("RESERVED", reservation.getString("status"));
        assertEquals(1, count(slot));
        assertEquals(1, mongo.getCollection("reservations").countDocuments());
        assertEquals(1, mongo.getCollection("requests").countDocuments());
        assertEquals(1, mongo.getCollection("reservationEvents").countDocuments());
    }

    @Test
    void identicalRetryReturnsTheOriginalResponseWithoutTakingAnotherSeat() {
        String slot = slot(0, 0);
        Document first = booking.create("user-a", "same-request", slot);
        Document retry = booking.create("user-a", "same-request", slot);
        assertEquals(first, retry);
        assertEquals(1, count(slot));
        assertEquals(1, mongo.getCollection("reservations").countDocuments());
    }

    @Test
    void reuseOfRequestKeyWithDifferentBodyIsRejected() {
        String firstSlot = slot(0, 0);
        String nextSlot = slot(0, 1);
        booking.create("user-a", "same-request", firstSlot);
        assertThrows(ApiException.class, () -> booking.create("user-a", "same-request", nextSlot));
        assertEquals(1, count(firstSlot));
        assertEquals(0, count(nextSlot));
    }

    @Test
    void anotherUserCannotReadMutateOrCancelTheReservation() {
        String slot = slot(0, 0);
        Document own = booking.create("user-a", "own", slot);
        assertTrue(booking.reservations("user-b").isEmpty());
        assertThrows(ApiException.class, () -> booking.cancel("user-b", own.getString("id"), "intruder"));
        assertThrows(ApiException.class, () -> booking.change("user-b", own.getString("id"), "intruder-2", slot(0, 1)));
        assertEquals(1, count(slot));
    }

    @Test
    void concurrentRequestsCannotExceedCapacity() throws Exception {
        String slot = slot(0, 0);
        booking.editSlot(slot, 2, false);
        ExecutorService executor = Executors.newFixedThreadPool(12);
        CountDownLatch start = new CountDownLatch(1);
        List<Future<Boolean>> outcomes = new ArrayList<>();
        for (int i = 0; i < 12; i++) {
            String user = "concurrent-" + i;
            outcomes.add(
                executor.submit(() -> {
                    start.await();
                    try {
                        booking.create(user, "request-" + user, slot);
                        return true;
                    } catch (ApiException full) {
                        return false;
                    }
                })
            );
        }
        start.countDown();
        int successes = 0;
        try {
            for (Future<Boolean> outcome : outcomes) {
                if (outcome.get(30, TimeUnit.SECONDS)) {
                    successes++;
                }
            }
        } finally {
            executor.shutdownNow();
        }
        assertEquals(2, successes);
        assertEquals(2, count(slot));
        assertEquals(2, mongo.getCollection("reservations").countDocuments());
        assertEquals(2, mongo.getCollection("requests").countDocuments());
        assertEquals(2, mongo.getCollection("reservationEvents").countDocuments());
    }

    @Test
    void duplicateActiveStartTimeRollsBackTheSecondSlotCounter() {
        String first = slot(0, 0);
        String sameTimeOtherDoctor = slot(1, 0);
        booking.create("user-a", "original", first);
        assertThrows(ApiException.class, () -> booking.create("user-a", "duplicate-time", sameTimeOtherDoctor));
        assertEquals(1, count(first));
        assertEquals(0, count(sameTimeOtherDoctor));
        assertEquals(1, mongo.getCollection("requests").countDocuments());
    }

    @Test
    void cancellationRestoresCapacityExactlyOnceEvenWithNewRequestKey() {
        String slot = slot(0, 0);
        String id = booking.create("user-a", "create", slot).getString("id");
        Document canceled = booking.cancel("user-a", id, "cancel");
        assertEquals("CANCELED", canceled.getString("status"));
        assertEquals(canceled, booking.cancel("user-a", id, "cancel"));
        assertEquals(canceled, booking.cancel("user-a", id, "cancel-again"));
        assertEquals(0, count(slot));
        assertEquals(2, mongo.getCollection("reservationEvents").countDocuments());
    }

    @Test
    void unsuccessfulChangePreservesOriginalReservationAndCapacity() {
        String first = slot(0, 0);
        String closed = slot(0, 1);
        String id = booking.create("user-a", "create", first).getString("id");
        booking.editSlot(closed, 4, true);
        assertThrows(ApiException.class, () -> booking.change("user-a", id, "change-closed", closed));
        assertEquals(1, count(first));
        assertEquals(0, count(closed));
        assertEquals(first, booking.reservations("user-a").getFirst().getString("slotId"));
        assertEquals(1, mongo.getCollection("reservationEvents").countDocuments());
        assertEquals(1, mongo.getCollection("requests").countDocuments());
    }

    @Test
    void successfulChangeTransfersCapacityAndRecordsOneChangeEvent() {
        String first = slot(0, 0);
        String next = slot(0, 1);
        String id = booking.create("user-a", "create", first).getString("id");
        Document changed = booking.change("user-a", id, "change", next);
        assertEquals(id, changed.getString("id"));
        assertEquals(next, changed.getString("slotId"));
        assertEquals(0, count(first));
        assertEquals(1, count(next));
        assertEquals(changed, booking.change("user-a", id, "change", next));
        assertEquals(2, mongo.getCollection("reservationEvents").countDocuments());
    }

    @Test
    void adminCannotReduceCapacityBelowReservationsOrCloseOccupiedSlot() {
        String slot = slot(0, 0);
        booking.create("user-a", "create", slot);
        assertThrows(ApiException.class, () -> booking.editSlot(slot, 0, false));
        assertThrows(ApiException.class, () -> booking.editSlot(slot, 4, true));
        assertEquals(1, count(slot));
        assertFalse(mongo.findById(slot, Document.class, "timeSlots").getBoolean("closed"));
    }

    @Test
    void repeatedSlotQueriesPreserveAdminEditsAndClosedSlotsRejectBooking() {
        String slot = slot(0, 0);
        booking.editSlot(slot, 2, true);
        booking.slots(doctors.getFirst().getString("id"), date, false);
        Document persisted = mongo.findById(slot, Document.class, "timeSlots");
        assertEquals(2, persisted.getInteger("capacity"));
        assertTrue(persisted.getBoolean("closed"));
        assertThrows(ApiException.class, () -> booking.create("user-a", "closed", slot));
        assertEquals(0, count(slot));
    }

    @Test
    void catalogOnlyHospitalCannotCreateVirtualDoctorsOrAcceptBookings() {
        mongo.insert(catalogHospital("catalog-only"), HospitalCatalog.COLLECTION);
        assertEquals(404, assertThrows(ApiException.class, () -> booking.doctors("catalog-only", "01")).getStatus());
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is("catalog-only")),
            new Update().set("userId", "another-owner").set("status", "ACTIVE"),
            "hospitals"
        );
        assertTrue(booking.doctors("catalog-only", "01").isEmpty());
        assertEquals(0, mongo.getCollection("doctors").countDocuments(new Document("hospitalId", "catalog-only")));
        assertNull(mongo.findById("catalog-only", Document.class, "hospitalDetails"));
    }

    @Test
    void reservationUsesCurrentCatalogBasicFactsInsteadOfOldDetailCache() {
        String slot = slot(0, 0);
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is("test-hospital")),
            new Update().set("name", "갱신된 병원").set("address", "서울 갱신 주소"),
            "hospitals"
        );
        Document reservation = booking.create("user-a", "catalog-current", slot);
        assertEquals("갱신된 병원", reservation.getString("hospitalName"));
        Document saved = mongo.findById(reservation.getString("id"), Document.class, "reservations");
        assertEquals("서울 갱신 주소", saved.get("snapshot", Document.class).getString("address"));
        assertEquals(
            "시험용 가상 병원",
            mongo.findById("test-hospital", Document.class, "hospitalDetails").getString("name")
        );
    }

    @Test
    void reservationSnapshotAndExistingHistoryUseFacilityNamesWithoutChangingIdentity() {
        String official = "의료법인 자산의료재단 제천서울병원";
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is("test-hospital")),
            new Update().set("name", official).set("apiFields.yadmNm", official),
            "hospitals"
        );
        Document created = booking.create("user-a", "facility-display", slot(0, 0));
        assertEquals("제천서울병원", created.getString("hospitalName"));
        assertEquals("test-hospital", created.getString("hospitalId"));
        Document saved = mongo.findById(created.getString("id"), Document.class, "reservations");
        assertEquals("제천서울병원", saved.get("snapshot", Document.class).getString("hospitalName"));
        assertEquals(
            official,
            mongo
                .findById("test-hospital", Document.class, "hospitals")
                .get("apiFields", Document.class)
                .getString("yadmNm")
        );
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is(saved.getString("_id"))),
            new Update().set("hospitalName", official),
            "reservations"
        );
        assertEquals("제천서울병원", booking.reservations("user-a").getFirst().getString("hospitalName"));
        assertEquals(
            official,
            mongo.findById(saved.getString("_id"), Document.class, "reservations").getString("hospitalName")
        );
    }

    @Test
    void retirementBlocksNewBookingButPreservesExistingHistoryAndCancellation() {
        String first = slot(0, 0);
        String next = slot(0, 1);
        Document reservation = booking.create("user-a", "before-retirement", first);
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is("test-hospital")),
            new org.springframework.data.mongodb.core.query.Update().set("active", false),
            HospitalCatalog.COLLECTION
        );
        assertEquals(410, assertThrows(ApiException.class, () -> booking.doctors("test-hospital", "01")).getStatus());
        assertEquals(
            410,
            assertThrows(ApiException.class, () ->
                booking.slots(doctors.getFirst().getString("id"), date, false)
            ).getStatus()
        );
        assertEquals(
            410,
            assertThrows(ApiException.class, () -> booking.create("user-b", "after-retirement", next)).getStatus()
        );
        assertEquals(
            410,
            assertThrows(ApiException.class, () ->
                booking.change("user-a", reservation.getString("id"), "change-retired", next)
            ).getStatus()
        );
        assertEquals(1, count(first));
        assertEquals(0, count(next));
        assertEquals(1, booking.reservations("user-a").size());
        assertEquals(1, mongo.getCollection("requests").countDocuments());
        Document canceled = booking.cancel("user-a", reservation.getString("id"), "cancel-retired");
        assertEquals("CANCELED", canceled.getString("status"));
        assertEquals(0, count(first));
    }

    @Test
    void hospitalOwnsOnlyItsDoctorsSchedulesAndReservations() {
        authenticate("hospital-owner");
        String ownSlot = slot(0, 0);
        Document own = booking.create("user-a", "own-booking", ownSlot);
        seedOtherHospital();
        assertEquals(3, booking.managedDoctors().size());
        assertEquals(1, booking.managedReservations(null, null).size());
        assertThrows(ApiException.class, () -> booking.editDoctor("other-doctor", "다른 의사", "01", "", true));
        assertThrows(ApiException.class, () -> booking.managedSlots("other-doctor", date));
        assertThrows(ApiException.class, () ->
            booking.createManagedSlots("other-doctor", date, "09:00", "10:00", 30, 3)
        );
        String otherSlot = booking
            .createSlots("other-doctor", date, "09:00", "10:00", 30, 3)
            .getFirst()
            .getString("id");
        assertThrows(ApiException.class, () -> booking.editManagedSlot(otherSlot, 1, false));
        Document other = booking.create("user-b", "other-booking", otherSlot);
        assertThrows(ApiException.class, () ->
            booking.cancelManagedReservation(other.getString("id"), "foreign-cancel")
        );
        assertThrows(ApiException.class, () ->
            booking.changeManagedReservation(other.getString("id"), "foreign-change", ownSlot)
        );
        assertThrows(ApiException.class, () ->
            booking.changeManagedReservation(own.getString("id"), "cross-hospital", otherSlot)
        );
        assertEquals(1, count(ownSlot));
        assertEquals(1, count(otherSlot));
    }

    @Test
    void hospitalCanManageRealDoctorsAndSchedulesWithoutGeneratingSamples() {
        authenticate("hospital-owner");
        Document doctor = booking.createDoctor("등록 의료진", "05", "관절 진료");
        String doctorId = doctor.getString("id");
        assertFalse(doctor.getBoolean("isVirtual"));
        assertTrue(booking.slots(doctorId, date, false).isEmpty());
        assertTrue(
            booking
                .managedHospital()
                .getList("departments", Document.class)
                .stream()
                .anyMatch(d -> "05".equals(d.getString("code")))
        );
        List<Document> created = booking.createManagedSlots(doctorId, date, "13:00", "14:00", 30, 2);
        assertEquals(2, created.size());
        Document edited = booking.editManagedSlot(created.getFirst().getString("id"), 1, false);
        assertEquals(1, edited.getInteger("capacity"));
        booking.editDoctor(doctorId, "수정 의료진", "05", "관절·운동 진료", false);
        assertTrue(booking.doctors("test-hospital", "05").isEmpty());
        assertThrows(ApiException.class, () ->
            booking.create("user-a", "inactive", created.getFirst().getString("id"))
        );
        assertEquals(0, count(created.getFirst().getString("id")));
    }

    @Test
    void deletingDoctorHidesItClosesUnusedFutureSlotsAndPreservesReservationHistory() {
        authenticate("hospital-owner");
        String doctorId = booking.createDoctor("삭제할 의료진", "05", "관절 진료").getString("id");
        List<Document> slots = booking.createManagedSlots(doctorId, date, "13:00", "14:30", 30, 2);
        String canceledSlot = slots.get(0).getString("id");
        String pastSlot = slots.get(1).getString("id");
        String unusedSlot = slots.get(2).getString("id");
        String canceledId = booking.create("user-a", "cancel-history-create", canceledSlot).getString("id");
        booking.cancel("user-a", canceledId, "cancel-history");
        String pastId = booking.create("user-b", "past-history-create", pastSlot).getString("id");
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is(pastId)),
            new Update().set("startAt", new Date(1)),
            "reservations"
        );
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is(pastSlot)),
            new Update().set("startAt", new Date(1)),
            "timeSlots"
        );
        Document canceledBefore = mongo.findById(canceledId, Document.class, "reservations");
        Document pastBefore = mongo.findById(pastId, Document.class, "reservations");
        long eventsBefore = mongo.getCollection("reservationEvents").countDocuments();

        Document response = booking.deleteDoctor(doctorId);

        assertEquals(new Document("id", doctorId).append("deleted", true), response);
        Document deleted = mongo.findById(doctorId, Document.class, "doctors");
        assertTrue(deleted.getBoolean("deleted"));
        assertFalse(deleted.getBoolean("active"));
        assertNotNull(deleted.getDate("deletedAt"));
        assertTrue(
            booking
                .managedDoctors()
                .stream()
                .noneMatch(d -> doctorId.equals(d.getString("id")))
        );
        assertTrue(booking.doctors("test-hospital", "05").isEmpty());
        assertEquals(
            List.of("01"),
            mongo.findById("test-hospital", Document.class, "hospitals").getList("departmentCodes", String.class)
        );
        assertTrue(mongo.findById(canceledSlot, Document.class, "timeSlots").getBoolean("closed"));
        assertTrue(mongo.findById(unusedSlot, Document.class, "timeSlots").getBoolean("closed"));
        assertFalse(mongo.findById(pastSlot, Document.class, "timeSlots").getBoolean("closed"));
        assertEquals(1, count(pastSlot));
        assertEquals(canceledBefore, mongo.findById(canceledId, Document.class, "reservations"));
        assertEquals(pastBefore, mongo.findById(pastId, Document.class, "reservations"));
        assertEquals(eventsBefore, mongo.getCollection("reservationEvents").countDocuments());
        assertEquals("삭제할 의료진", booking.reservations("user-a").getFirst().getString("doctorName"));
        assertEquals(2, booking.managedReservations(null, null).size());
        assertEquals(response, booking.deleteDoctor(doctorId));
        assertEquals(deleted, mongo.findById(doctorId, Document.class, "doctors"));
    }

    @Test
    void futureReservationsPreventDoctorDeletionWithoutPartialChanges() {
        authenticate("hospital-owner");
        String doctorId = doctors.getFirst().getString("id");
        String occupiedSlot = slot(0, 0);
        String freeSlot = slot(0, 1);
        String reservationId = booking.create("user-a", "before-delete", occupiedSlot).getString("id");
        Document before = mongo.findById(doctorId, Document.class, "doctors");
        Document registrationBefore = mongo.findById("test-hospital", Document.class, "hospitals");

        ApiException error = assertThrows(ApiException.class, () -> booking.deleteDoctor(doctorId));

        assertEquals(409, error.getStatus());
        assertTrue(error.getMessage().contains("예약을 먼저 변경하거나 취소"));
        assertEquals(before, mongo.findById(doctorId, Document.class, "doctors"));
        assertEquals(registrationBefore, mongo.findById("test-hospital", Document.class, "hospitals"));
        assertFalse(mongo.findById(freeSlot, Document.class, "timeSlots").getBoolean("closed"));
        assertEquals(1, count(occupiedSlot));
        assertEquals("RESERVED", mongo.findById(reservationId, Document.class, "reservations").getString("status"));
        booking.cancelManagedReservation(reservationId, "cancel-before-delete");
        assertTrue(booking.deleteDoctor(doctorId).getBoolean("deleted"));
    }

    @Test
    void deletedDoctorCannotBeReactivatedScheduledOrBookedThroughStaleRequests() {
        authenticate("hospital-owner");
        String doctorId = doctors.getFirst().getString("id");
        String oldSlot = slot(0, 0);
        String reservationId = booking.create("user-a", "other-doctor-reservation", slot(1, 1)).getString("id");
        booking.deleteDoctor(doctorId);

        assertEquals(
            404,
            assertThrows(ApiException.class, () ->
                booking.editDoctor(doctorId, "복구 시도", "01", "", true)
            ).getStatus()
        );
        assertThrows(ApiException.class, () -> booking.managedSlots(doctorId, date));
        assertThrows(ApiException.class, () -> booking.slots(doctorId, date, false));
        assertThrows(ApiException.class, () -> booking.slots(doctorId, date, true));
        assertThrows(ApiException.class, () -> booking.createManagedSlots(doctorId, date, "13:00", "14:00", 30, 2));
        assertThrows(ApiException.class, () -> booking.createSlots(doctorId, date, "13:00", "14:00", 30, 2));
        assertThrows(ApiException.class, () -> booking.editManagedSlot(oldSlot, 2, false));
        assertThrows(ApiException.class, () -> booking.editSlot(oldSlot, 2, false));
        assertThrows(ApiException.class, () -> booking.create("user-b", "deleted-doctor-create", oldSlot));
        assertThrows(ApiException.class, () ->
            booking.change("user-a", reservationId, "deleted-doctor-change", oldSlot)
        );
        assertThrows(ApiException.class, () ->
            booking.changeManagedReservation(reservationId, "deleted-doctor-managed-change", oldSlot)
        );
        assertEquals(0, count(oldSlot));
        assertTrue(mongo.findById(oldSlot, Document.class, "timeSlots").getBoolean("closed"));
        assertFalse(mongo.findById(doctorId, Document.class, "doctors").getBoolean("active"));
        assertEquals(1, mongo.getCollection("reservations").countDocuments());
    }

    @Test
    void doctorDeletionRequiresCurrentHospitalOwnership() {
        seedOtherHospital();
        Document other = mongo.findById("other-doctor", Document.class, "doctors");
        authenticate("hospital-owner");
        assertEquals(404, assertThrows(ApiException.class, () -> booking.deleteDoctor("other-doctor")).getStatus());
        assertEquals(other, mongo.findById("other-doctor", Document.class, "doctors"));
        authenticate("user-a");
        assertEquals(403, assertThrows(ApiException.class, () -> booking.deleteDoctor("doctor-0")).getStatus());
        authenticate("hospital-owner");
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is("test-hospital")),
            new Update().set("status", "DISABLED"),
            "hospitals"
        );
        assertEquals(403, assertThrows(ApiException.class, () -> booking.deleteDoctor("doctor-0")).getStatus());
        assertTrue(mongo.findById("doctor-0", Document.class, "doctors").getBoolean("active"));
    }

    @Test
    void concurrentBookingAndDoctorDeletionCannotBothCommit() throws Exception {
        String doctorId = doctors.getFirst().getString("id");
        String selectedSlot = slot(0, 0);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        CountDownLatch start = new CountDownLatch(1);
        Future<Boolean> reservation = executor.submit(() -> {
            start.await();
            try {
                booking.create("user-a", "race-delete-create", selectedSlot);
                return true;
            } catch (ApiException blocked) {
                assertEquals(409, blocked.getStatus());
                return false;
            }
        });
        Future<Boolean> deletion = executor.submit(() -> {
            authenticate("hospital-owner");
            try {
                start.await();
                booking.deleteDoctor(doctorId);
                return true;
            } catch (ApiException blocked) {
                assertEquals(409, blocked.getStatus());
                return false;
            } finally {
                SecurityContextHolder.clearContext();
            }
        });
        start.countDown();
        try {
            boolean booked = reservation.get(30, TimeUnit.SECONDS);
            boolean deleted = deletion.get(30, TimeUnit.SECONDS);
            assertNotEquals(booked, deleted);
            assertEquals(deleted, mongo.findById(doctorId, Document.class, "doctors").getBoolean("deleted", false));
            assertEquals(booked ? 1 : 0, count(selectedSlot));
            assertEquals(booked ? 1 : 0, mongo.getCollection("reservations").countDocuments());
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void hospitalChangeAndCancelAreIdempotentAndKeepCapacityAndEventsTogether() {
        authenticate("hospital-owner");
        String first = slot(0, 0);
        String next = slot(0, 1);
        String id = booking.create("user-a", "create", first).getString("id");
        Document changed = booking.changeManagedReservation(id, "hospital-change", next);
        assertEquals(next, changed.getString("slotId"));
        assertEquals(changed, booking.changeManagedReservation(id, "hospital-change", next));
        assertEquals(0, count(first));
        assertEquals(1, count(next));
        assertEquals(
            1,
            mongo.getCollection("reservationEvents").countDocuments(new Document("action", "HOSPITAL_CHANGE"))
        );
        assertThrows(ApiException.class, () -> booking.editManagedSlot(next, 0, false));
        assertThrows(ApiException.class, () -> booking.editManagedSlot(next, 4, true));
        Document canceled = booking.cancelManagedReservation(id, "hospital-cancel");
        assertEquals("CANCELED", canceled.getString("status"));
        assertEquals(canceled, booking.cancelManagedReservation(id, "hospital-cancel"));
        assertEquals(canceled, booking.cancelManagedReservation(id, "hospital-cancel-again"));
        assertEquals(0, count(next));
        assertEquals(
            1,
            mongo.getCollection("reservationEvents").countDocuments(new Document("action", "HOSPITAL_CANCEL"))
        );
    }

    @Test
    void hospitalCompletionIsIdempotentPreservesCapacityAndAppearsInBothHistories() {
        String selectedSlot = slot(0, 0);
        Document reserved = booking.create("user-a", "create-complete", selectedSlot);
        String id = reserved.getString("id");
        assertNull(reserved.get("completedAt"));
        authenticate("hospital-owner");

        Document completed = booking.completeManagedReservation(id, "hospital-complete");
        Document stored = mongo.findById(id, Document.class, "reservations");
        assertEquals("COMPLETED", completed.getString("status"));
        assertNotNull(completed.getString("completedAt"));
        assertEquals(stored.getDate("completedAt").toInstant().toString(), completed.getString("completedAt"));
        assertEquals(stored.getDate("completedAt"), stored.getDate("updatedAt"));
        assertEquals("hospital-owner", stored.getString("completedBy"));
        assertFalse(completed.containsKey("completedBy"));
        assertEquals(completed, booking.completeManagedReservation(id, "hospital-complete"));
        assertEquals(completed, booking.completeManagedReservation(id, "hospital-complete-again"));
        assertEquals(stored, mongo.findById(id, Document.class, "reservations"));
        assertEquals(1, count(selectedSlot));
        assertEquals(3, mongo.getCollection("requests").countDocuments());
        assertEquals(
            1,
            mongo.getCollection("reservationEvents").countDocuments(new Document("action", "HOSPITAL_COMPLETE"))
        );
        Document event = mongo.findOne(
            Query.query(Criteria.where("action").is("HOSPITAL_COMPLETE")),
            Document.class,
            "reservationEvents"
        );
        assertEquals("hospital-owner", event.getString("actorId"));
        assertEquals("RESERVED", event.get("before", Document.class).getString("status"));
        assertEquals(completed, event.get("after", Document.class));
        assertEquals(List.of(completed), booking.reservations("user-a"));
        assertEquals(id, booking.managedReservations(date, "COMPLETED").getFirst().getString("id"));
        assertTrue(booking.managedReservations(date, "RESERVED").isEmpty());
        assertTrue(booking.managedReservations(date, "CANCELED").isEmpty());
    }

    @Test
    void completedAppointmentsCannotBeChangedOrCanceledAndCanceledAppointmentsCannotComplete() {
        String firstSlot = slot(0, 0);
        String nextSlot = slot(0, 1);
        String id = booking.create("user-a", "create-complete", firstSlot).getString("id");
        authenticate("hospital-owner");
        Document completed = booking.completeManagedReservation(id, "complete");
        assertEquals(
            409,
            assertThrows(ApiException.class, () ->
                booking.change("user-a", id, "personal-change", nextSlot)
            ).getStatus()
        );
        assertEquals(
            409,
            assertThrows(ApiException.class, () -> booking.cancel("user-a", id, "personal-cancel")).getStatus()
        );
        assertEquals(
            409,
            assertThrows(ApiException.class, () ->
                booking.changeManagedReservation(id, "hospital-change", nextSlot)
            ).getStatus()
        );
        assertEquals(
            409,
            assertThrows(ApiException.class, () -> booking.cancelManagedReservation(id, "hospital-cancel")).getStatus()
        );
        assertEquals(completed, booking.reservations("user-a").getFirst());
        assertEquals(1, count(firstSlot));
        assertEquals(0, count(nextSlot));

        String canceledId = booking.create("user-b", "create-cancel", nextSlot).getString("id");
        booking.cancel("user-b", canceledId, "cancel");
        assertEquals(
            409,
            assertThrows(ApiException.class, () ->
                booking.completeManagedReservation(canceledId, "complete-canceled")
            ).getStatus()
        );
        assertNull(mongo.findById(canceledId, Document.class, "reservations").get("completedAt"));
        assertEquals(0, count(nextSlot));
        assertEquals(
            1,
            mongo.getCollection("reservationEvents").countDocuments(new Document("action", "HOSPITAL_COMPLETE"))
        );
    }

    @Test
    void completionRequiresKeyAndCurrentHospitalOwnershipEvenForARetry() {
        String selectedSlot = slot(0, 0);
        String id = booking.create("user-a", "create", selectedSlot).getString("id");
        authenticate("user-a");
        assertEquals(
            403,
            assertThrows(ApiException.class, () ->
                booking.completeManagedReservation(id, "personal-complete")
            ).getStatus()
        );
        seedOtherHospital();
        mongo.insert(
            new Document("_id", "other-owner")
                .append("role", "HOSPITAL")
                .append("hospitalId", "other-hospital")
                .append("authProvider", "LOCAL"),
            "users"
        );
        authenticate("other-owner");
        assertEquals(
            404,
            assertThrows(ApiException.class, () -> booking.completeManagedReservation(id, "other-complete")).getStatus()
        );
        authenticate("hospital-owner");
        assertEquals(
            400,
            assertThrows(ApiException.class, () -> booking.completeManagedReservation(id, null)).getStatus()
        );
        assertEquals("RESERVED", mongo.findById(id, Document.class, "reservations").getString("status"));
        booking.completeManagedReservation(id, "complete");
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is("test-hospital")),
            new Update().set("status", "DISABLED"),
            "hospitals"
        );
        assertEquals(
            403,
            assertThrows(ApiException.class, () -> booking.completeManagedReservation(id, "complete")).getStatus()
        );
        assertEquals(1, count(selectedSlot));
        assertEquals(
            1,
            mongo.getCollection("reservationEvents").countDocuments(new Document("action", "HOSPITAL_COMPLETE"))
        );
    }

    @Test
    void pastReservationStaysReservedUntilTheHospitalManuallyCompletesIt() {
        String selectedSlot = slot(0, 0);
        String id = booking.create("user-a", "create", selectedSlot).getString("id");
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is(id)),
            new Update().set("startAt", new Date(1)),
            "reservations"
        );
        assertEquals("RESERVED", booking.reservations("user-a").getFirst().getString("status"));
        authenticate("hospital-owner");
        Document completed = booking.completeManagedReservation(id, "complete-past");
        assertEquals("COMPLETED", completed.getString("status"));
        assertEquals(new Date(1).toInstant().toString(), completed.getString("startAt"));
        assertNotNull(completed.getString("completedAt"));
        assertEquals(1, count(selectedSlot));
    }

    @Test
    void failedCompletionEventRollsBackReservationAndRequestTogether() {
        String selectedSlot = slot(0, 0);
        String id = booking.create("user-a", "create", selectedSlot).getString("id");
        Document before = mongo.findById(id, Document.class, "reservations");
        mongo.executeCommand(
            new Document("collMod", "reservationEvents")
                .append("validator", new Document("action", new Document("$ne", "HOSPITAL_COMPLETE")))
                .append("validationAction", "error")
        );
        authenticate("hospital-owner");

        assertThrows(RuntimeException.class, () -> booking.completeManagedReservation(id, "rejected-complete"));
        assertEquals(before, mongo.findById(id, Document.class, "reservations"));
        assertEquals(1, count(selectedSlot));
        assertEquals(1, mongo.getCollection("reservationEvents").countDocuments());
        assertEquals(1, mongo.getCollection("requests").countDocuments());
        assertFalse(mongo.exists(Query.query(Criteria.where("key").is("rejected-complete")), "requests"));
    }

    @ParameterizedTest
    @ValueSource(booleans = { false, true })
    void concurrentCompletionAndCancellationOnlyCommitOneFinalState(boolean hospitalCancellation) throws Exception {
        String selectedSlot = slot(0, 0);
        String id = booking.create("user-a", "create", selectedSlot).getString("id");
        ExecutorService executor = Executors.newFixedThreadPool(2);
        CountDownLatch start = new CountDownLatch(1);
        try {
            Future<Boolean> completion = executor.submit(() -> {
                authenticate("hospital-owner");
                try {
                    start.await();
                    booking.completeManagedReservation(id, "race-complete");
                    return true;
                } catch (ApiException rejected) {
                    assertEquals(409, rejected.getStatus());
                    return false;
                } finally {
                    SecurityContextHolder.clearContext();
                }
            });
            Future<Boolean> cancellation = executor.submit(() -> {
                authenticate(hospitalCancellation ? "hospital-owner" : "user-a");
                try {
                    start.await();
                    if (hospitalCancellation)
                        booking.cancelManagedReservation(id, "race-cancel");
                    else
                        booking.cancel("user-a", id, "race-cancel");
                    return true;
                } catch (ApiException rejected) {
                    assertEquals(409, rejected.getStatus());
                    return false;
                } finally {
                    SecurityContextHolder.clearContext();
                }
            });
            start.countDown();
            boolean completed = completion.get(30, TimeUnit.SECONDS);
            assertNotEquals(completed, cancellation.get(30, TimeUnit.SECONDS));
            Document stored = mongo.findById(id, Document.class, "reservations");
            assertEquals(completed ? "COMPLETED" : "CANCELED", stored.getString("status"));
            assertEquals(completed, stored.getDate("completedAt") != null);
            assertEquals(completed ? 1 : 0, count(selectedSlot));
            assertEquals(2, mongo.getCollection("reservationEvents").countDocuments());
            assertEquals(
                completed ? 1 : 0,
                mongo.getCollection("reservationEvents").countDocuments(new Document("action", "HOSPITAL_COMPLETE"))
            );
        } finally {
            executor.shutdownNow();
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = { false, true })
    void accountDeletionPreservesCompletedHistoryAndOnlyCancelsReservedAppointments(boolean hospitalDeletion) {
        MemberService members = deletionService();
        String completedSlot = slot(0, 0);
        String reservedSlot = slot(0, 1);
        String id = booking.create("user-a", "create-complete", completedSlot).getString("id");
        String reservedId = booking.create("user-a", "create-reserved", reservedSlot).getString("id");
        authenticate("hospital-owner");
        Document completed = booking.completeManagedReservation(id, "complete");

        Document deleted = members.delete("admin", hospitalDeletion ? "hospital-owner" : "user-a");
        assertEquals(1, deleted.getInteger("canceledReservations"));
        assertEquals("COMPLETED", mongo.findById(id, Document.class, "reservations").getString("status"));
        assertEquals("CANCELED", mongo.findById(reservedId, Document.class, "reservations").getString("status"));
        assertEquals(1, count(completedSlot));
        assertEquals(0, count(reservedSlot));
        assertTrue(booking.reservations("user-a").contains(completed));
        assertEquals(
            1,
            mongo.getCollection("reservationEvents").countDocuments(new Document("action", "HOSPITAL_COMPLETE"))
        );
        if (!hospitalDeletion) {
            Document history = booking.managedReservations(date, "COMPLETED").getFirst();
            assertEquals("탈퇴한 회원", history.getString("patientName"));
            assertEquals("", history.getString("patientPhone"));
            assertEquals(completed, booking.completeManagedReservation(id, "complete-after-withdrawal"));
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = { false, true })
    void concurrentCompletionAndAccountDeletionPreserveTheCommittedHistory(boolean hospitalDeletion) throws Exception {
        MemberService members = deletionService();
        String selectedSlot = slot(0, 0);
        String id = booking.create("user-a", "create", selectedSlot).getString("id");
        ExecutorService executor = Executors.newFixedThreadPool(2);
        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch authenticated = new CountDownLatch(1);
        try {
            Future<Boolean> completion = executor.submit(() -> {
                authenticate("hospital-owner");
                authenticated.countDown();
                try {
                    start.await();
                    booking.completeManagedReservation(id, "race-complete");
                    return true;
                } catch (ApiException rejected) {
                    assertTrue(List.of(401, 403, 409).contains(rejected.getStatus()));
                    return false;
                } finally {
                    SecurityContextHolder.clearContext();
                }
            });
            Future<Document> deletion = executor.submit(() -> {
                start.await();
                return members.delete("admin", hospitalDeletion ? "hospital-owner" : "user-a");
            });
            assertTrue(authenticated.await(10, TimeUnit.SECONDS));
            start.countDown();
            boolean completed = completion.get(30, TimeUnit.SECONDS);
            assertEquals(completed ? 0 : 1, deletion.get(30, TimeUnit.SECONDS).getInteger("canceledReservations"));
            assertNull(mongo.findById(hospitalDeletion ? "hospital-owner" : "user-a", Document.class, "users"));
            Document stored = mongo.findById(id, Document.class, "reservations");
            assertEquals(completed ? "COMPLETED" : "CANCELED", stored.getString("status"));
            assertEquals(completed, stored.getDate("completedAt") != null);
            assertEquals(completed ? 1 : 0, count(selectedSlot));
            assertEquals(2, mongo.getCollection("reservationEvents").countDocuments());
        } finally {
            start.countDown();
            executor.shutdownNow();
        }
    }

    private MemberService deletionService() {
        mongo.insert(new Document("_id", "admin").append("role", "ADMIN"), "users");
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is("hospital-owner")),
            new Update().set("businessNumber", "1234567890"),
            "users"
        );
        if (!mongo.collectionExists(HospitalAccountService.BUSINESS_CLAIMS))
            mongo.createCollection(
                HospitalAccountService.BUSINESS_CLAIMS
            );
        return new MemberService(mongo, booking, transactionManager, new BCryptPasswordEncoder());
    }

    @Test
    void onlyThePatientCanReviewARecentlyCompletedVisit() {
        String id = booking.create("user-a", "create", slot(0, 0)).getString("id");
        VisitReviewInput input = new VisitReviewInput(HOSPITAL, 5, null);
        assertEquals(
            409,
            assertThrows(ApiException.class, () -> booking.submitReview("user-a", id, input)).getStatus()
        );
        authenticate("hospital-owner");
        booking.completeManagedReservation(id, "complete");
        assertEquals(
            403,
            assertThrows(ApiException.class, () -> booking.submitReview("hospital-owner", id, input)).getStatus()
        );
        assertEquals(
            404,
            assertThrows(ApiException.class, () -> booking.submitReview("user-b", id, input)).getStatus()
        );

        Query reservation = Query.query(Criteria.where("_id").is(id));
        for (Date ineligible : List.of(new Date(1), new Date(System.currentTimeMillis() + 86_400_000))) {
            mongo.updateFirst(reservation, new Update().set("completedAt", ineligible), "reservations");
            assertEquals(
                409,
                assertThrows(ApiException.class, () -> booking.submitReview("user-a", id, input)).getStatus()
            );
        }
        mongo.updateFirst(reservation, new Update().unset("completedAt"), "reservations");
        assertEquals(
            409,
            assertThrows(ApiException.class, () -> booking.submitReview("user-a", id, input)).getStatus()
        );
        String canceled = booking.create("user-a", "another-visit", slot(0, 1)).getString("id");
        booking.cancel("user-a", canceled, "cancel");
        assertEquals(
            409,
            assertThrows(ApiException.class, () -> booking.submitReview("user-a", canceled, input)).getStatus()
        );
        assertEquals(0, mongo.getCollection("reviews").countDocuments());
    }

    @Test
    void completedReviewsArePublicByHospitalAndRetainTheirDoctorSnapshot() {
        String hospitalId = "test-hospital";
        mongo.updateFirst(Query.query(Criteria.where("_id").is("user-a")), new Update().set("name", "김도형"), "users");
        String secondHospital = "other-hospital";
        seedOtherHospital();
        authenticate("hospital-owner");
        String first = booking.create("user-a", "first", slot(0, 0)).getString("id");
        String second = booking.create("user-a", "second", slot(1, 1)).getString("id");
        booking.completeManagedReservation(first, "complete-first");
        booking.completeManagedReservation(second, "complete-second");
        String comment = "🙂".repeat(50);
        Document firstReview = booking.submitReview("user-a", first, new VisitReviewInput(DOCTOR, 3, comment));
        Document secondReview = booking.submitReview("user-a", second, new VisitReviewInput(DOCTOR, 4, null));
        Document firstHospital = booking.submitReview(
            "user-a",
            first,
            new VisitReviewInput(HOSPITAL, 5, "시설이 쾌적해요.")
        );
        assertNotEquals(firstReview.getString("id"), firstHospital.getString("id"));
        assertEquals(
            List.of(firstHospital),
            booking.hospitalReviews(hospitalId, HOSPITAL, null, 0, 10).getList("items", Document.class)
        );
        assertFalse(firstHospital.containsKey("doctorId"));
        assertEquals(
            Set.of(
                "id",
                "doctorId",
                "doctorName",
                "target",
                "rating",
                "comment",
                "createdAt",
                "likeCount",
                "likedByMe",
                "authorNameMasked"
            ),
            firstReview.keySet()
        );
        assertEquals("김*형", firstReview.getString("authorNameMasked"));
        assertFalse(firstReview.toJson().contains("김도형"));
        assertEquals(doctors.getFirst().getString("id"), firstReview.getString("doctorId"));
        assertNotEquals(first, firstReview.getString("id"));
        assertEquals("DOCTOR", firstReview.getString("target"));
        assertEquals(3, firstReview.getInteger("rating"));
        assertEquals(comment, firstReview.getString("comment"));
        assertEquals("", secondReview.getString("comment"));
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is(doctors.getFirst().getString("id"))),
            new Update().set("name", "변경된 이름").set("deleted", true),
            "doctors"
        );
        // A tie in publication time is ordered by a unique secondary key on every page.
        mongo.updateMulti(new Query(), new Update().set("createdAt", new Date()), "reviews");
        Document page0 = booking.hospitalReviews(hospitalId, DOCTOR, null, 0, 1);
        Document page1 = booking.hospitalReviews(hospitalId, DOCTOR, null, 1, 1);
        assertTrue(page0.getBoolean("hasNext"));
        assertFalse(page1.getBoolean("hasNext"));
        assertEquals(1, page1.getInteger("page"));
        Document a = page0.getList("items", Document.class).getFirst();
        Document b = page1.getList("items", Document.class).getFirst();
        assertEquals(
            Set.of(firstReview.getString("id"), secondReview.getString("id")),
            Set.of(a.getString("id"), b.getString("id"))
        );
        List<Document> reviews = booking
            .hospitalReviews(hospitalId, DOCTOR, null, 0, 10)
            .getList("items", Document.class);
        assertEquals(List.of(a, b), reviews);
        Document published = reviews
            .stream()
            .filter(r -> firstReview.get("id").equals(r.get("id")))
            .findFirst()
            .orElseThrow();
        assertEquals(doctors.getFirst().getString("name"), published.getString("doctorName"));
        assertEquals(firstReview.keySet(), published.keySet());
        assertTrue(
            booking.hospitalReviews(secondHospital, DOCTOR, null, 0, 10).getList("items", Document.class).isEmpty()
        );
        assertEquals(
            400,
            assertThrows(ApiException.class, () ->
                booking.hospitalReviews(hospitalId, HOSPITAL, null, -1, 10)
            ).getStatus()
        );
        assertEquals(
            400,
            assertThrows(ApiException.class, () -> booking.hospitalReviews(hospitalId, DOCTOR, null, 0, 51)).getStatus()
        );
        List<Document> personal = booking.reservations("user-a");
        assertTrue(personal.stream().allMatch(r -> r.getBoolean("doctorReviewSubmitted")));
        for (Document visit : personal) {
            assertEquals(first.equals(visit.getString("id")), visit.getBoolean("hospitalReviewSubmitted"));
        }
    }

    @Test
    void individualDoctorHistoryMatchesBothIdsAndIncludesLegacyReviewsBeforePagination() {
        String hospital = "test-hospital";
        String doctor = "doctor-a";
        Document base = new Document("hospitalId", hospital)
            .append("doctorId", doctor)
            .append("doctorName", "김가람")
            .append("comment", "")
            .append("createdAt", new Date());
        mongo.insert(
            new Document(base)
                .append("_id", "1")
                .append("publicId", "legacy")
                .append("doctorRating", 2)
                .append("hospitalRating", 4),
            "reviews"
        );
        mongo.insert(
            new Document(base)
                .append("_id", "2")
                .append("publicId", "current")
                .append("target", "DOCTOR")
                .append("doctorRating", 5),
            "reviews"
        );
        mongo.insert(
            new Document(base)
                .append("_id", "3")
                .append("publicId", "hospital-only")
                .append("target", "HOSPITAL")
                .append("hospitalRating", 5),
            "reviews"
        );
        mongo.insert(
            new Document(base)
                .append("_id", "4")
                .append("publicId", "same-name")
                .append("doctorId", "doctor-b")
                .append("target", "DOCTOR")
                .append("doctorRating", 1),
            "reviews"
        );
        mongo.insert(
            new Document(base)
                .append("_id", "5")
                .append("publicId", "other-hospital")
                .append("hospitalId", "other-hospital")
                .append("target", "DOCTOR")
                .append("doctorRating", 3),
            "reviews"
        );

        Document first = booking.hospitalReviews(hospital, DOCTOR, doctor, 0, 1);
        Document second = booking.hospitalReviews(hospital, DOCTOR, doctor, 1, 1);
        assertEquals("current", first.getList("items", Document.class).getFirst().getString("id"));
        assertTrue(first.getBoolean("hasNext"));
        Document legacyReview = second.getList("items", Document.class).getFirst();
        assertEquals("legacy", legacyReview.getString("id"));
        assertEquals("익명", legacyReview.getString("authorNameMasked"));
        assertEquals(doctor, legacyReview.getString("doctorId"));
        assertEquals(2, legacyReview.getInteger("rating"));
        assertTrue(legacyReview.getBoolean("isCombinedReview"));
        assertFalse(second.getBoolean("hasNext"));
        assertEquals(3, booking.hospitalReviews(hospital, DOCTOR, null, 0, 10).getList("items", Document.class).size());
        assertTrue(
            booking.hospitalReviews(hospital, DOCTOR, "unknown", 0, 10).getList("items", Document.class).isEmpty()
        );
        assertEquals(
            400,
            assertThrows(ApiException.class, () ->
                booking.hospitalReviews(hospital, HOSPITAL, doctor, 0, 10)
            ).getStatus()
        );
        assertEquals(
            400,
            assertThrows(ApiException.class, () -> booking.hospitalReviews(hospital, DOCTOR, " ", 0, 10)).getStatus()
        );
        mongo.insert(
            new Document(base)
                .append("publicId", "unlinked")
                .append("doctorId", "without-reservation")
                .append("target", "DOCTOR")
                .append("doctorRating", 4),
            "reviews"
        );
        Document unlinked = booking
            .hospitalReviews(hospital, DOCTOR, "without-reservation", 0, 1)
            .getList("items", Document.class)
            .getFirst();
        assertEquals("익명", unlinked.getString("authorNameMasked"));
    }

    @Test
    void combinedLegacyReviewKeepsBothScoresAndBlocksBothSubmissions() {
        mongo.updateFirst(Query.query(Criteria.where("_id").is("user-a")), new Update().set("name", "이수민"), "users");
        String id = booking.create("user-a", "legacy", slot(0, 0)).getString("id");
        authenticate("hospital-owner");
        booking.completeManagedReservation(id, "complete-legacy");
        mongo.insert(
            new Document("_id", id)
                .append("publicId", "old-public-id")
                .append("hospitalId", "test-hospital")
                .append("doctorId", "doctor-0")
                .append("doctorName", "의료진 0")
                .append("hospitalRating", 2)
                .append("doctorRating", 5)
                .append("comment", "이전 방문 후기")
                .append("createdAt", new Date()),
            "reviews"
        );
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is(id)),
            new Update().set("reviewSubmitted", true),
            "reservations"
        );
        for (VisitReviewInput.Target target : VisitReviewInput.Target.values()) {
            Document view = booking
                .hospitalReviews("test-hospital", target, null, 0, 10)
                .getList("items", Document.class)
                .getFirst();
            assertTrue(view.getBoolean("isCombinedReview"));
            assertEquals(target == HOSPITAL ? 2 : 5, view.getInteger("rating"));
            assertEquals("이전 방문 후기", view.getString("comment"));
            assertEquals("이*민", view.getString("authorNameMasked"));
            assertTrue(booking.reservations("user-a").getFirst().getBoolean(target.submittedField));
            assertEquals(
                409,
                assertThrows(ApiException.class, () ->
                    booking.submitReview("user-a", id, new VisitReviewInput(target, 3, null))
                ).getStatus()
            );
        }
        assertEquals(1, mongo.getCollection("reviews").countDocuments());
        deletionService().delete("admin", "user-a");
        Document afterWithdrawal = booking
            .hospitalReviews("test-hospital", HOSPITAL, null, 0, 10)
            .getList("items", Document.class)
            .getFirst();
        assertEquals("익명", afterWithdrawal.getString("authorNameMasked"));
    }

    @Test
    void writtenAndLikedHistoryUseTheMembersOwnReservationsAndKeepCombinedTargetsIndependent() {
        String hospital = "test-hospital";
        authenticate("hospital-owner");
        String old = booking.create("user-a", "first", slot(0, 0)).getString("id");
        booking.completeManagedReservation(old, "done-old");
        mongo.insert(
            new Document("_id", old)
                .append("publicId", "legacy-public")
                .append("hospitalId", hospital)
                .append("doctorName", "김가람")
                .append("doctorId", "doctor-0")
                .append("hospitalRating", 5)
                .append("doctorRating", 3)
                .append("comment", "이전 통합 후기")
                .append("createdAt", new Date(1)),
            "reviews"
        );
        String other = booking.create("user-b", "other", slot(0, 1)).getString("id");
        booking.completeManagedReservation(other, "done-other");
        String recent = booking
            .submitReview("user-b", other, new VisitReviewInput(HOSPITAL, 4, "둘째 후기"))
            .getString("id");
        assertEquals(
            404,
            assertThrows(ApiException.class, () -> booking.likeReview("user-a", recent, DOCTOR, true)).getStatus()
        );
        assertEquals(
            403,
            assertThrows(ApiException.class, () ->
                booking.likeReview("hospital-owner", recent, HOSPITAL, true)
            ).getStatus()
        );
        assertEquals(
            403,
            assertThrows(ApiException.class, () ->
                booking.personalReviews("hospital-owner", "LIKED", "LATEST", 0, 10)
            ).getStatus()
        );
        assertEquals(
            401,
            assertThrows(ApiException.class, () ->
                booking.personalReviews("missing-user", "LIKED", "LATEST", 0, 10)
            ).getStatus()
        );
        assertEquals(
            400,
            assertThrows(ApiException.class, () ->
                booking.personalReviews("user-a", "other", "LATEST", 0, 10)
            ).getStatus()
        );
        assertEquals(
            400,
            assertThrows(ApiException.class, () ->
                booking.hospitalReviews(hospital, DOCTOR, null, "other", 0, 5, null)
            ).getStatus()
        );

        assertEquals(1L, booking.likeReview("user-b", "legacy-public", HOSPITAL, true).getLong("likeCount"));
        assertNotNull(mongo.getCollection("reviewLikes").find().first().getObjectId("_id"));
        assertEquals(1L, booking.likeReview("user-b", "legacy-public", HOSPITAL, true).getLong("likeCount"));
        assertEquals(1L, booking.likeReview("user-b", "legacy-public", DOCTOR, true).getLong("likeCount"));
        assertEquals(2L, booking.likeReview("user-a", "legacy-public", DOCTOR, true).getLong("likeCount"));
        assertEquals(1L, booking.likeReview("user-a", recent, HOSPITAL, true).getLong("likeCount"));
        var oldWritten = booking.personalReviews("user-a", "WRITTEN", "LIKES", 0, 1);
        assertTrue(oldWritten.getBoolean("hasNext"));
        Document doctor = oldWritten.getList("items", Document.class).getFirst();
        assertEquals("DOCTOR", doctor.getString("target"));
        assertEquals(3, doctor.getInteger("rating"));
        assertEquals("시험용 가상 병원", doctor.getString("hospitalName"));
        assertTrue(doctor.getBoolean("likedByMe"));
        assertTrue(doctor.getBoolean("hospitalAvailable"));
        Document authorHospital = booking
            .personalReviews("user-a", "WRITTEN", "LIKES", 1, 1)
            .getList("items", Document.class)
            .getFirst();
        assertEquals("legacy-public", authorHospital.getString("id"));
        assertEquals("HOSPITAL", authorHospital.getString("target"));
        assertFalse(authorHospital.getBoolean("likedByMe"));
        assertEquals(
            List.of(recent),
            booking
                .personalReviews("user-b", "WRITTEN", "LATEST", 0, 10)
                .getList("items", Document.class)
                .stream()
                .map(row -> row.getString("id"))
                .toList()
        );
        var liked = booking.personalReviews("user-b", "LIKED", "LATEST", 0, 10).getList("items", Document.class);
        assertEquals(2, liked.size());
        assertFalse(
            java.time.Instant.parse(liked.getFirst().getString("likedAt")).isBefore(
                java.time.Instant.parse(liked.getLast().getString("likedAt"))
            )
        );
        assertFalse(authorHospital.containsKey("likedAt"));
        assertEquals(
            "DOCTOR",
            booking
                .personalReviews("user-b", "LIKED", "LIKES", 0, 1)
                .getList("items", Document.class)
                .getFirst()
                .getString("target")
        );
        var chronological = booking
            .hospitalReviews(hospital, HOSPITAL, null, "LATEST", 0, 10, null)
            .getList("items", Document.class);
        assertEquals(recent, chronological.getFirst().getString("id"));
        assertFalse(chronological.getFirst().getBoolean("likedByMe"));
        assertEquals(2L, booking.likeReview("user-a", "legacy-public", HOSPITAL, true).getLong("likeCount"));
        Document popular = booking.hospitalReviews(hospital, HOSPITAL, null, "LIKES", 0, 1, "user-a");
        assertTrue(popular.getBoolean("hasNext"));
        assertEquals("legacy-public", popular.getList("items", Document.class).getFirst().getString("id"));
        assertTrue(popular.getList("items", Document.class).getFirst().getBoolean("likedByMe"));

        mongo.remove(Query.query(Criteria.where("_id").is(hospital)), "hospitals");
        Document closed = booking
            .personalReviews("user-b", "LIKED", "LIKES", 0, 1)
            .getList("items", Document.class)
            .getFirst();
        assertFalse(closed.getBoolean("hospitalAvailable"));
        assertEquals("시험용 가상 병원", closed.getString("hospitalName"));
        assertEquals(
            404,
            assertThrows(ApiException.class, () -> booking.likeReview("user-b", recent, HOSPITAL, true)).getStatus()
        );
        assertEquals(1L, booking.likeReview("user-b", "legacy-public", HOSPITAL, false).getLong("likeCount"));
        assertEquals(1L, booking.likeReview("user-b", "legacy-public", HOSPITAL, false).getLong("likeCount"));
        deletionService().delete("admin", "user-a");
        assertEquals(1L, mongo.getCollection("reviewLikes").countDocuments());
        Document stored = mongo.findById(old, Document.class, "reviews");
        assertFalse(stored.containsKey("hospitalLikeCount"));
        assertEquals(1L, stored.getLong("doctorLikeCount"));
        assertEquals(2L, mongo.getCollection("reviews").countDocuments());
    }

    @Test
    void reviewHttpListsDefaultToLikesAndKeepExplicitLatestOrder() throws Exception {
        authenticate("hospital-owner");
        Map<VisitReviewInput.Target, String> older = new EnumMap<>(VisitReviewInput.Target.class);
        Map<VisitReviewInput.Target, String> newer = new EnumMap<>(VisitReviewInput.Target.class);
        for (int i = 0; i < 2; i++) {
            String visit = booking.create("user-a", "review-order-" + i, slot(0, i)).getString("id");
            booking.completeManagedReservation(visit, "complete-order-" + i);
            for (VisitReviewInput.Target target : List.of(HOSPITAL, DOCTOR)) {
                String review = booking
                    .submitReview("user-a", visit, new VisitReviewInput(target, 5, "정렬 확인"))
                    .getString("id");
                (i == 0 ? older : newer).put(target, review);
                mongo.updateFirst(
                    Query.query(Criteria.where("publicId").is(review)),
                    Update.update("createdAt", new Date((i + 1) * 1000)),
                    "reviews"
                );
                booking.likeReview("user-b", review, target, true);
                if (i == 0)
                    booking.likeReview("user-a", review, target, true);
                if (i == 0 && target == DOCTOR)
                    booking.likeReview("concurrent-0", review, target, true);
                mongo.updateMulti(
                    Query.query(Criteria.where("reviewId").is(visit + ":" + target)),
                    Update.update("createdAt", new Date((i + 1) * 1000)),
                    "reviewLikes"
                );
            }
        }
        var mvc = MockMvcBuilders.standaloneSetup(new BookingController(booking)).build();
        SecurityContextHolder.clearContext();
        for (VisitReviewInput.Target target : List.of(HOSPITAL, DOCTOR)) {
            mvc.perform(get("/api/hospitals/test-hospital/reviews").param("target", target.name()).param("size", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].id").value(older.get(target)))
                .andExpect(jsonPath("$.hasNext").value(true));
            mvc.perform(
                get("/api/hospitals/test-hospital/reviews")
                    .param("target", target.name())
                    .param("size", "1")
                    .param("sort", "LATEST")
            )
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].id").value(newer.get(target)));
            assertEquals(
                older.get(target),
                booking
                    .hospitalReviews("test-hospital", target, null, 0, 1)
                    .getList("items", Document.class)
                    .getFirst()
                    .getString("id")
            );
        }
        for (String scope : List.of("WRITTEN", "LIKED")) {
            authenticate(scope.equals("WRITTEN") ? "user-a" : "user-b");
            mvc.perform(get("/api/members/me/reviews").param("scope", scope).param("size", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].id").value(older.get(DOCTOR)))
                .andExpect(jsonPath("$.items[0].likeCount").value(3))
                .andExpect(jsonPath("$.hasNext").value(true));
            mvc.perform(get("/api/members/me/reviews").param("scope", scope).param("size", "1").param("sort", "LATEST"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].createdAt").value(new Date(2000).toInstant().toString()));
        }
    }

    @Test
    void individualDoctorPopularOrderCanUseTheIndexWithoutAnInMemorySort() {
        Document selection = new Document("hospitalId", "test-hospital")
            .append("doctorId", "doctor-0")
            .append("doctorRating", new Document("$exists", true));
        Document order = new Document("doctorLikeCount", -1).append("createdAt", -1).append("_id", -1);
        Document plan = mongo
            .getCollection("reviews")
            .find(selection)
            .sort(order)
            .limit(11)
            .hintString("doctor_reviews_popular_v1")
            .explain();
        String winning = plan.get("queryPlanner", Document.class).get("winningPlan", Document.class).toJson();
        assertTrue(winning.contains("doctor_reviews_popular_v1"));
        assertFalse(winning.contains("\"stage\": \"SORT\""));
    }

    @Test
    void concurrentLikesCountDistinctMembersAndRepeatedDeletesLeaveZeroTiedByTime() throws Exception {
        String hospital = "test-hospital";
        authenticate("hospital-owner");
        String visit = booking.create("user-b", "visit", slot(0, 1)).getString("id");
        booking.completeManagedReservation(visit, "complete");
        String review = booking.submitReview("user-b", visit, new VisitReviewInput(DOCTOR, 5, "후기")).getString("id");
        ExecutorService executor = Executors.newFixedThreadPool(4);
        try {
            CountDownLatch start = new CountDownLatch(1);
            List<Future<Document>> submissions = new ArrayList<>();
            for (String user : List.of("user-a", "user-b", "user-a", "user-b")) {
                submissions.add(
                    executor.submit(() -> {
                        start.await();
                        return booking.likeReview(user, review, DOCTOR, true);
                    })
                );
            }
            start.countDown();
            for (Future<Document> action : submissions)
                assertTrue(action.get(20, TimeUnit.SECONDS).getBoolean("likedByMe"));
            assertEquals(2, mongo.getCollection("reviewLikes").countDocuments());
            assertEquals(
                2L,
                booking
                    .hospitalReviews(hospital, DOCTOR, "doctor-0", "LIKES", 0, 1, "user-b")
                    .getList("items", Document.class)
                    .getFirst()
                    .getLong("likeCount")
            );
            assertEquals(1L, booking.likeReview("user-a", review, DOCTOR, false).getLong("likeCount"));
            assertEquals(0L, booking.likeReview("user-b", review, DOCTOR, false).getLong("likeCount"));
            assertEquals(0L, booking.likeReview("user-b", review, DOCTOR, false).getLong("likeCount"));
            assertFalse(mongo.findById(visit + ":DOCTOR", Document.class, "reviews").containsKey("doctorLikeCount"));
            mongo.insert(
                new Document("_id", "old")
                    .append("publicId", "older")
                    .append("hospitalId", hospital)
                    .append("doctorId", "doctor-0")
                    .append("doctorName", "동명이인")
                    .append("target", "DOCTOR")
                    .append("doctorRating", 5)
                    .append("comment", "")
                    .append("createdAt", new Date(1)),
                "reviews"
            );
            assertEquals(
                review,
                booking
                    .hospitalReviews(hospital, DOCTOR, "doctor-0", "LIKES", 0, 1, null)
                    .getList("items", Document.class)
                    .getFirst()
                    .getString("id")
            );
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void simultaneousSubmissionsPublishEachTargetAtMostOnce() throws Exception {
        String id = booking.create("user-a", "create", slot(0, 0)).getString("id");
        authenticate("hospital-owner");
        booking.completeManagedReservation(id, "complete");
        assertFalse(booking.reservations("user-a").getFirst().getBoolean("reviewSubmitted", false));
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(3);
        try {
            List<Future<Integer>> results = new ArrayList<>();
            for (VisitReviewInput.Target target : List.of(HOSPITAL, HOSPITAL, DOCTOR)) {
                results.add(
                    executor.submit(() -> {
                        start.await();
                        try {
                            booking.submitReview("user-a", id, new VisitReviewInput(target, 5, ""));
                            return 200;
                        } catch (ApiException e) {
                            return e.getStatus();
                        }
                    })
                );
            }
            start.countDown();
            assertEquals(
                Set.of(200, 409),
                Set.of(results.get(0).get(30, TimeUnit.SECONDS), results.get(1).get(30, TimeUnit.SECONDS))
            );
            assertEquals(200, results.get(2).get(30, TimeUnit.SECONDS));
            assertEquals(2, mongo.getCollection("reviews").countDocuments());
            assertTrue(booking.reservations("user-a").getFirst().getBoolean("reviewSubmitted", false));
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void personalAndRevokedHospitalAccountsCannotManageHospitalData() {
        authenticate("user-a");
        assertEquals(403, assertThrows(ApiException.class, () -> booking.managedDoctors()).getStatus());
        authenticate("hospital-owner");
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is("test-hospital")),
            new Update().set("status", "DISABLED"),
            "hospitals"
        );
        assertEquals(403, assertThrows(ApiException.class, () -> booking.managedDoctors()).getStatus());
        assertEquals(403, assertThrows(ApiException.class, () -> booking.createDoctor("이름", "01", "")).getStatus());
    }

    @Test
    void hospitalReservationResponseOnlyIncludesNeededPatientContact() {
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is("user-a")),
            new Update()
                .set("name", "예약 회원")
                .set("phone", "01012345678")
                .set("email", "private@example.com")
                .set("passwordHash", "private-hash"),
            "users"
        );
        booking.create("user-a", "create", slot(0, 0));
        authenticate("hospital-owner");
        Document view = booking.managedReservations(date, "RESERVED").getFirst();
        assertEquals("예약 회원", view.getString("patientName"));
        assertEquals("01012345678", view.getString("patientPhone"));
        assertFalse(view.containsKey("email"));
        assertFalse(view.containsKey("passwordHash"));
        assertFalse(view.containsKey("userId"));
    }

    @Test
    void doctorDepartmentCannotChangeWhileItHasFutureReservations() {
        authenticate("hospital-owner");
        String doctorId = doctors.getFirst().getString("id");
        String id = booking.create("user-a", "create", slot(0, 0)).getString("id");
        assertThrows(ApiException.class, () -> booking.editDoctor(doctorId, "이름", "05", "", true));
        booking.cancelManagedReservation(id, "cancel");
        assertEquals("05", booking.editDoctor(doctorId, "이름", "05", "", true).getString("departmentCode"));
    }

    @Test
    void hospitalAccountCannotReserveAsPatientAndPastSchedulesCannotBeEdited() {
        assertEquals(
            403,
            assertThrows(ApiException.class, () -> booking.create("hospital-owner", "create", slot(0, 0))).getStatus()
        );
        authenticate("hospital-owner");
        String id = slot(0, 0);
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is(id)),
            new Update().set("startAt", new Date(1)),
            "timeSlots"
        );
        assertThrows(ApiException.class, () -> booking.editManagedSlot(id, 2, false));
        assertEquals(4, mongo.findById(id, Document.class, "timeSlots").getInteger("capacity"));
    }

    private void seedOtherHospital() {
        mongo.insert(
            catalogHospital("other-hospital").append("userId", "other-owner").append("status", "ACTIVE"),
            "hospitals"
        );
        mongo.insert(
            new Document("_id", "other-doctor")
                .append("hospitalId", "other-hospital")
                .append("name", "다른 의료진")
                .append("departmentCode", "01")
                .append("departmentName", "내과")
                .append("sampleCode", "managed-other")
                .append("active", true)
                .append("isVirtual", false),
            "doctors"
        );
    }

    private void authenticate(String id) {
        UserPrincipal user = new UserPrincipal(mongo.findById(id, Document.class, "users"));
        SecurityContextHolder.getContext().setAuthentication(
            new UsernamePasswordAuthenticationToken(user, null, List.of())
        );
    }

    @Test
    void reservationPagesAreStableCompleteAndIsolatedFromOtherMembers() {
        for (int index = 0; index < 37; index++) {
            mongo.insert(
                pageReservation(
                    String.format("page-%02d", index),
                    "user-a",
                    "test-hospital",
                    "COMPLETED",
                    "2030-12-01T09:00:00Z"
                ),
                "reservations"
            );
        }
        mongo.insert(
            pageReservation("other-member", "user-b", "test-hospital", "COMPLETED", "2030-12-01T09:00:00Z"),
            "reservations"
        );
        Set<String> ids = new LinkedHashSet<>();
        for (int page = 0; page < 3; page++) {
            Document result = booking.reservations("user-a", null, null, "ALL", page, 15);
            assertEquals(37, ((Number) result.get("total")).intValue());
            assertEquals(3, ((Number) result.get("totalPages")).intValue());
            assertEquals(page, result.getInteger("page"));
            List<Document> items = result.getList("items", Document.class);
            assertEquals(page == 2 ? 7 : 15, items.size());
            for (Document item : items)
                assertTrue(ids.add(item.getString("id")), "pages must not repeat a reservation");
        }
        assertEquals(37, ids.size());
        assertEquals("page-36", ids.iterator().next());
        Document beyond = booking.reservations("user-a", null, null, null, 3, 15);
        assertTrue(beyond.getList("items", Document.class).isEmpty());
        assertEquals(37, ((Number) beyond.get("total")).intValue());
    }

    @Test
    void reservationRangeUsesSeoulInclusiveDatesAndCountsIgnoreOnlyTheStatusSelection() {
        mongo.insert(
            pageReservation("before", "user-a", "test-hospital", "COMPLETED", "2030-11-30T14:59:59Z"),
            "reservations"
        );
        mongo.insert(
            pageReservation("first", "user-a", "test-hospital", "COMPLETED", "2030-11-30T15:00:00Z"),
            "reservations"
        );
        mongo.insert(
            pageReservation("last", "user-a", "test-hospital", "CANCELED", "2030-12-01T14:59:59Z"),
            "reservations"
        );
        mongo.insert(
            pageReservation("next", "user-a", "test-hospital", "RESERVED", "2030-12-01T15:00:00Z"),
            "reservations"
        );
        Document result = booking.reservations("user-a", "2030-12-01", "2030-12-01", "COMPLETED", 0, 15);
        assertEquals(1, ((Number) result.get("total")).intValue());
        assertEquals(
            List.of("first"),
            result
                .getList("items", Document.class)
                .stream()
                .map(item -> item.getString("id"))
                .toList()
        );
        Document counts = result.get("statusCounts", Document.class);
        assertEquals(0, ((Number) counts.get("RESERVED")).intValue());
        assertEquals(1, ((Number) counts.get("COMPLETED")).intValue());
        assertEquals(1, ((Number) counts.get("CANCELED")).intValue());
        assertEquals(
            2,
            ((Number) booking.reservations("user-a", "2030-12-01", "2030-12-01", null, 0, 15).get("total")).intValue()
        );
    }

    @Test
    void hospitalReservationPagesKeepPatientAndReviewDetailsAndRejectInvalidFilters() throws Exception {
        mongo.insert(
            pageReservation("visible", "user-a", "test-hospital", "COMPLETED", "2030-12-01T09:00:00Z").append(
                "hospitalReviewSubmitted",
                true
            ),
            "reservations"
        );
        mongo.insert(
            pageReservation(
                "another-hospital",
                "user-a",
                "private-other-hospital",
                "COMPLETED",
                "2030-12-01T09:00:00Z"
            ),
            "reservations"
        );
        authenticate("hospital-owner");
        Document hospital = booking.managedReservations("2030-12-01", null, null, "ALL", 0, 15);
        assertEquals(1, ((Number) hospital.get("total")).intValue());
        assertEquals("visible", hospital.getList("items", Document.class).getFirst().getString("id"));
        assertTrue(hospital.getList("items", Document.class).getFirst().containsKey("patientName"));
        assertThrows(ApiException.class, () ->
            booking.managedReservations("2030-12-01", "2030-12-01", null, null, 0, 15)
        );
        for (String status : List.of("UNKNOWN", "reserved"))
            assertEquals(
                400,
                assertThrows(ApiException.class, () ->
                    booking.reservations("user-a", null, null, status, 0, 15)
                ).getStatus()
            );
        assertThrows(ApiException.class, () -> booking.reservations("user-a", null, null, null, -1, 15));
        assertThrows(ApiException.class, () -> booking.reservations("user-a", null, null, null, 0, 51));
        assertThrows(ApiException.class, () -> booking.reservations("user-a", "2030-12-02", "2030-12-01", null, 0, 15));
        assertThrows(ApiException.class, () -> booking.reservations("user-a", "2030-02-30", null, null, 0, 15));
        authenticate("user-a");
        var mvc = MockMvcBuilders.standaloneSetup(new BookingController(booking)).build();
        mvc.perform(get("/api/reservations").param("status", "COMPLETED").param("size", "1"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.items.length()").value(1))
            .andExpect(jsonPath("$.total").value(2))
            .andExpect(jsonPath("$.totalPages").value(2));
        Document personal = booking.reservations("user-a", null, null, null, 0, 15);
        Document reviewed = personal
            .getList("items", Document.class)
            .stream()
            .filter(item -> "visible".equals(item.getString("id")))
            .findFirst()
            .orElseThrow();
        assertTrue(reviewed.getBoolean("hospitalReviewSubmitted"));
        assertFalse(reviewed.getBoolean("doctorReviewSubmitted"));
    }

    private Document pageReservation(String id, String userId, String hospitalId, String status, String at) {
        return new Document("_id", id)
            .append("userId", userId)
            .append("hospitalId", hospitalId)
            .append("hospitalName", "시험 병원")
            .append("doctorId", "doctor-0")
            .append("doctorName", "의료진 0")
            .append("departmentCode", "01")
            .append("departmentName", "내과")
            .append("slotId", "page-slot-" + id)
            .append("status", status)
            .append("startAt", Date.from(java.time.Instant.parse(at)))
            .append("createdAt", new Date());
    }

    private Document catalogHospital(String id) {
        return new Document("_id", id)
            .append("storageVersion", 2)
            .append("provider", "HIRA")
            .append("externalId", id)
            .append("name", "갱신된 병원")
            .append("address", "서울 갱신 주소")
            .append("tel", "02-123-4567")
            .append("active", true)
            .append("basicFetchedAt", new Date())
            .append("departmentCodes", List.of("01"))
            .append("departments", List.of(new Document("code", "01").append("name", "내과")));
    }

    private String slot(int doctor, int number) {
        return booking.slots(doctors.get(doctor).getString("id"), date, false).get(number).getString("id");
    }

    private int count(String slot) {
        return mongo.findById(slot, Document.class, "timeSlots").getInteger("reservedCount");
    }
}
