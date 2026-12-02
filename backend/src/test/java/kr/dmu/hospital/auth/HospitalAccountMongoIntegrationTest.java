package kr.dmu.hospital.auth;

import com.mongodb.ConnectionString;
import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import com.mongodb.client.model.IndexOptions;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import kr.dmu.hospital.common.ApiException;
import kr.dmu.hospital.booking.BookingIndexes;
import kr.dmu.hospital.booking.BookingService;
import kr.dmu.hospital.member.MemberService;
import org.bson.Document;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.mongodb.MongoTransactionManager;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.oauth2.jwt.JwtException;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** Writes only a disposable database on a loopback replica set. */
@EnabledIfEnvironmentVariable(named = "MONGODB_TEST_URI", matches = ".+")
class HospitalAccountMongoIntegrationTest {

    private static final String NUMBER = "6911702710";
    private static final String YONSEI_NUMBER = "1108200472";
    private static final String PASSWORD = "HospitalTest2026!";
    private MongoClient client;
    private MongoTemplate mongo;
    private String database;
    private AuthService auth;
    private HospitalAccountService accounts;
    private ComwelClient comwel;
    private HospitalSignupCandidates candidates;
    private final Map<String, Document> apiSources = new HashMap<>();

    private void addSource(Document source) {
        source.putIfAbsent("postalCode", source.get("apiFields", Document.class).getString("postNo"));
        source.putIfAbsent("tel", "");
        apiSources.put(source.getString("_id"), source);
    }

    @BeforeEach
    void setUp() {
        String uri = System.getenv("MONGODB_TEST_URI");
        assertTrue(uri.startsWith("mongodb://"));
        for (String host : new ConnectionString(uri).getHosts())
            assertTrue(host.matches("(localhost|127\\.0\\.0\\.1|\\[::1\\])(:[0-9]+)?"));
        client = MongoClients.create(uri);
        database = "hospital_account_test_" + UUID.randomUUID().toString().replace("-", "");
        mongo = new MongoTemplate(client, database);
        new UserIndexes(mongo).run(new DefaultApplicationArguments(new String[0]));
        var passwords = new BCryptPasswordEncoder();
        auth = new AuthService(mongo, passwords, "hospital-account-local-test-secret-at-least-32-characters");
        comwel = mock(ComwelClient.class);
        when(comwel.lookup(NUMBER)).thenReturn(
            List.of(HospitalBusinessMatchTest.business(), HospitalBusinessMatchTest.business())
        );
        candidates = mock(HospitalSignupCandidates.class);
        when(candidates.find(anyList(), anyString())).thenAnswer(invocation -> {
            List<Map<String, String>> businesses = invocation.getArgument(0);
            String number = invocation.getArgument(1);
            Map<String, List<Map<String, String>>> byPost = new HashMap<>();
            for (var row : businesses) {
                if (number.equals(row.get("saeopjaDrno")))
                    byPost
                        .computeIfAbsent(row.get("post"), ignored -> new ArrayList<>())
                        .add(row);
            }
            var sources = apiSources
                .values()
                .stream()
                .filter(source -> byPost.containsKey(source.get("apiFields", Document.class).getString("postNo")))
                .map(Document::new)
                .toList();
            return HospitalSignupCandidates.match(byPost, number, sources);
        });
        accounts = new HospitalAccountService(
            mongo,
            passwords,
            auth,
            comwel,
            candidates,
            new MongoTransactionManager(mongo.getMongoDatabaseFactory())
        );
        addSource(HospitalBusinessMatchTest.hospital());
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
        if (mongo != null && database != null && database.startsWith("hospital_account_test_"))
            mongo.getDb().drop();
        if (client != null)
            client.close();
    }

    @Test
    void lookupThenSignupUsesOnlyServerBasicsWithoutEmailAndSupportsBusinessNumberLogin() {
        Map<String, Object> lookup = accounts.lookup(Map.of("businessNumber", "691-17-02710"));
        assertEquals(0, mongo.getCollection("hospitals").countDocuments());
        assertEquals(NUMBER, lookup.get("businessNumber"));
        assertFalse(lookup.containsKey("candidates"));
        assertFalse(lookup.containsKey("selectionToken"));
        assertEquals("", ((Document) lookup.get("hospital")).getString("tel"));
        Map<String, Object> body = registration(lookup);
        body.put("name", "변조 병원");
        body.put("address", "변조 주소");
        body.put("hospitalId", "other-hospital");
        body.put("email", "injected@example.com");
        body.put("role", "ADMIN");
        Map<String, Object> session = accounts.register(body);
        UserPrincipal principal = auth.authenticate((String) session.get("token"));
        assertEquals("HOSPITAL", principal.getRole());
        assertEquals("test-hospital", principal.getHospitalId());
        assertEquals(NUMBER, principal.getBusinessNumber());
        assertEquals("풍동든든한365의원", principal.getName());
        Document stored = mongo.findById(principal.getId(), Document.class, "users");
        assertFalse(stored.containsKey("email"));
        assertFalse(stored.containsKey("memberIdentityClaimed"));
        assertEquals("", stored.getString("phone"));
        assertNotEquals(PASSWORD, stored.getString("passwordHash"));
        Document registered = mongo.findById("test-hospital", Document.class, "hospitals");
        assertEquals(principal.getId(), registered.getString("userId"));
        assertEquals("ACTIVE", registered.getString("status"));
        assertEquals("10306", registered.getString("postalCode"));
        assertFalse(registered.containsKey("basicInformation"));
        assertEquals(2, registered.getInteger("storageVersion"));
        assertEquals(NUMBER, registered.getString("businessNumber"));
        assertEquals(apiSources.get("test-hospital").get("apiFields"), registered.get("apiFields"));
        assertEquals(List.of(), registered.get("departmentCodes"));
        assertEquals(1, mongo.getCollection("hospitals").countDocuments());
        verify(candidates, times(1)).find(anyList(), eq(NUMBER));
        assertEquals(0, mongo.getCollection(HospitalAccountService.VERIFICATIONS).countDocuments());
        var login = accounts.login(Map.of("businessNumber", "691-17-02710", "password", PASSWORD));
        assertEquals(principal.getId(), auth.authenticate((String) login.get("token")).getId());
        assertThrows(ApiException.class, () ->
            auth.login(Map.of("loginId", principal.getLoginId(), "password", PASSWORD))
        );
    }

    @Test
    void selectedHospitalPasswordMismatchUsesPasswordOnlyMessage() {
        var session = accounts.register(registration(accounts.lookup(Map.of("businessNumber", NUMBER))));
        UserPrincipal principal = auth.authenticate((String) session.get("token"));
        assertEquals(
            List.of("test-hospital"),
            loginCandidateIds(accounts.loginHospitals(Map.of("businessNumber", NUMBER)))
        );

        var error = assertThrows(ApiException.class, () ->
            accounts.login(
                Map.of("businessNumber", NUMBER, "hospitalId", "test-hospital", "password", "WrongHospitalPassword!")
            )
        );

        assertEquals(401, error.getStatus());
        assertEquals("비밀번호가 일치하지 않아요.", error.getMessage());
        assertFalse(mongo.findById(principal.getId(), Document.class, "users").containsKey("lastLoginAt"));
        var login = accounts.login(
            Map.of("businessNumber", NUMBER, "hospitalId", "test-hospital", "password", PASSWORD)
        );
        assertEquals(principal.getId(), auth.authenticate((String) login.get("token")).getId());
    }

    @ParameterizedTest
    @ValueSource(strings = { "missing", "inactive", "withdrawn", "unlinked" })
    void unavailableHospitalSelectionKeepsGenericLoginMessage(String state) {
        accounts.register(registration(accounts.lookup(Map.of("businessNumber", NUMBER))));
        String hospitalId = "test-hospital";
        Query hospital = Query.query(Criteria.where("_id").is(hospitalId));
        switch (state) {
            case "missing" -> hospitalId = "missing-hospital";
            case "inactive" -> mongo.updateFirst(hospital, new Update().set("status", "INACTIVE"), "hospitals");
            case "withdrawn" -> mongo.remove(hospital, "hospitals");
            case "unlinked" -> mongo.updateFirst(hospital, new Update().set("userId", "different-owner"), "hospitals");
            default -> fail("Unknown hospital state");
        }
        String selectedHospitalId = hospitalId;

        var error = assertThrows(ApiException.class, () ->
            accounts.login(
                Map.of("businessNumber", NUMBER, "hospitalId", selectedHospitalId, "password", "WrongHospitalPassword!")
            )
        );

        assertEquals(401, error.getStatus());
        assertEquals("사업자등록번호 또는 비밀번호가 맞지 않습니다.", error.getMessage());
    }

    @Test
    void duplicateHospitalCannotBeClaimedWithSecondPreviouslyIssuedProof() {
        var first = accounts.lookup(Map.of("businessNumber", NUMBER));
        var second = accounts.lookup(Map.of("businessNumber", NUMBER));
        accounts.register(registration(first));
        assertEquals(409, assertThrows(ApiException.class, () -> accounts.register(registration(second))).getStatus());
        assertEquals(
            409,
            assertThrows(ApiException.class, () -> accounts.lookup(Map.of("businessNumber", NUMBER))).getStatus()
        );
        assertEquals(1, mongo.getCollection("users").countDocuments());
        assertEquals(1, mongo.getCollection("hospitals").countDocuments());
    }

    @Test
    void administratorDeletionRequiresFreshLookupForRejoiningAndNeverRevivesOldSessionsOrSchedules() {
        new BookingIndexes(mongo).run(new DefaultApplicationArguments(new String[0]));
        var transactionManager = new MongoTransactionManager(mongo.getMongoDatabaseFactory());
        var booking = new BookingService(mongo, transactionManager);
        var members = new MemberService(mongo, booking, transactionManager, new BCryptPasswordEncoder());
        var firstLookup = accounts.lookup(Map.of("businessNumber", NUMBER));
        var unusedLookup = accounts.lookup(Map.of("businessNumber", NUMBER));
        var initialSession = accounts.register(registration(firstLookup));
        String oldToken = (String) initialSession.get("token");
        UserPrincipal oldAccount = auth.authenticate(oldToken);
        SecurityContextHolder.getContext().setAuthentication(
            new UsernamePasswordAuthenticationToken(oldAccount, null, List.of())
        );
        String doctorId = booking.createDoctor("기존 의료진", "01", "내과").getString("id");
        String date = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Seoul")).plusDays(3).toString();
        var slots = booking.createManagedSlots(doctorId, date, "09:00", "10:00", 30, 4);
        Document initialHospital = mongo.findById("test-hospital", Document.class, "hospitals");
        mongo.insert(new Document("_id", "admin").append("loginId", "admin").append("role", "ADMIN"), "users");
        members.delete("admin", oldAccount.getId());
        assertNull(mongo.findById("test-hospital", Document.class, "hospitals"));
        assertThrows(JwtException.class, () -> auth.authenticate(oldToken));
        assertEquals(
            401,
            assertThrows(ApiException.class, () ->
                accounts.login(Map.of("businessNumber", NUMBER, "password", PASSWORD))
            ).getStatus()
        );
        assertEquals(
            400,
            assertThrows(ApiException.class, () -> accounts.register(registration(unusedLookup))).getStatus()
        );
        var renewed = accounts.register(registration(accounts.lookup(Map.of("businessNumber", NUMBER))));
        UserPrincipal newAccount = auth.authenticate((String) renewed.get("token"));
        assertNotEquals(oldAccount.getId(), newAccount.getId());
        assertEquals("test-hospital", newAccount.getHospitalId());
        assertEquals(NUMBER, newAccount.getBusinessNumber());
        Document rejoined = mongo.findById("test-hospital", Document.class, "hospitals");
        assertEquals(initialHospital.getString("address"), rejoined.getString("address"));
        assertEquals(newAccount.getId(), rejoined.getString("userId"));
        assertThrows(JwtException.class, () -> auth.authenticate(oldToken));
        assertFalse(mongo.findById(doctorId, Document.class, "doctors").getBoolean("active"));
        for (Document slot : slots)
            assertTrue(mongo.findById(slot.getString("id"), Document.class, "timeSlots").getBoolean("closed"));
        assertTrue(booking.doctors("test-hospital", "01").isEmpty());
        assertEquals(
            409,
            assertThrows(ApiException.class, () -> accounts.lookup(Map.of("businessNumber", NUMBER))).getStatus()
        );
    }

    @Test
    void expiredAndForgedProofsFailAndValidProofKeepsOriginalApiSnapshot() {
        var lookup = accounts.lookup(Map.of("businessNumber", NUMBER));
        var forged = registration(lookup);
        forged.put("businessNumber", "0000000000");
        assertEquals(400, assertThrows(ApiException.class, () -> accounts.register(forged)).getStatus());
        mongo.updateFirst(
            new Query(),
            new Update().set("expiresAt", Date.from(Instant.now().minusSeconds(1))),
            HospitalAccountService.VERIFICATIONS
        );
        assertEquals(400, assertThrows(ApiException.class, () -> accounts.register(registration(lookup))).getStatus());
        var current = accounts.lookup(Map.of("businessNumber", NUMBER));
        apiSources.get("test-hospital").put("tel", "031-000-0000");
        assertEquals(0, mongo.getCollection("hospitals").countDocuments());
        accounts.register(registration(current));
        verify(candidates, times(2)).find(anyList(), eq(NUMBER));
        assertEquals("", mongo.findById("test-hospital", Document.class, "hospitals").getString("tel"));
    }

    @Test
    void unmatchedBusinessDoesNotIssueVerification() {
        when(comwel.lookup(NUMBER)).thenReturn(List.of());
        assertEquals(
            404,
            assertThrows(ApiException.class, () -> accounts.lookup(Map.of("businessNumber", NUMBER))).getStatus()
        );
        assertEquals(0, mongo.getCollection(HospitalAccountService.VERIFICATIONS).countDocuments());
    }

    @Test
    void buildingOnlyInsuranceAddressFindsTheNamedClinicAndReturnsItsCatalogAddress() {
        String number = "7849501821";
        String name = "풍동바른내과의원";
        String address = "경기도 고양시 일산동구 숲속마을1로 76, 힘찬프라자 6층 602-603호 (풍동)";
        var business = Map.of(
            "saeopjaDrno",
            number,
            "saeopjangNm",
            name,
            "post",
            "10305",
            "addr",
            "경기도 고양시 일산동구 숲속마을1로 76 (풍동, 힘찬프라자)"
        );
        when(comwel.lookup(number)).thenReturn(List.of(business, business));
        var catalog = new Document("_id", "bareun-clinic")
            .append("active", true)
            .append("name", name)
            .append("address", address)
            .append("apiFields", new Document("postNo", "10305"));
        addSource(catalog);
        addSource(
            new Document(catalog)
                .append("_id", "neighbor")
                .append("name", "풍동연세이비인후과의원")
                .append("address", "경기도 고양시 일산동구 숲속마을1로 76, (풍동, 힘찬프라자 303호)")
        );

        var lookup = accounts.lookup(Map.of("businessNumber", "784-95-01821"));
        Document hospital = (Document) lookup.get("hospital");
        assertEquals("bareun-clinic", hospital.getString("id"));
        assertEquals(name, hospital.getString("name"));
        assertEquals(address, hospital.getString("address"));
        assertEquals("10305", hospital.getString("postalCode"));
    }

    @Test
    void threeMatchingClinicsRemainSelectableUntilOneIsVerifiedAndRegistered() {
        var business = new HashMap<>(HospitalBusinessMatchTest.business());
        business.put("addr", "경기 고양시 일산동구 숲속마을로 48 4층");
        when(comwel.lookup(NUMBER)).thenReturn(List.of(business));
        addSource(
            HospitalBusinessMatchTest.hospital()
                .append("_id", "other-suite")
                .append("address", "경기 고양시 일산동구 숲속마을로 48 4층 402호")
        );
        String address = "경기 고양시 일산동구 숲속마을로 48 4층 403호";
        addSource(
            HospitalBusinessMatchTest.hospital()
                .append("_id", "third-suite")
                .append("address", address)
                .append("tel", "031-000-0403")
        );

        var lookup = accounts.lookup(Map.of("businessNumber", NUMBER));
        assertEquals(List.of("other-suite", "test-hospital", "third-suite"), candidateIds(lookup));
        assertEquals(0, mongo.getCollection("hospitals").countDocuments());
        assertEquals(NUMBER, lookup.get("businessNumber"));
        assertEquals(0, mongo.getCollection("users").countDocuments());
        Date originalExpiry = Date.from(Instant.now().plusSeconds(75));
        mongo.updateFirst(
            new Query(),
            new Update().set("expiresAt", originalExpiry),
            HospitalAccountService.VERIFICATIONS
        );
        var selected = accounts.select(selection(lookup, "third-suite"));
        Document proof = mongo.findOne(
            Query.query(Criteria.where("hospitalId").is("third-suite")),
            Document.class,
            HospitalAccountService.VERIFICATIONS
        );
        assertNotNull(proof);
        assertEquals(originalExpiry, proof.getDate("expiresAt"));
        var basic = (Map<?, ?>) selected.get("hospital");
        assertEquals("third-suite", basic.get("id"));
        assertEquals("풍동든든한365의원", basic.get("name"));
        assertEquals(address, basic.get("address"));
        assertEquals("10306", basic.get("postalCode"));
        assertEquals("031-000-0403", basic.get("tel"));
        assertNotEquals(lookup.get("selectionToken"), selected.get("verificationToken"));
        assertThrows(ApiException.class, () -> accounts.select(selection(lookup, "other-suite")));
        var form = registration(selected);
        form.put("hospitalId", "other-suite");
        form.put("address", "다른 주소");
        var session = accounts.register(form);
        assertEquals("third-suite", auth.authenticate((String) session.get("token")).getHospitalId());
        Document saved = mongo.findById("third-suite", Document.class, "hospitals");
        assertEquals(address, saved.getString("address"));
    }

    @Test
    void yonseiMedicalCenterOffersBothCatalogHospitalsAndDoesNotOfferAnUnrelatedNeighbor() {
        yonseiHospitals();
        String road = "서울특별시 서대문구 연세로 50-1, (신촌동)";

        var lookup = accounts.lookup(Map.of("businessNumber", "110-82-00472"));
        assertEquals(List.of("dental", "severance"), candidateIds(lookup));
        var selected = accounts.select(selection(lookup, "dental"));
        var basic = (Map<?, ?>) selected.get("hospital");
        assertEquals("연세대학교치과대학치과병원", basic.get("name"));
        assertEquals(road, basic.get("address"));
        assertEquals("03722", basic.get("postalCode"));
    }

    @Test
    void sharedBusinessCanRegisterEachMatchedHospitalAndKeepsLegacyAccountAndLoginSelection() {
        yonseiHospitals();
        var first = accounts.select(selection(accounts.lookup(Map.of("businessNumber", YONSEI_NUMBER)), "dental"));
        var duplicate = accounts.select(selection(accounts.lookup(Map.of("businessNumber", YONSEI_NUMBER)), "dental"));
        var firstSession = accounts.register(registration(first));
        UserPrincipal dental = auth.authenticate((String) firstSession.get("token"));
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is(dental.getId())),
            new Update().set("loginId", "hospital:" + YONSEI_NUMBER),
            "users"
        );
        var remaining = accounts.lookup(Map.of("businessNumber", "110-82-00472"));
        assertVerifiedHospital(remaining, "severance");
        Document proof = mongo.findOne(
            Query.query(Criteria.where("hospitalId").is("severance")),
            Document.class,
            HospitalAccountService.VERIFICATIONS
        );
        assertEquals(Set.of("dental", "severance"), Set.copyOf(proof.getList("matchedHospitalIds", String.class)));
        var secondSession = accounts.register(registration(remaining));
        UserPrincipal severance = auth.authenticate((String) secondSession.get("token"));
        assertNotEquals(dental.getId(), severance.getId());
        assertEquals("hospital:" + YONSEI_NUMBER + ":severance", severance.getLoginId());
        assertEquals(
            409,
            assertThrows(ApiException.class, () -> accounts.register(registration(duplicate))).getStatus()
        );
        assertEquals(
            409,
            assertThrows(ApiException.class, () -> accounts.lookup(Map.of("businessNumber", YONSEI_NUMBER))).getStatus()
        );
        assertEquals(2, mongo.getCollection("hospitals").countDocuments());
        var choices = accounts.loginHospitals(Map.of("businessNumber", "110-82-00472"));
        assertEquals(Set.of("businessNumber", "candidates"), choices.keySet());
        assertEquals(List.of("dental", "severance"), loginCandidateIds(choices));
        assertEquals(
            400,
            assertThrows(ApiException.class, () ->
                accounts.login(Map.of("businessNumber", YONSEI_NUMBER, "password", PASSWORD))
            ).getStatus()
        );
        for (UserPrincipal user : List.of(dental, severance)) {
            var session = accounts.login(
                Map.of("businessNumber", YONSEI_NUMBER, "hospitalId", user.getHospitalId(), "password", PASSWORD)
            );
            assertEquals(user.getId(), auth.authenticate((String) session.get("token")).getId());
        }
        assertEquals(
            401,
            assertThrows(ApiException.class, () ->
                accounts.login(Map.of("businessNumber", YONSEI_NUMBER, "hospitalId", "neighbor", "password", PASSWORD))
            ).getStatus()
        );
        assertEquals(
            401,
            assertThrows(ApiException.class, () ->
                accounts.login(Map.of("businessNumber", NUMBER, "hospitalId", "dental", "password", PASSWORD))
            ).getStatus()
        );
    }

    @Test
    void remainingDirectMatchIsVerifiedImmediatelyAfterAnotherHospitalRegisters() {
        addSource(HospitalBusinessMatchTest.hospital().append("_id", "second"));
        var choices = accounts.lookup(Map.of("businessNumber", NUMBER));
        assertEquals(List.of("second", "test-hospital"), candidateIds(choices));
        accounts.register(registration(accounts.select(selection(choices, "test-hospital"))));
        var remaining = accounts.lookup(Map.of("businessNumber", NUMBER));
        assertVerifiedHospital(remaining, "second");
        var session = accounts.register(registration(remaining));
        assertEquals("second", auth.authenticate((String) session.get("token")).getHospitalId());
        assertEquals(2, mongo.getCollection("hospitals").countDocuments());
    }

    @Test
    void onlyAffiliatedHospitalIsVerifiedWithoutAChoiceAndKeepsSingleHospitalPermission() {
        yonseiHospitals();
        apiSources.remove("severance");
        var lookup = accounts.lookup(Map.of("businessNumber", YONSEI_NUMBER));
        assertVerifiedHospital(lookup, "dental");
        Document proof = mongo.findOne(
            Query.query(Criteria.where("hospitalId").is("dental")),
            Document.class,
            HospitalAccountService.VERIFICATIONS
        );
        assertEquals(List.of("dental"), proof.getList("matchedHospitalIds", String.class));
        accounts.register(registration(lookup));
        assertEquals(
            409,
            assertThrows(ApiException.class, () -> accounts.lookup(Map.of("businessNumber", YONSEI_NUMBER))).getStatus()
        );
    }

    @Test
    void loginHospitalChoicesOnlyExposeActiveLinkedHospitalsAndPasswordNeverFallsBack() {
        yonseiHospitals();
        assertEquals(
            404,
            assertThrows(ApiException.class, () ->
                accounts.loginHospitals(Map.of("businessNumber", YONSEI_NUMBER))
            ).getStatus()
        );
        var dental = registerYonsei("dental", PASSWORD);
        String otherPassword = "DifferentHospital2026!";
        var severance = registerYonsei("severance", otherPassword);
        assertEquals(
            401,
            assertThrows(ApiException.class, () ->
                accounts.login(Map.of("businessNumber", YONSEI_NUMBER, "hospitalId", "severance", "password", PASSWORD))
            ).getStatus()
        );
        assertEquals(
            401,
            assertThrows(ApiException.class, () ->
                accounts.login(
                    Map.of("businessNumber", YONSEI_NUMBER, "hospitalId", "dental", "password", otherPassword)
                )
            ).getStatus()
        );
        assertEquals(
            401,
            assertThrows(ApiException.class, () ->
                accounts.login(Map.of("businessNumber", YONSEI_NUMBER, "hospitalId", "", "password", PASSWORD))
            ).getStatus()
        );
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is("dental")),
            new Update().set("status", "INACTIVE"),
            "hospitals"
        );
        assertEquals(
            List.of("severance"),
            loginCandidateIds(accounts.loginHospitals(Map.of("businessNumber", YONSEI_NUMBER)))
        );
        assertEquals(
            401,
            assertThrows(ApiException.class, () ->
                accounts.login(Map.of("businessNumber", YONSEI_NUMBER, "hospitalId", "dental", "password", PASSWORD))
            ).getStatus()
        );
        assertEquals(
            severance.getId(),
            auth
                .authenticate(
                    (String) accounts
                        .login(Map.of("businessNumber", YONSEI_NUMBER, "password", otherPassword))
                        .get("token")
                )
                .getId()
        );
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is("severance")),
            new Update().set("userId", "missing-owner"),
            "hospitals"
        );
        assertEquals(
            404,
            assertThrows(ApiException.class, () ->
                accounts.loginHospitals(Map.of("businessNumber", YONSEI_NUMBER))
            ).getStatus()
        );
    }

    @Test
    void legacyAndSingleHospitalProofsCannotAuthorizeASecondHospitalAndClientFlagsAreIgnored() {
        yonseiHospitals();
        var legacy = accounts.select(selection(accounts.lookup(Map.of("businessNumber", YONSEI_NUMBER)), "severance"));
        mongo.updateFirst(
            Query.query(Criteria.where("hospitalId").is("severance")),
            new Update().unset("matchedHospitalIds"),
            HospitalAccountService.VERIFICATIONS
        );
        registerYonsei("dental", PASSWORD);
        var body = registration(legacy);
        body.put("matchedHospitalIds", List.of("dental", "severance"));
        body.put("multipleHospitals", true);
        assertEquals(409, assertThrows(ApiException.class, () -> accounts.register(body)).getStatus());
        apiSources.get("dental").put("active", false);
        assertEquals(
            409,
            assertThrows(ApiException.class, () -> accounts.lookup(Map.of("businessNumber", YONSEI_NUMBER))).getStatus()
        );
        assertEquals(1, mongo.getCollection("hospitals").countDocuments());
    }

    @Test
    void legacySelectionProofDoesNotGainMultiHospitalPermissionWhenSelected() {
        yonseiHospitals();
        var legacy = accounts.lookup(Map.of("businessNumber", YONSEI_NUMBER));
        mongo.updateMulti(new Query(), new Update().unset("matchedHospitalIds"), HospitalAccountService.VERIFICATIONS);
        registerYonsei("dental", PASSWORD);
        assertEquals(
            409,
            assertThrows(ApiException.class, () -> accounts.select(selection(legacy, "severance"))).getStatus()
        );
    }

    @RepeatedTest(3)
    void concurrentSingleHospitalProofsCannotCreateTwoAccountsForOneBusiness() throws Exception {
        var first = accounts.lookup(Map.of("businessNumber", NUMBER));
        apiSources.get("test-hospital").put("active", false);
        addSource(HospitalBusinessMatchTest.hospital().append("_id", "second"));
        var second = accounts.lookup(Map.of("businessNumber", NUMBER));
        apiSources.get("test-hospital").put("active", true);
        assertEquals(List.of(200, 409), concurrentRegistrations(first, second));
        assertEquals(1, mongo.getCollection("users").countDocuments());
        assertEquals(1, mongo.getCollection("hospitals").countDocuments());
    }

    @RepeatedTest(3)
    void concurrentAuthorizedSharedBusinessClaimsRegisterBothDistinctHospitals() throws Exception {
        yonseiHospitals();
        var first = accounts.select(selection(accounts.lookup(Map.of("businessNumber", YONSEI_NUMBER)), "dental"));
        var second = accounts.select(selection(accounts.lookup(Map.of("businessNumber", YONSEI_NUMBER)), "severance"));
        assertEquals(List.of(200, 200), concurrentRegistrations(first, second));
        assertEquals(2, mongo.getCollection("users").countDocuments());
        assertEquals(2, mongo.getCollection("hospitals").countDocuments());
    }

    @Test
    void concurrentProofsForTheSameHospitalStillCreateOneAccount() throws Exception {
        yonseiHospitals();
        var first = accounts.select(selection(accounts.lookup(Map.of("businessNumber", YONSEI_NUMBER)), "dental"));
        var second = accounts.select(selection(accounts.lookup(Map.of("businessNumber", YONSEI_NUMBER)), "dental"));
        assertEquals(List.of(200, 409), concurrentRegistrations(first, second));
        assertEquals(1, mongo.getCollection("users").countDocuments());
        assertEquals(1, mongo.getCollection("hospitals").countDocuments());
    }

    @ParameterizedTest
    @ValueSource(booleans = { false, true })
    void competingRegistrationWaitsForASlowBusinessClaimTransaction(boolean multipleHospitals) throws Exception {
        Map<String, Object> first;
        Map<String, Object> second;
        if (multipleHospitals) {
            yonseiHospitals();
            first = accounts.select(selection(accounts.lookup(Map.of("businessNumber", YONSEI_NUMBER)), "dental"));
            second = accounts.select(selection(accounts.lookup(Map.of("businessNumber", YONSEI_NUMBER)), "severance"));
        } else {
            first = accounts.lookup(Map.of("businessNumber", NUMBER));
            apiSources.get("test-hospital").put("active", false);
            addSource(HospitalBusinessMatchTest.hospital().append("_id", "second"));
            second = accounts.lookup(Map.of("businessNumber", NUMBER));
            apiSources.get("test-hospital").put("active", true);
        }
        // Both templates use the same factory so their real writes join each thread's Mongo transaction.
        var leadingMongo = spy(new MongoTemplate(mongo.getMongoDatabaseFactory(), mongo.getConverter()));
        var competingMongo = spy(new MongoTemplate(mongo.getMongoDatabaseFactory(), mongo.getConverter()));
        var leadingHasLock = new CountDownLatch(1);
        var competitorAttemptsLock = new CountDownLatch(1);
        doAnswer(invocation -> {
            leadingHasLock.countDown();
            assertTrue(
                competitorAttemptsLock.await(10, TimeUnit.SECONDS),
                "Competing registration did not attempt the business claim."
            );
            // Simulate a slow database write while the first transaction still owns the business claim.
            Thread.sleep(200);
            return invocation.callRealMethod();
        })
            .when(leadingMongo)
            .insert(any(Document.class), eq("hospitals"));
        doAnswer(invocation -> {
            competitorAttemptsLock.countDown();
            return invocation.callRealMethod();
        })
            .when(competingMongo)
            .upsert(any(Query.class), any(Update.class), eq(HospitalAccountService.BUSINESS_CLAIMS));
        var manager = new MongoTransactionManager(mongo.getMongoDatabaseFactory());
        var leadingAccounts = new HospitalAccountService(
            leadingMongo,
            new BCryptPasswordEncoder(),
            auth,
            comwel,
            candidates,
            manager
        );
        var competingAccounts = new HospitalAccountService(
            competingMongo,
            new BCryptPasswordEncoder(),
            auth,
            comwel,
            candidates,
            manager
        );
        var executor = Executors.newFixedThreadPool(2);
        try {
            Future<Integer> leading = executor.submit(() -> registrationStatus(leadingAccounts, first));
            assertTrue(
                leadingHasLock.await(10, TimeUnit.SECONDS),
                "Leading registration did not acquire the business claim."
            );
            Future<Integer> competing = executor.submit(() -> registrationStatus(competingAccounts, second));
            assertEquals(200, leading.get(30, TimeUnit.SECONDS));
            assertEquals(multipleHospitals ? 200 : 409, competing.get(30, TimeUnit.SECONDS));
            assertEquals(multipleHospitals ? 2 : 1, mongo.getCollection("users").countDocuments());
            assertEquals(multipleHospitals ? 2 : 1, mongo.getCollection("hospitals").countDocuments());
        } finally {
            competitorAttemptsLock.countDown();
            executor.shutdownNow();
            assertTrue(
                executor.awaitTermination(10, TimeUnit.SECONDS),
                "Registration workers did not stop before database cleanup."
            );
        }
    }

    @Test
    void indexMigrationPreservesLegacyAccountsAndRemovesOnlyBusinessNumberUniqueness() {
        yonseiHospitals();
        var dental = registerYonsei("dental", PASSWORD);
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is(dental.getId())),
            new Update().set("loginId", "hospital:" + YONSEI_NUMBER),
            "users"
        );
        Document before = mongo.findById(dental.getId(), Document.class, "users");
        mongo
            .getCollection("hospitals")
            .createIndex(
                new Document("businessNumber", 1),
                new IndexOptions().unique(true).name("hospital_registration_business_v1")
            );
        for (int i = 0; i < 2; i++)
            new UserIndexes(mongo).run(new DefaultApplicationArguments(new String[0]));
        assertEquals(before, mongo.findById(dental.getId(), Document.class, "users"));
        List<Document> registrationIndexes = mongo.getCollection("hospitals").listIndexes().into(new ArrayList<>());
        assertTrue(
            registrationIndexes
                .stream()
                .noneMatch(index -> "hospital_registration_business_v1".equals(index.getString("name")))
        );
        assertTrue(
            registrationIndexes
                .stream()
                .anyMatch(index -> "hospital_registration_business_status_v2".equals(index.getString("name")))
        );
        assertTrue(
            registrationIndexes
                .stream()
                .anyMatch(
                    index ->
                        "hospital_registration_owner_v1".equals(index.getString("name")) &&
                        Boolean.TRUE.equals(index.getBoolean("unique"))
                )
        );
        registerYonsei("severance", PASSWORD);
        assertThrows(DuplicateKeyException.class, () ->
            mongo.insert(
                new Document(before).append("_id", "duplicate-owner").append("loginId", "different-login"),
                "users"
            )
        );
        assertEquals(2, mongo.getCollection("users").countDocuments());
    }

    @ParameterizedTest
    @ValueSource(booleans = { false, true })
    void sharedBusinessPasswordChangeAndDeletionOnlyAffectTheSelectedHospital(boolean withdrawal) {
        yonseiHospitals();
        var dental = registerYonsei("dental", PASSWORD);
        var unusedSeveranceProof = accounts.lookup(Map.of("businessNumber", YONSEI_NUMBER));
        assertVerifiedHospital(unusedSeveranceProof, "severance");
        var severance = registerYonsei("severance", PASSWORD);
        String severanceToken = (String) accounts
            .login(Map.of("businessNumber", YONSEI_NUMBER, "hospitalId", "severance", "password", PASSWORD))
            .get("token");
        SecurityContextHolder.getContext().setAuthentication(
            new UsernamePasswordAuthenticationToken(dental, null, List.of())
        );
        auth.changePassword(Map.of("currentPassword", PASSWORD, "newPassword", "DentalOnly2026!"));
        assertEquals(severance.getId(), auth.authenticate(severanceToken).getId());
        assertEquals(
            401,
            assertThrows(ApiException.class, () ->
                accounts.login(Map.of("businessNumber", YONSEI_NUMBER, "hospitalId", "dental", "password", PASSWORD))
            ).getStatus()
        );
        new BookingIndexes(mongo).run(new DefaultApplicationArguments(new String[0]));
        var manager = new MongoTransactionManager(mongo.getMongoDatabaseFactory());
        var members = new MemberService(
            mongo,
            new BookingService(mongo, manager),
            manager,
            new BCryptPasswordEncoder()
        );
        mongo.insert(new Document("_id", "admin").append("loginId", "admin").append("role", "ADMIN"), "users");
        if (withdrawal)
            members.withdraw(dental.getId(), "DentalOnly2026!");
        else
            members.delete("admin", dental.getId());
        assertEquals(severance.getId(), auth.authenticate(severanceToken).getId());
        assertEquals(
            List.of("severance"),
            loginCandidateIds(accounts.loginHospitals(Map.of("businessNumber", YONSEI_NUMBER)))
        );
        assertNotNull(
            mongo.findOne(
                Query.query(Criteria.where("hospitalId").is("severance")),
                Document.class,
                HospitalAccountService.VERIFICATIONS
            )
        );
        assertEquals(
            409,
            assertThrows(ApiException.class, () -> accounts.register(registration(unusedSeveranceProof))).getStatus()
        );
        assertVerifiedHospital(accounts.lookup(Map.of("businessNumber", YONSEI_NUMBER)), "dental");
    }

    @Test
    void choiceIsBoundToLookupNumberAndOfferedIdsAndCannotBeUsedForRegistration() {
        addSource(HospitalBusinessMatchTest.hospital().append("_id", "second"));
        var lookup = accounts.lookup(Map.of("businessNumber", NUMBER));
        addSource(HospitalBusinessMatchTest.hospital().append("_id", "added-later"));
        var premature = Map.<String, Object>of(
            "businessNumber",
            NUMBER,
            "password",
            PASSWORD,
            "verificationToken",
            lookup.get("selectionToken")
        );
        assertEquals(400, assertThrows(ApiException.class, () -> accounts.register(premature)).getStatus());
        var wrongNumber = selection(lookup, "second");
        wrongNumber.put("businessNumber", "0000000000");
        assertEquals(400, assertThrows(ApiException.class, () -> accounts.select(wrongNumber)).getStatus());
        assertEquals(
            400,
            assertThrows(ApiException.class, () -> accounts.select(selection(lookup, "added-later"))).getStatus()
        );
        assertEquals(0, mongo.getCollection("users").countDocuments());
        var chosen = accounts.select(selection(lookup, "second"));
        var wrongType = selection(lookup, "second");
        wrongType.put("selectionToken", chosen.get("verificationToken"));
        assertEquals(400, assertThrows(ApiException.class, () -> accounts.select(wrongType)).getStatus());
        assertEquals(
            400,
            assertThrows(ApiException.class, () -> accounts.select(selection(lookup, "second"))).getStatus()
        );
    }

    @Test
    void expiredChoiceRequiresNewLookupAndFreshChoiceUsesOriginalApiSnapshot() {
        addSource(HospitalBusinessMatchTest.hospital().append("_id", "second"));
        var expired = accounts.lookup(Map.of("businessNumber", NUMBER));
        mongo.updateFirst(
            new Query(),
            new Update().set("expiresAt", Date.from(Instant.now().minusSeconds(5))),
            HospitalAccountService.VERIFICATIONS
        );
        assertEquals(
            400,
            assertThrows(ApiException.class, () -> accounts.select(selection(expired, "second"))).getStatus()
        );
        var fresh = accounts.lookup(Map.of("businessNumber", NUMBER));
        apiSources.get("second").put("address", "경기도 고양시 일산동구 숲속마을로 49");
        var selected = accounts.select(selection(fresh, "second"));
        assertEquals(
            HospitalBusinessMatchTest.hospital().getString("address"),
            ((Document) selected.get("hospital")).getString("address")
        );
        verify(candidates, times(2)).find(anyList(), eq(NUMBER));
        assertEquals(0, mongo.getCollection("users").countDocuments());
    }

    @Test
    void concurrentChoicesIssueOneProofForTheWinningHospital() throws Exception {
        addSource(HospitalBusinessMatchTest.hospital().append("_id", "second"));
        var lookup = accounts.lookup(Map.of("businessNumber", NUMBER));
        var start = new CyclicBarrier(2);
        List<String> confirmed = new ArrayList<>();
        try (var executor = Executors.newFixedThreadPool(2)) {
            List<Future<String>> requests = new ArrayList<>();
            for (String id : List.of("test-hospital", "second")) {
                requests.add(
                    executor.submit(() -> {
                        start.await(10, TimeUnit.SECONDS);
                        try {
                            var result = accounts.select(selection(lookup, id));
                            assertEquals(id, ((Map<?, ?>) result.get("hospital")).get("id"));
                            return id;
                        } catch (ApiException error) {
                            assertEquals(400, error.getStatus());
                            return null;
                        }
                    })
                );
            }
            for (var request : requests) {
                String hospitalId = request.get(30, TimeUnit.SECONDS);
                if (hospitalId != null)
                    confirmed.add(hospitalId);
            }
        }
        assertEquals(1, confirmed.size());
        var proofs = mongo.findAll(Document.class, HospitalAccountService.VERIFICATIONS);
        assertEquals(1, proofs.size());
        assertEquals(confirmed.getFirst(), proofs.getFirst().getString("hospitalId"));
    }

    @Test
    void hospitalClaimedAfterLookupIsRejectedAndIsOmittedFromTheNextList() {
        addSource(HospitalBusinessMatchTest.hospital().append("_id", "second"));
        addSource(HospitalBusinessMatchTest.hospital().append("_id", "third"));
        var lookup = accounts.lookup(Map.of("businessNumber", NUMBER));
        mongo.insert(
            new Document("_id", "second")
                .append("businessNumber", "0123456789")
                .append("status", "ACTIVE")
                .append("userId", "existing-owner"),
            "hospitals"
        );
        assertEquals(
            409,
            assertThrows(ApiException.class, () -> accounts.select(selection(lookup, "second"))).getStatus()
        );
        var fresh = accounts.lookup(Map.of("businessNumber", NUMBER));
        assertEquals(List.of("test-hospital", "third"), candidateIds(fresh));
    }

    @ParameterizedTest
    @ValueSource(booleans = { true, false })
    void buildingOnlyInsuranceRowCannotOverrideAConflictingSuite(boolean buildingOnlyFirst) {
        String address = "경기 고양시 일산동구 숲속마을로 48";
        Map<String, String> buildingOnly = new HashMap<>(HospitalBusinessMatchTest.business());
        buildingOnly.put("addr", address);
        Map<String, String> differentSuite = new HashMap<>(buildingOnly);
        differentSuite.put("addr", address + " 4층 402호");
        when(comwel.lookup(NUMBER)).thenReturn(
            buildingOnlyFirst ? List.of(buildingOnly, differentSuite) : List.of(differentSuite, buildingOnly)
        );

        var error = assertThrows(ApiException.class, () -> accounts.lookup(Map.of("businessNumber", NUMBER)));
        assertTrue(error.getStatus() == 404 || error.getStatus() == 409);
        assertEquals(0, mongo.getCollection(HospitalAccountService.VERIFICATIONS).countDocuments());
    }

    @Test
    void lookupFindsCatalogHospitalWithItsFoundationNameInACrowdedPostcode() {
        String number = HospitalBusinessMatchTest.SEOUL_ST_MARY_NUMBER;
        var business = HospitalBusinessMatchTest.seoulStMaryBusiness();
        when(comwel.lookup(number)).thenReturn(List.of(business, business));
        for (int i = 0; i < 30; i++) {
            Document neighbor = HospitalBusinessMatchTest.seoulStMaryHospital()
                .append("_id", "neighbor-" + i)
                .append("name", "이웃의원" + i);
            addSource(neighbor);
        }
        Document catalog = HospitalBusinessMatchTest.seoulStMaryHospital();
        addSource(catalog);

        var result = accounts.lookup(Map.of("businessNumber", number));
        Document hospital = (Document) result.get("hospital");
        assertEquals(catalog.getString("_id"), hospital.getString("id"));
        assertEquals("가톨릭대학교서울성모병원", hospital.getString("name"));
        assertEquals("06591", hospital.getString("postalCode"));
    }

    @Test
    void lookupUsesCatalogSpacingAndBranchNameAndPreservesTheOriginalRecord() {
        String catalogName = "의료법인 샘물의료재단 새봄의원 동부분원";
        Map<String, String> business = new HashMap<>(HospitalBusinessMatchTest.business());
        business.put("saeopjangNm", "새봄의원동부분원");
        when(comwel.lookup(NUMBER)).thenReturn(List.of(business));
        apiSources.get("test-hospital").put("name", catalogName);

        var result = accounts.lookup(Map.of("businessNumber", NUMBER));
        Document hospital = (Document) result.get("hospital");
        assertEquals("새봄의원 동부분원", hospital.getString("name"));
        Document original = apiSources.get("test-hospital");
        assertEquals(0, mongo.getCollection("hospitals").countDocuments());
        assertEquals(catalogName, original.getString("name"));
    }

    @Test
    void exactNameAndFoundationNameAtTheSameAddressOfferBothCatalogIds() {
        String number = HospitalBusinessMatchTest.SEOUL_ST_MARY_NUMBER;
        var business = HospitalBusinessMatchTest.seoulStMaryBusiness();
        when(comwel.lookup(number)).thenReturn(List.of(business));
        addSource(HospitalBusinessMatchTest.seoulStMaryHospital());
        addSource(
            HospitalBusinessMatchTest.seoulStMaryHospital()
                .append("_id", "test-exact-name")
                .append("name", business.get("saeopjangNm"))
        );

        var lookup = accounts.lookup(Map.of("businessNumber", number));
        assertEquals(List.of("test-exact-name", "test-seoul-st-mary"), candidateIds(lookup));
    }

    @Test
    void signupStoresFacilityNameWhileKeepingOfficialApiNameAndVerifiedSourceIntact() {
        String official = "의료법인 샘물의료재단 풍동든든한365의원";
        Document source = apiSources.get("test-hospital");
        source.put("name", official);
        source.get("apiFields", Document.class).put("yadmNm", official);
        var lookup = accounts.lookup(Map.of("businessNumber", NUMBER));
        accounts.register(registration(lookup));
        Document saved = mongo.findById("test-hospital", Document.class, "hospitals");
        assertEquals("풍동든든한365의원", saved.getString("name"));
        assertEquals(official, saved.get("apiFields", Document.class).getString("yadmNm"));
        assertEquals(official, source.getString("name"));
        Document owner = mongo.findById(saved.getString("userId"), Document.class, "users");
        assertEquals("풍동든든한365의원", owner.getString("name"));
        assertEquals("test-hospital", owner.getString("hospitalId"));
        var candidates = (List<Document>) accounts.loginHospitals(Map.of("businessNumber", NUMBER)).get("candidates");
        assertEquals("풍동든든한365의원", candidates.getFirst().getString("name"));
    }

    @Test
    void hospitalPasswordChangesInvalidateOldTokensAndRevokedRegistrationInvalidatesNewToken() {
        var session = accounts.register(registration(accounts.lookup(Map.of("businessNumber", NUMBER))));
        String oldToken = (String) session.get("token");
        UserPrincipal principal = auth.authenticate(oldToken);
        SecurityContextHolder.getContext().setAuthentication(
            new UsernamePasswordAuthenticationToken(principal, null, List.of())
        );
        String changedPassword = " DifferentHospital2026! ";
        var updated = auth.changePassword(Map.of("currentPassword", PASSWORD, "newPassword", changedPassword));
        assertThrows(JwtException.class, () -> auth.authenticate(oldToken));
        assertEquals(principal.getId(), auth.authenticate((String) updated.get("token")).getId());
        var signedIn = accounts.login(Map.of("businessNumber", NUMBER, "password", changedPassword));
        assertEquals(principal.getId(), auth.authenticate((String) signedIn.get("token")).getId());
        assertEquals(
            401,
            assertThrows(ApiException.class, () ->
                accounts.login(Map.of("businessNumber", NUMBER, "password", changedPassword.trim()))
            ).getStatus()
        );
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is("test-hospital")),
            new Update().set("status", "INACTIVE"),
            "hospitals"
        );
        assertThrows(JwtException.class, () -> auth.authenticate((String) updated.get("token")));
        assertEquals(
            401,
            assertThrows(ApiException.class, () ->
                accounts.login(Map.of("businessNumber", NUMBER, "password", changedPassword))
            ).getStatus()
        );
    }

    @Test
    void hospitalPhoneDoesNotTakeOverPersonalDuplicateChecksOrStartupMigration() {
        apiSources.get("test-hospital").put("tel", "0319030119");
        accounts.register(registration(accounts.lookup(Map.of("businessNumber", NUMBER))));
        auth.register(
            TestContactProofs.signup(
                mongo,
                Map.of(
                    "loginId",
                    "hospital_" + NUMBER,
                    "password",
                    PASSWORD,
                    "name",
                    "개인",
                    "email",
                    "person@example.com",
                    "phone",
                    "0319030119"
                )
            )
        );
        new UserIndexes(mongo).run(new DefaultApplicationArguments(new String[0]));
        Document hospital = mongo.findOne(Query.query(Criteria.where("role").is("HOSPITAL")), Document.class, "users");
        assertFalse(hospital.containsKey("memberIdentityClaimed"));
        assertEquals("0319030119", hospital.getString("phone"));
        assertEquals(2, mongo.getCollection("users").countDocuments());
    }

    private void yonseiHospitals() {
        var business = Map.of(
            "saeopjaDrno",
            YONSEI_NUMBER,
            "saeopjangNm",
            "연세대학교의료원",
            "post",
            "03722",
            "addr",
            "서울특별시 서대문구  연세로 50-1 (신촌동) 연세의료원건물 종합관 인사팀",
            "gyEopjongNm",
            "일반 병원"
        );
        when(comwel.lookup(YONSEI_NUMBER)).thenReturn(List.of(business, business));
        Document hospital = new Document("_id", "severance")
            .append("name", "연세대학교의과대학세브란스병원")
            .append("address", "서울특별시 서대문구 연세로 50-1, (신촌동)")
            .append("active", true)
            .append("apiFields", new Document("postNo", "03722"));
        addSource(hospital);
        addSource(new Document(hospital).append("_id", "dental").append("name", "연세대학교치과대학치과병원"));
        addSource(new Document(hospital).append("_id", "neighbor").append("name", "다른대학교치과대학치과병원"));
    }

    private UserPrincipal registerYonsei(String hospitalId, String password) {
        var lookup = accounts.lookup(Map.of("businessNumber", YONSEI_NUMBER));
        var selected = lookup.containsKey("hospital") ? lookup : accounts.select(selection(lookup, hospitalId));
        assertVerifiedHospital(selected, hospitalId);
        var body = registration(selected);
        body.put("password", password);
        return auth.authenticate((String) accounts.register(body).get("token"));
    }

    private void assertVerifiedHospital(Map<String, Object> lookup, String hospitalId) {
        assertEquals(Set.of("businessNumber", "hospital", "verificationToken"), lookup.keySet());
        assertEquals(hospitalId, ((Document) lookup.get("hospital")).getString("id"));
        assertTrue(((String) lookup.get("verificationToken")).matches("[A-Za-z0-9_-]{43}"));
    }

    private List<Integer> concurrentRegistrations(
        Map<String, Object> first,
        Map<String, Object> second
    ) throws Exception {
        var start = new CyclicBarrier(2);
        List<Integer> statuses = new ArrayList<>();
        try (var executor = Executors.newFixedThreadPool(2)) {
            List<Future<Integer>> requests = new ArrayList<>();
            for (var lookup : List.of(first, second))
                requests.add(
                    executor.submit(() -> {
                        start.await(10, TimeUnit.SECONDS);
                        try {
                            accounts.register(registration(lookup));
                            return 200;
                        } catch (ApiException error) {
                            return error.getStatus();
                        }
                    })
                );
            for (var request : requests)
                statuses.add(request.get(30, TimeUnit.SECONDS));
        }
        return statuses.stream().sorted().toList();
    }

    private int registrationStatus(HospitalAccountService service, Map<String, Object> lookup) {
        try {
            service.register(registration(lookup));
            return 200;
        } catch (ApiException error) {
            return error.getStatus();
        }
    }

    private List<String> loginCandidateIds(Map<String, Object> result) {
        List<?> candidates = assertInstanceOf(List.class, result.get("candidates"));
        for (var candidate : candidates)
            assertEquals(Set.of("id", "name", "address", "postalCode", "tel"), ((Map<?, ?>) candidate).keySet());
        return candidates
            .stream()
            .map(item -> (String) ((Map<?, ?>) item).get("id"))
            .sorted()
            .toList();
    }

    private List<String> candidateIds(Map<String, Object> lookup) {
        assertFalse(lookup.containsKey("verificationToken"));
        assertFalse(lookup.containsKey("hospital"));
        assertFalse(((String) lookup.get("selectionToken")).isBlank());
        List<?> candidates = assertInstanceOf(List.class, lookup.get("candidates"));
        for (var record : candidates) {
            assertEquals(Set.of("id", "name", "address", "postalCode", "tel"), ((Map<?, ?>) record).keySet());
        }
        return candidates
            .stream()
            .map(item -> (String) ((Map<?, ?>) item).get("id"))
            .sorted()
            .toList();
    }

    private Map<String, Object> selection(Map<String, Object> lookup, String hospitalId) {
        return new HashMap<>(
            Map.of(
                "businessNumber",
                lookup.get("businessNumber"),
                "selectionToken",
                lookup.get("selectionToken"),
                "hospitalId",
                hospitalId
            )
        );
    }

    private Map<String, Object> registration(Map<String, Object> lookup) {
        return new HashMap<>(
            Map.of(
                "businessNumber",
                lookup.get("businessNumber"),
                "password",
                PASSWORD,
                "verificationToken",
                lookup.get("verificationToken")
            )
        );
    }
}
