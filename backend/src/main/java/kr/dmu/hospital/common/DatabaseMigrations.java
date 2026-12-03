package kr.dmu.hospital.common;

import com.mongodb.MongoException;
import com.mongodb.client.MongoCollection;
import com.mongodb.client.model.FindOneAndUpdateOptions;
import com.mongodb.client.model.ReturnDocument;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.bson.Document;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.stereotype.Component;

/** Database-scoped completion records keep legacy repairs out of normal startup. */
@Component
public class DatabaseMigrations {

    public static final String COLLECTION = "schemaMigrations";
    private static final Duration LEASE = Duration.ofMinutes(2);
    private static final Duration WAIT_LIMIT = Duration.ofMinutes(15);
    private final MongoTemplate mongo;

    public DatabaseMigrations(MongoTemplate mongo) {
        this.mongo = mongo;
    }

    public void runOnce(String id, Runnable work) {
        if (id == null || !id.matches("[a-z][a-z0-9-]{0,100}"))
            throw new IllegalArgumentException("Invalid database migration identifier.");
        MongoCollection<Document> records = mongo.getCollection(COLLECTION);
        String owner = UUID.randomUUID().toString();
        Instant deadline = Instant.now().plus(WAIT_LIMIT);
        while (true) {
            Document existing = records.find(new Document("_id", id)).first();
            if (existing != null && "COMPLETE".equals(existing.getString("status")))
                return;
            if (claim(records, id, owner)) {
                execute(records, id, owner, work);
                return;
            }
            if (Instant.now().isAfter(deadline))
                throw new IllegalStateException("Timed out waiting for database migration: " + id);
            try {
                Thread.sleep(1000);
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException("Interrupted while waiting for database migration: " + id, error);
            }
        }
    }

    private boolean claim(MongoCollection<Document> records, String id, String owner) {
        Instant now = Instant.now();
        Document available = new Document("_id", id)
            .append("status", new Document("$ne", "COMPLETE"))
            .append(
                "$or",
                List.of(
                    new Document("leaseUntil", new Document("$exists", false)),
                    new Document("leaseUntil", new Document("$lte", Date.from(now)))
                )
            );
        Document update = new Document(
            "$set",
            new Document("status", "RUNNING")
                .append("owner", owner)
                .append("startedAt", Date.from(now))
                .append("leaseUntil", Date.from(now.plus(LEASE)))
        ).append("$unset", new Document("failedAt", "").append("completedAt", ""));
        try {
            return records.findOneAndUpdate(
                available,
                update,
                new FindOneAndUpdateOptions().upsert(true).returnDocument(ReturnDocument.AFTER)
            ) != null;
        } catch (MongoException error) {
            // The unique _id belongs to a completed migration or another live server.
            if (error.getCode() == 11000)
                return false;
            throw error;
        }
    }

    private void execute(MongoCollection<Document> records, String id, String owner, Runnable work) {
        AtomicBoolean leaseLost = new AtomicBoolean();
        ScheduledExecutorService heartbeat = Executors.newSingleThreadScheduledExecutor(task -> {
            Thread thread = new Thread(task, "database-migration-lease");
            thread.setDaemon(true);
            return thread;
        });
        heartbeat.scheduleAtFixedRate(() -> {
            try {
                if (records.updateOne(
                    owned(id, owner),
                    new Document("$set", new Document("leaseUntil", Date.from(Instant.now().plus(LEASE))))
                ).getMatchedCount() != 1)
                    leaseLost.set(true);
            } catch (RuntimeException error) {
                leaseLost.set(true);
            }
        }, 20, 20, TimeUnit.SECONDS);
        try {
            work.run();
            if (leaseLost.get())
                throw new IllegalStateException("Database migration ownership was lost: " + id);
            Document current = owned(id, owner)
                .append("leaseUntil", new Document("$gt", new Date()));
            if (records.updateOne(
                current,
                new Document("$set", new Document("status", "COMPLETE").append("completedAt", new Date()))
                    .append("$unset", new Document("owner", "").append("leaseUntil", ""))
            ).getMatchedCount() != 1)
                throw new IllegalStateException("Database migration could not be completed: " + id);
        } catch (RuntimeException | Error failure) {
            try {
                records.updateOne(
                    owned(id, owner),
                    new Document("$set", new Document("status", "FAILED").append("failedAt", new Date()))
                        .append("$unset", new Document("owner", "").append("leaseUntil", ""))
                );
            } catch (RuntimeException recordFailure) {
                failure.addSuppressed(recordFailure);
            }
            throw failure;
        } finally {
            heartbeat.shutdownNow();
        }
    }

    private Document owned(String id, String owner) {
        return new Document("_id", id).append("status", "RUNNING").append("owner", owner);
    }
}
