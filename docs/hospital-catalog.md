# 병원 가입 정보 저장과 기존 DB 전환

## 가입 조회와 저장

1. 서버가 입력한 사업자등록번호로 근로복지공단 고용·산재보험 정보를 동시에 조회한다. 두 응답을 모두 확인한 뒤 기존 보험 순서로 사업장의 이름·주소·우편번호를 모으며, 하나라도 실패하면 부분 결과로 가입을 진행하지 않는다. 서버 설정은 `COMWEL_API_KEY`와 `HIRA_HOSPITAL_KEY`다.
2. 공단 주소에서 시도·시군구를 찾아 심평원 병원 기본 API의 조회 범위를 정한다. 같은 지역에 법인·의료원 등 이름만으로 소속 병원을 모두 찾을 수 없는 사업장이 있으면 이름 조회를 생략하고 바로 해당 지역 전체를 확인한다. 그 외에는 기관명 조건을 먼저 사용하고 직접 일치를 확인하지 못할 때 해당 지역 전체를 확인한다. 같은 우편번호의 후보에서 병원명·도로명·건물번호·지점과 운영 법인을 대조한다. 같은 주소의 다른 기관과 법인·층·호가 충돌하는 후보를 걸러내고 이미 가입한 병원을 제외한다. 외부 조회를 끝내지 못하면 가입 확인값을 발급하지 않는다.
3. 한 곳이면 바로 기본정보를 표시한다. 여러 곳이면 사용자가 병원명·주소를 보고 한 곳을 선택한다. 서버는 최초 조회 때의 후보와 원본을 15분 동안 보관한다. 선택·가입 시에는 이 자료와 중복 여부를 확인한다.
4. 가입을 완료하면 `users` 계정과 `hospitals` 병원 한 건을 생성하고 확인값을 소모한다. 이 세 작업은 같은 트랜잭션이다. 새 DB에는 첫 병원이 가입하면 첫 병원 문서가 생긴다.

사업자번호 조회를 새로 요청할 때는 외부 API도 새로 조회한다. 반복 조회용 결과 캐시는 사용하지 않는다. 선택·가입 단계의 기존 15분 확인 문서는 그대로 유지한다.

공개 검색·추천·예약은 활성 가입 병원의 정보를 읽는다. `hospitals`의 `departmentCodes`와 `departments`는 병원이 등록한 활성 의료진의 운영 진료과다. `hospitalDetails`는 상세 API 결과를 재사용하고 과거 예약·리뷰에 필요한 병원 표시 정보를 보존한다. [API 계약](api-contract.md) · [DB 필드](database.md#hospitals)

## 병원명 저장과 표시

`hospitals.name`과 공개 응답의 `name`에는 식별 가능한 운영 법인·재단을 제외한 시설명을 사용한다. `의료법인 자산의료재단 제천서울병원`은 `제천서울병원`, `대진의료재단 분당제생병원`은 `분당제생병원`으로 정리한다. 대학교·캠퍼스·분원 등 시설을 구별하는 이름과 표기는 유지한다. 법인명만 있거나 시설 경계가 불명확하면 임의로 새로운 이름을 만들지 않는다. 일반 규칙으로 분리할 수 없는 일부 이름은 공식 기관 자료로 확인한 정확한 이름 조합에만 별도 규칙을 적용한다.

Java의 [HospitalName.displayName](../backend/src/main/java/kr/dmu/hospital/auth/HospitalName.java)과 스크립트의 [hospitalFacilityName](../scripts/hospital-name.mjs)이 같은 표시 규칙을 사용한다. 신규 가입은 `hospitals.name`과 병원 계정의 `users.name`에 시설명을 저장하고, 정기 기본정보 갱신·대량 병원 생성·기존 자료 입력도 저장 전에 정규화한다. 병원 로그인 후보·세션, 공개 병원 정보와 예약·리뷰 응답에도 적용한다. 전국 기본 목록 수집을 다시 활성화하는 변경은 아니다.

심평원의 공식 명칭은 `apiFields.yadmNm`에 그대로 남긴다. 가입 확인 문서의 `hospitalSource`·후보 원본과 원문 비교 자료도 바꾸지 않으며, 사업자 대조용 `parse`·`matches` 규칙과 운영 법인 충돌 검사는 그대로 유지한다. 표시가 같다고 다른 법인의 병원을 같은 기관으로 인증하지 않는다.

새 예약의 병원명과 사본은 시설명으로 기록한다. 기존 예약·리뷰 원본 및 예약 사본은 다시 쓰지 않고 조회 응답의 이름만 정규화한다. 병원 ID·외부 기관 ID·계정 소속·예약·의료진·리뷰·좋아요 참조는 이름 표시와 별개로 유지한다.

기존 데이터 정리는 [등록 병원명 정규화 모듈](../scripts/normalize-registered-hospital-names.mjs)의 `planRegisteredHospitalNames` → `applyRegisteredHospitalNames` → `verifyRegisteredHospitalNames`로 계획·적용·검증을 구분한다. 독립 실행 CLI는 없으며 운영 도구에서 모듈을 호출한다. 대상은 `ACTIVE`·`HIRA`·`storageVersion:2` 병원이며 제외 건수도 보고한다. 변경 필드는 `hospitals.name`과 연결된 병원 소유 계정(`role:HOSPITAL`)의 `users.name`뿐이다. 병원·계정 식별값과 이전 이름, 원본 API를 포함한 나머지 필드의 BSON 해시가 계획과 일치하는지 확인하고 단일 트랜잭션으로 반영한다. 불일치·동시 변경 시 전체 적용을 중단하며 개인 회원 이름과 진료 데이터는 바꾸지 않는다.

병원 검색의 시도 조건은 주소 시작 부분의 행정구역과 공식 명칭·별칭 뒤의 공백 경계를 대조한다. 주소 중간의 도로명·건물명에 같은 글자가 있어도 다른 시도로 검색되지 않는다. 첫 시도 뒤의 구·동 조건은 부분 검색을 유지한다. `광주`는 광주광역시, `경기 광주`는 경기도 광주시 조건이며 빈 지역은 전국 검색이다.

## 등록 병원 기본정보 정기 갱신

전국 병원 목록을 수집·저장하던 작업은 종료했다. 현재 [Registered hospital basic refresh](../.github/workflows/hospital-catalog-sync.yml)는 가입된 병원만 대상으로 기존 파일명에서 새 작업을 실행한다. 한국시간 매일 **01:00**에 시작하도록 예약하며, UTC cron은 전날 **16:00**이다. 실제 시작은 GitHub Actions 실행 대기 상황에 따라 늦어질 수 있다.

| 한국시간 요일 | 갱신 대상 | 심평원 시도 코드 |
| --- | --- | --- |
| 월 | 서울 | `110000` |
| 화 | 경기 | `310000` |
| 수 | 부산·전남광주·경남 | `210000`, `360000`, `380000` |
| 목 | 대구·인천·경북 | `230000`, `220000`, `370000` |
| 금 | 전북·충남·대전 | `350000`, `340000`, `250000` |
| 토 | 충북·강원·울산·제주·세종·광주 별도 | `330000`, `320000`, `260000`, `390000`, `410000`, `240000` |
| 일 | 그 주에 기록된 실패·중단 요청만 1회 재시도 | 신규 지역 조회 없음 |

지역은 저장된 `apiFields.sidoCd`를 우선 사용한다. 시도 코드가 없거나 유효하지 않으면 주소의 시도 명칭·별칭으로 찾고, 시군구 코드도 주소와 가입 조회용 지역 코드표에서 한 곳으로 확정할 수 있으면 보완한다. 시군구를 확정하지 못하면 이름·시도 조건만 사용하고, 시도 자체를 알 수 없으면 외부 요청을 보내지 않고 요약의 `missingRegionCount`로 집계한다. 전남광주는 종전 지역 묶음의 명칭이며 `360000`을 뜻하고, 별도 광주 코드 `240000`은 토요일에 처리한다.

[요일 결정 코드](../scripts/registered-hospital-schedule.mjs)는 원래 Actions 실행 생성 시각으로 한국시간 날짜·주차를 정한다. 재실행해도 다른 날짜나 다른 주의 실패 목록으로 바꾸지 않으며, 실행일과 지정 요일·날짜가 어긋나면 중단한다.

### 조회와 반영 범위

1. `hospitals`가 통합 저장 구조인지 확인한다. 대상은 `storageVersion:2`, `provider:HIRA`, `status:ACTIVE`이며 병원 계정과 병원 ID·사업자번호의 연결이 유효해야 한다.
2. 저장된 병원명과 시도·가능한 시군구 코드로 심평원 기본정보를 조회한다. 요청당 100건, 병원당 최대 5페이지 범위에서 반환된 `ykiho`와 기존 `externalId`가 **정확히 일치하는 병원**을 찾는다. 기관 ID를 직접 요청 파라미터로 보내거나 지역 전체·전국 목록 조회로 확대하지 않는다. 다른 후보는 DB에 저장하지 않는다.
3. 일치한 결과의 병원명·주소·전화번호·우편번호·좌표·기본 API 원본·출처·조회 시각만 반영한다. `name`에는 시설명을, `apiFields.yadmNm`에는 응답의 공식 명칭 원문을 저장한다. 응답에 전화번호·우편번호·유효 좌표가 없으면 해당 기존 값을 유지한다. 결과가 불완전하거나 기관·지역이 맞지 않으면 반영하지 않는다.
4. 저장 직전 소유 계정·가입 시점·기본정보 조회 시각을 다시 확인한다. 중간에 탈퇴·재가입하거나 다른 갱신이 먼저 반영되면 이전 응답으로 덮어쓰지 않는다. 기본정보 반영과 처리 완료 기록은 같은 트랜잭션이다.

병원 ID·사업자번호·소유 계정·등록 상태·운영 진료과는 변경하지 않는다. 회원, 의료진, 진료 일정, 예약·완료 이력, 리뷰, 좋아요와 기존 예약의 병원명 사본도 그대로 둔다. `hospitalDetails`·`hospitalEvidence`를 다시 쓰지 않으며 상세 3종은 기존 캐시 정책을 따른다. 공개 병원 응답은 `HospitalCatalog.combine`이 최신 `hospitals` 기본정보·조회 시각·기본정보 출처를 합쳐 표시한다. [갱신 실행 코드](../scripts/refresh-registered-hospitals.mjs) · [한 페이지 조회·검증 코드](../scripts/fetch-registered-hospital-basics.py) · [공개 정보 병합](../backend/src/main/java/kr/dmu/hospital/integration/HospitalCatalog.java)

### 실패와 일요일 재시도

월~토의 각 페이지는 호출 전에 요청 사실을 기록하고 **한 번만 요청**한다. 오류 `99`, 시간 초과, 응답 검증 실패 등은 기존 병원 정보를 유지한 채 기록한다. 실패한 요청을 그날 바로 다시 보내거나 워크플로 재실행으로 중복 호출하지 않는다. API 호출 한도에 도달하면 당일 나머지 신규 요청을 중지한다.

일요일에는 그 주 `REGISTERED_BASIC_REFRESH` 기록 중 아직 끝나지 않은 실패·중단 요청만 조회한다. 기록된 실패 페이지 또는 호출 도중 중단된 페이지를 한 번 재요청하며, 미요청 페이지를 새로 추가하거나 모든 병원을 다시 훑지 않는다. 정상 응답을 이미 저장하고 DB 반영만 중단된 건은 외부 API를 호출하지 않고 반영을 재개한다. 일요일에도 실패하거나 그 페이지에서 해당 기관을 찾지 못하면 종료하고 다음 정기 갱신일까지 기존 정보를 사용한다. 재시도 대상으로 기록되지 않은 미요청 병원도 다음 정기 요일까지 기다린다.

기록은 기존 `hospitalImportRuns`에 병원별 `REGISTERED_BASIC_REFRESH`, 날짜별 한도 상태 `REGISTERED_BASIC_REFRESH_RUN`으로 구분한다. `registeredRefreshExpiresAt`에는 해당 주 월요일 00시(KST)부터 21일 뒤를 저장하고 TTL 인덱스로 정리한다. 완료한 건은 원본 응답·대조 자료를 기록에서 제거하며 기존 DB 전환 상태 문서에는 이 TTL을 적용하지 않는다. [갱신 기록 필드](database.md#hospitalImportRuns)

사이트 배포가 병원 갱신을 즉시 실행하지는 않는다. 이번 반영에서는 운영 갱신을 수동으로 실행하지 않고 다음 예약 시각부터 실행 결과를 확인한다. 필요한 Actions secrets와 실행 요약 확인 방법은 [운영 안내](../infra/README.md#등록-병원-기본정보-자동-갱신)를 따른다.

## 구형 운영 DB 전환

이 절차는 `hospitals`에 전국 기본 목록, `hospitalRegistrations`에 가입 병원이 분리된 DB용이다. 새 DB는 앱 시작 시 바로 통합 구조를 사용한다. [전환 스크립트](../scripts/migrate-registered-hospitals.mjs)

각 명령의 `MONGODB_URI`에는 대상 DB 이름을 포함하고 `--database`에도 같은 이름을 준다. `--backup-dir`에는 저장소 밖의 비공개 절대 경로를 지정한다. 예시는 PowerShell이며 `$backupDir`은 운영자가 지정한 백업 경로다.

1. **사전 점검.** 현재 DB를 읽어 컬렉션 식별자·문서 수·해시와 원본 백업·전환 시점 백업에 필요한 디스크 공간을 확인한다. 외부 디렉터리에 버전 2의 `plan.json`을 만든다. 회원·의료진·일정·예약·예약 이벤트·중복 요청·리뷰·좋아요 컬렉션의 전체 문서 해시를 검증하며, `requests.responseSnapshot.hospitalId`에만 남은 병원 참조도 보존 대상에 포함한다.

   ```powershell
   node scripts/migrate-registered-hospitals.mjs plan --database MediPick --backup-dir "$backupDir"
   ```

2. **기본정보 병합.** 원본 BSON 백업을 검증한 다음 가입한 병원만 기본정보를 병합한다. 병원 ID, 소유자·사업자번호, 의료진이 관리하는 진료과와 기존 계정이 연결된다. 과거 예약·리뷰가 참조하는 병원에는 필요한 표시 정보를 보존한다. `verify`로 `BRIDGE` 결과를 확인한다. 준비 시각은 상태 문서의 `preparedAt`에 UTC BSON 날짜로 기록한다. `pendingFlatten`은 준비 후 구버전 앱이 추가한 가입 병원 중 최종 단계에서 병합할 건수다.

   ```powershell
   node scripts/migrate-registered-hospitals.mjs prepare --database MediPick --backup-dir "$backupDir"
   node scripts/migrate-registered-hospitals.mjs verify --database MediPick --backup-dir "$backupDir"
   ```

3. **브리지 버전 배포 및 확인.** 새 애플리케이션은 `hospitalImportRuns`의 `hospital-registered-storage-v2` 상태를 읽는다. `BRIDGE`에서는 병합된 `hospitalRegistrations`를 사용한다. 준비 또는 최종 전환 상태가 가리키는 컬렉션이 없으면 앱이 기동을 중단한다. 새 버전으로 공개 검색, 기존 계정 로그인, 병원 관리·예약을 확인한다. 최종 전환 전에 구버전 앱과 전국 수집·대량 생성 등 DB를 직접 쓰는 작업을 중지한다.
4. **최종 전환.** `--writers-stopped`는 직접 쓰는 작업이 중지되었음을 확인하는 옵션이다. `finalize`는 `MIGRATING` 상태를 기록하고 신규 API 요청에 503을 반환하도록 한다. 전환 시점 백업·참조를 검사하고 기존 전국 목록 컬렉션을 `hospitalCatalogBeforeRegisteredMigration`으로 이동한 뒤 가입 병원 컬렉션의 이름을 `hospitals`로 변경한다. 백업과 새 컬렉션, 관련 자료를 검증한 후에만 임시 전국 목록을 제거한다.

   ```powershell
   node scripts/migrate-registered-hospitals.mjs finalize --database MediPick --backup-dir "$backupDir" --writers-stopped
   node scripts/migrate-registered-hospitals.mjs verify --database MediPick --backup-dir "$backupDir"
   ```

5. **완료 확인.** 최종 전환 직후 결과의 `stage: FINAL`, `layout: complete`와 가입 병원 수를 확인한다. 이 검증은 전환 시점의 BSON 해시와도 비교하므로 이후 가입·예약·리뷰가 발생하고 다시 검사하면 해당 변경이 보고될 수 있다. 상태 문서의 `finalizedAt`에서 전환 완료 시각을 확인한다. 기존 회원·의료진·일정·예약·리뷰는 같은 ID로 연결된다. 외부 백업과 계획 파일은 보존한다.

전환 중 실패하면 같은 DB와 백업 디렉터리를 사용해 검증하고 중단된 단계를 재개한다. 백업 해시·컬렉션 식별자·보호된 참조가 달라졌다면 차이부터 확인한다. 운영 DB 상태는 실제 검증 결과에서 확인한다.
