package kr.dmu.hospital.integration;

import com.mongodb.MongoWriteException;
import com.mongodb.ConnectionString;
import com.mongodb.MongoClientSettings;
import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import com.mongodb.client.MongoCollection;
import com.mongodb.event.CommandListener;
import com.mongodb.event.CommandStartedEvent;
import kr.dmu.hospital.common.DatabaseMigrations;
import org.bson.Document;
import org.bson.conversions.Bson;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.data.mongodb.core.MongoTemplate;
import java.util.Date;
import java.util.List;
import java.util.UUID;
import java.util.ArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.any;

/** Real local MongoDB only; never opens or drops the application's database. */
@EnabledIfEnvironmentVariable(named = "MONGODB_TEST_URI", matches = "^mongodb://(?:127\\.0\\.0\\.1|localhost):\\d+/.*$")
class HospitalIndexesMongoTest {

    private MongoClient client;
    private MongoTemplate mongo;
    private String database;
    private final AtomicInteger detailReads = new AtomicInteger();
    private final AtomicInteger evidenceReads = new AtomicInteger();

    @BeforeEach
    void setUp() {
        String uri = System.getenv("MONGODB_TEST_URI");
        if (uri == null || !uri.matches("^mongodb://(?:127\\.0\\.0\\.1|localhost):\\d+/.*$")) {
            throw new IllegalStateException("Schema tests require an explicit local MongoDB URI.");
        }
        database = "hospital_schema_test_" + UUID.randomUUID().toString().replace("-", "");
        client = MongoClients.create(MongoClientSettings.builder()
            .applyConnectionString(new ConnectionString(uri))
            .addCommandListener(new CommandListener() {
                @Override
                public void commandStarted(CommandStartedEvent event) {
                    if (!database.equals(event.getDatabaseName()) || !"find".equals(event.getCommandName()))
                        return;
                    String collection = event.getCommand().getString("find").getValue();
                    if ("hospitalDetails".equals(collection))
                        detailReads.incrementAndGet();
                    if ("hospitalEvidence".equals(collection))
                        evidenceReads.incrementAndGet();
                }
            })
            .build());
        mongo = new MongoTemplate(client, database);
    }

    @AfterEach
    void tearDown() {
        if (mongo != null && database != null && database.matches("hospital_schema_test_[a-f0-9]{32}")) {
            mongo.getDb().drop();
        }
        if (client != null)
            client.close();
    }

    @Test
    void detailStartupBackfillLeavesTheBasicHospitalCollectionUnchanged() {
        Document basic = hospital("basic", "basic-source")
            .append("active", true)
            .append("apiFields", new Document("yadmNm", "기본 병원"));
        mongo.getCollection("hospitals").insertOne(basic);
        insert(hospital("selected", "selected-source").append("latitude", 37.25).append("longitude", 127.05));
        migrate();
        assertEquals(basic, mongo.getCollection("hospitals").find(new Document("_id", "basic")).first());
        assertEquals(new Document("latitude", 37.25).append("longitude", 127.05), get("selected").get("location"));
        assertEquals(1, mongo.getCollection("hospitalDetails").countDocuments());
    }

    @Test
    void enforcesProviderExternalIdentityWithNamedUniqueIndex() {
        migrate();
        mongo.getCollection("hospitalDetails").insertOne(hospital("one", "shared"));
        assertThrows(MongoWriteException.class, () ->
            mongo.getCollection("hospitalDetails").insertOne(hospital("two", "shared"))
        );
        mongo.getCollection("hospitalDetails").insertOne(hospital("three", "shared").append("provider", "SAMPLE"));
        Document index = mongo
            .getCollection("hospitalDetails")
            .listIndexes()
            .into(new java.util.ArrayList<>())
            .stream()
            .filter(row -> "hospital_provider_external_v1".equals(row.getString("name")))
            .findFirst()
            .orElseThrow();
        assertEquals(Boolean.TRUE, index.getBoolean("unique"));
        assertEquals(new Document("provider", 1).append("externalId", 1), index.get("key"));
    }

    @Test
    void backfillsFiniteLocationAndPreservesExistingLocationAndOtherFields() {
        insert(hospital("valid", "a").append("latitude", 37.25).append("longitude", 127.05).append("custom", "keep"));
        insert(hospital("invalid", "b").append("latitude", Double.NaN).append("longitude", 127));
        insert(hospital("range", "c").append("latitude", 95).append("longitude", 127));
        Document location = new Document("custom", "original");
        insert(hospital("existing", "d").append("location", location).append("latitude", 37).append("longitude", 127));
        migrate();
        assertEquals(new Document("latitude", 37.25).append("longitude", 127.05), get("valid").get("location"));
        assertEquals("keep", get("valid").getString("custom"));
        assertEquals(Double.valueOf(37.25), get("valid").getDouble("latitude"));
        assertTrue(get("invalid").containsKey("location"));
        assertNull(get("invalid").get("location"));
        assertNull(get("range").get("location"));
        assertEquals(location, get("existing").get("location"));
    }

    @Test
    void marksUnknownPeriodsWithoutInventingOrOverwritingSourcePeriods() {
        Document unknown = fact("unknown", "h", "DEPARTMENT", new Date(1000));
        Document known = fact("known", "h", "DESIGNATION", new Date(2000)).append("basePeriod", "2026-2028");
        insert(hospital("h", "a").append("evidence", List.of(unknown, known)));
        mongo.getCollection("hospitalEvidence").insertMany(List.of(new Document(unknown), new Document(known)));
        migrate();
        List<Document> embedded = get("h").getList("evidence", Document.class);
        assertTrue(embedded.get(0).containsKey("basePeriod"));
        assertNull(embedded.get(0).get("basePeriod"));
        assertEquals("2026-2028", embedded.get(1).getString("basePeriod"));
        Document storedUnknown = mongo.getCollection("hospitalEvidence").find(new Document("_id", "unknown")).first();
        assertNotNull(storedUnknown);
        assertTrue(storedUnknown.containsKey("basePeriod"));
        assertNull(storedUnknown.get("basePeriod"));
        assertEquals(
            "2026-2028",
            mongo.getCollection("hospitalEvidence").find(new Document("_id", "known")).first().getString("basePeriod")
        );
    }

    @Test
    void derivesBasicTimeFromBasicEvidenceAndSynchronizesOnlyNewerMatchingFacts() {
        Date old = new Date(1000),
            newer = new Date(2000),
            detail = new Date(9000);
        Document embedded = fact("basic", "h", "BASIC", old)
            .append("basePeriod", "known-period")
            .append("extra", "keep");
        Document designation = fact("designation", "h", "DESIGNATION", detail).append("basePeriod", null);
        insert(hospital("h", "a").append("fetchedAt", detail).append("evidence", List.of(embedded, designation)));
        mongo.getCollection("hospitalEvidence").insertOne(fact("basic", "h", "BASIC", newer));
        insert(
            hospital("fallback", "b")
                .append("fetchedAt", detail)
                .append("evidence", List.of(fact("fallback-basic", "fallback", "BASIC", old)))
        );
        insert(hospital("unknown", "c").append("fetchedAt", detail));
        insert(hospital("preserved", "d").append("basicFetchedAt", old).append("fetchedAt", detail));
        Document onlyDetail = fact("only-detail", "restore", "DEPARTMENT", detail).append("basePeriod", null);
        insert(hospital("restore", "e").append("evidence", List.of(onlyDetail)));
        mongo.getCollection("hospitalEvidence").insertOne(fact("restore-basic", "restore", "BASIC", newer));
        insert(
            hospital("upgrade-period", "f").append(
                "evidence",
                List.of(fact("upgrade-basic", "upgrade-period", "BASIC", old).append("basePeriod", null))
            )
        );
        mongo
            .getCollection("hospitalEvidence")
            .insertOne(fact("upgrade-basic", "upgrade-period", "BASIC", newer).append("basePeriod", "source-period"));
        migrate();
        assertEquals(newer, get("h").getDate("basicFetchedAt"));
        List<Document> updated = get("h").getList("evidence", Document.class);
        assertEquals(newer, updated.get(0).getDate("fetchedAt"));
        assertEquals("known-period", updated.get(0).getString("basePeriod"));
        assertEquals("keep", updated.get(0).getString("extra"));
        assertEquals(designation, updated.get(1));
        assertEquals(old, get("fallback").getDate("basicFetchedAt"));
        assertTrue(get("unknown").containsKey("basicFetchedAt"));
        assertNull(get("unknown").get("basicFetchedAt"));
        assertEquals(old, get("preserved").getDate("basicFetchedAt"));
        List<Document> restored = get("restore").getList("evidence", Document.class);
        assertEquals(2, restored.size());
        assertEquals(onlyDetail, restored.getFirst());
        assertEquals("BASIC", restored.getLast().getString("kind"));
        assertEquals(newer, restored.getLast().getDate("fetchedAt"));
        assertEquals(newer, get("restore").getDate("basicFetchedAt"));
        assertEquals(
            "source-period",
            get("upgrade-period").getList("evidence", Document.class).getFirst().getString("basePeriod")
        );
    }

    @Test
    void groupsBasicEvidenceByHospitalWithoutMixingOtherHospitalsOrDetailKinds() {
        Date old = new Date(1000),
            mine = new Date(2000),
            other = new Date(5000);
        insert(hospital("mine", "a"));
        insert(hospital("other", "b"));
        insert(hospital("none", "c"));
        mongo.getCollection("hospitalEvidence").insertOne(fact("mine-basic", "mine", "BASIC", mine));
        mongo.getCollection("hospitalEvidence").insertOne(fact("mine-old", "mine", "BASIC", old));
        mongo.getCollection("hospitalEvidence").insertOne(fact("mine-detail", "mine", "DEPARTMENT", new Date(9000)));
        mongo.getCollection("hospitalEvidence").insertOne(fact("other-basic", "other", "BASIC", other));
        migrate();
        assertEquals(mine, get("mine").getDate("basicFetchedAt"));
        assertEquals("mine-basic", get("mine").getList("evidence", Document.class).getFirst().getString("_id"));
        assertEquals(other, get("other").getDate("basicFetchedAt"));
        assertEquals("other-basic", get("other").getList("evidence", Document.class).getFirst().getString("_id"));
        assertNull(get("none").get("basicFetchedAt"));
        assertFalse(get("none").containsKey("evidence"));
    }

    @Test
    void completedMigrationSkipsDataReadsOnTheNextServerStart() {
        insert(hospital("h", "a").append("evidence", List.of(fact("basic", "h", "BASIC", new Date(1000)))));
        migrate();
        Document first = get("h");
        detailReads.set(0);
        evidenceReads.set(0);
        migrate();
        assertEquals(0, detailReads.get());
        assertEquals(0, evidenceReads.get());
        assertEquals(first, get("h"));
        assertEquals(3, mongo.getCollectionNames().size());
        assertEquals("COMPLETE", mongo.getCollection(DatabaseMigrations.COLLECTION)
            .find(new Document("_id", HospitalIndexes.DETAIL_MIGRATION)).first().getString("status"));
        assertEquals(1, mongo.getCollection("hospitalDetails").countDocuments());
    }

    @Test
    void initialMigrationReadsBasicEvidenceOnceInsteadOfOncePerHospital() {
        List<Document> hospitals = new ArrayList<>();
        List<Document> facts = new ArrayList<>();
        for (int index = 0; index < 205; index++) {
            String id = "hospital-" + index;
            hospitals.add(hospital(id, id).append("latitude", 37).append("longitude", 127));
            facts.add(fact("fact-" + index, id, "BASIC", new Date(1000)));
        }
        mongo.getCollection("hospitalDetails").insertMany(hospitals);
        mongo.getCollection("hospitalEvidence").insertMany(facts);
        migrate();
        assertEquals(1, detailReads.get());
        assertEquals(1, evidenceReads.get());
        assertEquals(205, mongo.getCollection("hospitalDetails").countDocuments(
            new Document("basicFetchedAt", new Date(1000))
                .append("location", new Document("latitude", 37.0).append("longitude", 127.0))
        ));
    }

    @Test
    void concurrentRefreshIsPreservedAndDoesNotMarkIncompleteRepairsComplete() {
        insert(hospital("h", "a").append("latitude", 37).append("longitude", 127)
            .append("evidence", List.of(fact("old", "h", "BASIC", new Date(1000)))));
        Document fresh = fact("fresh", "h", "DEPARTMENT", new Date(2000)).append("basePeriod", null);
        MongoTemplate observed = spy(mongo);
        MongoCollection<Document> details = spy(mongo.getCollection("hospitalDetails"));
        doReturn(details).when(observed).getCollection("hospitalDetails");
        doAnswer(call -> {
            mongo.getCollection("hospitalDetails").updateOne(
                new Document("_id", "h"),
                new Document("$set", new Document("evidence", List.of(fresh)))
            );
            return call.callRealMethod();
        }).when(details).updateOne(any(Bson.class), any(Bson.class));
        assertThrows(IllegalStateException.class, () -> new HospitalIndexes(observed).run(
            new DefaultApplicationArguments(new String[0])
        ));
        assertEquals(List.of(fresh), get("h").getList("evidence", Document.class));
        assertEquals("FAILED", mongo.getCollection(DatabaseMigrations.COLLECTION)
            .find(new Document("_id", HospitalIndexes.DETAIL_MIGRATION)).first().getString("status"));
        migrate();
        assertEquals(new Document("latitude", 37.0).append("longitude", 127.0), get("h").get("location"));
        assertEquals(List.of(fresh), get("h").getList("evidence", Document.class));
    }

    private Document hospital(String id, String externalId) {
        return new Document("_id", id)
            .append("provider", "HIRA")
            .append("externalId", externalId)
            .append("name", "Test hospital");
    }

    private Document fact(String id, String hospitalId, String kind, Date fetchedAt) {
        return new Document("_id", id)
            .append("hospitalId", hospitalId)
            .append("kind", kind)
            .append("value", id)
            .append("sourceUrl", "https://example.test/source")
            .append("fetchedAt", fetchedAt);
    }

    private void insert(Document document) {
        mongo.getCollection("hospitalDetails").insertOne(document);
    }

    private Document get(String id) {
        return mongo.getCollection("hospitalDetails").find(new Document("_id", id)).first();
    }

    private void migrate() {
        new HospitalIndexes(mongo).run(new DefaultApplicationArguments(new String[0]));
    }
}
