package kr.dmu.hospital.booking;

import kr.dmu.hospital.common.ApiException;
import java.util.Map;

record VisitReviewInput(Target target, int rating, String comment) {
    enum Target {
        HOSPITAL("hospitalRating", "hospitalReviewSubmitted", "hospitalLikeCount"),
        DOCTOR("doctorRating", "doctorReviewSubmitted", "doctorLikeCount");

        final String ratingField;
        final String submittedField;
        final String countField;

        Target(String ratingField, String submittedField, String countField) {
            this.ratingField = ratingField;
            this.submittedField = submittedField;
            this.countField = countField;
        }

        static Target parse(Object value) {
            if ("HOSPITAL".equals(value))
                return HOSPITAL;
            if ("DOCTOR".equals(value))
                return DOCTOR;
            throw new ApiException(400, "리뷰 대상을 병원 또는 의료진으로 선택해 주세요.");
        }
    }

    VisitReviewInput {
        if (rating < 1 || rating > 5) {
            throw new ApiException(400, "별점을 1~5점으로 선택해 주세요.");
        }
        if (comment == null)
            comment = "";
        if (comment.codePointCount(0, comment.length()) > 50) {
            throw new ApiException(400, "리뷰 내용은 50자까지 입력할 수 있어요.");
        }
        comment = comment.strip();
    }

    static VisitReviewInput from(Map<String, Object> body) {
        Target target = Target.parse(body.get("target"));
        if (!(body.get("rating") instanceof Integer rating)) {
            throw new ApiException(400, "별점을 정수로 선택해 주세요.");
        }
        Object comment = body.get("comment");
        if (comment != null && !(comment instanceof String)) {
            throw new ApiException(400, "리뷰 내용을 글자로 입력해 주세요.");
        }
        return new VisitReviewInput(target, rating, (String) comment);
    }
}
