package kr.dmu.hospital.booking;

import org.bson.Document;
import org.springframework.data.mongodb.core.MongoTemplate;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class ReviewRatings {
    private ReviewRatings() {}

    public static void addHospitalRatings(MongoTemplate mongo, List<Map<String, Object>> hospitals) {
        addRatings(mongo, hospitals, new Document(), "hospitalId", "hospitalRating");
    }

    public static void addDoctorRatings(MongoTemplate mongo, String hospitalId, List<Document> doctors) {
        addRatings(mongo, doctors, new Document("hospitalId", hospitalId), "doctorId", "doctorRating");
    }

    private static void addRatings(MongoTemplate mongo, List<? extends Map<String, Object>> items,
                                   Document filter, String groupField, String ratingField) {
        if (items.isEmpty()) return;
        List<Object> ids = items.stream().map(item -> item.get("id")).toList();
        filter.append(groupField, new Document("$in", ids)).append(ratingField, new Document("$type", "number"));
        Document group = new Document("_id", "$" + groupField)
                .append("average", new Document("$avg", "$" + ratingField))
                .append("count", new Document("$sum", 1));
        Map<String, Document> ratings = new HashMap<>();
        mongo.getCollection("reviews").aggregate(List.of(new Document("$match", filter), new Document("$group", group)))
                .forEach(row -> ratings.put(row.getString("_id"), row));

        for (Map<String, Object> item : items) {
            Document rating = ratings.get(item.get("id"));
            item.put("averageRating", rating == null ? null : Math.round(rating.getDouble("average") * 10) / 10.0);
            item.put("reviewCount", rating == null ? 0 : rating.get("count"));
        }
    }
}
