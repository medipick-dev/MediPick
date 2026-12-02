package kr.dmu.hospital.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import kr.dmu.hospital.common.ApiException;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ChatEvidenceTest {

    private static final String SECRET = "local-unit-test-only-secret-not-an-application-credential";
    private static final String MEMBER = "private-own-member";
    private static final Instant NOW = Instant.parse("2026-11-30T00:00:00Z");
    private final ObjectMapper mapper = new ObjectMapper();
    private final ChatEvidence evidence = at(NOW);

    @Test
    void roundTripPreservesProjectedFactsAndObservationTime() {
        List<Map<String, Object>> source = List.of(
            entry(
                Map.of(
                    "visits",
                    List.of(
                        Map.of("reservationId", "own-reservation", "hospitalId", "hospital-1", "departmentCode", "13")
                    ),
                    "readOnly",
                    true,
                    "bookingPerformed",
                    false
                )
            )
        );
        assertEquals(source, evidence.decode(MEMBER, evidence.encode(MEMBER, source)));
        assertEquals(List.of(), evidence.decode(MEMBER, null));
        assertEquals(List.of(), evidence.decode(MEMBER, ""));
        assertEquals(List.of(), evidence.decode(MEMBER, evidence.encode(MEMBER, List.of())));
    }

    @Test
    void randomNoncesPreventIdenticalTokensAndNeitherOwnerNorFactsArePlaintext() {
        List<Map<String, Object>> source = List.of(entry(Map.of("hospitalName", "private-visit-fact")));
        String first = evidence.encode(MEMBER, source),
            second = evidence.encode(MEMBER, source);
        assertNotEquals(first, second);
        for (String token : List.of(first, second)) {
            String encryptedBytes = new String(
                Base64.getUrlDecoder().decode(token.substring(4)),
                StandardCharsets.ISO_8859_1
            );
            for (String privateText : List.of(MEMBER, "private-visit-fact", SECRET, "get_recent_visits", "expiresAt")) {
                assertFalse(token.contains(privateText));
                assertFalse(encryptedBytes.contains(privateText));
            }
        }
    }

    @Test
    void tamperingWrongOwnerAndWrongKeyFailWithTheSameGenericError() {
        String token = evidence.encode(MEMBER, List.of(entry(Map.of("count", 1))));
        byte[] bytes = Base64.getUrlDecoder().decode(token.substring(4));
        for (int position : List.of(0, 12, bytes.length - 1)) {
            byte[] changed = bytes.clone();
            changed[position] ^= 1;
            assertInvalid(() ->
                evidence.decode(MEMBER, "ce1." + Base64.getUrlEncoder().withoutPadding().encodeToString(changed))
            );
        }
        assertInvalid(() -> evidence.decode("another-member", token));
        ChatEvidence differentKey = new ChatEvidence(mapper, "another-test-secret", Clock.fixed(NOW, ZoneOffset.UTC));
        assertInvalid(() -> differentKey.decode(MEMBER, token));
    }

    @Test
    void expiryIsExactlySixtyMinutesAndDoesNotRefreshWhenRead() {
        String token = evidence.encode(MEMBER, List.of(entry(Map.of("count", 1))));
        assertEquals(1, at(NOW.plusSeconds(3_599)).decode(MEMBER, token).size());
        assertInvalid(() -> at(NOW.plusSeconds(3_600)).decode(MEMBER, token));
        assertInvalid(() -> at(NOW.plusSeconds(3_601)).decode(MEMBER, token));
    }

    @Test
    void onlyLatestSixEntriesAreRetainedInTheirOriginalOrder() {
        List<Map<String, Object>> source = new ArrayList<>();
        for (int i = 0; i < 10; i++)
            source.add(entry(Map.of("index", i)));
        List<Map<String, Object>> decoded = evidence.decode(MEMBER, evidence.encode(MEMBER, source));
        assertEquals(source.subList(4, 10), decoded);
    }

    @Test
    void utf8BudgetDropsOldestEntriesRatherThanTruncatingFacts() throws Exception {
        List<Map<String, Object>> source = new ArrayList<>();
        for (int i = 0; i < 6; i++)
            source.add(entry(Map.of("index", i, "hospitalName", "한".repeat(3_600))));
        String token = evidence.encode(MEMBER, source);
        List<Map<String, Object>> decoded = evidence.decode(MEMBER, token);
        assertEquals(source.subList(4, 6), decoded);
        assertTrue(mapper.writeValueAsBytes(decoded).length <= 32_000);
        assertTrue(token.length() <= 65_536);
        assertEquals(
            List.of(),
            evidence.decode(
                MEMBER,
                evidence.encode(MEMBER, List.of(entry(Map.of("hospitalName", "한".repeat(11_000)))))
            )
        );
    }

    @Test
    void rawConversationCoordinatesAndExtraEntryFieldsAreNotStored() {
        Map<String, Object> source = Map.of(
            "tool",
            "get_hospital",
            "observedAt",
            NOW.toString(),
            "messages",
            List.of("raw symptom text"),
            "facts",
            Map.of(
                "hospitals",
                List.of(Map.of("id", "hospital-1", "latitude", 37.5, "longitude", 127.0, "name", "Hospital")),
                "location",
                Map.of("lat", 37.5, "lon", 127.0),
                "messages",
                List.of("raw symptom text"),
                "userId",
                MEMBER
            )
        );
        List<Map<String, Object>> decoded = evidence.decode(MEMBER, evidence.encode(MEMBER, List.of(source)));
        assertEquals(
            List.of(
                Map.of(
                    "tool",
                    "get_hospital",
                    "observedAt",
                    NOW.toString(),
                    "facts",
                    Map.of("hospitals", List.of(Map.of("id", "hospital-1", "name", "Hospital")))
                )
            ),
            decoded
        );
        assertTrue(
            ((Map<?, ?>) source.get("facts")).containsKey("location"),
            "Encoding must not mutate the caller's facts"
        );
    }

    @Test
    void malformedOversizedTokensAndInvalidEntriesAreRejectedGenerically() {
        for (String malformed : List.of(
            "x",
            "ce1.!",
            "ce2.abc",
            "ce1." + "A".repeat(65_536),
            " ".repeat(65_537),
            "ce1.AAAA"
        ))
            assertInvalid(() -> evidence.decode(MEMBER, malformed));
        assertInvalid(() ->
            evidence.encode(
                MEMBER,
                List.of(Map.of("tool", "create_reservation", "observedAt", NOW.toString(), "facts", Map.of()))
            )
        );
        assertInvalid(() ->
            evidence.encode(
                MEMBER,
                List.of(Map.of("tool", "get_recent_visits", "observedAt", "yesterday", "facts", Map.of()))
            )
        );
        assertInvalid(() ->
            evidence.encode(
                MEMBER,
                List.of(Map.of("tool", "get_recent_visits", "observedAt", NOW.toString(), "facts", List.of()))
            )
        );
        assertInvalid(() -> evidence.encode(" ", List.of()));
    }

    private ChatEvidence at(Instant instant) {
        return new ChatEvidence(mapper, SECRET, Clock.fixed(instant, ZoneOffset.UTC));
    }

    private static Map<String, Object> entry(Map<String, Object> facts) {
        return Map.of("tool", "get_recent_visits", "observedAt", NOW.toString(), "facts", facts);
    }

    private static void assertInvalid(Runnable operation) {
        ApiException error = assertThrows(ApiException.class, operation::run);
        assertEquals(400, error.getStatus());
        assertEquals("상담 정보를 확인할 수 없어요. 새 상담으로 다시 시작해 주세요.", error.getMessage());
    }
}
