package kr.dmu.hospital.auth;

import com.mongodb.ErrorCategory;
import com.mongodb.MongoWriteException;
import com.mongodb.client.MongoCollection;
import com.mongodb.client.model.IndexOptions;
import com.mongodb.client.model.UpdateOptions;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.time.Clock;
import java.time.Instant;
import java.util.Date;
import java.util.Enumeration;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import kr.dmu.hospital.common.ApiException;
import org.bson.Document;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.stereotype.Component;

/** Shared login limits. Only keyed hashes, counts and expiry times are stored. */
@Component
public class LoginAttemptLimiter implements ApplicationRunner {

    static final String COLLECTION = "login_attempt_limits";
    static final int WINDOW_SECONDS = 900;
    static final int ACCOUNT_ATTEMPTS = 30;
    static final int ACCOUNT_FAILURES = 10;
    static final int ADDRESS_ATTEMPTS = 150;
    static final int ADDRESS_FAILURES = 50;
    private final MongoCollection<Document> counts;
    private final byte[] secret;
    private final Clock clock;
    private final boolean trustVercelProxy;

    @Autowired
    public LoginAttemptLimiter(
        MongoTemplate mongo,
        @Value("${app.jwt-secret}") String secret,
        @Value("${LOGIN_TRUST_VERCEL_PROXY:false}") boolean trustVercelProxy
    ) {
        this(mongo, secret, Clock.systemUTC(), trustVercelProxy);
    }

    LoginAttemptLimiter(MongoTemplate mongo, String secret, Clock clock) {
        this(mongo, secret, clock, false);
    }

    LoginAttemptLimiter(MongoTemplate mongo, String secret, Clock clock, boolean trustVercelProxy) {
        this.counts = mongo.getCollection(COLLECTION);
        this.secret = secret.getBytes(StandardCharsets.UTF_8);
        this.clock = clock;
        this.trustVercelProxy = trustVercelProxy;
    }

    @Override
    public void run(ApplicationArguments args) {
        counts.createIndex(
            new Document("expiresAt", 1),
            new IndexOptions().name("login_attempt_expiry_v1").expireAfter(0L, TimeUnit.SECONDS)
        );
    }

    public Attempt begin(String kind, Map<String, Object> body, HttpServletRequest request) {
        String field = "HOSPITAL".equals(kind) ? "businessNumber" : "loginId";
        Object value = body == null ? null : body.get(field);
        String account = value instanceof String text && text.length() <= 200 ? text.trim() : "invalid";
        account = "HOSPITAL".equals(kind) ? account.replaceAll("[^0-9]", "") : account.toLowerCase(Locale.ROOT);
        String address = clientAddress(request, trustVercelProxy);
        long window = Math.floorDiv(clock.instant().getEpochSecond(), WINDOW_SECONDS);
        Instant expiresAt = Instant.ofEpochSecond((window + 1) * WINDOW_SECONDS);
        String addressKey = "address\n" + address;
        String accountKey = "account\n" + kind + "\n" + account;
        String addressFailures = counterId(window, "failures\n" + addressKey);
        String accountFailures = counterId(window, "failures\n" + accountKey);
        checkFailures(addressFailures, ADDRESS_FAILURES, expiresAt);
        checkFailures(accountFailures, ACCOUNT_FAILURES, expiresAt);
        // Address attempts bound storage even if a caller sends a different login ID each time.
        reserve(counterId(window, "attempts\n" + addressKey), ADDRESS_ATTEMPTS, expiresAt);
        reserve(counterId(window, "attempts\n" + accountKey), ACCOUNT_ATTEMPTS, expiresAt);
        return new Attempt(accountFailures, addressFailures, expiresAt);
    }

    public void failed(Attempt attempt, ApiException error) {
        if (error.getStatus() != 401)
            return;
        incrementFailure(attempt.accountFailures(), attempt.expiresAt());
        incrementFailure(attempt.addressFailures(), attempt.expiresAt());
    }

    private void checkFailures(String id, int limit, Instant expiresAt) {
        if (
            counts.find(new Document("_id", id).append("count", new Document("$gte", limit))).first() != null
        )
            throw limited(expiresAt);
    }

    private void reserve(String id, int limit, Instant expiresAt) {
        Document filter = new Document("_id", id).append("count", new Document("$lt", limit));
        Document increment = new Document("$inc", new Document("count", 1));
        Document upsert = new Document(increment).append(
            "$setOnInsert",
            new Document("expiresAt", Date.from(expiresAt))
        );
        try {
            counts.updateOne(filter, upsert, new UpdateOptions().upsert(true));
            return;
        } catch (MongoWriteException error) {
            if (error.getError().getCategory() != ErrorCategory.DUPLICATE_KEY)
                throw error;
        }
        if (counts.updateOne(filter, increment).getModifiedCount() == 1)
            return;
        throw limited(expiresAt);
    }

    private void incrementFailure(String id, Instant expiresAt) {
        Document filter = new Document("_id", id);
        Document increment = new Document("$inc", new Document("count", 1));
        Document upsert = new Document(increment).append(
            "$setOnInsert",
            new Document("expiresAt", Date.from(expiresAt))
        );
        try {
            counts.updateOne(filter, upsert, new UpdateOptions().upsert(true));
        } catch (MongoWriteException error) {
            if (error.getError().getCategory() != ErrorCategory.DUPLICATE_KEY)
                throw error;
            counts.updateOne(filter, increment);
        }
    }

    private ApiException limited(Instant expiresAt) {
        int retryAfter = (int) Math.max(1, expiresAt.getEpochSecond() - clock.instant().getEpochSecond());
        return new ApiException(429, "로그인 시도가 많아요. 잠시 후 다시 시도해 주세요.", retryAfter);
    }

    private String counterId(long window, String key) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret, "HmacSHA256"));
            return HexFormat.of().formatHex(
                mac.doFinal(("login-limits\n" + window + "\n" + key).getBytes(StandardCharsets.UTF_8))
            );
        } catch (GeneralSecurityException error) {
            throw new IllegalStateException("로그인 제한 식별값을 생성하지 못했습니다.", error);
        }
    }

    public record Attempt(String accountFailures, String addressFailures, Instant expiresAt) {}

    static String clientAddress(HttpServletRequest request, boolean trustVercelProxy) {
        if (trustVercelProxy) {
            Enumeration<String> values = request.getHeaders("x-vercel-forwarded-for");
            if (values != null && values.hasMoreElements()) {
                String address = normalizeAddress(values.nextElement());
                if (!values.hasMoreElements() && address != null)
                    return address;
            }
        }
        // Spring's ForwardedHeaderFilter can wrap getRemoteAddr(). Ignore untrusted Forwarded/XFF values.
        while (
            request instanceof HttpServletRequestWrapper wrapper &&
            wrapper.getRequest() instanceof HttpServletRequest original
        )
            request = original;
        String address = normalizeAddress(request.getRemoteAddr());
        return address == null ? "unknown" : address;
    }

    private static String normalizeAddress(String value) {
        if (value == null || value.length() > 45 || !value.equals(value.trim()))
            return null;
        if (!value.contains(":")) {
            if (!value.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}"))
                return null;
            String[] parts = value.split("\\.");
            StringBuilder normalized = new StringBuilder();
            for (String part : parts) {
                int number = Integer.parseInt(part);
                if (number > 255)
                    return null;
                if (!normalized.isEmpty())
                    normalized.append('.');
                normalized.append(number);
            }
            return normalized.toString();
        }
        if (!value.matches("[0-9a-fA-F:.]+"))
            return null;
        try {
            // A colon and only literal IP characters prevent hostname/DNS lookup.
            return InetAddress.getByName(value).getHostAddress();
        } catch (UnknownHostException error) {
            return null;
        }
    }
}
