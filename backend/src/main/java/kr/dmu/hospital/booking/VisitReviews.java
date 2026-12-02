package kr.dmu.hospital.booking;

import kr.dmu.hospital.integration.HospitalStorage;
import kr.dmu.hospital.auth.HospitalName;
import kr.dmu.hospital.common.ApiException;
import org.bson.Document;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import java.util.*;
import java.util.regex.MatchResult;
import java.util.regex.Pattern;
import static kr.dmu.hospital.booking.VisitReviewInput.Target;

final class VisitReviews {

    private static final Pattern GRAPHEME = Pattern.compile("\\X");
    private final MongoTemplate mongo;

    VisitReviews(MongoTemplate mongo) {
        this.mongo = mongo;
    }

    static Document view(Document review, Target target, boolean liked, Object authorName) {
        Document item = new Document("id", review.getString("publicId"))
            .append("target", target.name())
            .append("authorNameMasked", maskName(authorName))
            .append("doctorName", review.getString("doctorName"))
            .append("rating", review.getInteger(target.ratingField))
            .append("comment", review.getString("comment"))
            .append("createdAt", review.getDate("createdAt").toInstant().toString())
            .append("likeCount", count(review, target))
            .append("likedByMe", liked);
        if (target == Target.DOCTOR)
            item.put("doctorId", review.getString("doctorId"));
        if (!review.containsKey("target"))
            item.put("isCombinedReview", true);
        return item;
    }

    static String maskName(Object value) {
        if (!(value instanceof String name) || name.isBlank())
            return "익명";
        List<String> letters = GRAPHEME.matcher(name.strip()).results().map(MatchResult::group).toList();
        return switch (letters.size()) {
            case 0 -> "익명";
            case 1 -> "*";
            case 2 -> letters.getFirst() + "*";
            default -> letters.getFirst() + "*".repeat(letters.size() - 2) + letters.getLast();
        };
    }

    private static long count(Document review, Target target) {
        return review.get(target.countField) instanceof Number value ? value.longValue() : 0L;
    }

    Document require(String publicId, Target target) {
        Document review = mongo.findOne(
            Query.query(Criteria.where("publicId").is(publicId).and(target.ratingField).exists(true)),
            Document.class,
            "reviews"
        );
        if (review == null)
            throw new ApiException(404, "리뷰를 찾을 수 없어요.");
        return review;
    }

    // Called with the member locked inside the same transaction as the counter update.
    Document setLiked(String userId, Document review, Target target, boolean liked) {
        String reviewId = review.getString("_id");
        Query relation = Query.query(
            Criteria.where("userId").is(userId).and("reviewId").is(reviewId).and("target").is(target.name())
        );
        long count = count(review, target);
        if (liked && !mongo.exists(relation, "reviewLikes")) {
            mongo.insert(
                new Document("userId", userId)
                    .append("reviewId", reviewId)
                    .append("target", target.name())
                    .append("createdAt", new Date()),
                "reviewLikes"
            );
            mongo.updateFirst(
                Query.query(Criteria.where("_id").is(reviewId)),
                new Update().inc(target.countField, 1L),
                "reviews"
            );
            count++;
        } else if (!liked && mongo.remove(relation, "reviewLikes").getDeletedCount() > 0) {
            removeCounts(List.of(reviewId), target);
            count = Math.max(0, count - 1);
        }
        return new Document("id", review.getString("publicId"))
            .append("target", target.name())
            .append("likeCount", count)
            .append("likedByMe", liked);
    }

    void removeMemberLikes(String userId) {
        Query member = Query.query(Criteria.where("userId").is(userId)).limit(500);
        member.fields().include("reviewId").include("target");
        List<Document> likes;
        while (!(likes = mongo.find(member, Document.class, "reviewLikes")).isEmpty()) {
            for (Target target : Target.values()) {
                List<String> ids = likes
                    .stream()
                    .filter(like -> target.name().equals(like.get("target")))
                    .map(like -> like.getString("reviewId"))
                    .toList();
                if (!ids.isEmpty())
                    removeCounts(ids, target);
            }
            mongo.remove(
                Query.query(
                    Criteria.where("_id").in(
                        likes
                            .stream()
                            .map(like -> like.get("_id"))
                            .toList()
                    )
                ),
                "reviewLikes"
            );
        }
    }

    // Zero is represented by a missing counter, including on reviews created before likes existed.
    private void removeCounts(List<String> ids, Target target) {
        String field = target.countField;
        mongo.updateMulti(
            Query.query(Criteria.where("_id").in(ids).and(field).is(1)),
            new Update().unset(field),
            "reviews"
        );
        mongo.updateMulti(
            Query.query(Criteria.where("_id").in(ids).and(field).gt(1)),
            new Update().inc(field, -1L),
            "reviews"
        );
    }

    Document hospital(
        String hospitalId,
        Target target,
        String doctorId,
        String sort,
        int page,
        int size,
        String viewer
    ) {
        long offset = offset(page, size);
        Document order = new Document();
        if (byLikes(sort))
            order.append(target.countField, -1);
        order.append("createdAt", -1).append("_id", -1);
        Document filter = new Document("hospitalId", hospitalId).append(
            target.ratingField,
            new Document("$exists", true)
        );
        if (doctorId != null) {
            if (target != Target.DOCTOR || doctorId.isBlank())
                throw new ApiException(
                    400,
                    "의료진 리뷰에서 조회할 의료진 ID를 지정해 주세요."
                );
            filter.append("doctorId", doctorId);
        }
        List<Document> pipeline = new ArrayList<>(
            List.of(
                new Document("$match", filter),
                new Document("$sort", order),
                new Document("$skip", offset),
                new Document("$limit", size + 1),
                new Document(
                    "$project",
                    new Document("review", "$$ROOT").append("target", new Document("$literal", target.name()))
                )
            )
        );
        if (viewer != null)
            joinViewerLikes(pipeline, viewer);
        List<Document> rows = mongo.getCollection("reviews").aggregate(pipeline).into(new ArrayList<>());
        return page(rows, page, size, false);
    }

    Document personal(String userId, String scope, String sort, int page, int size) {
        long offset = offset(page, size);
        boolean popular = byLikes(sort);
        boolean written = "WRITTEN".equals(scope);
        if (!written && !"LIKED".equals(scope))
            throw new ApiException(
                400,
                "작성한 리뷰 또는 좋아요한 리뷰를 선택해 주세요."
            );
        List<Document> pipeline = written ? writtenPipeline(userId) : likedPipeline(userId, popular);
        if (popular) {
            Document selectedCount = new Document(
                "$cond",
                List.of(
                    new Document("$eq", List.of("$target", "HOSPITAL")),
                    "$review.hospitalLikeCount",
                    "$review.doctorLikeCount"
                )
            );
            pipeline.add(
                new Document("$set", new Document("rank", new Document("$ifNull", List.of(selectedCount, 0))))
            );
        }
        if (written || popular) {
            Document order = new Document();
            if (popular)
                order.append("rank", -1);
            order
                .append(written ? "review.createdAt" : "createdAt", -1)
                .append("review._id", -1)
                .append("target", 1);
            pipeline.add(new Document("$sort", order));
        }
        pipeline.add(new Document("$skip", offset));
        pipeline.add(new Document("$limit", size + 1));
        if (written)
            joinViewerLikes(pipeline, userId);
        List<Document> rows = mongo
            .getCollection(written ? "reservations" : "reviewLikes")
            .aggregate(pipeline)
            .into(new ArrayList<>());
        return page(rows, page, size, true);
    }

    private List<Document> writtenPipeline(String userId) {
        // Ownership comes only from the authenticated member's completed reservations, including both older review formats.
        List<Object> keys = List.of(
            "$_id",
            new Document("$concat", List.of("$_id", ":HOSPITAL")),
            new Document("$concat", List.of("$_id", ":DOCTOR"))
        );
        Document targets = new Document(
            "$cond",
            List.of(
                new Document("$eq", List.of(new Document("$type", "$review.target"), "missing")),
                List.of("HOSPITAL", "DOCTOR"),
                List.of("$review.target")
            )
        );
        return new ArrayList<>(
            List.of(
                new Document("$match", new Document("userId", userId).append("status", "COMPLETED")),
                new Document(
                    "$project",
                    new Document("reviewIds", keys).append("hospitalName", 1).append("hospitalId", 1)
                ),
                lookup("reviews", "reviewIds", "_id", "review"),
                new Document("$unwind", "$review"),
                new Document(
                    "$match",
                    new Document("$expr", new Document("$eq", List.of("$hospitalId", "$review.hospitalId")))
                ),
                new Document("$set", new Document("target", targets)),
                new Document("$unwind", "$target")
            )
        );
    }

    private List<Document> likedPipeline(String userId, boolean popular) {
        List<Document> pipeline = new ArrayList<>();
        pipeline.add(new Document("$match", new Document("userId", userId)));
        if (!popular)
            pipeline.add(new Document("$sort", new Document("createdAt", -1).append("_id", -1)));
        pipeline.add(lookup("reviews", "reviewId", "_id", "review"));
        pipeline.add(new Document("$unwind", "$review"));
        pipeline.add(new Document("$set", new Document("liked", true).append("likedAt", "$createdAt")));
        return pipeline;
    }

    private static Document lookup(String collection, String local, String foreign, String as) {
        return new Document(
            "$lookup",
            new Document("from", collection)
                .append("localField", local)
                .append("foreignField", foreign)
                .append("as", as)
        );
    }

    private static void joinViewerLikes(List<Document> pipeline, String viewer) {
        List<Document> equalities = List.of(
            new Document("$eq", List.of("$reviewId", "$$reviewKey")),
            new Document("$eq", List.of("$target", "$$kind"))
        );
        Document condition = new Document("userId", viewer).append("$expr", new Document("$and", equalities));
        pipeline.add(
            new Document(
                "$lookup",
                new Document("from", "reviewLikes")
                    .append("let", new Document("reviewKey", "$review._id").append("kind", "$target"))
                    .append(
                        "pipeline",
                        List.of(
                            new Document("$match", condition),
                            new Document("$limit", 1),
                            new Document("$project", new Document("_id", 1))
                        )
                    )
                    .append("as", "myLikes")
            )
        );
        pipeline.add(
            new Document(
                "$set",
                new Document("liked", new Document("$gt", List.of(new Document("$size", "$myLikes"), 0)))
            )
        );
    }

    private void addHospitalInfo(List<Document> rows, Map<String, Document> visits) {
        if (rows.isEmpty())
            return;
        Set<String> hospitalIds = new HashSet<>();
        for (Document row : rows) {
            Document review = row.get("review", Document.class);
            hospitalIds.add(review.getString("hospitalId"));
        }
        Map<String, Document> basics = byId(HospitalStorage.collection(mongo), hospitalIds, "status", "active", "name");
        Set<String> missingBasics = new HashSet<>(hospitalIds);
        missingBasics.removeAll(basics.keySet());
        Map<String, Document> samples = missingBasics.isEmpty()
            ? Map.of()
            : byId("hospitalDetails", missingBasics, "source", "name");
        for (Document row : rows) {
            Document review = row.get("review", Document.class);
            String hospitalId = review.getString("hospitalId");
            Document basic = basics.get(hospitalId);
            Document sample = samples.get(hospitalId);
            boolean inCatalog =
                basic != null
                    ? !Boolean.FALSE.equals(basic.get("active"))
                    : sample != null && "SAMPLE".equals(sample.get("source"));
            row.put("hospitalAvailable", inCatalog && basic != null && "ACTIVE".equals(basic.get("status")));
            if (row.getString("hospitalName") == null) {
                String name = review.getString("hospitalName");
                Document visit = visits.get(reservationId(review));
                if (name == null && visit != null)
                    name = visit.getString("hospitalName");
                if (name == null && basic != null)
                    name = basic.getString("name");
                if (name == null && sample != null)
                    name = sample.getString("name");
                row.put("hospitalName", name == null ? "병원 정보 없음" : name);
            }
            row.put("hospitalName", HospitalName.displayName(row.getString("hospitalName")));
        }
    }

    private Map<String, Document> byId(String collection, Set<String> ids, String... fields) {
        if (ids.isEmpty())
            return Collections.emptyMap();
        Query query = Query.query(Criteria.where("_id").in(ids));
        query.fields().include(fields);
        Map<String, Document> result = new HashMap<>();
        for (Document row : mongo.find(query, Document.class, collection))
            result.put(row.getString("_id"), row);
        return result;
    }

    private static String reservationId(Document review) {
        if (!(review.get("_id") instanceof String key) || key.isBlank())
            return null;
        if (!review.containsKey("target"))
            return key;
        String suffix = ":" + review.get("target");
        return key.endsWith(suffix) && key.length() > suffix.length()
            ? key.substring(0, key.length() - suffix.length())
            : null;
    }

    private Document page(List<Document> rows, int page, int size, boolean personal) {
        List<Document> visible = rows.subList(0, Math.min(size, rows.size()));
        Set<String> visitIds = new HashSet<>();
        for (Document row : visible) {
            String id = reservationId(row.get("review", Document.class));
            if (id != null)
                visitIds.add(id);
        }
        Map<String, Document> visits = byId("reservations", visitIds, "userId", "status", "hospitalId", "hospitalName");
        Set<String> authorIds = new HashSet<>();
        for (Document visit : visits.values()) {
            if (visit.get("userId") instanceof String userId)
                authorIds.add(userId);
        }
        Map<String, Document> authors = byId("users", authorIds, "name");
        if (personal)
            addHospitalInfo(visible, visits);
        List<Document> items = new ArrayList<>();
        for (Document row : visible) {
            Document review = row.get("review", Document.class);
            Document visit = visits.get(reservationId(review));
            Object authorName = null;
            if (
                visit != null &&
                "COMPLETED".equals(visit.get("status")) &&
                Objects.equals(visit.get("hospitalId"), review.get("hospitalId")) &&
                visit.get("userId") instanceof String userId
            ) {
                Document author = authors.get(userId);
                if (author != null)
                    authorName = author.get("name");
            }
            Document item = view(
                review,
                Target.valueOf(row.getString("target")),
                row.getBoolean("liked", false),
                authorName
            );
            if (personal) {
                item.append("hospitalId", review.getString("hospitalId"))
                    .append("hospitalName", row.getString("hospitalName"))
                    .append("hospitalAvailable", row.getBoolean("hospitalAvailable"));
                if (row.getDate("likedAt") != null)
                    item.put("likedAt", row.getDate("likedAt").toInstant().toString());
            }
            items.add(item);
        }
        return new Document("items", items).append("page", page).append("hasNext", rows.size() > size);
    }

    private static long offset(int page, int size) {
        long offset = (long) page * size;
        if (page < 0 || size < 1 || size > 50 || offset > Integer.MAX_VALUE)
            throw new ApiException(
                400,
                "리뷰 목록의 페이지와 개수를 확인해 주세요."
            );
        return offset;
    }

    private static boolean byLikes(String sort) {
        if ("LATEST".equals(sort))
            return false;
        if ("LIKES".equals(sort))
            return true;
        throw new ApiException(400, "리뷰 정렬은 최신순 또는 좋아요순으로 선택해 주세요.");
    }
}
