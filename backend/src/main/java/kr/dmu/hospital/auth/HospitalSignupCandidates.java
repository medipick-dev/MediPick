package kr.dmu.hospital.auth;

import kr.dmu.hospital.common.ApiException;
import kr.dmu.hospital.integration.HiraClient;
import org.bson.Document;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.time.Duration;
import java.util.*;

@Component
public class HospitalSignupCandidates {

    private static final String SOURCE = "https://www.data.go.kr/data/15001698/openapi.do";
    private static final Map<String, Set<String>> DISTRICTS = loadDistricts();
    private final HiraClient hira;

    @Value("${app.hira.signup.max-pages:300}")
    private int maxPages = 300;

    @Value("${app.hira.signup.total-timeout:PT55S}")
    private Duration totalTimeout = Duration.ofSeconds(55);

    public HospitalSignupCandidates(HiraClient hira) {
        this.hira = hira;
    }

    public List<Document> find(List<Map<String, String>> businesses, String businessNumber) {
        Map<String, List<Map<String, String>>> byPost = new LinkedHashMap<>();
        Map<Region, List<Map<String, String>>> byRegion = new LinkedHashMap<>();
        for (Map<String, String> business : businesses) {
            String post = business.getOrDefault("post", "").trim();
            String address = business.getOrDefault("addr", "");
            if (
                !businessNumber.equals(business.get("saeopjaDrno")) ||
                post.isEmpty() ||
                business.getOrDefault("saeopjangNm", "").isBlank() ||
                address.isBlank()
            )
                continue;
            byPost.computeIfAbsent(post, unused -> new ArrayList<>()).add(business);
            for (Region region : regionsFor(address))
                byRegion.computeIfAbsent(region, unused -> new ArrayList<>()).add(business);
        }
        for (Region region : List.copyOf(byRegion.keySet())) {
            Region province = new Region(region.province, null);
            if (region.district != null && byRegion.containsKey(province))
                byRegion
                    .get(province)
                    .addAll(byRegion.remove(region));
        }

        Map<String, Document> candidates = new LinkedHashMap<>();
        long deadline = System.nanoTime() + totalTimeout.toNanos();
        int pagesLeft = maxPages;
        Date fetchedAt = new Date();
        for (var area : byRegion.entrySet()) {
            Region region = area.getKey();
            Map<SearchName, List<Map<String, String>>> byName = new LinkedHashMap<>();
            for (var business : area.getValue()) {
                SearchName name = searchName(business.get("saeopjangNm"));
                byName.computeIfAbsent(name, unused -> new ArrayList<>()).add(business);
            }
            if (
                byName
                    .keySet()
                    .stream()
                    .anyMatch(name -> !name.coversFacility)
            ) {
                // An operator name already requires the complete area. Narrow queries cannot add coverage.
                pagesLeft -= fetch(region, null, pagesLeft, deadline, fetchedAt, byPost.keySet(), candidates);
                continue;
            }
            for (var entry : byName.entrySet()) {
                SearchName name = entry.getKey();
                if (name.text != null) {
                    pagesLeft -= fetch(region, name.text, pagesLeft, deadline, fetchedAt, byPost.keySet(), candidates);
                }
                if (
                    entry
                        .getValue()
                        .stream()
                        .anyMatch(business ->
                            candidates
                                .values()
                                .stream()
                                .noneMatch(h -> HospitalBusinessMatch.matches(business, h, businessNumber))
                        )
                ) {
                    // This complete geographic query also covers all remaining workplaces in this area.
                    pagesLeft -= fetch(region, null, pagesLeft, deadline, fetchedAt, byPost.keySet(), candidates);
                    break;
                }
            }
        }
        return match(byPost, businessNumber, candidates.values());
    }

    private int fetch(
        Region region,
        String name,
        int pagesLeft,
        long deadline,
        Date fetchedAt,
        Set<String> postcodes,
        Map<String, Document> candidates
    ) {
        try {
            return hira.visitSignupRegion(
                region.province,
                region.district,
                name,
                pagesLeft,
                Duration.ofNanos(deadline - System.nanoTime()),
                row -> {
                    if (postcodes.contains(row.get("postNo")))
                        candidates.computeIfAbsent(row.get("ykiho"), unused ->
                            basic(row, fetchedAt)
                        );
                }
            );
        } catch (HiraClient.UpstreamUnavailable e) {
            throw unavailable();
        }
    }

    static List<Document> match(
        Map<String, List<Map<String, String>>> byPost,
        String businessNumber,
        Collection<Document> sources
    ) {
        List<Document> direct = new ArrayList<>(),
            affiliated = new ArrayList<>();
        for (Document candidate : sources) {
            Document fields = candidate.get("apiFields", Document.class);
            var records = fields == null ? null : byPost.get(fields.getString("postNo"));
            if (records == null)
                continue;
            if (HospitalBusinessMatch.matches(records, candidate, businessNumber))
                direct.add(candidate);
            else if (HospitalBusinessMatch.isChoiceCandidate(records, candidate, businessNumber))
                affiliated.add(
                    candidate
                );
        }
        return direct.isEmpty() ? affiliated : direct;
    }

    private record Region(String province, String district) {}

    private record SearchName(String text, boolean coversFacility) {}

    private static SearchName searchName(String raw) {
        HospitalName name = HospitalName.parse(raw);
        String spelling = Normalizer.normalize(name.facility(), Normalizer.Form.NFKC).replaceAll(
            "[\\p{javaWhitespace}\\p{Z}]+",
            ""
        );
        String stem = spelling.replaceFirst(
            "(?:종합병원|요양병원|치과병원|치과의원|한의원|병원|의원|보건소|보건지소|보건진료소|치과)$",
            ""
        );
        if (name.legalForm().isEmpty() && !stem.equals(spelling) && !stem.isEmpty()) {
            // One distinctive syllable survives whitespace differences anywhere in otherwise identical facility names.
            // Prefer the last distinctive syllable to common prefixes such as a province or university name.
            for (int i = stem.length(); i > 0; ) {
                int code = stem.codePointBefore(i);
                i -= Character.charCount(code);
                if (code >= '가' && code <= '힣')
                    return new SearchName(Character.toString(code), true);
            }
        }
        // A legal operator can represent multiple facilities whose official names do not contain its literal spelling.
        return new SearchName(spelling.isEmpty() ? null : spelling, false);
    }

    private static List<Region> regionsFor(String address) {
        String[] parts = Normalizer.normalize(address, Normalizer.Form.NFKC)
            .strip()
            .split("[\\p{javaWhitespace}\\p{Z}]+");
        String province = switch (parts[0]) {
            case "서울", "서울시", "서울특별시" -> "110000";
            case "부산", "부산시", "부산광역시" -> "210000";
            case "인천", "인천시", "인천광역시" -> "220000";
            case "대구", "대구시", "대구광역시" -> "230000";
            case "광주", "광주시", "광주광역시" -> "240000";
            case "대전", "대전시", "대전광역시" -> "250000";
            case "울산", "울산시", "울산광역시" -> "260000";
            case "경기", "경기도" -> "310000";
            case "강원", "강원도", "강원특별자치도" -> "320000";
            case "충북", "충청북도" -> "330000";
            case "충남", "충청남도" -> "340000";
            case "전북", "전라북도", "전북특별자치도" -> "350000";
            case "전남", "전라남도" -> "360000";
            case "경북", "경상북도" -> "370000";
            case "경남", "경상남도" -> "380000";
            case "제주", "제주도", "제주특별자치도" -> "390000";
            case "세종", "세종시", "세종특별자치시" -> "410000";
            default -> throw unavailable();
        };
        String district = parts.length > 1 ? parts[1] : "";
        if (district.endsWith("시") && parts.length > 2 && parts[2].endsWith("구"))
            district += " " + parts[2];
        Set<String> codes = DISTRICTS.get(province + " " + district);
        if (codes == null)
            return List.of(new Region(province, null));
        return codes
            .stream()
            .map(code -> new Region(province, code))
            .toList();
    }

    private static Map<String, Set<String>> loadDistricts() {
        Map<String, Set<String>> result = new HashMap<>();
        var file = HospitalSignupCandidates.class.getResourceAsStream("/hira-signup-districts.tsv");
        if (file == null)
            throw new IllegalStateException("HIRA 시군구 코드표가 없습니다.");
        try (var reader = new BufferedReader(new InputStreamReader(file, StandardCharsets.UTF_8))) {
            for (String line; (line = reader.readLine()) != null; ) {
                if (line.startsWith("#") || line.isBlank())
                    continue;
                String[] fields = line.split("\t");
                String key = fields[0] + " " + fields[1];
                result.computeIfAbsent(key, unused -> new LinkedHashSet<>()).add(fields[2]);
                int separator = fields[1].indexOf(' ');
                if (separator > 0) {
                    String city = fields[0] + " " + fields[1].substring(0, separator);
                    result.computeIfAbsent(city, unused -> new LinkedHashSet<>()).add(fields[2]);
                }
            }
        } catch (IOException e) {
            throw new IllegalStateException("HIRA 시군구 코드표를 읽을 수 없습니다.", e);
        }
        return result;
    }

    private static Document basic(Map<String, String> row, Date fetchedAt) {
        String externalId = row.get("ykiho");
        String id = UUID.nameUUIDFromBytes(("HIRA:" + externalId).getBytes(StandardCharsets.UTF_8)).toString();
        Document result = new Document("_id", id)
            .append("provider", "HIRA")
            .append("externalId", externalId)
            .append("name", row.get("yadmNm"))
            .append("address", row.getOrDefault("addr", ""))
            .append("postalCode", row.getOrDefault("postNo", ""))
            .append("tel", row.getOrDefault("telno", ""))
            .append("active", true)
            .append("source", "LIVE")
            .append("sourceUrl", SOURCE)
            .append("apiFields", new Document(row))
            .append("basicFetchedAt", fetchedAt)
            .append("fetchedAt", fetchedAt);
        Double lat = coordinate(row.get("YPos"), 90),
            lon = coordinate(row.get("XPos"), 180);
        if (lat != null && lon != null) {
            result
                .append("latitude", lat)
                .append("longitude", lon)
                .append("location", new Document("latitude", lat).append("longitude", lon));
        } else
            result.append("location", null);
        return result;
    }

    private static Double coordinate(String text, int bound) {
        if (text == null || text.isBlank())
            return null;
        try {
            double n = Double.parseDouble(text);
            return Double.isFinite(n) && Math.abs(n) <= bound ? n : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static ApiException unavailable() {
        return new ApiException(503, "심평원 병원 기본정보를 모두 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    }
}
