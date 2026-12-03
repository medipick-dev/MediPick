package kr.dmu.hospital.integration;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Small evidence helper for administrative area names, not a geocoder or sentence classifier. */
final class ChatRegion {

    private static final Map<String, String> ALIASES = new LinkedHashMap<>();
    private static final Map<String, String> PROVINCE_CODES = new LinkedHashMap<>();
    private static final Map<String, Map<String, String>> CITIES = loadCities();
    private static final String SHORT_AREAS =
        "수원|용인|성남|고양|과천|안양|안산|부천|광명|영통|강남|마포|송파|종로|해운대";
    private static final Pattern DETAIL = Pattern.compile(
        "[가-힣0-9]{1,12}(?:시|군|구|읍|면|동)|[가-힣]{1,8}[0-9]{1,2}가"
    );
    private static final Pattern ROAD = Pattern.compile("[가-힣0-9]{1,15}(?:로|길)");
    // The destination particle in '내과로' is not a road suffix, even after a real city.
    private static final Pattern SEARCH_DETAIL = Pattern.compile(
        "(?:" +
            String.join(
                "|",
                Departments.items()
                    .stream()
                    .map(item -> Pattern.quote(item.get("name")))
                    .toList()
            ) +
            "|(?:동네|큰|대형|대학|종합|전문)병원|진료과|진료|검사|건강상담|상담|동네|근처|주변|인근|범위|그대로|(?:큰|작은|대|중|소)?규모)(?:로|쪽)?"
    );
    private static final Pattern START;
    private static final List<String> ORDERED_ALIASES;

    static {
        aliases("서울", "110000", "서울", "서울특별시");
        aliases("부산", "210000", "부산", "부산광역시");
        aliases("대구", "230000", "대구", "대구광역시");
        aliases("인천", "220000", "인천", "인천광역시");
        // Bare 광주 is ambiguous between the metropolitan city and Gyeonggi's city.
        aliases("광주광역시", "240000", "광주광역시");
        aliases("대전", "250000", "대전", "대전광역시");
        aliases("울산", "260000", "울산", "울산광역시");
        aliases("세종", "410000", "세종", "세종시", "세종특별자치시");
        aliases("경기도", "310000", "경기", "경기도");
        aliases("강원", "320000", "강원", "강원도", "강원특별자치도");
        aliases("충청북도", "330000", "충북", "충청북도");
        aliases("충청남도", "340000", "충남", "충청남도");
        aliases("전북특별자치도", "350000", "전북", "전라북도", "전북특별자치도");
        aliases("전라남도", "360000", "전남", "전라남도");
        aliases("경상북도", "370000", "경북", "경상북도");
        aliases("경상남도", "380000", "경남", "경상남도");
        aliases("제주특별자치도", "390000", "제주", "제주도", "제주특별자치도");
        ALIASES.put("수도권", "수도권");
        ORDERED_ALIASES = ALIASES.keySet().stream().sorted(Comparator.comparingInt(String::length).reversed()).toList();
        START = Pattern.compile(
            String.join("|", ORDERED_ALIASES.stream().map(Pattern::quote).toList()) +
                "|(?:" +
                SHORT_AREAS +
                ")(?:시|군|구|동)?"
        );
    }

    private ChatRegion() {
    }

    private static void aliases(String canonical, String provinceCode, String... names) {
        PROVINCE_CODES.put(canonical, provinceCode);
        for (String name : names) {
            ALIASES.put(name, canonical);
            ALIASES.put(name + "권", canonical);
        }
    }

    private static Map<String, Map<String, String>> loadCities() {
        Map<String, Map<String, String>> result = new LinkedHashMap<>();
        var file = ChatRegion.class.getResourceAsStream("/hira-signup-districts.tsv");
        if (file == null)
            throw new IllegalStateException("HIRA 시군구 코드표가 없습니다.");
        try (var reader = new BufferedReader(new InputStreamReader(file, StandardCharsets.UTF_8))) {
            for (String line; (line = reader.readLine()) != null; ) {
                if (line.startsWith("#") || line.isBlank())
                    continue;
                String[] fields = line.split("\t");
                String city = fields[1].split(" ")[0];
                if (!city.endsWith("시") && !city.endsWith("군"))
                    continue;
                result.computeIfAbsent(fields[0], unused -> new LinkedHashMap<>())
                    .put(city.substring(0, city.length() - 1), city);
            }
        } catch (IOException error) {
            throw new IllegalStateException("HIRA 시군구 코드표를 읽을 수 없습니다.", error);
        }
        return result;
    }

    private static String cityDetail(String province, String detail) {
        Map<String, String> cities = CITIES.get(PROVINCE_CODES.get(province));
        if (cities == null)
            return detail;
        int separator = detail.indexOf(' ');
        String first = separator < 0 ? detail : detail.substring(0, separator);
        String city = cities.get(first);
        return city == null ? detail : city + (separator < 0 ? "" : detail.substring(separator));
    }

    /** Accepts an area fragment only. A whole request such as '경기도에서 받고 싶어' is rejected. */
    static String normalize(String region) {
        String value = clean(region);
        if (
            value.isBlank() || value.length() > 80 || !value.matches("[가-힣0-9 ·-]+") || value.matches(".*[0-9]{3,}.*")
        )
            return "";
        if (value.equals("광주"))
            return value; // Preserve an AI-provided ambiguous name without assigning a province.
        for (String alias : ORDERED_ALIASES) {
            if (!value.startsWith(alias))
                continue;
            String tail = value.substring(alias.length()).trim();
            if (tail.isBlank())
                return ALIASES.get(alias);
            // Expand only a known city/county in this province; keep every requested detail.
            tail = cityDetail(ALIASES.get(alias), tail);
            if (validDetails(tail, true))
                return ALIASES.get(alias) + " " + tail;
        }
        return validDetails(value, false) ? value : "";
    }

    /** Returns the last positive explicit area; details are retained as one candidate. */
    static String latestExplicit(String userText) {
        List<Area> areas = areas(userText);
        return areas.isEmpty() ? "" : areas.getLast().name;
    }

    /** Matches real evidence, allowing province aliases but never inventing missing detail. */
    static boolean supports(String region, String evidence) {
        String expected = normalize(region),
            text = clean(evidence);
        if (expected.isBlank() || text.isBlank())
            return false;
        for (Area area : areas(text))
            if (area.name.equals(expected) || area.name.startsWith(expected + " "))
                return true;
        // Keep existing AI-extracted city/district/road fragments that are not in the short alias list.
        Pattern literal = Pattern.compile(Pattern.quote(expected).replace(" ", "\\E\\s*\\Q"));
        Matcher match = literal.matcher(text);
        while (match.find())
            if (
                leftBoundary(text, match.start()) &&
                rightBoundary(text, match.end()) &&
                !negated(text.substring(match.end()))
            )
                return true;
        return false;
    }

    private static List<Area> areas(String input) {
        String text = clean(input);
        List<Area> found = new ArrayList<>();
        Matcher start = START.matcher(text);
        int next = 0;
        while (next < text.length() && start.find(next)) {
            int begin = start.start(),
                end = start.end();
            next = end;
            if (!leftBoundary(text, begin))
                continue;
            String fragment = text.substring(begin, end);
            // Only administrative/road tokens may extend a recognized name, never request prose.
            while (end < text.length()) {
                Matcher detail = Pattern.compile("^\\s*([가-힣0-9]{1,15})").matcher(text.substring(end));
                if (!detail.find())
                    break;
                String token = detail.group(1),
                    accepted = "";
                // Reject the whole search word before trying shorter administrative prefixes:
                // '침구과로' must not be split into an invented district '침구' and road '과로'.
                Matcher search = SEARCH_DETAIL.matcher(token);
                if (
                    search.lookingAt() &&
                    (rightBoundary(token, search.end()) ||
                        token.substring(search.end()).matches("^(?:찾|알아|보여|검색|추천).*"))
                )
                    break;
                for (int length = token.length(); length > 0; length--) {
                    String part = token.substring(0, length);
                    if (
                        !normalize(fragment + " " + part).isBlank() &&
                        rightBoundary(token, length)
                    ) {
                        accepted = part;
                        break;
                    }
                }
                if (accepted.isBlank())
                    break;
                String extended = normalize(fragment + " " + accepted);
                if (extended.isBlank())
                    break;
                int leadingSpace = detail.start(1);
                end += leadingSpace + accepted.length();
                fragment = extended;
            }
            next = end;
            String normalized = normalize(fragment);
            if (!normalized.isBlank() && rightBoundary(text, end) && !negated(text.substring(end)))
                found.add(
                    new Area(normalized)
                );
        }
        return found;
    }

    private static boolean validDetails(String value, boolean hasParent) {
        String[] parts = value.split(" ");
        if (parts.length > 5)
            return false;
        boolean place = hasParent;
        for (String part : parts) {
            if (
                part.isBlank() ||
                part.matches(".*(?:말고|에서|받고|싶어|해주세요|주시면|으면|다면|려면|으로).*") ||
                SEARCH_DETAIL.matcher(part).matches() ||
                List.of("친구", "누구", "축구", "야구", "농구", "배구").contains(part)
            )
                return false;
            boolean administrative = DETAIL.matcher(part).matches() || part.matches("(?:" + SHORT_AREAS + ")");
            if (!administrative && !(place && ROAD.matcher(part).matches()))
                return false;
            place = true;
        }
        return place;
    }

    private static boolean leftBoundary(String text, int start) {
        return start == 0 ||
            !Character.isLetterOrDigit(text.charAt(start - 1)) ||
            text.substring(0, start).matches(".*(?:말고|아니고|대신|또는|혹은|하지만|지만)$");
    }

    private static boolean rightBoundary(String text, int end) {
        return end == text.length() ||
            !Character.isLetterOrDigit(text.charAt(end)) ||
            text.substring(end).matches("^의(?:\\s.*)?$") ||
            text.substring(end).matches("^(?:입니다|예요)(?:$|[^\\p{L}\\p{N}].*)") ||
            text
                .substring(end)
                .matches("^(?:에서|으로|로|쪽|근처|주변|만|은|는|이|가|을|를|에|와|과|말고|아니|제외|권).*");
    }

    private static boolean negated(String tail) {
        return tail
            .replaceAll("\\s+", "")
            .matches(
                "^(?:에서|으로|로|쪽|권|은|는|이|가|을|를|에|만)*(?:말고|아니|제외|싫|안받|안가|받지않|찾지않|원하지않).*"
            );
    }

    private static String clean(String text) {
        return text == null ? "" : Normalizer.normalize(text, Normalizer.Form.NFC).replaceAll("\\s+", " ").trim();
    }

    private record Area(String name) {}
}
