package kr.dmu.hospital.booking;

import kr.dmu.hospital.common.ApiException;
import org.junit.jupiter.api.Test;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import static org.junit.jupiter.api.Assertions.*;

class VisitReviewInputTest {

    @Test
    void masksTheAuthorsNameByVisibleUnicodeCharacter() {
        assertEquals("익명", VisitReviews.maskName(null));
        assertEquals("익명", VisitReviews.maskName("  "));
        assertEquals("*", VisitReviews.maskName("👩‍⚕️"));
        assertEquals("이*", VisitReviews.maskName("이안"));
        assertEquals("김*형", VisitReviews.maskName(" 김도형 "));
        assertEquals("𠮷**서", VisitReviews.maskName("𠮷e\u0301민서"));
    }

    @Test
    void requiresOneTargetOneIntegerScoreAndAtMostFiftyUnicodeCodePoints() {
        String fifty = "한🙂".repeat(25);
        assertEquals(
            fifty,
            VisitReviewInput.from(Map.of("target", "HOSPITAL", "rating", 1, "comment", fifty)).comment()
        );
        assertEquals("", VisitReviewInput.from(Map.of("target", "DOCTOR", "rating", 5)).comment());
        for (Object invalid : List.of(0, 6, 3.0, 2.9, "4", false, List.of(1))) {
            assertEquals(
                400,
                assertThrows(ApiException.class, () ->
                    VisitReviewInput.from(Map.of("target", "DOCTOR", "rating", invalid))
                ).getStatus()
            );
        }
        assertThrows(ApiException.class, () -> VisitReviewInput.from(Map.of("rating", 4)));
        assertThrows(ApiException.class, () -> VisitReviewInput.from(Map.of("target", "BOTH", "rating", 4)));
        assertThrows(ApiException.class, () ->
            VisitReviewInput.from(Map.of("target", "HOSPITAL", "rating", 5, "comment", 123))
        );
        assertThrows(ApiException.class, () ->
            VisitReviewInput.from(Map.of("target", "DOCTOR", "rating", 5, "comment", fifty + " "))
        );
    }

    @Test
    void reviewWindowIncludesCompletionAndExcludesTheSevenDayAnniversary() {
        Instant completion = Instant.parse("2026-11-26T23:52:13.021Z");
        Instant deadline = completion.plus(Duration.ofDays(7));
        assertFalse(BookingService.withinReviewWindow(completion, completion.minusMillis(1)));
        assertTrue(BookingService.withinReviewWindow(completion, completion));
        assertTrue(BookingService.withinReviewWindow(completion, deadline.minusMillis(1)));
        assertFalse(BookingService.withinReviewWindow(completion, deadline));
    }
}
