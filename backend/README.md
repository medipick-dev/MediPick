# Backend

Java 21 · Spring Boot 3.5.16 · Gradle 8.13 기반 API입니다. `kr.dmu.hospital` 아래 `auth`, `member`, `integration`, `booking`, `common`, `config` 패키지를 사용합니다. 기능별 controller/service와 MongoTemplate으로 요청·저장·트랜잭션 흐름을 구성합니다.

## 요청 처리

내장 Tomcat이 요청을 받고 `CorsFilter` → 저장소 점검 필터 → Spring Security·JWT 인증 필터 → `DispatcherServlet` → 컨트롤러의 Spring AOP 프록시 → 컨트롤러·서비스 순서로 처리합니다. `@RestController`의 반환값은 JSON HTTP 응답으로 전달하고, React가 응답을 받아 화면을 렌더링합니다.

`SecurityConfig`는 CORS 필터를 가장 앞에 등록하여 허용된 preflight를 인증·DB 점검보다 먼저 처리하고, 401·503 응답에도 필요한 CORS 헤더를 붙입니다. `ControllerLoggingAspect`는 컨트롤러 메서드의 성공·실패와 실행시간만 기록하며 요청 인자·본문·비밀값은 기록하지 않습니다. AOP는 메서드 실행 전후에 적용되며 MVC `HandlerInterceptor`와 같은 생명주기는 아닙니다.

컨트롤러 예외는 AOP가 원래 예외를 다시 던진 뒤 `ApiErrorHandler`가 기존 상태 코드와 `{message}` 응답으로 변환합니다. 컨트롤러에 도달하기 전의 인증·권한·저장소 점검 실패는 각각 해당 필터에서 처리합니다. 자세한 흐름과 오류 구분은 [요청 처리 구조](../README.md#요청-처리-구조)와 [아키텍처](../docs/architecture.md)를 참고하세요.

## 실행

루트 `.env.example`의 변수명에 맞춰 환경변수를 준비합니다. Spring은 `.env`를 직접 읽지 않습니다. 루트 `scripts/start.mjs`는 로컬 설정을 읽어 Java 프로세스에 전달하며, 직접 실행할 때는 셸·IDE·배포 서비스에서 전달합니다. 비밀 값은 커밋하지 않습니다.

```bash
cd backend
./gradlew --no-daemon bootJar
java -jar build/libs/hospital-reservation.jar
```

Windows에서는 `gradlew.bat`을 사용합니다. 기본 API 주소는 `http://127.0.0.1:18081`, 상태 확인은 `/api/health`, OpenAPI UI는 `/swagger-ui.html`입니다. JWT_SECRET과 트랜잭션을 지원하는 MongoDB 연결이 필요합니다. MongoDB 단독 서버로는 예약·회원 삭제·가입·연락처 인증 증명 소모와 계정 변경 트랜잭션을 검증할 수 없습니다.

기존 회원·병원 상세 보정은 `schemaMigrations`에 성공한 버전을 기록하고 다음 시작부터 전체 조회를 생략합니다. 필수 인덱스와 일반 요청의 검증은 유지합니다. 수동 DB 변경·가져오기 후에는 `MIGRATIONS_AUDIT_MEMBER_CONTACTS=true`로 전체 연락처를 읽기 전용 검사할 수 있으며, 이상 자료가 있으면 준비 완료를 중단합니다. 기본값은 `false`입니다. 완료 기록을 삭제해 재보정하는 대신 대상 자료와 쓰기 경로를 먼저 점검합니다. [보정 상태와 운영 규칙](../docs/database.md#schemaMigrations)을 참고하세요.

## 개인 이메일·문자 인증 설정

| 환경변수 | 용도 |
| --- | --- |
| `SMTP_USERNAME` | Gmail SMTP 발신 계정 |
| `SMTP_PASSWORD` | 해당 계정의 Gmail 앱 비밀번호. 서버의 무시된 로컬 설정 또는 배포 secret에만 저장 |
| `FIREBASE_API_KEY` | Firebase 웹 클라이언트 공개 API 키 |
| `FIREBASE_AUTH_DOMAIN` | 해당 프로젝트의 Firebase 인증 도메인 |
| `FIREBASE_PROJECT_ID` | 서버가 ID 토큰의 발급자·수신자를 검증할 Google Cloud/Firebase 프로젝트 ID |

Gmail은 `smtp.gmail.com:587`의 인증된 STARTTLS를 사용합니다. 이메일 코드는 5분, 최종 작업용 증명은 10분이며 발송 간격·횟수 제한을 서버에서 관리합니다. `/api/auth/verification/config`는 사용 가능 여부와 Firebase 공개 설정만 반환합니다. SMTP 앱 비밀번호는 브라우저·Git·응답·로그에 넣지 않습니다.

Identity Platform의 Phone 공급업체, 운영 주소의 승인 도메인, 실제 사용할 국가의 SMS 지역 정책이 필요합니다. 브라우저는 Firebase와 reCAPTCHA로 문자를 확인하고, 백엔드는 프로젝트에 서명된 최근 phone ID 토큰을 검증합니다. 서버용 Firebase 서비스 계정 비밀키를 요구하는 구조는 아닙니다. 테스트 전화번호는 실제 SMS를 보내지 않으므로 실제 수신 확인과 구분합니다. 로컬 개발은 프록시 전달 헤더를 신뢰하지 않으며, 배포 Docker는 신뢰하는 Vercel 프록시 뒤에서 `SERVER_FORWARD_HEADERS_STRATEGY=framework`를 사용합니다.

모의 발송기·검증기로 실행한 자동 테스트와 실제 이메일·SMS 수신 확인은 구분합니다. 운영 인증 설정, 실제 수신·OAuth 확인 범위와 배포 결과는 해당 PR에 기록합니다.

## 테스트

일반·병원 로그인은 `login_attempt_limits`에 계정·IP별 15분 시도/실패 카운터를 공유합니다. 제한 도달 시 `429`와 `Retry-After`를 반환하고 TTL로 정리합니다. 원문 아이디·IP·비밀번호는 이 카운터에 저장하지 않습니다.

`LOGIN_TRUST_VERCEL_PROXY`는 기본 `false`입니다. 운영 Actions의 배포 명령은 `--env LOGIN_TRUST_VERCEL_PROXY=true`를 전달하여 Vercel이 덮어쓴 단일 `x-vercel-forwarded-for` IP만 사용합니다. 로컬·직접 노출 서버에서는 활성화하지 않습니다. 일반 전달 헤더를 임의로 신뢰하지 않으며, 확인할 수 없으면 원래 연결 주소를 사용합니다. [Vercel 요청 헤더](https://vercel.com/docs/headers/request-headers)

앱 데이터베이스와 분리된 로컬 replica set에만 테스트를 실행합니다. 테스트는 고유 이름의 테스트 DB를 만들고 종료 시 그 DB만 제거합니다. 운영 Atlas URI를 `MONGODB_TEST_URI`로 지정하지 않습니다.

```bash
export MONGODB_TEST_URI='mongodb://127.0.0.1:27118/?replicaSet=hospital-rs'
./gradlew --no-daemon test bootJar
```

PowerShell에서는 `$env:MONGODB_TEST_URI='mongodb://127.0.0.1:27118/?replicaSet=hospital-rs'`로 설정합니다. 이 변수가 없으면 MongoDB 통합 테스트가 생략되므로 전체 통과로 보고하지 않습니다. GitHub Actions는 임시 MongoDB 8.0.16 replica set을 띄우고 테스트 생략이 없는지 확인합니다. 자동 테스트에 실제 OpenAI·HIRA·소셜 인증키는 사용하지 않습니다. 인증 회귀 테스트는 모의 발송기/검증기와 폐기 가능한 로컬 DB의 인증 증명을 사용하며 실제 이메일·SMS를 발송하지 않습니다.

## 컨테이너 빌드

Docker는 소스보다 먼저 `resolveContainerDependencies`로 의존성을 내려받아 별도 레이어에 보관합니다. CI는 Docker Buildx의 GitHub Actions 캐시를 사용하며, 운영에서도 재사용 가능한 레이어를 활용합니다. `build-with-retry.sh`는 의존성 서버의 `429/500/502/503/504` 응답에만 10초·20초 대기 후 최대 두 번 재시도합니다. 컴파일·테스트 실패는 즉시 실패하며 검사 실패 커밋은 배포하지 않습니다. [Docker 캐시 안내](https://docs.docker.com/build/cache/optimize/)

## AI 상담 구조

기본 모델은 `gpt-6.1-sol`, 추론 강도는 `xhigh`입니다. `OPENAI_MODEL`과 `OPENAI_REASONING_EFFORT` 환경변수로 변경합니다. 현재 상담은 허용된 DB 조회 도구를 사용하며 웹 검색은 호출하지 않습니다.

`POST /api/chat`은 가입을 완료한 `USER/ADMIN`의 JWT를 요구합니다. GPT가 질문·검색·설명을 결정하며 고정 단계 질문을 강제하지 않습니다. `ChatTools`의 `get_recent_visits`, `get_previous_hospital`, `search_hospitals`, `get_hospital`, `get_hospital_doctors`, `get_doctor_slots`만 호출할 수 있고 서버가 인수·소유권·병원/의료진 연결·시간을 검사합니다. 예약 생성·변경·취소 도구는 없으며 사용자의 최종 확인은 기존 예약 API로 처리합니다.

이력은 본인의 최근 6개월 완료 예약 최대 20건입니다. 병원·진료과·시각만 저장되어 있어 당시 증상·진단·처방을 알고 있다고 처리하지 않습니다. 도구는 의료진 최대 30명, 시간 최대 100개를 반환하고 일정은 오늘부터 365일 범위입니다. 한 상담 요청은 최대 6모델 왕복·8도구 호출·90초 예산이며 OpenAI Responses는 `store:false`입니다. 원문·조회 이력은 새로 영구 저장하지 않고 개인 응답에 `private, no-store`를 적용합니다.

`ChatEvidence`는 성공한 도구 조회의 제한된 필드와 `observedAt`을 회원별 AES-GCM 암호화 `contextToken`으로 반환합니다. 발급 시점부터 60분 유효하고 최신 6개 결과·직렬화한 근거 32,000바이트 한도를 넘으면 오래된 결과부터 제외합니다. 대화 원문·GPS·모델 인수 원문은 포함하지 않고 DB에 토큰이나 근거를 영구 저장하지 않습니다. 화면은 React 메모리에서 다음 요청으로 그대로 전달합니다. 서버는 회원 일치·무결성·만료를 검사하며 잘못되거나 다른 회원·만료 토큰은 공통 400으로 거절합니다. 과거 관찰의 대화 근거이며 현재 카드·의료진·잔여 시간과 예약 권한은 다시 조회·검증합니다.

검증한 커밋과 단위·모의·실제 모델의 실행 범위는 해당 PR에, 운영 반영은 Vercel production 기록에 남깁니다. 이전 빌드의 시나리오 통과 수를 현재 버전의 검증 결과로 사용하지 않습니다. [API 계약](../docs/api-contract.md#ai-상담)과 [조회·예약 흐름](../docs/recommendations.md)을 참고하세요.

## 구현과 제한

- 일반 회원은 이메일 대신 아이디로 로그인합니다. 비밀번호는 BCrypt로 저장합니다.
- 병원 계정은 사업자등록번호로 조회한 병원에 가입하며 이메일·소셜 로그인을 사용하지 않습니다. 로그인은 POST `/api/auth/hospital/login/hospitals`로 가입된 병원을 조회한 뒤 `businessNumber,hospitalId,password`를 POST `/api/auth/hospital/login`에 보냅니다. 기존 단일 계정 요청은 `hospitalId`를 생략할 수 있습니다.
- `COMWEL_API_KEY`로 근로복지공단 사업장 정보를 조회하고 심평원 기본 API(`HIRA_HOSPITAL_KEY`)에서 찾은 병원 후보의 이름·주소 등과 대조합니다. 가입 확인값은 15분 동안 한 번만 사용합니다. 병원명·주소·우편번호·전화번호는 서버에서 확정하며 클라이언트가 보낸 수정값을 저장하지 않습니다. 전화번호가 없으면 빈칸입니다. 공개 정보 대조는 신청자의 실제 운영자 권한 인증과 다릅니다.
- 조회에서 서로 다른 병원이 두 곳 이상 검증된 경우에만 같은 사업자번호로 병원별 계정을 허용합니다. 이미 가입한 후보를 제외하기 전의 병원 ID 목록을 서버 증명에 보관하며, 같은 병원은 항상 계정 하나로 제한합니다. 가입 가능한 병원이 한 곳만 남으면 바로 `hospital,verificationToken`을 반환하고, 두 곳 이상이면 후보 선택을 요청합니다. 근거가 없는 기존 증명은 단일 병원 규칙을 따릅니다.
- 앱 시작 시 병원별 유일 인덱스와 새 사업자번호 조회 인덱스를 준비한 뒤 기존 사업자번호 유일 인덱스를 제거합니다. 가입 트랜잭션은 `hospitalBusinessClaims`의 사업자번호별 공통 문서를 갱신해 동시 가입을 제어합니다. 기존 계정의 아이디·비밀번호·소속은 유지합니다. 세부 필드와 전환 순서는 [DB 설계](../docs/database.md#hospitalBusinessClaims)를 따릅니다.
- 개인 일반 로그인 회원은 PATCH `/api/auth/password`에서 현재 비밀번호와 `PASSWORD_CHANGE` 문자 인증을 확인합니다. 관리자·병원 계정은 기존 비밀번호 확인 흐름을 유지합니다. 증명 소모·해시 교체·`tokenVersion` 증가를 원자적으로 처리하고 새 로그인 토큰을 반환합니다. 소셜 회원은 로컬 비밀번호를 생성·변경할 수 없습니다.
- 개인 일반·소셜 가입 완료에 `SIGNUP` 이메일·문자 인증이 필요합니다. 이메일 변경은 새 주소의 `EMAIL_CHANGE` 인증을 요구하고 이전 세션을 폐기합니다. 로그인 화면의 비밀번호 찾기는 LOCAL 개인 회원의 아이디와 등록 휴대전화 `PASSWORD_RESET` 인증으로 재설정한 뒤 다시 로그인합니다.
- 아이디 찾기는 `LOGIN_ID_RECOVERY` 문자 인증 뒤 이름·전화번호를 대조해 일반 가입 아이디 또는 카카오·구글 가입 방법을 반환합니다. 인증 증명은 이름 대조 시 한 번 소모하며 이름이 다르면 새 문자 인증이 필요합니다. 로그인 토큰이나 새 비밀번호는 발급하지 않습니다.
- 구글·카카오는 식별번호만 사용하고 이름·이메일·전화번호는 추가 입력으로 받습니다. 가입 완료 전 정보는 만료되는 임시 저장소에 보관합니다.
- 전화번호와 정규화 이메일 각각의 unique 인덱스로 이름과 무관하게 중복 가입을 막습니다. 기존 가입 방식은 `SIGNUP` 문자 인증을 서버가 검증한 뒤 인증된 번호와 일치하는 가입 완료 개인 USER가 있을 때만 성공 응답의 `existingAuthProvider`로 안내합니다. 이름·이메일을 비교하지 않으며 관리자·병원·미완료 소셜 계정과 다른 인증 목적은 안내 대상에서 제외합니다. 최종 가입의 연락처 중복은 가입 방식 없는 공통 409 안내를 유지하며 계정을 자동 연결하지 않습니다.
- 개인 회원 탈퇴는 등록 휴대전화의 `WITHDRAWAL` 문자 인증을 요구하고 LOCAL 회원은 현재 비밀번호도 확인합니다. 기존 소셜 OAuth 재확인 경로에도 문자 인증을 요구하여 우회하지 못합니다. 병원 본인 탈퇴는 현재 비밀번호만 확인하고 계정·등록 해제, 예약 취소·정원 반환, 의료진·일정 비활성화를 한 트랜잭션으로 처리합니다. 관리자는 본인 탈퇴할 수 없습니다.
- 관리자는 개인 회원과 병원 회원을 별도 목록에서 관리하고 삭제할 수 있으며 모든 관리자 계정은 삭제하지 못합니다. 병원 삭제는 소유 등록을 확인한 뒤 계정·등록 삭제, 의료진 비활성화, 일정 폐쇄, 병원 활성 예약 취소·자리 반환을 한 트랜잭션으로 처리합니다. 과거 예약·리뷰에 필요한 병원 표시 정보와 의료진·일정·예약·이벤트 이력은 보존합니다. 같은 병원은 새 사업자 조회부터 다시 가입할 수 있으며 이전 의료진·일정은 자동으로 활성화하지 않습니다.
- 예약 생성·변경·취소와 관리자 회원 삭제·본인 탈퇴는 MongoDB 트랜잭션을 사용합니다. 탈퇴 시 인증 증명 소모·활성 예약 취소·정원 반환·요청 키 제거를 함께 처리합니다.
- 가입을 마치면 `hospitals` 한 문서에 병원 기본정보와 등록 상태·소유 계정·사업자번호·운영 진료과를 저장합니다. 공개 검색·추천·상세·신규 예약은 활성 가입 병원만 대상으로 합니다. 후보 선택·가입은 15분짜리 서버 조회 결과를 이용하며 공개 검색에는 기본 API가 필요하지 않습니다.
- 선택한 병원의 진료과·특수진료·전문병원 지정 정보는 HIRA 상세 API를 필요할 때 조회하고, 완전한 결과는 1시간 재사용합니다. 선택한 병원만 보조 컬렉션 `hospitalDetails`에 상세 캐시로 저장합니다.
- 병원은 `/api/hospital/manage`에서 의료진·진료과·진료 일정·정원·휴진과 소속 병원의 예약을 관리합니다. 서버가 로그인 계정과 활성 병원 등록의 연결을 매번 확인하며 다른 병원 자료는 관리할 수 없습니다. 예약용 진료과는 병원이 등록한 활성 의료진 기준으로 공개합니다.
- 앱 시작·배포로 의료진·시간표를 자동 생성하지 않습니다. 병원이 등록한 자료와 별도 운영 스크립트로 만든 시연 자료를 모의 예약에 사용합니다. 외부 병원 접수 시스템(HIS)과 연결하지 않으므로 앱의 예약 저장은 실제 접수 완료를 뜻하지 않습니다.
- 기본 관리자나 테스트 회원을 자동 생성하지 않습니다. `DEMO_ENABLED`는 샘플 병원 생성만 제어합니다.
- 관리자 회원 목록은 개인 이름·연락처, 병원 사업자번호 부분 검색과 페이지 조회(기본 50건)를 지원합니다. 번호의 하이픈·공백은 무시합니다. [API 계약](../docs/api-contract.md)을 참고하세요.
- 명시적인 운영 시드로 만든 임시 회원은 `testUser:true`로 표시하고 가상 연락처의 인증·계정 정보 변경을 차단합니다. 임시 회원도 서로 다른 전화번호·이메일을 사용하고 일반 회원과 같은 연락처 unique 인덱스·기동 시 중복 검사를 적용합니다. [임시 회원 관리](../docs/temporary-members.md)

API 필드·오류는 [API 계약](../docs/api-contract.md), 컬렉션·인덱스는 [DB 설계](../docs/database.md), 기존 DB 전환 절차는 [병원 정보 저장과 전환](../docs/hospital-catalog.md), Vercel 구성은 [배포 안내](../infra/README.md)를 따릅니다. 자동 테스트는 별도 테스트 DB와 모의 가입 후보를 사용합니다.
