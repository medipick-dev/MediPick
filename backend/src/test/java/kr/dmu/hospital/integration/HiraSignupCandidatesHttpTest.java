package kr.dmu.hospital.integration;

import com.sun.net.httpserver.HttpServer;
import kr.dmu.hospital.auth.HospitalSignupCandidates;
import kr.dmu.hospital.common.ApiException;
import org.bson.Document;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import static org.junit.jupiter.api.Assertions.*;

class HiraSignupCandidatesHttpTest {

    private static final String BUSINESS = "1108200472";
    private static final String CAMPUS = "서울특별시 서대문구 연세로 50-1";
    private static final String POST = "03722";
    private static final String MEDICAL = "연세대학교의과대학세브란스병원";
    private static final String DENTAL = "연세대학교치과대학치과병원";
    private final List<Map<String, String>> requests = new CopyOnWriteArrayList<>();
    private HttpServer server;
    private HiraClient hira;
    private HospitalSignupCandidates candidates;

    @BeforeEach
    void setUp() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        hira = new HiraClient("test-only", "", "http://127.0.0.1:" + server.getAddress().getPort() + "/");
        candidates = new HospitalSignupCandidates(hira);
    }

    @AfterEach
    void closeServer() {
        server.stop(0);
    }

    @Test
    void skipsOperatorNameAndFindsBothUniversityFacilitiesOnALaterGeographicPage() {
        String unrelated = IntStream.range(0, 100)
            .mapToObj(i -> row("other-" + i, "다른의원", "12345", CAMPUS))
            .collect(Collectors.joining());
        String campusRows =
            row("medical", MEDICAL, POST, CAMPUS) +
            row("dental", DENTAL, POST, CAMPUS) +
            row("wrong-post", DENTAL, "99999", CAMPUS) +
            row("wrong-address", DENTAL, POST, CAMPUS + "-9");
        serve(p ->
            p.containsKey("yadmNm")
                ? page(1, 0, "")
                : "1".equals(p.get("pageNo"))
                  ? page(1, 104, unrelated)
                  : page(2, 104, campusRows)
        );
        var business = business("연세대학교의료원", POST, CAMPUS);
        var found = candidates.find(List.of(business, business), BUSINESS);
        assertEquals(
            List.of(MEDICAL, DENTAL),
            found
                .stream()
                .map(d -> d.getString("name"))
                .toList()
        );
        Document basic = found.getFirst();
        assertEquals(
            UUID.nameUUIDFromBytes("HIRA:medical".getBytes(StandardCharsets.UTF_8)).toString(),
            basic.getString("_id")
        );
        assertEquals("HIRA", basic.getString("provider"));
        assertEquals("medical", basic.getString("externalId"));
        assertEquals(CAMPUS, basic.getString("address"));
        assertEquals(POST, basic.getString("postalCode"));
        assertEquals("02-0000-0000", basic.getString("tel"));
        assertEquals(37.5, basic.getDouble("latitude"));
        assertEquals(127.1, basic.getDouble("longitude"));
        assertEquals("종합병원", basic.get("apiFields", Document.class).getString("clCdNm"));
        assertTrue(basic.getBoolean("active"));
        assertNotNull(basic.getDate("basicFetchedAt"));
        assertEquals(
            List.of("1", "2"),
            requests
                .stream()
                .map(p -> p.get("pageNo"))
                .toList()
        );
        for (var p : requests) {
            assertEquals("110000", p.get("sidoCd"));
            assertEquals("110010", p.get("sgguCd"));
            assertEquals("100", p.get("numOfRows"));
            assertFalse(p.containsKey("zipCd"));
            assertFalse(p.containsKey("yadmNm"));
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = { true, false })
    void anOperatorInEitherRecordOrderUsesOneAreaQueryAndPreservesDirectMatchPriority(boolean operatorFirst) {
        serve(p -> page(1, 2, row("medical", MEDICAL, POST, CAMPUS) + row("dental", DENTAL, POST, CAMPUS)));
        var operator = business("연세대학교의료원", POST, CAMPUS);
        var facility = business(MEDICAL, POST, CAMPUS);
        var found = candidates.find(
            operatorFirst ? List.of(operator, facility) : List.of(facility, operator),
            BUSINESS
        );
        assertEquals(
            List.of(MEDICAL),
            found
                .stream()
                .map(d -> d.getString("name"))
                .toList()
        );
        assertEquals(1, requests.size());
        assertFalse(requests.getFirst().containsKey("yadmNm"));
    }

    @Test
    void skippingOperatorNamesStillVisitsEveryWorkplaceRegion() {
        String address = "경기도 수원시 영통구 대학로 10";
        serve(p ->
            "110010".equals(p.get("sgguCd"))
                ? page(1, 2, row("medical", MEDICAL, POST, CAMPUS) + row("dental", DENTAL, POST, CAMPUS))
                : page(1, 1, row("clinic", "솔빛의원", "12345", address))
        );
        var found = candidates.find(
            List.of(business("연세대학교의료원", POST, CAMPUS), business("솔빛의원", "12345", address)),
            BUSINESS
        );
        // As before, a direct match across any workplace takes priority over affiliation-only matches.
        assertEquals(
            List.of("clinic"),
            found
                .stream()
                .map(d -> d.getString("externalId"))
                .toList()
        );
        assertEquals(
            List.of("110010", "310604"),
            requests
                .stream()
                .map(p -> p.get("sgguCd"))
                .toList()
        );
        assertFalse(requests.getFirst().containsKey("yadmNm"));
        assertEquals("빛", requests.getLast().get("yadmNm"));
    }

    @Test
    void anOperatorAreaFailureNeverReturnsOnlyTheFacilitiesSeenSoFar() {
        String first =
            row("medical", MEDICAL, POST, CAMPUS) +
            IntStream.range(1, 100)
                .mapToObj(i -> row("other-" + i, "다른의원", "12345", CAMPUS))
                .collect(Collectors.joining());
        serve(p ->
            "1".equals(p.get("pageNo"))
                ? page(1, 101, first)
                : "<response><header><resultCode>99</resultCode></header></response>"
        );
        var exception = assertThrows(ApiException.class, () ->
            candidates.find(List.of(business("연세대학교의료원", POST, CAMPUS)), BUSINESS)
        );
        assertEquals(503, exception.getStatus());
        assertEquals(
            List.of("1", "2"),
            requests
                .stream()
                .map(p -> p.get("pageNo"))
                .toList()
        );
        assertTrue(requests.stream().noneMatch(p -> p.containsKey("yadmNm")));
    }

    @Test
    void preservesTheOfficialNameAndMatchesAnOfficeListedWithoutItsFoundationPrefix() {
        String address = "경기도 수원시 영통구 대학로 10";
        String name = "가톨릭대학교서울성모병원";
        String official = "학교법인가톨릭학원" + name;
        serve(p -> page(1, 1, row("official", official, "12345", address)));
        var found = candidates.find(List.of(business(name, "12345", address)), BUSINESS);
        assertEquals(
            List.of(official),
            found
                .stream()
                .map(d -> d.getString("name"))
                .toList()
        );
        assertEquals("310604", requests.getFirst().get("sgguCd"));
        assertTrue(requests.getFirst().containsKey("yadmNm"));
        assertEquals(1, requests.size());
    }

    @Test
    void narrowQueriesCoverSpacedVariantsAndEveryBusinessRecordWithoutScanningTheWholeDistrict() {
        String address = "경기도 수원시 영통구 대학로 10";
        serve(p -> {
            String matched = switch (p.getOrDefault("yadmNm", "")) {
                case "빛" -> row("unspaced", "솔빛의원", "12345", address) +
                    row("spaced", "솔 빛 의 원", "12345", address);
                case "살" -> row("third", "햇살병원", "12346", address);
                default -> throw new IllegalStateException("unexpected unfiltered request");
            };
            return page(1, "빛".equals(p.get("yadmNm")) ? 2 : 1, matched);
        });
        List<Document> found = candidates.find(
            List.of(business("솔빛의원", "12345", address), business("햇살병원", "12346", address)),
            BUSINESS
        );
        assertEquals(
            List.of("unspaced", "spaced", "third"),
            found
                .stream()
                .map(d -> d.getString("externalId"))
                .toList()
        );
        assertEquals(
            List.of("빛", "살"),
            requests
                .stream()
                .map(p -> p.get("yadmNm"))
                .toList()
        );
    }

    @Test
    void unknownDistrictUsesTheWholeProvinceAndCanReturnAConfirmedEmptyResult() {
        serve(p -> page(1, 0, ""));
        var found = candidates.find(
            List.of(
                business("솔빛의원", "12345", "경기도 새아침시 대학로 10"),
                business("솔빛의원", "12346", "경기도 수원시 영통구 대학로 20")
            ),
            BUSINESS
        );
        assertTrue(found.isEmpty());
        assertEquals(2, requests.size());
        assertEquals("310000", requests.getFirst().get("sidoCd"));
        assertFalse(requests.getFirst().containsKey("sgguCd"));
        assertTrue(requests.getFirst().containsKey("yadmNm"));
        assertFalse(requests.getLast().containsKey("yadmNm"));
    }

    @ParameterizedTest
    @ValueSource(
        strings = {
            "upstream-error",
            "missing-body",
            "short-page",
            "changed-total",
            "wrong-page",
            "duplicate-id",
            "invalid-id",
            "oversized-result"
        }
    )
    void incompleteResponsesNeverReturnTheMatchFromTheFirstPage(String problem) {
        String first =
            row("match", MEDICAL, POST, CAMPUS) +
            IntStream.range(1, 100)
                .mapToObj(i -> row("other-" + i, "다른의원", "12345", CAMPUS))
                .collect(Collectors.joining());
        serve(p -> {
            if ("1".equals(p.get("pageNo")))
                return page(1, problem.equals("oversized-result") ? 31000 : 101, first);
            String last = row("other-last", "새의원", "12345", CAMPUS);
            return switch (problem) {
                case "upstream-error" -> "<response><header><resultCode>99</resultCode></header></response>";
                case "missing-body" -> "<response><header><resultCode>00</resultCode></header></response>";
                case "short-page" -> page(2, 101, "");
                case "changed-total" -> page(2, 102, last + row("extra", "새의원", "12345", CAMPUS));
                case "wrong-page" -> page(1, 101, last);
                case "duplicate-id" -> page(2, 101, row("match", MEDICAL, POST, CAMPUS));
                case "invalid-id" -> page(2, 101, row("", MEDICAL, POST, CAMPUS));
                default -> throw new IllegalStateException();
            };
        });
        var exception = assertThrows(ApiException.class, () ->
            candidates.find(List.of(business(MEDICAL, POST, CAMPUS)), BUSINESS)
        );
        assertEquals(503, exception.getStatus());
        assertFalse(exception.getMessage().contains("test-only"));
        assertEquals(problem.equals("oversized-result") ? 1 : 2, requests.size());
    }

    @Test
    void exhaustedTimeOrPageBudgetDoesNotSendAnotherRequest() {
        serve(p -> page(1, 0, ""));
        assertThrows(HiraClient.UpstreamUnavailable.class, () ->
            hira.visitSignupRegion("110000", null, null, 0, Duration.ofSeconds(1), row -> fail())
        );
        assertThrows(HiraClient.UpstreamUnavailable.class, () ->
            hira.visitSignupRegion("110000", null, null, 1, Duration.ZERO, row -> fail())
        );
        assertTrue(requests.isEmpty());
    }

    private void serve(Function<Map<String, String>, String> reply) {
        server.createContext("/hospInfoServicev2/getHospBasisList", exchange -> {
            Map<String, String> params = new HashMap<>();
            for (String entry : exchange.getRequestURI().getRawQuery().split("&")) {
                String[] pair = entry.split("=", 2);
                if (!pair[0].equals("serviceKey"))
                    params.put(
                        pair[0],
                        URLDecoder.decode(pair[1], StandardCharsets.UTF_8)
                    );
            }
            requests.add(params);
            byte[] body = reply.apply(params).getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/xml;charset=UTF-8");
            exchange.sendResponseHeaders(200, body.length);
            try (var output = exchange.getResponseBody()) {
                output.write(body);
            }
        });
        server.start();
    }

    private Map<String, String> business(String name, String post, String address) {
        return Map.of("saeopjaDrno", BUSINESS, "saeopjangNm", name, "post", post, "addr", address);
    }

    private String row(String id, String name, String post, String address) {
        return "<item><ykiho>" +
            id +
            "</ykiho><yadmNm>" +
            name +
            "</yadmNm><postNo>" +
            post +
            "</postNo><addr>" +
            address +
            "</addr><telno>02-0000-0000</telno><clCdNm>종합병원</clCdNm><XPos>127.1</XPos><YPos>37.5</YPos></item>";
    }

    private String page(int number, int total, String rows) {
        return "<response><header><resultCode>00</resultCode></header><body><items>" +
            rows +
            "</items><pageNo>" +
            number +
            "</pageNo><numOfRows>100</numOfRows><totalCount>" +
            total +
            "</totalCount></body></response>";
    }
}
