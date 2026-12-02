package kr.dmu.hospital.integration;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import kr.dmu.hospital.auth.UserPrincipal;
import kr.dmu.hospital.auth.HospitalName;
import kr.dmu.hospital.booking.BookingService;
import kr.dmu.hospital.common.ApiException;
import org.bson.Document;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** Bounded, read-only tools. Model arguments never select a member, collection, query or write operation. */
@Service
public class ChatTools {

    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private static final int VISIT_LIMIT = 20,
        DOCTOR_LIMIT = 30,
        SLOT_LIMIT = 100;
    private static final List<String> HOSPITAL_FIELDS = List.of(
        "id",
        "name",
        "address",
        "tel",
        "departmentCode",
        "departmentName",
        "hospitalType",
        "averageRating",
        "reviewCount",
        "latitude",
        "longitude",
        "distanceKm",
        "source",
        "fetchedAt",
        "recommendationReason"
    );
    private static final List<String> DOCTOR_FIELDS = List.of(
        "id",
        "hospitalId",
        "departmentCode",
        "departmentName",
        "name",
        "specialty",
        "active",
        "isVirtual",
        "averageRating",
        "reviewCount"
    );
    private static final List<String> SLOT_FIELDS = List.of(
        "id",
        "doctorId",
        "startAt",
        "capacity",
        "reservedCount",
        "remaining",
        "closed"
    );
    private final ChatVisitHistoryService history;
    private final HospitalRecommendationService recommendations;
    private final BookingService booking;
    private final Clock clock;

    @Autowired
    public ChatTools(
        ChatVisitHistoryService history,
        HospitalRecommendationService recommendations,
        BookingService booking
    ) {
        this(history, recommendations, booking, Clock.systemUTC());
    }

    ChatTools(
        ChatVisitHistoryService history,
        HospitalRecommendationService recommendations,
        BookingService booking,
        Clock clock
    ) {
        this.history = history;
        this.recommendations = recommendations;
        this.booking = booking;
        this.clock = clock;
    }

    public record Result(Map<String, Object> facts, Map<String, Object> ui) {}

    public List<Map<String, Object>> definitions() {
        return List.of(
            definition(
                "get_recent_visits",
                "본인의 최근 6개월 완료 진료를 최대 20건 조회합니다. 같은 질환이었다고 추정하지 마세요. departmentCode 빈값은 모든 진료과입니다.",
                Map.of("departmentCode", departmentSchema(true))
            ),
            definition(
                "get_previous_hospital",
                "본인의 진료 이력을 다시 검증하고 그 병원이 현재 같은 진료과를 운영하는지 조회합니다.",
                Map.of("reservationId", idSchema(), "departmentCode", departmentSchema(false))
            ),
            definition(
                "search_hospitals",
                "등록된 병원 중 진료과·지역·규모 조건으로 최대 3곳을 조회합니다. excludePreviousHospitals는 이전 병원을 제외할 때만 true입니다. region은 명시 지역 또는 전국이며, 빈값은 사용자가 현재 위치를 제공한 경우만 가능합니다.",
                Map.of(
                    "departmentCode",
                    departmentSchema(false),
                    "region",
                    Map.of("type", "string", "maxLength", 80),
                    "facilityPreference",
                    Map.of("type", "string", "enum", List.of("CLINIC", "LARGE", "ANY", "UNDECIDED")),
                    "excludePreviousHospitals",
                    Map.of("type", "boolean")
                )
            ),
            definition(
                "get_hospital",
                "선택한 병원의 현재 등록 상태와 진료과를 다시 확인하고 공개 병원 정보를 조회합니다.",
                Map.of("hospitalId", idSchema(), "departmentCode", departmentSchema(false))
            ),
            definition(
                "get_hospital_doctors",
                "선택한 병원·진료과의 현재 예약 가능한 실제 의료진을 최대 30명 조회합니다.",
                Map.of("hospitalId", idSchema(), "departmentCode", departmentSchema(false))
            ),
            definition(
                "get_doctor_slots",
                "검증된 병원·진료과·의료진의 오늘부터 365일 이내 특정 날짜 예약 가능 시간을 최대 100개 조회합니다. 조회는 예약을 생성하거나 확정하지 않습니다.",
                Map.of(
                    "hospitalId",
                    idSchema(),
                    "departmentCode",
                    departmentSchema(false),
                    "doctorId",
                    idSchema(),
                    "date",
                    Map.of("type", "string", "pattern", "^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
                )
            )
        );
    }

    public Result execute(String name, JsonNode arguments, UserPrincipal member) {
        return execute(name, arguments, member, null, null);
    }

    /** Coordinates come from the validated request, never from generated function arguments. */
    public Result execute(String name, JsonNode arguments, UserPrincipal member, Double latitude, Double longitude) {
        requireMember(member);
        if (arguments == null || !arguments.isObject() || arguments.toString().length() > 4096)
            throw invalid(
                "조회 조건을 다시 확인해 주세요."
            );
        validateLocation(latitude, longitude);
        if (name == null)
            throw invalid("지원하지 않는 상담 조회입니다.");
        return switch (name) {
            case "get_recent_visits" -> recent(arguments, member);
            case "get_previous_hospital" -> previous(arguments, member);
            case "search_hospitals" -> search(arguments, member, latitude, longitude);
            case "get_hospital" -> hospital(arguments);
            case "get_hospital_doctors" -> doctors(arguments);
            case "get_doctor_slots" -> slots(arguments);
            default -> throw invalid("지원하지 않는 상담 조회입니다.");
        };
    }

    private Result recent(JsonNode args, UserPrincipal member) {
        fields(args, "departmentCode");
        String department = department(args, true);
        List<Map<String, Object>> visits = new ArrayList<>();
        Map<String, Boolean> availability = new LinkedHashMap<>();
        for (Document row : history.recent(member.getId()).stream().limit(VISIT_LIMIT).toList()) {
            if (!department.isBlank() && !department.equals(row.getString("departmentCode")))
                continue;
            Map<String, Object> view = visit(row);
            String key = row.getString("hospitalId") + ":" + row.getString("departmentCode");
            view.put(
                "hospitalAvailable",
                availability.computeIfAbsent(key, ignored ->
                    matchesHospital(
                        recommendations.previousHospital(
                            row.getString("hospitalId"),
                            row.getString("departmentCode"),
                            null,
                            null
                        ),
                        row.getString("hospitalId"),
                        row.getString("departmentCode")
                    )
                )
            );
            visits.add(view);
        }
        return result(
            "get_recent_visits",
            Map.of(
                "visits",
                visits,
                "count",
                visits.size(),
                "limit",
                VISIT_LIMIT,
                "matchBasis",
                "진료과와 방문 정보만 확인됨; 같은 증상인지는 사용자의 확인 필요"
            ),
            Map.of("previousVisits", visits)
        );
    }

    private Result previous(JsonNode args, UserPrincipal member) {
        fields(args, "reservationId", "departmentCode");
        String reservationId = identifier(args, "reservationId"),
            department = department(args, false);
        Document row = history.selected(member.getId(), reservationId, department);
        if (row == null)
            throw new ApiException(404, "본인의 최근 완료 진료에서 해당 방문을 찾을 수 없어요.");
        Map<String, Object> previous = visit(row);
        Map<String, Object> found = recommendations.previousHospital(
            row.getString("hospitalId"),
            department,
            null,
            null
        );
        boolean available = matchesHospital(found, row.getString("hospitalId"), department);
        previous.put("hospitalAvailable", available);
        List<Map<String, Object>> hospitals = available ? List.of(hospitalView(found)) : List.of();
        return result(
            "get_previous_hospital",
            Map.of("visit", previous, "hospitals", hospitals, "available", available),
            Map.of("previousVisits", List.of(previous), "hospitals", hospitals, "departmentCode", department)
        );
    }

    private Result search(JsonNode args, UserPrincipal member, Double lat, Double lon) {
        fields(args, "departmentCode", "region", "facilityPreference", "excludePreviousHospitals");
        String department = department(args, false),
            rawRegion = string(args, "region", 80, true);
        String region = rawRegion.equals("전국") ? rawRegion : ChatRegion.normalize(rawRegion);
        // The administrative alias helper is not an exhaustive city directory. Bare names such as
        // 전주/청주/김포 remain literal, escaped address-search terms rather than requiring another user turn.
        if (region.isBlank() && rawRegion.matches("[가-힣]{2,6}"))
            region = rawRegion;
        if (!rawRegion.isBlank() && region.isBlank())
            throw invalid("검색할 지역 이름을 다시 확인해 주세요.");
        if (region.isBlank() && lat == null)
            throw invalid("지역 또는 현재 위치를 먼저 알려주세요.");
        String facility = string(args, "facilityPreference", 16, false);
        if (!Set.of("CLINIC", "LARGE", "ANY", "UNDECIDED").contains(facility))
            throw invalid(
                "병원 종류를 다시 확인해 주세요."
            );
        if (!args.path("excludePreviousHospitals").isBoolean())
            throw invalid("이전 병원 제외 여부를 확인해 주세요.");
        boolean exclude = args.get("excludePreviousHospitals").booleanValue();
        Set<String> exclusions = new LinkedHashSet<>();
        if (exclude)
            for (Document row : history.recent(member.getId()).stream().limit(VISIT_LIMIT).toList()) {
                if (
                    department.equals(row.getString("departmentCode")) &&
                    row.getString("hospitalId") != null &&
                    !row.getString("hospitalId").isBlank()
                )
                    exclusions.add(row.getString("hospitalId"));
            }
        Map<String, Object> found = recommendations.recommendRegistered(
            department,
            region,
            facility,
            false,
            region.isBlank() ? lat : null,
            region.isBlank() ? lon : null,
            exclusions
        );
        List<Map<String, Object>> hospitals = hospitalViews(found.get("items"), 3);
        String notice = bounded(found.get("notice"), 2000);
        return result(
            "search_hospitals",
            Map.of(
                "hospitals",
                hospitals,
                "count",
                hospitals.size(),
                "departmentCode",
                department,
                "region",
                region,
                "facilityPreference",
                facility,
                "excludedPreviousHospitals",
                exclude,
                "excludedHospitalCount",
                exclusions.size(),
                "notice",
                notice
            ),
            Map.of(
                "hospitals",
                hospitals,
                "departmentCode",
                department,
                "departmentName",
                Departments.name(department),
                "source",
                "CACHE",
                "notice",
                notice
            )
        );
    }

    private Result hospital(JsonNode args) {
        fields(args, "hospitalId", "departmentCode");
        String id = identifier(args, "hospitalId"),
            department = department(args, false);
        List<Map<String, Object>> hospitals = List.of(requireHospital(id, department));
        return result(
            "get_hospital",
            Map.of("hospitals", hospitals, "count", 1),
            Map.of("hospitals", hospitals, "hospitalId", id, "departmentCode", department)
        );
    }

    private Result doctors(JsonNode args) {
        fields(args, "hospitalId", "departmentCode");
        String id = identifier(args, "hospitalId"),
            department = department(args, false);
        Map<String, Object> hospital = requireHospital(id, department);
        List<Document> found = activeDoctors(id, department);
        List<Map<String, Object>> doctors = found
            .stream()
            .limit(DOCTOR_LIMIT)
            .map(row -> scalarView(row, DOCTOR_FIELDS))
            .toList();
        Map<String, Object> facts = Map.of(
            "hospitalId",
            id,
            "hospitals",
            List.of(hospital),
            "departmentCode",
            department,
            "doctors",
            doctors,
            "count",
            doctors.size(),
            "truncated",
            found.size() > DOCTOR_LIMIT
        );
        return result(
            "get_hospital_doctors",
            facts,
            Map.of(
                "hospitals",
                List.of(hospital),
                "doctors",
                doctors,
                "hospitalId",
                id,
                "departmentCode",
                department,
                "truncated",
                found.size() > DOCTOR_LIMIT
            )
        );
    }

    private Result slots(JsonNode args) {
        fields(args, "hospitalId", "departmentCode", "doctorId", "date");
        String id = identifier(args, "hospitalId"),
            department = department(args, false),
            doctor = identifier(args, "doctorId");
        String date = string(args, "date", 10, false);
        validateDate(date);
        Map<String, Object> hospital = requireHospital(id, department);
        Document selectedDoctor = activeDoctors(id, department)
            .stream()
            .filter(row -> doctor.equals(row.getString("id")))
            .findFirst()
            .orElseThrow(() ->
                new ApiException(404, "선택한 병원과 진료과에서 현재 예약 가능한 의료진을 찾을 수 없어요.")
            );
        List<Map<String, Object>> doctors = List.of(scalarView(selectedDoctor, DOCTOR_FIELDS));
        List<Map<String, Object>> available = new ArrayList<>();
        for (Document row : booking.slots(doctor, date, false)) {
            if (
                !doctor.equals(row.getString("doctorId")) ||
                !Boolean.FALSE.equals(row.get("closed")) ||
                !(row.get("remaining") instanceof Number number) ||
                number.intValue() <= 0
            )
                continue;
            try {
                Instant start = Instant.parse(row.getString("startAt"));
                if (
                    !start.isAfter(clock.instant()) || !start.atZone(SEOUL).toLocalDate().toString().equals(date)
                )
                    continue;
            } catch (DateTimeParseException | NullPointerException malformed) {
                continue;
            }
            available.add(scalarView(row, SLOT_FIELDS));
        }
        boolean truncated = available.size() > SLOT_LIMIT;
        List<Map<String, Object>> slots = available.stream().limit(SLOT_LIMIT).toList();
        return result(
            "get_doctor_slots",
            Map.of(
                "hospitalId",
                id,
                "hospitals",
                List.of(hospital),
                "departmentCode",
                department,
                "doctorId",
                doctor,
                "date",
                date,
                "doctors",
                doctors,
                "slots",
                slots,
                "count",
                slots.size(),
                "truncated",
                truncated,
                "requiresUserConfirmation",
                true
            ),
            Map.of(
                "hospitals",
                List.of(hospital),
                "slots",
                slots,
                "hospitalId",
                id,
                "departmentCode",
                department,
                "doctorId",
                doctor,
                "doctors",
                doctors,
                "date",
                date,
                "truncated",
                truncated
            )
        );
    }

    private List<Document> activeDoctors(String hospital, String department) {
        return booking
            .doctors(hospital, department)
            .stream()
            .filter(
                row ->
                    hospital.equals(row.getString("hospitalId")) &&
                    department.equals(row.getString("departmentCode")) &&
                    Boolean.TRUE.equals(row.get("active")) &&
                    Boolean.FALSE.equals(row.get("isVirtual")) &&
                    !Boolean.TRUE.equals(row.get("deleted"))
            )
            .toList();
    }

    private Map<String, Object> requireHospital(String id, String department) {
        Map<String, Object> found = recommendations.previousHospital(id, department, null, null);
        if (!matchesHospital(found, id, department))
            throw new ApiException(
                404,
                "현재 해당 진료과로 예약할 수 있는 등록 병원을 찾을 수 없어요."
            );
        Map<String, Object> card = hospitalView(found);
        // previousHospital supplies availability checks, but an arbitrary public lookup is not a visit history claim.
        card.put("recommendationReason", Departments.name(department) + " 진료과로 등록된 병원이에요.");
        return card;
    }

    private static boolean matchesHospital(Map<String, Object> card, String id, String department) {
        return card != null &&
            id != null &&
            id.equals(card.get("id")) &&
            department != null &&
            department.equals(card.get("departmentCode"));
    }

    private Map<String, Object> visit(Document row) {
        Map<String, Object> result = scalarView(
            row,
            List.of("hospitalId", "hospitalName", "departmentCode", "departmentName", "startAt", "completedAt")
        );
        if (result.get("hospitalName") instanceof String name)
            result.put(
                "hospitalName",
                HospitalName.displayName(name)
            );
        result.put("reservationId", bounded(row.get("_id"), 200));
        return result;
    }

    private static List<Map<String, Object>> hospitalViews(Object raw, int limit) {
        List<Map<String, Object>> result = new ArrayList<>();
        if (raw instanceof List<?> rows)
            for (Object row : rows) {
                if (result.size() == limit)
                    break;
                if (row instanceof Map<?, ?> map)
                    result.add(hospitalView(map));
            }
        return result;
    }

    private static Map<String, Object> hospitalView(Map<?, ?> row) {
        Map<String, Object> result = scalarView(row, HOSPITAL_FIELDS);
        if (row.get("departments") instanceof List<?> list)
            result.put(
                "departments",
                list
                    .stream()
                    .filter(Map.class::isInstance)
                    .limit(Departments.items().size())
                    .map(value -> scalarView((Map<?, ?>) value, List.of("code", "name")))
                    .toList()
            );
        return result;
    }

    private static Map<String, Object> scalarView(Map<?, ?> row, List<String> fields) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (String field : fields) {
            Object value = row.get(field);
            if (value == null)
                continue;
            if (value instanceof String text)
                result.put(field, bounded(text, 1000));
            else if (value instanceof Date date)
                result.put(field, date.toInstant().toString());
            else if (
                value instanceof Number number && Double.isFinite(number.doubleValue()) || value instanceof Boolean
            )
                result.put(field, value);
        }
        return result;
    }

    private static Result result(String tool, Map<String, Object> facts, Map<String, Object> ui) {
        Map<String, Object> safe = new LinkedHashMap<>(facts);
        safe.put("tool", tool);
        safe.put("readOnly", true);
        safe.put("bookingPerformed", false);
        return new Result(safe, ui);
    }

    private static void requireMember(UserPrincipal member) {
        if (member == null || member.getId() == null || member.getId().isBlank())
            throw new ApiException(
                401,
                "로그인한 뒤 상담을 이어가 주세요."
            );
        if (
            !member.isProfileComplete() ||
            member.isSignupPending() ||
            !("USER".equals(member.getRole()) || "ADMIN".equals(member.getRole()))
        )
            throw new ApiException(403, "가입을 완료한 개인 계정으로 상담을 이용해 주세요.");
    }

    private static void fields(JsonNode args, String... required) {
        Set<String> allowed = Set.of(required);
        if (args.size() != required.length)
            throw invalid("조회 조건에 지원하지 않는 항목이 있어요.");
        args.fieldNames().forEachRemaining(field -> {
            if (!allowed.contains(field))
                throw invalid("조회 조건에 지원하지 않는 항목이 있어요.");
        });
    }

    private static String department(JsonNode args, boolean empty) {
        String value = string(args, "departmentCode", 2, empty);
        if (!(empty && value.isBlank()) && !Departments.contains(value))
            throw invalid(
                "지원하는 진료과를 선택해 주세요."
            );
        return value;
    }

    private static String identifier(JsonNode args, String key) {
        String value = string(args, key, 200, false);
        if (!value.matches("[A-Za-z0-9][A-Za-z0-9:_-]*"))
            throw invalid("조회 대상을 다시 선택해 주세요.");
        return value;
    }

    private static String string(JsonNode args, String key, int limit, boolean empty) {
        JsonNode value = args.get(key);
        if (value == null || !value.isTextual())
            throw invalid("조회 조건을 다시 확인해 주세요.");
        String text = value.textValue().trim();
        if (
            text.length() > limit || !empty && text.isBlank() || text.chars().anyMatch(Character::isISOControl)
        )
            throw invalid("조회 조건을 다시 확인해 주세요.");
        return text;
    }

    private void validateDate(String text) {
        try {
            LocalDate date = LocalDate.parse(text),
                today = LocalDate.now(clock.withZone(SEOUL));
            if (
                !text.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}") || date.isBefore(today) || date.isAfter(today.plusDays(365))
            )
                throw invalid("오늘부터 365일 이내 날짜를 선택해 주세요.");
        } catch (DateTimeParseException error) {
            throw invalid("날짜를 YYYY-MM-DD 형식으로 알려주세요.");
        }
    }

    private static void validateLocation(Double lat, Double lon) {
        if (lat == null && lon == null)
            return;
        if (
            lat == null ||
            lon == null ||
            !Double.isFinite(lat) ||
            !Double.isFinite(lon) ||
            lat < 32 ||
            lat > 40 ||
            lon < 123 ||
            lon > 133
        )
            throw invalid("현재 위치 정보를 다시 확인해 주세요.");
    }

    private static String bounded(Object value, int limit) {
        String text = value instanceof String string ? string : "";
        return text.substring(0, Math.min(limit, text.length()));
    }

    private static ApiException invalid(String message) {
        return new ApiException(400, message);
    }

    private static Map<String, Object> idSchema() {
        return Map.of("type", "string", "minLength", 1, "maxLength", 200, "pattern", "^[A-Za-z0-9][A-Za-z0-9:_-]*$");
    }

    private static Map<String, Object> departmentSchema(boolean empty) {
        List<String> codes = new ArrayList<>(
            Departments.items()
                .stream()
                .map(item -> item.get("code"))
                .toList()
        );
        if (empty)
            codes.add("");
        return Map.of("type", "string", "enum", codes);
    }

    private static Map<String, Object> definition(String name, String description, Map<String, Object> properties) {
        return Map.of(
            "type",
            "function",
            "name",
            name,
            "description",
            description,
            "strict",
            true,
            "parameters",
            Map.of(
                "type",
                "object",
                "properties",
                properties,
                "required",
                new ArrayList<>(properties.keySet()),
                "additionalProperties",
                false
            )
        );
    }
}
