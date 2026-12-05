package kr.dmu.hospital.auth;

import static org.junit.jupiter.api.Assertions.*;

import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import kr.dmu.hospital.common.ApiException;
import org.bson.Document;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.mock.web.MockHttpServletRequest;

@EnabledIfEnvironmentVariable(
    named = "MONGODB_TEST_URI",
    matches = "^mongodb://(?:127\\.0\\.0\\.1|localhost)(?::\\d+)?/.*$"
)
class LoginAttemptLimiterMongoTest {

    private static final String SECRET = "test-only-login-limit-secret-at-least-32-characters";
    private MongoClient client;
    private MongoTemplate mongo;
    private String database;
    private final Clock clock = Clock.fixed(Instant.parse("2030-11-20T12:00:00Z"), ZoneOffset.UTC);

    @BeforeEach
    void setUp() {
        client = MongoClients.create(System.getenv("MONGODB_TEST_URI"));
        database = "hospital_login_limit_test_" + UUID.randomUUID().toString().replace("-", "");
        mongo = new MongoTemplate(client, database);
        limiter(clock).run(new DefaultApplicationArguments(new String[0]));
    }

    @AfterEach
    void tearDown() {
        if (mongo != null && database != null && database.matches("hospital_login_limit_test_[a-f0-9]{32}"))
            mongo
            .getDb()
            .drop();
        if (client != null)
            client.close();
    }

    @Test
    void normalizedAccountFailuresSurviveRestartAndDifferentClientAddresses() {
        for (int index = 0; index < LoginAttemptLimiter.ACCOUNT_FAILURES; index++) {
            LoginAttemptLimiter instance = limiter(clock);
            var attempt = instance.begin(
                "PERSONAL",
                Map.of("loginId", index % 2 == 0 ? " Member " : "member"),
                request("192.0.2." + (index + 1))
            );
            instance.failed(attempt, new ApiException(401, "wrong password"));
        }
        ApiException error = assertThrows(ApiException.class, () ->
            limiter(clock).begin("PERSONAL", Map.of("loginId", "MEMBER"), request("192.0.2.100"))
        );
        assertEquals(429, error.getStatus());
        assertEquals(900, error.getRetryAfter());
        assertDoesNotThrow(() ->
            limiter(clock).begin("PERSONAL", Map.of("loginId", "another"), request("192.0.2.100"))
        );
    }

    @Test
    void addressFailureLimitIsSharedByPersonalAndHospitalLogin() {
        for (int index = 0; index < LoginAttemptLimiter.ADDRESS_FAILURES; index++) {
            String kind = index % 2 == 0 ? "PERSONAL" : "HOSPITAL";
            Map<String, Object> body = Map.of(
                "loginId",
                "member-" + index,
                "businessNumber",
                "12345678" + String.format("%02d", index)
            );
            LoginAttemptLimiter instance = limiter(clock);
            instance.failed(instance.begin(kind, body, request("192.0.2.10")), new ApiException(401, "wrong password"));
        }
        assertEquals(
            429,
            assertThrows(ApiException.class, () ->
                limiter(clock).begin("PERSONAL", Map.of("loginId", "fresh-member"), request("192.0.2.10"))
            ).getStatus()
        );
        assertDoesNotThrow(() ->
            limiter(clock).begin("PERSONAL", Map.of("loginId", "fresh-member"), request("192.0.2.11"))
        );
    }

    @Test
    void concurrentFirstAttemptsAreAtomicallyBoundedAcrossInstances() throws Exception {
        CountDownLatch start = new CountDownLatch(1);
        List<Future<Boolean>> calls = new ArrayList<>();
        LoginAttemptLimiter first = limiter(clock);
        LoginAttemptLimiter second = limiter(clock);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int index = 0; index < 64; index++) {
                LoginAttemptLimiter instance = index % 2 == 0 ? first : second;
                calls.add(
                    pool.submit(() -> {
                        assertTrue(start.await(5, TimeUnit.SECONDS));
                        try {
                            instance.begin("HOSPITAL", Map.of("businessNumber", "123-45-67890"), request("192.0.2.20"));
                            return true;
                        } catch (ApiException error) {
                            assertEquals(429, error.getStatus());
                            return false;
                        }
                    })
                );
            }
            start.countDown();
            int accepted = 0;
            for (Future<Boolean> call : calls)
                if (call.get(20, TimeUnit.SECONDS)) accepted++;
            assertEquals(LoginAttemptLimiter.ACCOUNT_ATTEMPTS, accepted);
        }
    }

    @Test
    void addressAttemptLimitBoundsRotatingAccountNamesEvenWithoutFailedPasswords() {
        LoginAttemptLimiter instance = limiter(clock);
        for (int index = 0; index < LoginAttemptLimiter.ADDRESS_ATTEMPTS; index++)
            instance.begin(
            "PERSONAL",
            Map.of("loginId", "member-" + index),
            request("192.0.2.30")
        );
        assertEquals(
            429,
            assertThrows(ApiException.class, () ->
                instance.begin("PERSONAL", Map.of("loginId", "new-member"), request("192.0.2.30"))
            ).getStatus()
        );
        assertEquals(
            LoginAttemptLimiter.ADDRESS_ATTEMPTS + 1,
            mongo.getCollection(LoginAttemptLimiter.COLLECTION).countDocuments()
        );
    }

    @Test
    void nextWindowWorksBeforeTtlCleanupAndNoPersonalInformationIsPersisted() {
        LoginAttemptLimiter instance = limiter(clock);
        for (int index = 0; index < LoginAttemptLimiter.ACCOUNT_ATTEMPTS; index++) {
            var attempt = instance.begin("PERSONAL", Map.of("loginId", "private-member"), request("192.0.2.40"));
            instance.failed(attempt, new ApiException(400, "invalid input"));
        }
        assertThrows(ApiException.class, () ->
            instance.begin("PERSONAL", Map.of("loginId", "private-member"), request("192.0.2.40"))
        );
        Clock next = Clock.fixed(clock.instant().plusSeconds(900), ZoneOffset.UTC);
        assertDoesNotThrow(() ->
            limiter(next).begin("PERSONAL", Map.of("loginId", "private-member"), request("192.0.2.40"))
        );
        for (Document counter : mongo.getCollection(LoginAttemptLimiter.COLLECTION).find()) {
            assertEquals(Set.of("_id", "count", "expiresAt"), counter.keySet());
            assertTrue(counter.getString("_id").matches("[a-f0-9]{64}"));
            assertFalse(counter.toJson().contains("private-member"));
            assertFalse(counter.toJson().contains("192.0.2.40"));
            assertTrue(counter.getDate("expiresAt").compareTo(Date.from(clock.instant().plusSeconds(900))) >= 0);
        }
        Document ttl = mongo
            .getCollection(LoginAttemptLimiter.COLLECTION)
            .listIndexes()
            .into(new ArrayList<>())
            .stream()
            .filter(item -> "login_attempt_expiry_v1".equals(item.getString("name")))
            .findFirst()
            .orElseThrow();
        assertEquals(0, ((Number) ttl.get("expireAfterSeconds")).longValue());
    }

    private LoginAttemptLimiter limiter(Clock at) {
        return new LoginAttemptLimiter(mongo, SECRET, at);
    }

    private MockHttpServletRequest request(String address) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr(address);
        return request;
    }
}
