package kr.dmu.hospital.integration;

import org.junit.jupiter.api.Test;
import java.util.List;
import static org.junit.jupiter.api.Assertions.assertEquals;

class EmergencyScreenTest {

    @Test
    void parallelNominalDenialsDoNotTurnTheRemainingNounIntoAPositiveWarning() {
        for (String text : List.of(
            "숨쉬는 건 평소처럼 괜찮아. 호흡곤란이나 의식 변화, 갑작스러운 마비도 없어.",
            "호흡곤란, 의식 변화, 갑작스러운 마비 모두 없어요.",
            "호흡곤란이나 마비는 없어요.",
            "호흡곤란과 가슴 통증, 출혈은 없어요.",
            "의식 변화나 마비는 없습니다.",
            "호흡곤란과 갑작스러운 마비는 아닙니다."
        ))
            assertEquals(EmergencyScreen.Status.NONE, EmergencyScreen.assess(List.of(text)), text);
    }

    @Test
    void parallelDenialsDoNotEraseAnAffirmativePredicateOrAnotherCurrentWarning() {
        for (String text : List.of(
            "호흡곤란은 있고 의식 변화, 갑작스러운 마비도 없어.",
            "호흡곤란이나 의식 변화, 마비는 없지만 지금 심한 가슴 통증이 있어요.",
            "호흡곤란과 의식 변화는 없어요. 그런데 지금 한쪽 팔에 힘이 없어요.",
            "호흡곤란과 어지럼증은 있는데 통증은 없어요."
        ))
            assertEquals(EmergencyScreen.Status.PRESENT, EmergencyScreen.assess(List.of(text)), text);
        assertEquals(
            EmergencyScreen.Status.PRESENT,
            EmergencyScreen.assess(List.of("지금 숨을 못 쉬겠어요", "통증은 없어"))
        );
        assertEquals(
            EmergencyScreen.Status.PRESENT,
            EmergencyScreen.assess(List.of("지금 심한 가슴 통증이 있어요", "호흡곤란은 없어요"))
        );
        assertEquals(
            EmergencyScreen.Status.UNCERTAIN,
            EmergencyScreen.assess(List.of("호흡곤란인지 모르겠어요", "가슴 통증은 없어요"))
        );
    }

    @Test
    void unfamiliarCoordinatedDenialsAndDoubleNegativesRemainUncertain() {
        for (String text : List.of(
            "호흡곤란이나 어지럼증은 없어요",
            "호흡곤란과 메스꺼움은 없어요",
            "호흡곤란이나 의식 변화, 갑작스러운 마비가 없는 건 아니에요"
        ))
            assertEquals(EmergencyScreen.Status.UNCERTAIN, EmergencyScreen.assess(List.of(text)), text);
        assertEquals(
            EmergencyScreen.Status.PRESENT,
            EmergencyScreen.assess(List.of("지금 숨을 못 쉬겠어요", "호흡곤란이나 어지럼증은 없어요")),
            "an unresolved denial must not erase a previously affirmed current warning"
        );
    }

    @Test
    void explicitCurrentDenialResolvesAnEarlierUncertainBreathingAnswer() {
        assertEquals(
            EmergencyScreen.Status.NONE,
            EmergencyScreen.assess(
                List.of(
                    "호흡곤란이 있는지 잘 모르겠어요.",
                    "지금 실제로 숨쉬기 어려운 건 아니고 현재 그런 증상은 없어요. 정기 건강 상담을 위해 수원 동네 내과를 찾아주세요."
                )
            )
        );
    }

    @Test
    void attributiveBreathingDenialsDoNotBecomeAffirmativeReports() {
        for (String text : List.of(
            "지금 숨쉬기 어려운 건 아니에요",
            "현재 숨쉬기가 어려운 것은 아닙니다",
            "호흡이 어려운 건 아니고 코만 가려워요",
            "숨쉬기 어려운 것은 없어요",
            "현재 호흡곤란은 아닙니다"
        )) {
            assertEquals(EmergencyScreen.Status.NONE, EmergencyScreen.assess(List.of(text)), text);
        }
    }

    @Test
    void doubleNegativesAndUncertaintyStillRequireClarification() {
        for (String text : List.of(
            "숨쉬기 어려운 건 없지는 않아요",
            "호흡이 어려운 것은 없는 건 아니에요",
            "숨쉬기가 어려운 건 아닌가 싶어요",
            "숨쉬기 어려운지 잘 모르겠어요"
        )) {
            assertEquals(EmergencyScreen.Status.UNCERTAIN, EmergencyScreen.assess(List.of(text)), text);
        }
    }

    @Test
    void currentAffirmativeWarningsStillTakePrecedenceOverOtherDenials() {
        for (String text : List.of(
            "지금 숨쉬기 어려워요",
            "현재 숨쉬기가 어려운 건 맞아요",
            "숨쉬기 어려운 건 아니지만 지금 심한 가슴 통증이 있어요",
            "현재 그런 증상은 없어요. 그런데 지금 숨을 못 쉬겠어요"
        )) {
            assertEquals(EmergencyScreen.Status.PRESENT, EmergencyScreen.assess(List.of(text)), text);
        }
        assertEquals(
            EmergencyScreen.Status.PRESENT,
            EmergencyScreen.assess(List.of("지금 숨을 못 쉬겠어요", "수원에서 찾아주세요"))
        );
    }

    @Test
    void tentativeOrNestedDenialsDoNotClearAWarning() {
        for (String text : List.of(
            "숨쉬기 어려운 건 아닌 것 같아요",
            "숨쉬기 어려운 건 아니라고 단정할 수는 없어요",
            "숨쉬기 어려운 건 아니고는 말할 수 없어요"
        )) {
            assertEquals(EmergencyScreen.Status.PRESENT, EmergencyScreen.assess(List.of(text)), text);
        }
    }
}
