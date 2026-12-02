package kr.dmu.hospital.auth;

import com.mongodb.MongoException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;
import kr.dmu.hospital.common.ApiException;
import kr.dmu.hospital.integration.HospitalStorage;
import org.bson.Document;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.mongodb.MongoTransactionManager;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class HospitalAccountService {

    public static final String REGISTRATIONS = "hospitals";
    public static final String VERIFICATIONS = "hospitalSignupVerifications";
    public static final String BUSINESS_CLAIMS = "hospitalBusinessClaims";
    private static final int TRANSACTION_RETRIES = 8;
    private final MongoTemplate mongo;
    private final PasswordEncoder passwords;
    private final AuthService auth;
    private final ComwelClient comwel;
    private final HospitalSignupCandidates signupCandidates;
    private final TransactionTemplate transaction;
    private final SecureRandom random = new SecureRandom();

    public HospitalAccountService(
        MongoTemplate mongo,
        PasswordEncoder passwords,
        AuthService auth,
        ComwelClient comwel,
        HospitalSignupCandidates signupCandidates,
        MongoTransactionManager manager
    ) {
        this.mongo = mongo;
        this.passwords = passwords;
        this.auth = auth;
        this.comwel = comwel;
        this.signupCandidates = signupCandidates;
        transaction = new TransactionTemplate(manager);
        transaction.setTimeout(20);
    }

    public Map<String, Object> lookup(Map<String, Object> body) {
        String number = businessNumber(body);
        List<Map<String, String>> businesses = comwel.lookup(number);
        List<Document> candidates = new ArrayList<>(signupCandidates.find(businesses, number));
        if (candidates.isEmpty())
            throw new ApiException(
                404,
                "사업자 정보와 일치하는 병원을 찾지 못했어요. 사업자번호와 병원 등록 정보를 확인해 주세요."
            );
        List<String> matchedHospitalIds = candidates
            .stream()
            .map(h -> h.getString("_id"))
            .toList();
        boolean multipleHospitals = matchedHospitalIds.size() > 1;
        requireUnregistered(number, null, multipleHospitals);
        Date expiresAt = Date.from(Instant.now().plusSeconds(900));
        List<String> ids = candidates
            .stream()
            .map(h -> h.getString("_id"))
            .toList();
        var registeredIds = new HashSet<>(
            mongo.findDistinct(
                Query.query(Criteria.where("_id").in(ids)),
                "_id",
                HospitalStorage.collection(mongo),
                String.class
            )
        );
        registeredIds.addAll(
            mongo.findDistinct(
                Query.query(Criteria.where("role").is("HOSPITAL").and("hospitalId").in(ids)),
                "hospitalId",
                "users",
                String.class
            )
        );
        candidates.removeIf(h -> registeredIds.contains(h.getString("_id")));
        if (candidates.isEmpty())
            throw alreadyRegistered();
        if (candidates.size() == 1) {
            Document hospital = candidates.getFirst();
            requireUnregistered(number, hospital.getString("_id"), multipleHospitals);
            return verifiedHospital(number, hospital, matchedHospitalIds, expiresAt);
        }
        candidates.sort(
            Comparator.comparing((Document h) -> h.getString("name"))
                .thenComparing(h -> h.getString("address"))
                .thenComparing(h -> h.getString("_id"))
        );
        List<Document> snapshots = candidates.stream().map(HospitalAccountService::catalogInformation).toList();
        String token = storeProof(
            number,
            new Document("candidates", snapshots)
                .append("candidateSources", candidates)
                .append("matchedHospitalIds", matchedHospitalIds),
            expiresAt
        );
        return Map.of(
            "businessNumber",
            number,
            "candidates",
            candidates.stream().map(HospitalAccountService::basicInformation).toList(),
            "selectionToken",
            token
        );
    }

    public Map<String, Object> select(Map<String, Object> body) {
        String number = businessNumber(body);
        String token = text(body, "selectionToken");
        String hospitalId = text(body, "hospitalId");
        if (!token.matches("[A-Za-z0-9_-]{43}") || hospitalId.isEmpty())
            throw invalidSelection();
        return inTransaction(() -> {
            Query offered = Query.query(
                Criteria.where("_id")
                    .is(digest(token))
                    .and("businessNumber")
                    .is(number)
                    .and("expiresAt")
                    .gt(new Date())
                    .and("candidates.id")
                    .is(hospitalId)
            );
            Document selection = mongo.findAndRemove(offered, Document.class, VERIFICATIONS);
            if (selection == null)
                throw invalidSelection();
            requireUnregistered(number, hospitalId, allowsMultipleHospitals(selection, hospitalId));
            List<Document> sources = selection.getList("candidateSources", Document.class);
            Document hospital =
                sources == null
                    ? null
                    : sources
                          .stream()
                          .filter(row -> hospitalId.equals(row.getString("_id")))
                          .findFirst()
                          .orElse(null);
            if (
                hospital == null ||
                !Boolean.TRUE.equals(hospital.getBoolean("active")) ||
                !selection.getList("candidates", Document.class).contains(catalogInformation(hospital))
            )
                throw invalidSelection();
            return verifiedHospital(number, hospital, matchedHospitalIds(selection), selection.getDate("expiresAt"));
        });
    }

    private Map<String, Object> verifiedHospital(
        String number,
        Document hospital,
        List<String> matchedHospitalIds,
        Date expiresAt
    ) {
        String token = storeProof(
            number,
            new Document("hospitalId", hospital.getString("_id"))
                .append("hospital", catalogInformation(hospital))
                .append("hospitalSource", hospital)
                .append("matchedHospitalIds", matchedHospitalIds),
            expiresAt
        );
        return Map.of("businessNumber", number, "hospital", basicInformation(hospital), "verificationToken", token);
    }

    private String storeProof(String number, Document details, Date expiresAt) {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        mongo.insert(
            details
                .append("_id", digest(token))
                .append("businessNumber", number)
                .append("createdAt", new Date())
                .append("expiresAt", expiresAt),
            VERIFICATIONS
        );
        return token;
    }

    public Map<String, Object> register(Map<String, Object> body) {
        String number = businessNumber(body);
        String password = rawPassword(body);
        AuthService.requireValidPassword(password);
        String token = text(body, "verificationToken");
        if (!token.matches("[A-Za-z0-9_-]{43}"))
            throw verificationExpired();
        String hash = passwords.encode(password);
        try {
            Document user = inTransaction(() -> {
                Document proof = mongo.findOne(
                    Query.query(
                        Criteria.where("_id")
                            .is(digest(token))
                            .and("businessNumber")
                            .is(number)
                            .and("hospitalId")
                            .exists(true)
                            .and("expiresAt")
                            .gt(new Date())
                    ),
                    Document.class,
                    VERIFICATIONS
                );
                if (proof == null)
                    throw verificationExpired();
                String hospitalId = proof.getString("hospitalId");
                // Serialize claims for this business number before checking existing registrations.
                // Snapshot reads alone would let two single-hospital proofs claim different hospitals concurrently.
                mongo.upsert(
                    Query.query(Criteria.where("_id").is(number)),
                    new Update().inc("revision", 1L),
                    BUSINESS_CLAIMS
                );
                requireUnregistered(number, hospitalId, allowsMultipleHospitals(proof, hospitalId));
                Document hospital = proof.get("hospitalSource", Document.class);
                if (
                    hospital == null ||
                    !hospitalId.equals(hospital.getString("_id")) ||
                    !Boolean.TRUE.equals(hospital.getBoolean("active")) ||
                    !catalogInformation(hospital).equals(proof.get("hospital", Document.class))
                )
                    throw verificationExpired();
                Document basic = basicInformation(hospital);
                String userId = UUID.randomUUID().toString();
                Date now = new Date();
                Document member = new Document("_id", userId)
                    .append("loginId", "hospital:" + number + ":" + hospitalId)
                    .append("businessNumber", number)
                    .append("hospitalId", hospitalId)
                    .append("name", basic.getString("name"))
                    .append("phone", basic.getString("tel"))
                    .append("passwordHash", hash)
                    .append("role", "HOSPITAL")
                    .append("authProvider", "LOCAL")
                    .append("profileComplete", true)
                    .append("tokenVersion", 0)
                    .append("createdAt", now);
                mongo.insert(
                    new Document(hospital)
                        .append("name", basic.getString("name"))
                        .append("businessNumber", number)
                        .append("userId", userId)
                        .append("status", "ACTIVE")
                        .append("storageVersion", 2)
                        .append("departments", List.of())
                        .append("departmentCodes", List.of())
                        .append("createdAt", now),
                    HospitalStorage.collection(mongo)
                );
                mongo.insert(member, "users");
                if (
                    mongo
                        .remove(Query.query(Criteria.where("_id").is(proof.getString("_id"))), VERIFICATIONS)
                        .getDeletedCount() != 1
                )
                    throw verificationExpired();
                return member;
            });
            return auth.issueHospitalSession(user);
        } catch (DuplicateKeyException error) {
            throw alreadyRegistered();
        }
    }

    private <T> T inTransaction(Supplier<T> work) {
        for (int attempt = 0; ; attempt++) {
            try {
                return transaction.execute(status -> work.get());
            } catch (RuntimeException error) {
                if (
                    error instanceof ApiException || !retryable(error) || attempt == TRANSACTION_RETRIES - 1
                )
                    throw error;
                // Let the transaction holding the business claim commit before retrying its contender.
                try {
                    Thread.sleep(15L * (attempt + 1));
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new ApiException(503, "병원 가입 요청이 중단됐어요. 다시 시도해 주세요.");
                }
            }
        }
    }

    public Map<String, Object> loginHospitals(Map<String, Object> body) {
        String number = businessNumber(body);
        List<Document> candidates = new ArrayList<>();
        for (Document user : registeredAccounts(number)) {
            Document registration = mongo.findOne(
                Query.query(
                    Criteria.where("_id")
                        .is(user.getString("hospitalId"))
                        .and("userId")
                        .is(user.getString("_id"))
                        .and("businessNumber")
                        .is(number)
                        .and("status")
                        .is("ACTIVE")
                ),
                Document.class,
                HospitalStorage.collection(mongo)
            );
            if (registration == null)
                continue;
            Document basic = basicInformation(registration);
            Document candidate = new Document("id", user.getString("hospitalId"));
            for (String field : List.of("name", "address", "postalCode", "tel"))
                candidate.append(field, basic.getString(field) == null ? "" : basic.getString(field));
            candidates.add(candidate);
        }
        if (candidates.isEmpty())
            throw new ApiException(
                404,
                "가입된 병원을 찾을 수 없어요. 사업자등록번호를 확인해 주세요."
            );
        candidates.sort(
            Comparator.comparing((Document h) -> h.getString("name"))
                .thenComparing(h -> h.getString("address"))
                .thenComparing(h -> h.getString("id"))
        );
        return Map.of("businessNumber", number, "candidates", candidates);
    }

    private List<Document> registeredAccounts(String number) {
        return mongo
            .find(
                Query.query(Criteria.where("role").is("HOSPITAL").and("businessNumber").is(number)),
                Document.class,
                "users"
            )
            .stream()
            .filter(user -> user.getString("passwordHash") != null && AuthService.hasHospitalRegistration(mongo, user))
            .toList();
    }

    public Map<String, Object> login(Map<String, Object> body) {
        String number = businessNumber(body);
        String password = rawPassword(body);
        if (password.getBytes(StandardCharsets.UTF_8).length > 72)
            throw invalidLogin();
        List<Document> accounts = registeredAccounts(number);
        String hospitalId = text(body, "hospitalId");
        Document user;
        if (body.containsKey("hospitalId")) {
            user = accounts
                .stream()
                .filter(account -> hospitalId.equals(account.getString("hospitalId")))
                .findFirst()
                .orElse(null);
        } else {
            if (accounts.size() > 1)
                throw new ApiException(400, "로그인할 병원을 선택해 주세요.");
            user = accounts.isEmpty() ? null : accounts.getFirst();
        }
        if (user == null || user.getString("passwordHash") == null)
            throw invalidLogin();
        boolean passwordMatches = passwords.matches(password, user.getString("passwordHash"));
        if (!AuthService.hasHospitalRegistration(mongo, user))
            throw invalidLogin();
        if (!passwordMatches)
            throw new ApiException(401, "비밀번호가 일치하지 않아요.");
        mongo.updateFirst(
            Query.query(Criteria.where("_id").is(user.getString("_id"))),
            new Update().set("lastLoginAt", new Date()),
            "users"
        );
        return auth.issueHospitalSession(user);
    }

    private void requireUnregistered(String number, String hospitalId, boolean multipleHospitals) {
        boolean hospitalRegistered =
            hospitalId != null &&
            (mongo.exists(Query.query(Criteria.where("_id").is(hospitalId)), HospitalStorage.collection(mongo)) ||
                mongo.exists(
                    Query.query(Criteria.where("role").is("HOSPITAL").and("hospitalId").is(hospitalId)),
                    "users"
                ));
        boolean businessRegistered =
            !multipleHospitals &&
            (mongo.exists(
                Query.query(Criteria.where("businessNumber").is(number)),
                HospitalStorage.collection(mongo)
            ) ||
                mongo.exists(
                    Query.query(
                        new Criteria().orOperator(
                            Criteria.where("loginId").is("hospital:" + number),
                            Criteria.where("role").is("HOSPITAL").and("businessNumber").is(number)
                        )
                    ),
                    "users"
                ));
        if (hospitalRegistered || businessRegistered) {
            throw alreadyRegistered();
        }
    }

    private static List<String> matchedHospitalIds(Document proof) {
        Object ids = proof.get("matchedHospitalIds");
        if (
            !(ids instanceof List<?> values) ||
            values.stream().anyMatch(value -> !(value instanceof String id) || id.isBlank())
        )
            return List.of();
        return values.stream().map(String.class::cast).distinct().toList();
    }

    private static boolean allowsMultipleHospitals(Document proof, String hospitalId) {
        List<String> ids = matchedHospitalIds(proof);
        return ids.size() > 1 && ids.contains(hospitalId);
    }

    public static Document basicInformation(Document hospital) {
        return catalogInformation(hospital).append("name", HospitalName.displayName(hospital.getString("name")));
    }

    // Keep the original API name in the server-owned proof, including the verified operator.
    private static Document catalogInformation(Document hospital) {
        Document fields = hospital.get("apiFields", Document.class);
        return new Document("id", hospital.getString("_id"))
            .append("name", hospital.getString("name"))
            .append("address", hospital.getString("address"))
            .append(
                "postalCode",
                fields == null || fields.getString("postNo") == null ? "" : fields.getString("postNo")
            )
            .append("tel", hospital.getString("tel") == null ? "" : hospital.getString("tel"));
    }

    static String businessNumber(Map<String, Object> body) {
        String raw = text(body, "businessNumber");
        if (!raw.matches("[0-9 -]{10,16}"))
            throw new ApiException(400, "사업자등록번호 10자리를 입력해 주세요.");
        String number = raw.replace("-", "").replace(" ", "");
        if (!number.matches("[0-9]{10}"))
            throw new ApiException(400, "사업자등록번호 10자리를 입력해 주세요.");
        return number;
    }

    private static String text(Map<String, Object> body, String key) {
        return body != null && body.get(key) instanceof String value ? value.trim() : "";
    }

    private static String rawPassword(Map<String, Object> body) {
        return body != null && body.get("password") instanceof String value ? value : "";
    }

    private static ApiException invalidLogin() {
        return new ApiException(401, "사업자등록번호 또는 비밀번호가 맞지 않습니다.");
    }

    private static ApiException alreadyRegistered() {
        return new ApiException(409, "이미 가입된 병원이에요. 병원 로그인으로 진행해 주세요.");
    }

    private static ApiException invalidSelection() {
        return new ApiException(400, "조회한 병원 후보를 확인할 수 없어요. 사업자번호를 다시 조회해 주세요.");
    }

    private static ApiException verificationExpired() {
        return new ApiException(400, "사업자번호 조회가 만료됐어요. 다시 조회한 뒤 가입해 주세요.");
    }

    private static String digest(String token) {
        try {
            return Base64.getUrlEncoder()
                .withoutPadding()
                .encodeToString(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is unavailable");
        }
    }

    private static boolean retryable(Throwable error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            if (cause instanceof DuplicateKeyException)
                return true;
            if (
                cause instanceof MongoException mongoError &&
                (mongoError.hasErrorLabel("TransientTransactionError") ||
                    mongoError.getCode() == 112 ||
                    mongoError.getCode() == 251)
            )
                return true;
        }
        return false;
    }
}
