# 아키텍처

[기준 기획서](https://app.notion.com/p/879b8822a70f82f789298129ce73194d)의 범위를 바탕으로 구현한 앱의 현재 구조입니다. 초기 계획과 현재 코드를 구분하며, 로컬·CI 검증과 운영 배포 결과는 작업 PR 및 [배포 안내](../infra/README.md)에 기록합니다.

```mermaid
flowchart LR
    Browser[브라우저] --> Vercel[Vercel 단일 도메인]
    Vercel --> FE[Vite 정적 화면]
    Vercel --> BE[Java 21 Spring 컨테이너]
    BE --> DB[(MongoDB Atlas)]
    BE --> Detail[HIRA 상세 3종 / 필요 시]
    BE --> Basic[HIRA 병원 기본 API / 가입 후보 조회]
    BE <--> AI[OpenAI / 허용된 DB 조회 도구]
    BE --> OAuth[Google / Kakao]
    BE --> Business[근로복지공단 / 사업자번호 조회]
    FE --> Maps[Kakao 지도 SDK / 외부 길찾기]
```

- `frontend/`: React·TypeScript·Vite·TanStack Query. 상담·검색·예약·가입·마이페이지·관리자 UI와 서버 상태 관리.
- `backend/`: Java 21·Spring Boot 3·내장 Tomcat·Security·Spring AOP·Spring Data MongoDB·WebClient. JWT 인증·권한, 공통 요청 처리, 외부 API, 예약 정합성.
- MongoDB: 가입을 완료한 병원의 기본정보·등록 상태·운영 진료과, 선택 병원 상세 캐시·근거, 병원이 등록한 의료진·시간표·반복 일정, 개인·병원 회원, 가입·OAuth·연락처 인증 임시 상태, 예약·요청 키·변경 이벤트, 병원·의료진 리뷰와 좋아요. 운영은 Atlas를 사용하고 통합 검증은 별도 로컬 DB에서 진행합니다.
- Vercel: 같은 프로젝트의 frontend와 backend services로 구성합니다. Java는 Container Runtime을 사용하며 기존 Oracle 배포 계획은 사용하지 않습니다.
- GitHub Actions는 애플리케이션 빌드와 자동 테스트를 실행합니다.

## 코드 경계

Backend 패키지는 `auth`, `member`, `integration`, `booking`, `common`, `config`입니다. 기능별 controller가 service를 호출하고 service는 MongoTemplate·외부 API client를 사용합니다. HTTP 공개 필드와 저장 문서를 구분하며 비밀번호·소셜 식별번호·인증 토큰은 회원 목록 응답에 포함하지 않습니다.

Frontend는 `App.tsx`의 페이지 흐름, 일반 경로를 처리하는 `navigation.ts`, 병원별 탐색 상태를 다루는 `hospitalNavigation.ts`, 인증·병원 관리·리뷰 컴포넌트, `medipick/`의 홈 화면, 공통 요청 `api.ts`로 구성합니다. 기획 단계의 repository/DTO 및 features/pages 세분화는 현재 구현과 동일하지 않으며, 기존 기능을 유지한 채 필요한 범위에서 조정합니다.

병원 상세 지도는 브라우저의 카카오 Web SDK로 표시합니다. 서버가 제공한 병원 좌표를 우선 사용하며 주소 변환도 SDK의 `services` 라이브러리로 처리합니다. 외부 길찾기는 카카오맵으로 연결하고 현재 위치를 수집하지 않습니다. 공개 JavaScript 키만 frontend 빌드 변수에 두며 서버의 카카오 REST API 키·Client Secret은 기존 인증 설정에 유지합니다.

## 요청 처리 구조

React는 화면을 렌더링하고 Spring Boot는 JSON API를 제공합니다. 화면 주소 `/hospitals/{병원 ID}`와 데이터 주소 `/api/hospitals/{병원 ID}`를 구분합니다. Vercel은 API·OAuth 서버 경로를 백엔드로 전달하고 일반 화면 경로에는 SPA의 `index.html`을 제공합니다. 브라우저에서 시작한 API 요청의 정상 처리 순서는 다음과 같습니다.

```mermaid
flowchart LR
    Browser["React의 HTTP API 요청"] --> Tomcat["Spring Boot 내장 Tomcat"]
    Tomcat --> Cors["CorsFilter: 허용 출처·메서드·헤더 확인"]
    Cors --> Storage["HospitalStorageFilter: 저장 구조 점검"]
    Storage --> Security["Spring Security 필터 체인: JWT 인증·권한 검사"]
    Security --> Dispatcher["DispatcherServlet: 요청 매핑 선택"]
    Dispatcher --> Adapter["HandlerAdapter: 인자 변환·컨트롤러 호출"]
    Adapter --> AOP["ControllerLoggingAspect: 메서드 실행 전후"]
    AOP --> Controller["RestController → Service → DB·외부 API"]
    Controller --> Return["컨트롤러 반환값 / AOP 종료"]
    Return --> Converter["HttpMessageConverter: JSON 변환"]
    Converter --> Response["HTTP 상태·헤더·JSON 본문"]
    Response --> View["React 상태 갱신·화면 렌더링"]
```

요청 매핑은 `@RequestMapping`, `@GetMapping`, `@PostMapping` 등으로 정의합니다. 현재 API는 `@RestController`의 반환값을 JSON으로 변환하므로 서버에서 JSP·Thymeleaf 파일을 선택하는 `ViewResolver`를 거치지 않습니다. 화면 경로를 일반 URL로 바꿔도 서버가 HTML 화면을 조립하는 구조로 전환되는 것은 아닙니다.

### CORS

`SecurityConfig`는 하나의 `CorsFilter`를 서블릿 필터로 등록하고 `Ordered.HIGHEST_PRECEDENCE`로 실행합니다. Spring Security의 CORS 설정도 같은 필터를 사용하며, `OncePerRequestFilter`가 동일 요청에서의 중복 실행을 막습니다. 저장 구조 점검 필터는 그 뒤에 실행됩니다.

허용한 출처의 preflight `OPTIONS` 요청은 DB 점검이나 로그인 확인 없이 CORS 단계에서 완료합니다. 허용 출처는 `http://localhost:5174`, `http://127.0.0.1:5174`, 설정된 프론트엔드 주소이며, 허용 메서드는 `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`입니다. 요청 헤더는 `Authorization`, `Content-Type`, `Idempotency-Key`를 허용하고 자격 증명 포함 옵션은 활성화하지 않습니다. 허용 출처의 실제 요청은 뒤의 필터가 `401/403/503`으로 거절하더라도 필요한 CORS 응답 헤더를 받습니다. 허용하지 않은 출처·메서드 또는 preflight 요청 헤더는 CORS 단계에서 거절합니다.

CORS는 브라우저의 출처 정책을 다루는 필터입니다. AOP나 회원 권한 검사로 대체하지 않으며, JWT 인증과 역할별 접근 제한은 Spring Security가 별도로 처리합니다. [SecurityConfig.java](../backend/src/main/java/kr/dmu/hospital/config/SecurityConfig.java), [HospitalStorageFilter.java](../backend/src/main/java/kr/dmu/hospital/integration/HospitalStorageFilter.java)

### AOP

`ControllerLoggingAspect`의 `@Around`는 요청 매핑 어노테이션이 붙은 컨트롤러 메서드를 감싸는 Spring 프록시로 동작합니다. 메서드의 클래스·이름, `success/error`, 실행 밀리초만 기록합니다. URL·쿼리·인자·응답·예외 메시지·인증 정보를 로그에 넣지 않습니다.

정상 반환값은 그대로 전달하고 예외는 같은 객체를 다시 던집니다. 따라서 컨트롤러의 응답 계약과 예외 처리 흐름을 유지합니다. 이 기록은 메서드 호출의 실행 시간이며, 호출 전의 인자 변환이나 호출 후의 JSON 변환·브라우저 렌더링 시간을 포함하지 않습니다. `HandlerInterceptor`의 `preHandle/postHandle/afterCompletion` 구현과도 구분합니다. [ControllerLoggingAspect.java](../backend/src/main/java/kr/dmu/hospital/common/ControllerLoggingAspect.java)

### 예외 처리

컨트롤러·서비스에서 발생한 예외는 `@RestControllerAdvice`인 `ApiErrorHandler`가 상태 코드와 JSON의 `message`로 변환합니다. AOP는 예외를 기록한 후 다시 던지며 응답 본문을 직접 만들지 않습니다.

| 처리 지점 | 조건 | 응답 |
| --- | --- | --- |
| CORS 필터 | 허용하지 않은 출처·메서드 또는 preflight 요청 헤더 | CORS 거절 `403`; 공통 JSON 오류 형식과 별개 |
| 저장 구조 점검 필터 | 병원 저장 구조 전환·점검 중 | `503`, `Retry-After: 30`, 재시도 안내 JSON |
| Security 필터 | 인증 없음 또는 권한 부족 | `401/403`, 로그인·접근 권한 안내 JSON |
| 공통 컨트롤러 예외 처리 | `ApiException` | 해당 상태와 업무 안내 JSON |
| 공통 컨트롤러 예외 처리 | 읽을 수 없는 JSON·파라미터 타입 불일치 | `400`, 입력 형식 안내 JSON |
| 공통 컨트롤러 예외 처리 | 예상하지 못한 예외 | `500`, 내부 내용을 제외한 공통 안내 JSON |

필터의 실패는 `DispatcherServlet`에 도달하기 전에 처리하므로 컨트롤러 Advice가 처리하지 않습니다. 프론트엔드의 공통 요청 코드가 HTTP 상태와 안내를 읽어 재로그인·재시도·입력 확인 흐름으로 전달합니다. [ApiErrorHandler.java](../backend/src/main/java/kr/dmu/hospital/common/ApiErrorHandler.java), [api.ts](../frontend/src/api.ts)

## 화면 주소와 탐색 상태

`/search`, `/mypage`, `/hospitals/{병원 ID}`처럼 일반 경로를 사용하며 History API로 앱 내부 화면을 전환합니다. 직접 진입·새로고침에는 서버의 SPA fallback이 필요합니다. 기존 `/#/search`와 같은 주소는 진입 시 같은 일반 경로로 바꾸며 기존 병원 링크도 유지합니다. 외부 링크·다운로드·OAuth 시작 경로는 일반 앱 탐색으로 가로채지 않습니다.

병원 상세는 주소에 담긴 ID로 다시 조회하므로 새로고침이나 링크 공유 후에도 같은 병원을 표시합니다. 선택 진료과와 검색 조건은 URL에 보관하고 검색 결과의 스크롤 위치는 탭의 세션 저장소에 보관합니다. 결과 로드가 끝나면 뒤로가기 또는 병원 목록 복귀 위치를 복원합니다. 예약 변경은 별도 상태로 처리하며 공개 상세 URL에 회원·예약 정보를 포함하지 않습니다. 인증 후 복귀 경로는 앱에서 허용한 경로만 받아 사용합니다. [navigation.ts](../frontend/src/navigation.ts), [hospitalNavigation.ts](../frontend/src/hospitalNavigation.ts), [vercel.json](../vercel.json)

## 병원 목록과 상세 정보

검색·홈·AI 추천은 `hospitals`에서 등록 상태가 `ACTIVE`인 병원을 찾습니다. 기본정보, 사업자번호, 소유 계정, 운영 진료과가 한 문서에 들어 있습니다. 운영 진료과는 병원이 등록한 활성 의료진을 기준으로 갱신합니다.

프로젝트 종료로 병원 정보 자동 갱신과 자동 재시도를 중단했습니다. 수동 갱신에서 월~토 그룹을 선택하면 정해진 지역의 활성 가입 병원을 이름·지역으로 조회하고 심평원 기관 ID가 정확히 일치한 기본정보만 갱신합니다. 전국 기본 목록을 수집·보관하는 구조는 다시 사용하지 않습니다. 계정·운영 진료과·의료진·일정·예약·리뷰·좋아요와 상세 캐시는 갱신 대상에서 제외합니다.

대상 목록과 진행 위치를 `hospitalImportRuns`에 먼저 저장하고 최대 50회 요청씩 처리합니다. 지연·자정 경과 뒤에도 원래 날짜·지역을 유지하며, 미처리 작업은 재실행 또는 다음 월~토 실행에서 이어갑니다. 이미 실패했거나 결과가 확인되지 않은 요청은 중복 호출하지 않고 같은 주의 일요일 그룹을 수동 실행할 때만 한 번 재시도합니다. 일요일 그룹에는 신규 페이지를 추가하지 않으며 실패하면 기존 기본정보를 유지합니다. 계정 연결과 기존 조회 시각이 그대로인 경우에만 기본정보와 처리 기록을 트랜잭션으로 반영합니다. 갱신 기록은 전용 TTL 필드로 해당 주 시작부터 21일 뒤 정리하며 기존 저장 구조 전환 기록은 보존합니다. [지역·재시도 정책과 구현](hospital-catalog.md#등록-병원-기본정보-수동-갱신)

상담은 증상·경과·진료 목적과 희망 방향을 대화로 확인합니다. GPT는 서버가 허용한 여섯 가지 읽기 전용 도구로 본인의 최근 완료 예약, 등록 병원, 의료진과 일정을 조회합니다. 병원 추천은 DB의 진료과·지역·종별 조건과 병원 리뷰를 기준으로 최대 3곳을 반환하며 현재 상담 경로는 웹 검색을 호출하지 않습니다. 기존 웹 검색 구현과 `hospitalRecommendationEvidence` 캐시는 호환 코드로 남아 있습니다. 응급 응답은 일반 병원 추천·예약 연결 대신 응급진료를 안내합니다. 조회 근거의 재검증과 최종 예약 확인은 [대화형 추천](recommendations.md)에 설명합니다.

병원 상세를 열면 `hospitals`의 기본 정보와 `hospitalDetails`의 상세 캐시를 합칩니다. `hospitalDetails`는 기획서 이후 추가한 보조 컬렉션으로, 필요한 병원만 저장하고 같은 병원 ID를 사용해 예약·의료진의 참조를 유지합니다. HIRA 상세 3종의 1시간 캐시 정책은 유지합니다. `hospitals` 전체를 서버 시작 때 병원별로 정리하거나 `hospitalDetails`·`hospitalEvidence`에 복제하지 않습니다.

기존 DB의 전환 단계와 병원 ID 보존 방식은 [병원 정보 저장과 전환](hospital-catalog.md)을 참고합니다.

## 인증과 데이터

일반 가입은 아이디·비밀번호·이름·이메일·전화번호를 받습니다. 구글·카카오는 고유 식별번호만 이용하며 이름·이메일·전화번호를 추가 입력받습니다. 개인 가입에는 이메일·문자 인증이 필요하며 정규화한 전화번호 또는 이메일이 중복되면 가입을 차단합니다. `SIGNUP` 문자 인증을 마친 번호에 가입 완료 개인 계정이 있으면 기존 가입 방식의 로그인 버튼을 보여 줍니다. 이 안내는 이름·이메일을 대조하지 않으며 관리자·병원·임시 회원·미완료 소셜 계정은 제외합니다. 최종 가입의 중복 오류는 가입 방식을 포함하지 않는 공통 안내입니다.

아이디 찾기는 `LOGIN_ID_RECOVERY` 문자 인증과 이름 대조를 거쳐 일반 가입 아이디 또는 소셜 가입 방법을 안내합니다. 가입 중 중복 안내와 아이디 찾기 모두 카카오·구글 버튼은 해당 OAuth로 직접 연결하고 일반 아이디만 메디픽 로그인 창으로 이동합니다. 계정 자동 통합은 하지 않으며 기존 회원의 누락된 이메일도 임의로 채우지 않습니다.

가입 완료 전 소셜 인증은 만료되는 별도 임시 저장소에서 관리하며 `users` 회원이나 관리자 목록에 넣지 않습니다. 가입 완료 시 정식 회원 생성과 임시 자료 소모를 트랜잭션으로 처리합니다. OAuth 요청과 교환 티켓도 서버 교체·확장에 대비해 공유 저장소에서 유효기간과 일회성을 검사합니다.

병원 가입은 사업자번호로 근로복지공단 사업장을 조회한 후 심평원 기본 API에서 후보를 찾아 이름·우편번호·주소를 대조합니다. 병원명·주소·우편번호·전화번호는 서버에서 읽어 자동 입력하고 수정을 허용하지 않습니다. 이메일·소셜 가입은 사용하지 않습니다. 가입 시에는 서버의 15분 확인 자료에서 선택된 병원의 기본정보를 가져옵니다. 병원 계정과 병원 문서 생성, 일회용 확인 자료 소모는 한 트랜잭션입니다. 이 조회는 실제 운영자의 신원을 증명하지 않습니다. 현재 수업 프로젝트에는 승인 절차가 없으며, 실제 병원·환자가 이용하는 서비스에는 별도 운영 권한 확인이 필요합니다.

병원은 자기 병원의 의료진·일정·정원을 직접 관리하고 예약을 조회·변경·취소·진료 완료 처리합니다. 서버는 로그인 병원 소속을 확인하고 다른 병원의 자료 접근을 거절합니다. 서버 시작이나 배포 시 시연 데이터를 자동 생성하지 않습니다. 별도로 등록한 시연 의료진·일정은 모의 예약에 사용하며 실제 병원 접수 시스템과 연동하지 않습니다. 반복 일정은 날짜·요일·시간 규칙으로 보관하고 예약 또는 개별 수정 시 해당 시간표를 생성하며 기존 수동 일정·휴진·정원을 우선합니다.

예약은 조건부 정원 갱신과 MongoDB 다중 문서 트랜잭션으로 처리합니다. 증상 원문은 저장하지 않습니다. AI는 실제 조회한 등록 병원 후보만 사용하며, 등록 병원이 없으면 미등록·샘플 병원을 대신 추천하지 않습니다.

개인은 진료 완료 처리 후 7일 동안 병원과 담당 의료진에 각각 1~5점의 별점과 선택 작성글 50자까지 남길 수 있습니다. 예약에서 확인한 병원·의료진 ID를 사용해 대상마다 리뷰를 한 건씩 저장합니다. 병원 검색·상세는 병원 별점을, 의료진 목록은 해당 병원에 속한 의료진별 별점을 집계합니다. 각 병원의 공개 리뷰는 병원 리뷰와 의료진 리뷰로 나누어 기본 좋아요순으로 표시하며 최신순으로 바꿀 수 있습니다. 기존 통합 리뷰도 대상별 별점으로 집계하고 양쪽 목록에서 조회할 수 있습니다.

리뷰 좋아요는 로그인한 회원, 공개 리뷰 ID, 리뷰 대상을 한 묶음으로 구분합니다. 병원 리뷰와 의료진 리뷰의 하트 수는 각각 집계합니다. 마이페이지의 작성·좋아요 목록은 인증된 회원의 정보로 조회하고, 프런트엔드는 로그인 계정에 따라 조회 캐시를 구분합니다.

API·인증·DB·배포 설정을 변경하면 같은 PR에 관련 문서와 검증 결과를 기록합니다. [API 계약](api-contract.md), [DB 설계](database.md), [구현 상세](implementation-contract.md), [프로젝트 계획서](project-plan.md)를 함께 참고합니다.
