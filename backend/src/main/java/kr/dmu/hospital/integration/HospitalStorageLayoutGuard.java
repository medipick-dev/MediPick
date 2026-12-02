package kr.dmu.hospital.integration;

import org.bson.Document;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.stereotype.Component;

/** Refuses the former nationwide catalogue before indexes or writers can touch it. */
@Component
public class HospitalStorageLayoutGuard implements SmartInitializingSingleton {

    private final MongoTemplate mongo;

    public HospitalStorageLayoutGuard(MongoTemplate mongo) {
        this.mongo = mongo;
    }

    @Override
    public void afterSingletonsInstantiated() {
        if (mongo.collectionExists("hospitalBasicCatalog")) {
            throw incompatibleLayout();
        }
        String collection = HospitalStorage.collection(mongo);
        if (
            HospitalStorage.COLLECTION.equals(collection) && mongo.collectionExists("hospitalRegistrations")
        )
            throw incompatibleLayout();
        if (!mongo.collectionExists(collection)) {
            if (
                mongo.findById(HospitalStorage.STATE_ID, Document.class, HospitalStorage.STATE_COLLECTION) != null
            )
                throw incompatibleLayout();
            return;
        }

        // The one-time migration verifies every document. Startup reads only one row.
        Document hospital = mongo
            .getCollection(collection)
            .find()
            .projection(
                new Document("storageVersion", 1)
                    .append("status", 1)
                    .append("userId", 1)
                    .append("businessNumber", 1)
                    .append("active", 1)
                    .append("apiFields", 1)
            )
            .limit(1)
            .first();
        if (hospital == null)
            return;
        if (
            !Integer.valueOf(2).equals(hospital.get("storageVersion")) ||
            !("ACTIVE".equals(hospital.get("status")) || "INACTIVE".equals(hospital.get("status"))) ||
            !(hospital.get("userId") instanceof String) ||
            !(hospital.get("businessNumber") instanceof String) ||
            !(hospital.get("active") instanceof Boolean) ||
            !(hospital.get("apiFields") instanceof Document)
        ) {
            throw incompatibleLayout();
        }
    }

    private IllegalStateException incompatibleLayout() {
        return new IllegalStateException(
            "Hospital storage names require the verified collection migration: " +
                "hospitals must contain registered hospitals with storageVersion 2 and hospitalDetails must contain detail caches. " +
                "Startup stopped without changing stored data."
        );
    }
}
