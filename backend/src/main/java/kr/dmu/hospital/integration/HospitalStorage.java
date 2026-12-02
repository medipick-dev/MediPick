package kr.dmu.hospital.integration;

import kr.dmu.hospital.common.ApiException;
import org.bson.Document;
import org.springframework.data.mongodb.core.MongoTemplate;

/** The temporary bridge is selected in one migration record, never by caller input. */
public final class HospitalStorage {

    public static final String COLLECTION = "hospitals";
    public static final String STATE_COLLECTION = "hospitalImportRuns";
    public static final String STATE_ID = "hospital-registered-storage-v2";

    private HospitalStorage() {
    }

    public static String collection(MongoTemplate mongo) {
        Document state = mongo.findById(STATE_ID, Document.class, STATE_COLLECTION);
        if (state == null)
            return COLLECTION;
        String phase = state.getString("phase");
        if ("MIGRATING".equals(phase))
            throw new ApiException(
                503,
                "병원 정보를 정리하고 있어요. 잠시 후 다시 시도해 주세요."
            );
        if (
            "BRIDGE".equals(phase) && "hospitalRegistrations".equals(state.getString("collection"))
        )
            return "hospitalRegistrations";
        if ("FINAL".equals(phase) && COLLECTION.equals(state.getString("collection")))
            return COLLECTION;
        throw new ApiException(503, "병원 정보 저장소 상태를 확인하고 있어요. 잠시 후 다시 시도해 주세요.");
    }
}
