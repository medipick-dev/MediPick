package kr.dmu.hospital.integration;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import kr.dmu.hospital.common.ApiException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Encrypted, short-lived memory of projected read-only facts. It never grants a database permission. */
@Component
public class ChatEvidence {

    private static final String PREFIX = "ce1.";
    private static final byte[] NAMESPACE = "medipick.chat-evidence.v1".getBytes(StandardCharsets.UTF_8);
    private static final int NONCE_BYTES = 12,
        MAX_TOKEN_LENGTH = 65_536,
        MAX_FACT_BYTES = 32_000,
        MAX_ENTRIES = 6;
    private static final Duration LIFETIME = Duration.ofMinutes(60);
    private static final Set<String> TOOLS = Set.of(
        "get_recent_visits",
        "get_previous_hospital",
        "search_hospitals",
        "get_hospital",
        "get_hospital_doctors",
        "get_doctor_slots"
    );
    private static final Set<String> PRIVATE_FIELDS = Set.of(
        "messages",
        "message",
        "chat",
        "rawChat",
        "prompt",
        "latitude",
        "longitude",
        "lat",
        "lon",
        "location",
        "coordinates",
        "userId",
        "memberId"
    );
    private static final TypeReference<List<Map<String, Object>>> EVIDENCE_TYPE = new TypeReference<>() {};
    private final ObjectMapper mapper;
    private final SecretKeySpec key;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();

    @Autowired
    public ChatEvidence(ObjectMapper mapper, @Value("${app.jwt-secret}") String secret) {
        this(mapper, secret, Clock.systemUTC());
    }

    ChatEvidence(ObjectMapper mapper, String secret, Clock clock) {
        if (secret == null || secret.isBlank())
            throw new IllegalArgumentException(
                "Chat evidence encryption requires a secret"
            );
        this.mapper = mapper;
        this.clock = clock;
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            digest.update(NAMESPACE);
            digest.update((byte) 0);
            this.key = new SecretKeySpec(digest.digest(secret.getBytes(StandardCharsets.UTF_8)), "AES");
        } catch (GeneralSecurityException unavailable) {
            throw new IllegalStateException("Chat evidence encryption is unavailable");
        }
    }

    /** The caller supplies only successful ChatTools facts, oldest first, never client-supplied facts. */
    public String encode(String memberId, List<Map<String, Object>> evidence) {
        requireMember(memberId);
        try {
            List<JsonNode> retained = new ArrayList<>();
            if (evidence != null)
                for (int i = Math.max(0, evidence.size() - MAX_ENTRIES); i < evidence.size(); i++) {
                    JsonNode raw = mapper.valueToTree(evidence.get(i));
                    if (
                        !raw.isObject() ||
                        !TOOLS.contains(raw.path("tool").asText()) ||
                        !raw.path("facts").isObject() ||
                        !raw.path("observedAt").isTextual()
                    )
                        throw invalid();
                    Instant.parse(raw.get("observedAt").textValue());
                    ObjectNode item = mapper.createObjectNode();
                    item.put("tool", raw.get("tool").textValue());
                    item.put("observedAt", raw.get("observedAt").textValue());
                    item.set("facts", withoutPrivateFields(raw.get("facts").deepCopy(), 0));
                    retained.add(item);
                }
            while (!retained.isEmpty() && mapper.writeValueAsBytes(retained).length > MAX_FACT_BYTES)
                retained.removeFirst();
            ObjectNode payload = mapper.createObjectNode();
            payload.put("memberId", memberId);
            payload.put("expiresAt", clock.instant().plus(LIFETIME).getEpochSecond());
            payload.set("evidence", mapper.valueToTree(retained));
            byte[] nonce = new byte[NONCE_BYTES];
            random.nextBytes(nonce);
            Cipher cipher = cipher(Cipher.ENCRYPT_MODE, nonce);
            byte[] encrypted = cipher.doFinal(mapper.writeValueAsBytes(payload));
            return PREFIX +
                Base64.getUrlEncoder()
                    .withoutPadding()
                    .encodeToString(
                        ByteBuffer.allocate(nonce.length + encrypted.length)
                            .put(nonce)
                            .put(encrypted)
                            .array()
                    );
        } catch (Exception error) {
            throw invalid();
        }
    }

    /** Omission starts a fresh conversation; malformed, foreign or expired tokens fail identically. */
    public List<Map<String, Object>> decode(String memberId, String token) {
        requireMember(memberId);
        if (token == null)
            return List.of();
        if (token.length() > MAX_TOKEN_LENGTH)
            throw invalid();
        if (token.isBlank())
            return List.of();
        if (!token.startsWith(PREFIX))
            throw invalid();
        try {
            String encoded = token.substring(PREFIX.length());
            byte[] bytes = Base64.getUrlDecoder().decode(encoded);
            if (
                bytes.length <= NONCE_BYTES + 16 ||
                !Base64.getUrlEncoder().withoutPadding().encodeToString(bytes).equals(encoded)
            )
                throw invalid();
            ByteBuffer buffer = ByteBuffer.wrap(bytes);
            byte[] nonce = new byte[NONCE_BYTES],
                encrypted = new byte[bytes.length - NONCE_BYTES];
            buffer.get(nonce).get(encrypted);
            byte[] decrypted = cipher(Cipher.DECRYPT_MODE, nonce).doFinal(encrypted);
            if (decrypted.length > MAX_FACT_BYTES + 1_024)
                throw invalid();
            JsonNode payload = mapper.readTree(decrypted);
            if (
                !payload.isObject() ||
                payload.size() != 3 ||
                !payload.path("memberId").isTextual() ||
                !MessageDigest.isEqual(
                    memberId.getBytes(StandardCharsets.UTF_8),
                    payload.get("memberId").textValue().getBytes(StandardCharsets.UTF_8)
                ) ||
                !payload.path("expiresAt").isIntegralNumber() ||
                !payload.get("expiresAt").canConvertToLong() ||
                payload.get("expiresAt").longValue() <= clock.instant().getEpochSecond()
            )
                throw invalid();
            JsonNode evidence = payload.path("evidence");
            if (
                !evidence.isArray() ||
                evidence.size() > MAX_ENTRIES ||
                mapper.writeValueAsBytes(evidence).length > MAX_FACT_BYTES
            )
                throw invalid();
            for (JsonNode item : evidence) {
                if (
                    !item.isObject() ||
                    item.size() != 3 ||
                    !TOOLS.contains(item.path("tool").asText()) ||
                    !item.path("observedAt").isTextual() ||
                    !item.path("facts").isObject()
                )
                    throw invalid();
                Instant.parse(item.get("observedAt").textValue());
            }
            return mapper.convertValue(evidence, EVIDENCE_TYPE);
        } catch (Exception error) {
            throw invalid();
        }
    }

    private Cipher cipher(int mode, byte[] nonce) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, key, new GCMParameterSpec(128, nonce));
        cipher.updateAAD(NAMESPACE);
        return cipher;
    }

    private static JsonNode withoutPrivateFields(JsonNode node, int depth) {
        if (depth > 12)
            throw invalid();
        if (node.isObject()) {
            Iterator<Map.Entry<String, JsonNode>> fields = node.fields();
            while (fields.hasNext()) {
                Map.Entry<String, JsonNode> field = fields.next();
                if (PRIVATE_FIELDS.contains(field.getKey()))
                    fields.remove();
                else
                    withoutPrivateFields(field.getValue(), depth + 1);
            }
        } else if (node.isArray())
            for (JsonNode child : node)
                withoutPrivateFields(child, depth + 1);
        return node;
    }

    private static void requireMember(String memberId) {
        if (memberId == null || memberId.isBlank() || memberId.length() > 200)
            throw invalid();
    }

    private static ApiException invalid() {
        return new ApiException(400, "상담 정보를 확인할 수 없어요. 새 상담으로 다시 시작해 주세요.");
    }
}
