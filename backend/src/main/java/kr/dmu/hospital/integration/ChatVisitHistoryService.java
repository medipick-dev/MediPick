package kr.dmu.hospital.integration;

import java.time.Clock;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Date;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.ArrayList;
import org.bson.Document;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Sort;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.stereotype.Service;

/** Read-only, bounded visit lookup for consultation; never loads notes, reviews or member contact details. */
@Service
public class ChatVisitHistoryService {

    private final MongoTemplate mongo;
    private final Clock clock;

    @Autowired
    public ChatVisitHistoryService(MongoTemplate mongo) {
        this(mongo, Clock.systemUTC());
    }

    ChatVisitHistoryService(MongoTemplate mongo, Clock clock) {
        this.mongo = mongo;
        this.clock = clock;
    }

    public List<Document> recent(String memberId) {
        if (memberId == null || memberId.isBlank())
            return List.of();
        Query query = project(Query.query(ownedRecent(memberId)))
            .with(Sort.by(Sort.Direction.DESC, "startAt", "_id"))
            .limit(20);
        return mongo.find(query, Document.class, "reservations");
    }

    public Document selected(String memberId, String reservationId, String department) {
        if (
            memberId == null ||
            memberId.isBlank() ||
            reservationId == null ||
            reservationId.isBlank() ||
            !Departments.contains(department)
        )
            return null;
        return mongo.findOne(
            project(
                Query.query(ownedRecent(memberId).and("_id").is(reservationId).and("departmentCode").is(department))
            ),
            Document.class,
            "reservations"
        );
    }

    public static List<Document> matching(List<Document> visits, String department) {
        if (!Departments.contains(department))
            return List.of();
        var hospitals = new LinkedHashSet<String>();
        List<Document> result = new ArrayList<>();
        for (Document visit : visits) {
            String hospital = visit.getString("hospitalId");
            if (
                !department.equals(visit.getString("departmentCode")) ||
                hospital == null ||
                hospital.isBlank() ||
                !hospitals.add(hospital)
            )
                continue;
            result.add(visit);
            if (result.size() == 3)
                break;
        }
        return result;
    }

    private Criteria ownedRecent(String memberId) {
        ZonedDateTime now = ZonedDateTime.now(clock.withZone(ZoneId.of("Asia/Seoul")));
        return Criteria.where("userId")
            .is(memberId)
            .and("status")
            .is("COMPLETED")
            .and("startAt")
            .gte(Date.from(now.minusMonths(6).toInstant()))
            .lte(Date.from(now.toInstant()));
    }

    private Query project(Query query) {
        query
            .fields()
            .include("_id")
            .include("hospitalId")
            .include("hospitalName")
            .include("departmentCode")
            .include("departmentName")
            .include("startAt")
            .include("completedAt");
        return query;
    }
}
