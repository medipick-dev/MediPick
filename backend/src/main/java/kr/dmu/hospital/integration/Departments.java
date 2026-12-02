package kr.dmu.hospital.integration;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class Departments {

    private static final Map<String, String> NAMES = new LinkedHashMap<>();

    static {
        // HIRA hospital department codes: https://www.data.go.kr/data/15051059/fileData.do
        NAMES.put("01", "내과");
        NAMES.put("02", "신경과");
        NAMES.put("03", "정신건강의학과");
        NAMES.put("04", "외과");
        NAMES.put("05", "정형외과");
        NAMES.put("06", "신경외과");
        NAMES.put("07", "심장혈관흉부외과");
        NAMES.put("08", "성형외과");
        NAMES.put("09", "마취통증의학과");
        NAMES.put("10", "산부인과");
        NAMES.put("11", "소아청소년과");
        NAMES.put("12", "안과");
        NAMES.put("13", "이비인후과");
        NAMES.put("14", "피부과");
        NAMES.put("15", "비뇨의학과");
        NAMES.put("16", "영상의학과");
        NAMES.put("17", "방사선종양학과");
        NAMES.put("18", "병리과");
        NAMES.put("19", "진단검사의학과");
        NAMES.put("20", "결핵과");
        NAMES.put("21", "재활의학과");
        NAMES.put("22", "핵의학과");
        NAMES.put("23", "가정의학과");
        NAMES.put("24", "응급의학과");
        NAMES.put("25", "직업환경의학과");
        NAMES.put("26", "예방의학과");
        NAMES.put("49", "치과");
        NAMES.put("50", "구강악안면외과");
        NAMES.put("51", "치과보철과");
        NAMES.put("52", "치과교정과");
        NAMES.put("53", "소아치과");
        NAMES.put("54", "치주과");
        NAMES.put("55", "치과보존과");
        NAMES.put("56", "구강내과");
        NAMES.put("57", "영상치의학과");
        NAMES.put("58", "구강병리과");
        NAMES.put("59", "예방치과");
        NAMES.put("61", "통합치의학과");
        NAMES.put("80", "한방내과");
        NAMES.put("81", "한방부인과");
        NAMES.put("82", "한방소아과");
        NAMES.put("83", "한방안·이비인후·피부과");
        NAMES.put("84", "한방신경정신과");
        NAMES.put("85", "침구과");
        NAMES.put("86", "한방재활의학과");
        NAMES.put("87", "사상체질과");
        NAMES.put("88", "한방응급");
    }

    private Departments() {
    }

    public static boolean contains(String code) {
        return NAMES.containsKey(code);
    }

    public static String name(String code) {
        return NAMES.getOrDefault(code, "진료과 확인 필요");
    }

    public static List<Map<String, String>> items() {
        List<Map<String, String>> result = new ArrayList<>();
        for (Map.Entry<String, String> entry : NAMES.entrySet()) {
            result.add(Map.of("code", entry.getKey(), "name", entry.getValue()));
        }
        return result;
    }
}
