package kr.dmu.hospital.common;

import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import java.util.Date;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.bson.Document;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.data.mongodb.core.MongoTemplate;
import static org.junit.jupiter.api.Assertions.*;

@EnabledIfEnvironmentVariable(named = "MONGODB_TEST_URI", matches = "^mongodb://(?:127\\.0\\.0\\.1|localhost):\\d+/.*$")
class DatabaseMigrationsMongoTest {

    private MongoClient client;
    private MongoTemplate mongo;
    private String database;

    @BeforeEach
    void setUp() {
        client = MongoClients.create(System.getenv("MONGODB_TEST_URI"));
        database = "migration_test_" + UUID.randomUUID().toString().replace("-", "");
        mongo = new MongoTemplate(client, database);
    }

    @AfterEach
    void tearDown() {
        if (mongo != null && database != null && database.matches("migration_test_[a-f0-9]{32}"))
            mongo.getDb().drop();
        if (client != null)
            client.close();
    }

    @Test
    void newServerInstanceSkipsCompletedVersionButRunsANewVersion() {
        AtomicInteger calls = new AtomicInteger();
        new DatabaseMigrations(mongo).runOnce("repair-v1", calls::incrementAndGet);
        Document completed = record("repair-v1");
        new DatabaseMigrations(mongo).runOnce("repair-v1", calls::incrementAndGet);
        assertEquals(1, calls.get());
        assertEquals(completed, record("repair-v1"));
        assertEquals("COMPLETE", completed.getString("status"));
        assertFalse(completed.containsKey("owner"));
        assertFalse(completed.containsKey("leaseUntil"));
        new DatabaseMigrations(mongo).runOnce("repair-v2", calls::incrementAndGet);
        assertEquals(2, calls.get());
    }

    @Test
    void failedWorkIsNotMarkedCompleteAndCanBeRetried() {
        DatabaseMigrations migrations = new DatabaseMigrations(mongo);
        assertThrows(IllegalStateException.class, () -> migrations.runOnce("repair-v1", () -> {
            throw new IllegalStateException("test failure");
        }));
        assertEquals("FAILED", record("repair-v1").getString("status"));
        assertFalse(record("repair-v1").containsKey("completedAt"));
        migrations.runOnce("repair-v1", () -> {});
        assertEquals("COMPLETE", record("repair-v1").getString("status"));
    }

    @Test
    void twoServersRunTheSameVersionOnlyOnce() throws Exception {
        AtomicInteger calls = new AtomicInteger();
        CyclicBarrier start = new CyclicBarrier(2);
        try (var executor = Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<Void> task = () -> {
                start.await(5, TimeUnit.SECONDS);
                new DatabaseMigrations(mongo).runOnce("repair-v1", () -> {
                    calls.incrementAndGet();
                    try {
                        Thread.sleep(150);
                    } catch (InterruptedException error) {
                        Thread.currentThread().interrupt();
                        throw new IllegalStateException(error);
                    }
                });
                return null;
            };
            var first = executor.submit(task);
            var second = executor.submit(task);
            first.get(10, TimeUnit.SECONDS);
            second.get(10, TimeUnit.SECONDS);
        }
        assertEquals(1, calls.get());
        assertEquals("COMPLETE", record("repair-v1").getString("status"));
    }

    @Test
    void abandonedExpiredLeaseCanBeRecovered() {
        mongo.getCollection(DatabaseMigrations.COLLECTION).insertOne(
            new Document("_id", "repair-v1")
                .append("status", "RUNNING")
                .append("owner", "stopped-server")
                .append("leaseUntil", new Date(0))
        );
        AtomicInteger calls = new AtomicInteger();
        new DatabaseMigrations(mongo).runOnce("repair-v1", calls::incrementAndGet);
        assertEquals(1, calls.get());
        assertEquals("COMPLETE", record("repair-v1").getString("status"));
    }

    @Test
    void lostOwnershipCannotCompleteOrFailAnotherServersRecord() {
        assertThrows(IllegalStateException.class, () -> new DatabaseMigrations(mongo).runOnce("repair-v1", () ->
            mongo.getCollection(DatabaseMigrations.COLLECTION).updateOne(
                new Document("_id", "repair-v1"),
                new Document("$set", new Document("owner", "another-server"))
            )
        ));
        Document row = record("repair-v1");
        assertEquals("another-server", row.getString("owner"));
        assertEquals("RUNNING", row.getString("status"));
        assertFalse(row.containsKey("completedAt"));
        assertFalse(row.containsKey("failedAt"));
    }

    private Document record(String id) {
        return mongo.getCollection(DatabaseMigrations.COLLECTION).find(new Document("_id", id)).first();
    }
}
