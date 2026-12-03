package kr.dmu.hospital.integration;

import com.mongodb.client.MongoCollection;
import com.mongodb.client.MongoCursor;
import com.mongodb.client.model.IndexOptions;
import kr.dmu.hospital.common.DatabaseMigrations;
import org.bson.Document;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.stereotype.Component;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/** Selected-hospital detail cache schema, version 1. Existing facts are retained. */
@Component
@Order(5)
public class HospitalIndexes implements ApplicationRunner {

    static final String DETAIL_MIGRATION = "hospital-detail-schema-v1";
    private final MongoTemplate mongo;
    private final DatabaseMigrations migrations;

    public HospitalIndexes(MongoTemplate mongo) {
        this(mongo, new DatabaseMigrations(mongo));
    }

    @Autowired
    public HospitalIndexes(MongoTemplate mongo, DatabaseMigrations migrations) {
        this.mongo = mongo;
        this.migrations = migrations;
    }

    @Override
    public void run(ApplicationArguments args) {
        for (String name : List.of("hospitalDetails", "hospitalEvidence")) {
            if (!mongo.collectionExists(name)) {
                mongo.createCollection(name);
            }
        }
        MongoCollection<Document> hospitals = mongo.getCollection("hospitalDetails");
        hospitals.createIndex(
            new Document("provider", 1).append("externalId", 1),
            new IndexOptions().unique(true).name("hospital_provider_external_v1")
        );
        migrations.runOnce(DETAIL_MIGRATION, () -> backfillDetails(hospitals));
    }

    private void backfillDetails(MongoCollection<Document> hospitals) {
        MongoCollection<Document> evidence = mongo.getCollection("hospitalEvidence");
        // A missing source period means unknown; a fetch time is never a source period.
        evidence.updateMany(
            new Document("basePeriod", new Document("$exists", false)),
            new Document("$set", new Document("basePeriod", null))
        );
        Document fields = new Document("location", 1)
            .append("latitude", 1)
            .append("longitude", 1)
            .append("basicFetchedAt", 1)
            .append("evidence", 1);
        try (MongoCursor<Document> cursor = hospitals.find().projection(fields).batchSize(100).iterator()) {
            List<Document> batch = new ArrayList<>();
            while (cursor.hasNext()) {
                batch.add(cursor.next());
                if (batch.size() == 100) {
                    backfillBatch(hospitals, evidence, batch);
                    batch.clear();
                }
            }
            if (!batch.isEmpty())
                backfillBatch(hospitals, evidence, batch);
        }
    }

    private void backfillBatch(
        MongoCollection<Document> hospitals,
        MongoCollection<Document> evidence,
        List<Document> batch
    ) {
        List<Object> ids = batch.stream().map(hospital -> hospital.get("_id")).toList();
        Map<Object, List<Document>> facts = new HashMap<>();
        try (MongoCursor<Document> cursor = evidence.find(
            new Document("hospitalId", new Document("$in", ids)).append("kind", "BASIC")
        ).iterator()) {
            while (cursor.hasNext()) {
                Document fact = cursor.next();
                facts.computeIfAbsent(fact.get("hospitalId"), ignored -> new ArrayList<>()).add(fact);
            }
        }
        for (Document hospital : batch)
            backfill(hospitals, hospital, facts.getOrDefault(hospital.get("_id"), List.of()));
    }

    private void backfill(MongoCollection<Document> hospitals, Document hospital, List<Document> basicFacts) {
        Document filter = new Document("_id", hospital.get("_id"));
        Document changes = new Document();
        if (!hospital.containsKey("location")) {
            filter.put("location", new Document("$exists", false));
            matchObserved(filter, hospital, "latitude");
            matchObserved(filter, hospital, "longitude");
            changes.put("location", location(hospital));
        }

        Object originalEvidence = hospital.get("evidence");
        Date basicTime = latestTime(basicFacts);
        if (basicTime == null && originalEvidence instanceof List<?> entries) {
            basicTime = latestEmbeddedTime(entries);
        }
        if (!hospital.containsKey("basicFetchedAt")) {
            filter.put("basicFetchedAt", new Document("$exists", false));
            matchObserved(filter, hospital, "evidence");
            changes.put("basicFetchedAt", basicTime);
        }

        if (originalEvidence instanceof List<?> entries) {
            List<Object> updated = new ArrayList<>();
            boolean hasBasic = false;
            for (Object entry : entries) {
                if (!(entry instanceof Document fact)) {
                    updated.add(entry);
                    continue;
                }
                Document copy = new Document(fact);
                if ("BASIC".equals(fact.get("kind"))) {
                    hasBasic = true;
                    Document latest = matchingNewerBasic(fact, basicFacts);
                    if (latest != null) {
                        copy.putAll(latest);
                        // A previously recorded period remains an explicit source fact.
                        if (fact.get("basePeriod") != null)
                            copy.put("basePeriod", fact.get("basePeriod"));
                    }
                }
                if (!copy.containsKey("basePeriod"))
                    copy.put("basePeriod", null);
                updated.add(copy);
            }
            if (!hasBasic) {
                Document latest = latestBasicFact(basicFacts);
                if (latest != null)
                    updated.add(new Document(latest));
            }
            if (!updated.equals(entries)) {
                filter.put("evidence", originalEvidence);
                changes.put("evidence", updated);
            }
        } else if (!hospital.containsKey("evidence")) {
            Document latest = latestBasicFact(basicFacts);
            if (latest != null) {
                filter.put("evidence", new Document("$exists", false));
                changes.put("evidence", List.of(new Document(latest)));
            }
        }

        if (!changes.isEmpty()) {
            // Conditional updates cannot replace fields refreshed by a concurrent request.
            if (
                hospitals.updateOne(filter, new Document("$set", changes)).getMatchedCount() == 0 &&
                hospitals.find(new Document("_id", hospital.get("_id"))).projection(new Document("_id", 1)).first() != null
            )
                throw new IllegalStateException(
                    "Hospital details changed during migration. Retry after the active update."
                );
        }
    }

    private void matchObserved(Document filter, Document original, String field) {
        if (original.containsKey(field)) {
            filter.put(field, new Document("$eq", original.get(field)).append("$exists", true));
        } else {
            filter.put(field, new Document("$exists", false));
        }
    }

    private Document location(Document hospital) {
        Object latitude = hospital.get("latitude");
        Object longitude = hospital.get("longitude");
        if (!(latitude instanceof Number lat) || !(longitude instanceof Number lon))
            return null;
        double latValue = lat.doubleValue();
        double lonValue = lon.doubleValue();
        if (
            !Double.isFinite(latValue) ||
            !Double.isFinite(lonValue) ||
            latValue < -90 ||
            latValue > 90 ||
            lonValue < -180 ||
            lonValue > 180
        )
            return null;
        return new Document("latitude", latValue).append("longitude", lonValue);
    }

    private Date latestTime(List<Document> facts) {
        Date latest = null;
        for (Document fact : facts) {
            if (fact.get("fetchedAt") instanceof Date date && (latest == null || date.after(latest))) {
                latest = date;
            }
        }
        return latest;
    }

    private Date latestEmbeddedTime(List<?> entries) {
        List<Document> basic = new ArrayList<>();
        for (Object entry : entries) {
            if (entry instanceof Document fact && "BASIC".equals(fact.get("kind")))
                basic.add(fact);
        }
        return latestTime(basic);
    }

    private Document latestBasicFact(List<Document> facts) {
        Document latest = null;
        for (Document fact : facts) {
            if (
                latest == null ||
                (fact.get("fetchedAt") instanceof Date time &&
                    (!(latest.get("fetchedAt") instanceof Date previous) || time.after(previous)))
            )
                latest = fact;
        }
        return latest;
    }

    private Document matchingNewerBasic(Document embedded, List<Document> facts) {
        if (!(embedded.get("fetchedAt") instanceof Date originalTime))
            return null;
        Document latest = null;
        for (Document fact : facts) {
            boolean sameFact = embedded.containsKey("_id")
                ? Objects.equals(embedded.get("_id"), fact.get("_id"))
                : Objects.equals(embedded.get("value"), fact.get("value"));
            if (
                sameFact &&
                fact.get("fetchedAt") instanceof Date time &&
                time.after(originalTime) &&
                (latest == null || time.after(latest.getDate("fetchedAt")))
            )
                latest = fact;
        }
        return latest;
    }
}
