package kr.dmu.hospital.auth;

import com.mongodb.ConnectionString;
import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import java.text.Normalizer;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import kr.dmu.hospital.common.ApiErrorHandler;
import kr.dmu.hospital.common.ApiException;
import org.bson.Document;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.data.mongodb.MongoTransactionManager;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Synthetic SMS provider receipts and disposable loopback databases only. */
@EnabledIfEnvironmentVariable(named = "MONGODB_TEST_URI", matches = ".+")
class LoginIdRecoveryMongoTest {

    private static final String PHONE = "01012345678";
    private static final String NAME = "홍 길동";
    private MongoClient client;
    private MongoTemplate mongo;
    private String database;
    private ContactVerificationService verification;
    private FirebasePhoneVerifier phones;
    private AuthService auth;
    private MockMvc mvc;
    private final AtomicReference<Instant> time = new AtomicReference<>();

    @BeforeEach
    void setup() {
        String uri = System.getenv("MONGODB_TEST_URI");
        assertTrue(uri.startsWith("mongodb://"));
        for (String host : new ConnectionString(uri).getHosts())
            assertTrue(host.matches("(localhost|127\\.0\\.0\\.1|\\[::1\\])(:[0-9]+)?"));
        client = MongoClients.create(uri);
        database = "login_id_recovery_test_" + UUID.randomUUID().toString().replace("-", "");
        mongo = new MongoTemplate(client, database);
        new UserIndexes(mongo).run(new DefaultApplicationArguments(new String[0]));
        time.set(Instant.now());
        Clock clock = mock(Clock.class);
        when(clock.instant()).thenAnswer(ignored -> time.get());
        phones = mock(FirebasePhoneVerifier.class);
        when(phones.verify(anyString())).thenAnswer(ignored ->
            new FirebasePhoneVerifier.PhoneIdentity("firebase-user", PHONE, time.get())
        );
        verification = new ContactVerificationService(
            mongo,
            mock(VerificationMailSender.class),
            phones,
            "public-api-key",
            "test.firebaseapp.com",
            "test",
            clock
        );
        auth = new AuthService(
            mongo,
            new BCryptPasswordEncoder(),
            "login-id-recovery-test-secret-at-least-32-characters",
            new MongoTransactionManager(mongo.getMongoDatabaseFactory()),
            verification
        );
        mvc = MockMvcBuilders.standaloneSetup(
            new AuthController(auth, mock(LoginAttemptLimiter.class)),
            new ContactVerificationController(verification)
        )
            .setControllerAdvice(new ApiErrorHandler())
            .build();
    }

    @AfterEach
    void cleanup() {
        SecurityContextHolder.clearContext();
        if (mongo != null && database != null && database.startsWith("login_id_recovery_test_"))
            mongo.getDb().drop();
        if (client != null)
            client.close();
    }

    @ParameterizedTest
    @ValueSource(strings = { "LOCAL", "LEGACY", "GOOGLE", "KAKAO" })
    void completedPersonalAccountsReturnOnlyTheAppropriateLoginInformation(String provider) throws Exception {
        Document member = member("actual-login", provider.equals("LEGACY") ? null : provider);
        Document before = new Document(member);
        var confirmed = confirm();
        assertEquals(3, confirmed.size());
        assertEquals(PHONE, confirmed.get("contact"));
        assertFalse(confirmed.containsKey("authProvider"));
        assertFalse(confirmed.containsKey("existingAuthProvider"));
        String proof = (String) confirmed.get("verificationToken");
        var response = mvc
            .perform(
                post("/api/auth/login-id/find")
                    .contentType("application/json")
                    .content(new Document(form(NAME, PHONE, proof)).toJson())
            )
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.authProvider").value(provider.equals("LEGACY") ? "LOCAL" : provider))
            .andExpect(jsonPath("$.token").doesNotExist())
            .andExpect(jsonPath("$.email").doesNotExist())
            .andExpect(jsonPath("$.phone").doesNotExist())
            .andExpect(jsonPath("$.userId").doesNotExist());
        if (List.of("LOCAL", "LEGACY").contains(provider))
            response.andExpect(
                jsonPath("$.loginId").value("actual-login")
            );
        else
            response.andExpect(jsonPath("$.loginId").doesNotExist());
        assertNull(receipt(proof));
        assertEquals(before, mongo.findById(member.getString("_id"), Document.class, "users"));
        assertEquals(
            400,
            assertThrows(ApiException.class, () -> auth.findLoginId(form(NAME, PHONE, proof))).getStatus()
        );
    }

    @Test
    void namesAndPhonesUseSignupNormalizationIncludingLegacyNamesWithoutNormalizedField() {
        String registered = "홍\u00a0길동";
        Document account = member("normalization", "LOCAL").append(
            "name",
            Normalizer.normalize(registered, Normalizer.Form.NFD)
        );
        mongo.save(account, "users");
        assertFalse(account.containsKey("nameNormalized"));
        assertEquals(
            "normalization",
            auth.findLoginId(form("  홍   길동  ", "010-1234-5678", freshProof())).get("loginId")
        );
        mongo.save(account.append("name", "Alice Smith"), "users");
        assertEquals("normalization", auth.findLoginId(form("  ALICE  SMITH ", PHONE, freshProof())).get("loginId"));
    }

    @Test
    void mismatchedNameConsumesTheProofAndCannotBeRetriedWithTheCorrectName() {
        member("actual-login", "LOCAL");
        String proof = freshProof();
        ApiException mismatch = assertThrows(ApiException.class, () ->
            auth.findLoginId(form("다른 이름", PHONE, proof))
        );
        assertEquals(400, mismatch.getStatus());
        assertNull(receipt(proof));
        assertEquals(
            400,
            assertThrows(ApiException.class, () -> auth.findLoginId(form(NAME, PHONE, proof))).getStatus()
        );
        assertEquals("actual-login", auth.findLoginId(form(NAME, PHONE, freshProof())).get("loginId"));
    }

    @Test
    void absentAccountsAndMismatchedNamesHaveTheSameResponseAfterVerification() {
        String absentProof = freshProof();
        ApiException absent = assertThrows(ApiException.class, () -> auth.findLoginId(form(NAME, PHONE, absentProof)));
        assertNull(receipt(absentProof));
        member("actual-login", "LOCAL");
        String mismatchProof = freshProof();
        ApiException mismatch = assertThrows(ApiException.class, () ->
            auth.findLoginId(form("다른 이름", PHONE, mismatchProof))
        );
        assertEquals(absent.getStatus(), mismatch.getStatus());
        assertEquals(absent.getMessage(), mismatch.getMessage());
        assertNull(receipt(mismatchProof));
    }

    @Test
    void missingInvalidExpiredWrongPurposeAndWrongContactProofsCannotRevealAccounts() throws Exception {
        member("actual-login", "LOCAL");
        mvc.perform(
            post("/api/auth/login-id/find")
                .contentType("application/json")
                .content(new Document("name", NAME).append("phone", PHONE).toJson())
        )
            .andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.loginId").doesNotExist())
            .andExpect(jsonPath("$.authProvider").doesNotExist());
        for (String proof : List.of(
            "forged-token",
            TestContactProofs.seed(mongo, "SIGNUP", "PHONE", PHONE, "", 0),
            TestContactProofs.seed(mongo, "PASSWORD_RESET", "PHONE", PHONE, "actual-login", 0),
            TestContactProofs.seed(mongo, "LOGIN_ID_RECOVERY", "EMAIL", PHONE, "", 0),
            TestContactProofs.seed(mongo, "LOGIN_ID_RECOVERY", "PHONE", "01087654321", "", 0),
            TestContactProofs.seed(mongo, "LOGIN_ID_RECOVERY", "PHONE", PHONE, "actual-login", 0),
            TestContactProofs.seed(mongo, "LOGIN_ID_RECOVERY", "PHONE", PHONE, "", 1)
        )) {
            assertEquals(
                400,
                assertThrows(ApiException.class, () -> auth.findLoginId(form(NAME, PHONE, proof))).getStatus()
            );
        }
        String expired = freshProof();
        time.set(time.get().plusSeconds(601));
        assertEquals(
            400,
            assertThrows(ApiException.class, () -> auth.findLoginId(form(NAME, PHONE, expired))).getStatus()
        );
        assertNotNull(receipt(expired));
    }

    @Test
    void aProofForOnePhoneCannotBeUsedForAnotherPhoneOrAnotherAction() {
        member("actual-login", "LOCAL");
        String proof = freshProof();
        assertEquals(
            400,
            assertThrows(ApiException.class, () -> auth.findLoginId(form(NAME, "01087654321", proof))).getStatus()
        );
        for (String purpose : List.of("SIGNUP", "PASSWORD_RESET", "PASSWORD_CHANGE", "WITHDRAWAL")) {
            assertEquals(
                400,
                assertThrows(ApiException.class, () ->
                    verification.consume(proof, purpose, "PHONE", PHONE, "", 0)
                ).getStatus()
            );
        }
        assertNotNull(receipt(proof));
        assertEquals("actual-login", auth.findLoginId(form(NAME, PHONE, proof)).get("loginId"));
    }

    @ParameterizedTest
    @ValueSource(strings = { "HOSPITAL", "ADMIN", "TEMPORARY", "PENDING_GOOGLE", "PENDING_KAKAO", "UNKNOWN" })
    void recoveryIgnoresNonPersonalTemporaryAndIncompleteAccounts(String kind) {
        Document account = member("restricted", "LOCAL");
        if (List.of("ADMIN", "HOSPITAL").contains(kind))
            account.put("role", kind);
        else if (kind.equals("TEMPORARY"))
            account.put("testUser", true);
        else if (kind.startsWith("PENDING_")) {
            account.put("authProvider", kind.substring("PENDING_".length()));
            account.put("profileComplete", false);
        } else
            account.put("authProvider", "UNKNOWN");
        mongo.save(account, "users");
        String proof = freshProof();
        assertEquals(
            400,
            assertThrows(ApiException.class, () -> auth.findLoginId(form(NAME, PHONE, proof))).getStatus()
        );
        assertNull(receipt(proof));
    }

    @Test
    void ambiguousAccountsDoNotPickAnArbitraryLoginId() {
        member("first-login", "LOCAL");
        member("second-login", "GOOGLE");
        String proof = freshProof();
        assertEquals(
            400,
            assertThrows(ApiException.class, () -> auth.findLoginId(form(NAME, PHONE, proof))).getStatus()
        );
        assertNull(receipt(proof));
    }

    @Test
    void recoveryConfirmationUsesTheSignedPhoneAndCannotReplayAuthenticationAcrossPurposes() {
        member("actual-login", "LOCAL");
        var confirmed = verification.confirmPhone(
            Map.of(
                "purpose",
                "LOGIN_ID_RECOVERY",
                "idToken",
                "provider-token",
                "phone",
                "01087654321",
                "name",
                "다른 이름"
            )
        );
        assertEquals(PHONE, confirmed.get("contact"));
        assertEquals(3, confirmed.size());
        assertEquals(
            400,
            assertThrows(ApiException.class, () ->
                verification.confirmPhone(Map.of("purpose", "LOGIN_ID_RECOVERY", "idToken", "refreshed-provider-token"))
            ).getStatus()
        );
        assertEquals(
            400,
            assertThrows(ApiException.class, () ->
                verification.confirmPhone(Map.of("purpose", "SIGNUP", "idToken", "provider-token"))
            ).getStatus()
        );
        assertEquals(
            "actual-login",
            auth.findLoginId(form(NAME, PHONE, (String) confirmed.get("verificationToken"))).get("loginId")
        );
    }

    @Test
    void invalidProviderAuthenticationCannotIssueARecoveryProof() {
        when(phones.verify(anyString())).thenThrow(new ApiException(400, "Invalid phone authentication"));
        assertEquals(400, assertThrows(ApiException.class, this::confirm).getStatus());
        assertEquals(0, mongo.getCollection(ContactVerificationService.PROOFS).countDocuments());
        assertEquals(0, mongo.getCollection(ContactVerificationService.PHONE_RECEIPTS).countDocuments());
    }

    @Test
    void recoveryProofIssuanceIsLimitedPerVerifiedPhoneAndResetsInTheNextWindow() {
        time.set(Instant.ofEpochSecond((Instant.now().getEpochSecond() / 900) * 900 + 1));
        for (int i = 0; i < 5; i++)
            freshProof();
        time.set(time.get().plusSeconds(1));
        assertEquals(429, assertThrows(ApiException.class, this::confirm).getStatus());
        assertEquals(5, mongo.getCollection(ContactVerificationService.PROOFS).countDocuments());
        assertEquals(5, mongo.getCollection(ContactVerificationService.PHONE_RECEIPTS).countDocuments());
        time.set(time.get().plusSeconds(900));
        assertNotNull(confirm().get("verificationToken"));
    }

    @Test
    void simultaneousRecoveryRequestsCanUseTheProofOnlyOnce() throws Exception {
        member("actual-login", "LOCAL");
        String proof = freshProof();
        var ready = new CyclicBarrier(2);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit(() -> findAtOnce(ready, proof));
            var second = pool.submit(() -> findAtOnce(ready, proof));
            assertNotEquals(first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS));
        }
        assertNull(receipt(proof));
    }

    private boolean findAtOnce(CyclicBarrier ready, String proof) throws Exception {
        ready.await(5, TimeUnit.SECONDS);
        try {
            assertEquals("actual-login", auth.findLoginId(form(NAME, PHONE, proof)).get("loginId"));
            return true;
        } catch (ApiException expected) {
            assertEquals(400, expected.getStatus());
            return false;
        }
    }

    private Document member(String id, String provider) {
        Document account = new Document("_id", id)
            .append("loginId", id)
            .append("name", NAME)
            .append("phone", PHONE)
            .append("role", "USER")
            .append("authProvider", provider)
            .append("profileComplete", true)
            .append("tokenVersion", 0)
            .append("email", id + "@example.com");
        return mongo.insert(account, "users");
    }

    private Map<String, Object> confirm() {
        return verification.confirmPhone(Map.of("purpose", "LOGIN_ID_RECOVERY", "idToken", "provider-token"));
    }

    private String freshProof() {
        time.set(time.get().plusSeconds(1));
        return (String) confirm().get("verificationToken");
    }

    private static Map<String, Object> form(String name, String phone, String token) {
        return Map.of("name", name, "phone", phone, "phoneVerificationToken", token);
    }

    private Document receipt(String token) {
        return mongo.findById(SocialLoginTickets.hash(token), Document.class, ContactVerificationService.PROOFS);
    }
}
