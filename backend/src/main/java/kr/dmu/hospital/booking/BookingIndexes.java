package kr.dmu.hospital.booking;

import com.mongodb.client.model.IndexOptions;
import org.bson.Document;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.stereotype.Component;
import java.util.List;

/** Reservation collections and validators exist before any transaction starts. */
@Component
@Order(10)
public class BookingIndexes implements ApplicationRunner {

    private final MongoTemplate mongo;

    public BookingIndexes(MongoTemplate mongo) {
        this.mongo = mongo;
    }

    @Override
    public void run(ApplicationArguments args) {
        for (String collection : List.of(
            "doctors",
            "timeSlots",
            "reservations",
            "requests",
            "reservationEvents",
            "reviews"
        )) {
            if (!mongo.collectionExists(collection)) {
                mongo.createCollection(collection);
            }
        }
        mongo
            .getCollection("doctors")
            .createIndex(
                new Document("hospitalId", 1).append("departmentCode", 1).append("sampleCode", 1),
                new IndexOptions().unique(true).name("doctor_assignment_v1")
            );
        mongo
            .getCollection("timeSlots")
            .createIndex(
                new Document("doctorId", 1).append("startAt", 1),
                new IndexOptions().unique(true).name("doctor_start_v1")
            );
        mongo
            .getCollection("reservations")
            .createIndex(
                new Document("userId", 1).append("startAt", 1),
                new IndexOptions()
                    .unique(true)
                    .name("active_user_start_v1")
                    .partialFilterExpression(new Document("status", "RESERVED"))
            );
        mongo
            .getCollection("requests")
            .createIndex(
                new Document("userId", 1).append("key", 1),
                new IndexOptions().unique(true).name("user_request_key_v1")
            );
        mongo.getCollection("reservationEvents").createIndex(new Document("reservationId", 1).append("createdAt", 1));
        mongo
            .getCollection("reviews")
            .createIndex(
                new Document("hospitalId", 1).append("createdAt", -1).append("_id", -1),
                new IndexOptions().name("hospital_reviews_recent_v1")
            );
        mongo
            .getCollection("reviews")
            .createIndex(
                new Document("hospitalId", 1).append("doctorId", 1).append("createdAt", -1).append("_id", -1),
                new IndexOptions()
                    .name("doctor_reviews_recent_v1")
                    .partialFilterExpression(new Document("doctorRating", new Document("$exists", true)))
            );
        mongo.getCollection("reviews").createIndex(
            new Document("publicId", 1),
            new IndexOptions()
                .name("review_public_id_v1")
                .unique(true)
                .partialFilterExpression(new Document("publicId", new Document("$type", "string")))
        );
        mongo
            .getCollection("reservations")
            .createIndex(
                new Document("userId", 1).append("_id", 1),
                new IndexOptions()
                    .name("member_completed_review_visits_v1")
                    .partialFilterExpression(new Document("status", "COMPLETED"))
            );
        for (VisitReviewInput.Target target : VisitReviewInput.Target.values()) {
            Document key = new Document("hospitalId", 1)
                .append(target.countField, -1)
                .append("createdAt", -1)
                .append("_id", -1);
            String indexName =
                target == VisitReviewInput.Target.HOSPITAL
                    ? "hospital_reviews_popular_v1"
                    : "hospital_doctor_reviews_popular_v1";
            mongo
                .getCollection("reviews")
                .createIndex(
                    key,
                    new IndexOptions()
                        .name(indexName)
                        .partialFilterExpression(new Document(target.ratingField, new Document("$exists", true)))
                );
        }
        mongo
            .getCollection("reviews")
            .createIndex(
                new Document("hospitalId", 1)
                    .append("doctorId", 1)
                    .append("doctorLikeCount", -1)
                    .append("createdAt", -1)
                    .append("_id", -1),
                new IndexOptions()
                    .name("doctor_reviews_popular_v1")
                    .partialFilterExpression(new Document("doctorRating", new Document("$exists", true)))
            );
        mongo
            .getCollection("reviewLikes")
            .createIndex(
                new Document("userId", 1).append("reviewId", 1).append("target", 1),
                new IndexOptions().name("member_review_target_v1").unique(true)
            );
        mongo
            .getCollection("reviewLikes")
            .createIndex(
                new Document("userId", 1).append("createdAt", -1).append("_id", -1),
                new IndexOptions().name("member_likes_recent_v1")
            );
        mongo
            .getCollection("doctors")
            .createIndex(
                new Document("hospitalId", 1).append("active", 1).append("isVirtual", 1).append("departmentCode", 1),
                new IndexOptions().name("hospital_managed_doctors_v1")
            );
        mongo
            .getCollection("reservations")
            .createIndex(
                new Document("hospitalId", 1).append("startAt", -1).append("status", 1),
                new IndexOptions().name("hospital_reservations_v1")
            );
        for (String owner : List.of("userId", "hospitalId")) {
            mongo
                .getCollection("reservations")
                .createIndex(
                    new Document(owner, 1).append("startAt", -1).append("_id", -1).append("status", 1),
                    new IndexOptions().name(owner + "_reservation_pages_v1")
                );
        }

        Document slotProperties = new Document("capacity", new Document("bsonType", "int").append("minimum", 0))
            .append("reservedCount", new Document("bsonType", "int").append("minimum", 0))
            .append("closed", new Document("bsonType", "bool"))
            .append("doctorId", new Document("bsonType", "string"))
            .append("startAt", new Document("bsonType", "date"));
        Document slotSchema = new Document("bsonType", "object")
            .append("required", List.of("doctorId", "startAt", "capacity", "reservedCount", "closed"))
            .append("properties", slotProperties);
        mongo.executeCommand(
            new Document("collMod", "timeSlots")
                .append(
                    "validator",
                    new Document(
                        "$and",
                        List.of(
                            new Document("$jsonSchema", slotSchema),
                            new Document("$expr", new Document("$lte", List.of("$reservedCount", "$capacity")))
                        )
                    )
                )
                .append("validationLevel", "strict")
                .append("validationAction", "error")
        );
        mongo.executeCommand(
            new Document("collMod", "reservations")
                .append(
                    "validator",
                    new Document(
                        "$jsonSchema",
                        new Document("bsonType", "object")
                            .append("required", List.of("userId", "slotId", "startAt", "status"))
                            .append(
                                "properties",
                                new Document(
                                    "status",
                                    new Document("enum", List.of("RESERVED", "COMPLETED", "CANCELED"))
                                )
                                    .append("startAt", new Document("bsonType", "date"))
                                    .append("completedAt", new Document("bsonType", "date"))
                                    .append("completedBy", new Document("bsonType", "string"))
                                    .append("userId", new Document("bsonType", "string"))
                            )
                    )
                )
                .append("validationLevel", "strict")
                .append("validationAction", "error")
        );
    }
}
