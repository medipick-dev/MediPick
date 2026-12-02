package kr.dmu.hospital.integration;

import java.io.StringReader;
import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.HashSet;
import java.util.Set;
import java.util.function.Consumer;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.client.WebClient;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;
import org.xml.sax.InputSource;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

@Component
public class HiraClient {

    private static final String BASIS_ENDPOINT = "hospInfoServicev2/getHospBasisList";
    private static final int SIGNUP_PAGE_SIZE = 100;
    private final String base;
    private final WebClient client;
    private final String hospitalKey;
    private final String detailKey;

    @Value("${app.hira.signup.page-timeout:PT15S}")
    private Duration pageTimeout = Duration.ofSeconds(15);

    @Value("${app.hira.signup.parallel-pages:4}")
    private int parallelPages = 4;

    @Autowired
    public HiraClient(
        @Value("${app.hira.hospital-key:}") String hospitalKey,
        @Value("${app.hira.detail-key:}") String detailKey
    ) {
        this(hospitalKey, detailKey, "https://apis.data.go.kr/B551182/");
    }

    HiraClient(String hospitalKey, String detailKey, String base) {
        this.base = base;
        this.hospitalKey = decodeKey(hospitalKey);
        this.detailKey = decodeKey(detailKey);
        this.client = WebClient.builder()
            .codecs(c -> c.defaultCodecs().maxInMemorySize(2 * 1024 * 1024))
            .build();
    }

    public boolean configured() {
        return !hospitalKey.isBlank();
    }

    public boolean detailsConfigured() {
        return !detailKey.isBlank();
    }

    public List<Map<String, String>> search(String name, String region, String department) {
        if (!configured())
            throw new UpstreamUnavailable();
        Map<String, String> params = new LinkedHashMap<>();
        params.put("serviceKey", hospitalKey);
        params.put("numOfRows", "30");
        params.put("pageNo", "1");
        if (!name.isBlank())
            params.put("yadmNm", name);
        if (!department.isBlank())
            params.put("dgsbjtCd", department);
        addRegion(params, region);
        return get(BASIS_ENDPOINT, params);
    }

    /** Delivers a whole geographic result set or throws. The caller discards any accumulated rows on failure. */
    public int visitSignupRegion(
        String province,
        String district,
        String name,
        int pageBudget,
        Duration remaining,
        Consumer<Map<String, String>> onRow
    ) {
        if (
            !configured() || pageBudget < 1 || remaining.isNegative() || remaining.isZero()
        )
            throw new UpstreamUnavailable();
        try {
            return signupPage(province, district, name, 1)
                .flatMap(first -> {
                    int pages = (int) Math.max(1L, (first.total + (long) SIGNUP_PAGE_SIZE - 1) / SIGNUP_PAGE_SIZE);
                    if (pages > pageBudget)
                        throw new UpstreamUnavailable();
                    Set<String> identities = new HashSet<>();
                    first.deliver(identities, onRow);
                    return Flux.range(2, pages - 1)
                        .flatMapSequential(page -> signupPage(province, district, name, page), parallelPages, 1)
                        .doOnNext(next -> {
                            if (next.total != first.total)
                                throw new UpstreamUnavailable();
                            next.deliver(identities, onRow);
                        })
                        .then(Mono.just(pages));
                })
                .block(remaining);
        } catch (RuntimeException error) {
            throw new UpstreamUnavailable();
        }
    }

    private Mono<SignupPage> signupPage(String province, String district, String name, int page) {
        Map<String, String> params = new LinkedHashMap<>();
        params.put("serviceKey", hospitalKey);
        params.put("sidoCd", province);
        if (district != null)
            params.put("sgguCd", district);
        if (name != null)
            params.put("yadmNm", name);
        params.put("pageNo", Integer.toString(page));
        params.put("numOfRows", Integer.toString(SIGNUP_PAGE_SIZE));
        return request(BASIS_ENDPOINT, params)
            .map(xml -> {
                var document = parseDocument(xml);
                String code = singleText(document.getDocumentElement(), "resultCode");
                if (
                    !"00".equals(code) && !"0".equals(code) && !"INFO-000".equals(code)
                )
                    throw new UpstreamUnavailable();
                var bodies = document.getElementsByTagName("body");
                if (bodies.getLength() != 1)
                    throw new UpstreamUnavailable();
                var body = (Element) bodies.item(0);
                int total = Integer.parseInt(singleText(body, "totalCount"));
                int reportedSize = Integer.parseInt(singleText(body, "numOfRows"));
                int reportedPage = Integer.parseInt(singleText(body, "pageNo"));
                List<Map<String, String>> rows = readRows(body);
                long expected = Math.min(SIGNUP_PAGE_SIZE, Math.max(0L, total - (page - 1L) * SIGNUP_PAGE_SIZE));
                // HIRA may report the number returned on the final page instead of the requested page size.
                if (
                    total < 0 ||
                    reportedPage != page ||
                    rows.size() != expected ||
                    (reportedSize != SIGNUP_PAGE_SIZE && reportedSize != expected)
                )
                    throw new UpstreamUnavailable();
                return new SignupPage(total, rows);
            })
            .timeout(pageTimeout);
    }

    private record SignupPage(int total, List<Map<String, String>> rows) {
        void deliver(Set<String> seen, Consumer<Map<String, String>> onRow) {
            for (var row : rows) {
                String id = row.getOrDefault("ykiho", "");
                if (
                    id.isBlank() || row.getOrDefault("yadmNm", "").isBlank() || !seen.add(id)
                )
                    throw new UpstreamUnavailable();
                onRow.accept(row);
            }
        }
    }

    private static String singleText(Element parent, String name) {
        NodeList fields = parent.getElementsByTagName(name);
        if (fields.getLength() != 1)
            throw new UpstreamUnavailable();
        return fields.item(0).getTextContent().trim();
    }

    public List<Map<String, String>> detail(String endpoint, String ykiho) {
        if (!detailsConfigured())
            throw new UpstreamUnavailable();
        return get(
            "MadmDtlInfoService2.8/" + endpoint,
            Map.of("serviceKey", detailKey, "ykiho", ykiho, "numOfRows", "100", "pageNo", "1")
        );
    }

    private List<Map<String, String>> get(String endpoint, Map<String, String> params) {
        try {
            String response = request(endpoint, params).block(Duration.ofSeconds(45));
            return parseXml(response);
        } catch (Exception exception) {
            // Upstream exceptions often contain the authenticated URL. Never return or log them.
            throw new UpstreamUnavailable();
        }
    }

    private Mono<String> request(String endpoint, Map<String, String> params) {
        StringBuilder url = new StringBuilder(base).append(endpoint).append('?');
        for (Map.Entry<String, String> entry : params.entrySet()) {
            if (url.charAt(url.length() - 1) != '?')
                url.append('&');
            url.append(encode(entry.getKey())).append('=').append(encode(entry.getValue()));
        }
        return client
            .get()
            .uri(URI.create(url.toString()))
            .retrieve()
            .bodyToMono(String.class)
            .switchIfEmpty(Mono.error(new UpstreamUnavailable()));
    }

    static List<Map<String, String>> parseXml(String xml) {
        return readRows(parseDocument(xml).getDocumentElement());
    }

    private static org.w3c.dom.Document parseDocument(String xml) {
        try {
            if (xml == null || xml.isBlank())
                throw new UpstreamUnavailable();
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            factory.setFeature("http://xml.org/sax/features/external-general-entities", false);
            factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
            factory.setExpandEntityReferences(false);
            var builder = factory.newDocumentBuilder();
            builder.setErrorHandler(new org.xml.sax.helpers.DefaultHandler());
            org.w3c.dom.Document document = builder.parse(new InputSource(new StringReader(xml)));
            NodeList codes = document.getElementsByTagName("resultCode");
            if (codes.getLength() > 0) {
                String code = codes.item(0).getTextContent().trim();
                if (
                    !code.equals("00") && !code.equals("0") && !code.equals("INFO-000")
                )
                    throw new UpstreamUnavailable();
            }
            if (document.getElementsByTagName("cmmMsgHeader").getLength() > 0)
                throw new UpstreamUnavailable();
            return document;
        } catch (Exception exception) {
            throw new UpstreamUnavailable();
        }
    }

    private static List<Map<String, String>> readRows(Element parent) {
        List<Map<String, String>> result = new ArrayList<>();
        NodeList items = parent.getElementsByTagName("item");
        for (int i = 0; i < items.getLength(); i++) {
            Map<String, String> row = new LinkedHashMap<>();
            NodeList fields = items.item(i).getChildNodes();
            for (int j = 0; j < fields.getLength(); j++) {
                if (fields.item(j) instanceof Element field)
                    row.put(field.getTagName(), field.getTextContent().trim());
            }
            result.add(row);
        }
        return result;
    }

    static void addRegion(Map<String, String> params, String raw) {
        String region = raw.trim();
        String[][] provinces = {
            { "서울", "110000" },
            { "부산", "210000" },
            { "대구", "230000" },
            { "인천", "220000" },
            { "광주", "240000" },
            { "대전", "250000" },
            { "울산", "260000" },
            { "경기", "310000" },
            { "강원", "320000" },
            { "충북", "330000" },
            { "충남", "340000" },
            { "전북", "350000" },
            { "전남", "360000" },
            { "경북", "370000" },
            { "경남", "380000" },
            { "제주", "390000" },
            { "세종", "410000" }
        };
        for (String[] province : provinces) {
            if (region.startsWith(province[0])) {
                params.put("sidoCd", province[1]);
                region = region.replaceFirst("^" + province[0] + "(?:특별자치도|특별자치시|특별시|광역시|도)?\\s*", "");
                break;
            }
        }
        if (!region.isBlank()) {
            String[] tokens = region.split("\\s+");
            params.put("emdongNm", tokens[tokens.length - 1]);
        }
    }

    private static String decodeKey(String key) {
        if (key == null)
            return "";
        return key.contains("%") ? URLDecoder.decode(key.trim(), StandardCharsets.UTF_8) : key.trim();
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    public static class UpstreamUnavailable extends RuntimeException {

        public UpstreamUnavailable() {
            super("외부 병원 정보를 일시적으로 조회할 수 없습니다.");
        }
    }
}
