package kr.dmu.hospital.booking;

import org.bson.Document;
import org.springframework.data.mongodb.core.MongoTemplate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class ReviewRatings {

    private ReviewRatings() {
    }

    public static void addHospitalRatings(MongoTemplate mongo, List<Map<String, Object>> hospitals) {
        addRatings(mongo, hospitals, new Document(), "hospitalId", "hospitalRating");
    }

    public static void addDoctorRatings(MongoTemplate mongo, String hospitalId, List<Document> doctors) {
        addRatings(mongo, doctors, new Document("hospitalId", hospitalId), "doctorId", "doctorRating");
    }

    /** Same numeric-rating selection for split hospital reviews and older combined reviews. */
    public static Document hospitalRatingLookup() {
        return new Document(
            "$lookup",
            new Document("from", "reviews")
                .append("localField", "_id")
                .append("foreignField", "hospitalId")
                .append("as", "_hospitalRatings")
                .append(
                    "pipeline",
                    List.of(
                        new Document("$match", numericRating("hospitalRating")),
                        new Document("$group", ratingGroup(null, "hospitalRating"))
                    )
                )
        );
    }

    private static Document numericRating(String field) {
        return new Document(field, new Document("$type", "number"));
    }

    private static Document ratingGroup(Object id, String field) {
        return new Document("_id", id)
            .append("average", new Document("$avg", "$" + field))
            .append("count", new Document("$sum", 1));
    }

    private static void addRatings(
        MongoTemplate mongo,
        List<? extends Map<String, Object>> items,
        Document filter,
        String groupField,
        String ratingField
    ) {
        if (items.isEmpty())
            return;
        List<Object> ids = items
            .stream()
            .map(item -> item.get("id"))
            .toList();
        filter.append(groupField, new Document("$in", ids)).putAll(numericRating(ratingField));
        Document group = ratingGroup("$" + groupField, ratingField);
        Map<String, Document> ratings = new HashMap<>();
        mongo
            .getCollection("reviews")
            .aggregate(List.of(new Document("$match", filter), new Document("$group", group)))
            .forEach(row -> ratings.put(row.getString("_id"), row));

        for (Map<String, Object> item : items) {
            Document rating = ratings.get(item.get("id"));
            item.put("averageRating", rating == null ? null : Math.round(rating.getDouble("average") * 10) / 10.0);
            item.put("reviewCount", rating == null ? 0 : rating.get("count"));
        }
    }
}
