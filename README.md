# 메디픽 · AI 기반 병원 예약 지원 서비스

**백엔드실습 · 기말프로젝트** — 박다윗 · 김도형 2인 팀

메디픽은 증상과 진료 목적에 따라 서비스에 등록한 병원을 찾고, 추천 이유와 출처를 확인한 뒤 병원이 직접 등록한 의료진·일정으로 예약하는 수업용 서비스입니다.

> 홈을 스크롤하며 상담, 추천 근거, 병원 위치, 등록된 의료진과 예약 시간을 살펴볼 수 있습니다. 병원 찾기와 AI 상담은 상단 메뉴에서도 바로 열립니다. [메디픽 열기](https://medi-pick.vercel.app)

[노션 프로젝트](https://app.notion.com/p/050b8822a70f83c0bdcf81cbf0090447) · [협업 규칙](CONTRIBUTING.md) · [브랜치 안내](docs/branch-strategy.md) · [진행 현황](docs/progress-and-next.md)

## 목차

1. [프로젝트 설명](#1-프로젝트-설명)
2. [주제 선택 이유](#2-주제-선택-이유)
3. [주요 기능](#3-주요-기능)
4. [기술 스택과 구조](#4-기술-스택과-구조)
5. [계획서와 발표자료](#5-계획서와-발표자료)
6. [시연 동영상](#6-시연-동영상)
7. [팀원 소개](#7-팀원-소개)
8. [배포 URL](#8-배포-url)
9. [폴더와 시작 방법](#9-폴더와-시작-방법)
10. [협업 규칙](#10-협업-규칙)

## 1. 프로젝트 설명

사용자는 AI 상담 또는 직접 검색으로 병원을 찾고, 정보의 출처를 확인한 다음 의료진·날짜·시간을 선택합니다. 로그인과 최종 확인을 거쳐 앱 내부 예약을 저장하며, 내 예약에서 변경·취소하고 완료 내역을 확인합니다. AI 상담은 개인 로그인 후 본인의 최근 완료 예약을 참고하고, 같은 채팅 안에서 예약 확정까지 이어집니다. 로컬 검증 범위와 실제 운영 반영 여부는 해당 PR·Vercel production 기록으로 확인합니다.

병원은 가입 시 사업자번호로 근로복지공단 사업장 정보와 심평원 병원 기본정보를 대조합니다. 가입을 마친 병원만 메디픽의 병원 목록에 저장합니다. 병원은 의료진·진료과·시간·정원을 설정하고 자기 병원의 예약을 관리합니다. 개인 회원은 이메일·문자 인증을 거쳐 가입하고 마이페이지에서 정보를 관리합니다. 앱에서 접수된 예약과 외부 병원 접수 시스템(HIS)은 별도로 운영됩니다.

## 2. 주제 선택 이유

병원명이나 진료과를 먼저 알아야 하는 검색 방식은 디지털 예약이 익숙하지 않은 사용자에게 어렵습니다. 평소 말하듯 조건을 입력하고 한 번에 하나씩 선택하는 흐름으로 검색부터 예약 확인까지 연결하려 합니다.

## 3. 주요 기능

| 구분 | 내용 |
| --- | --- |
| 구현 | 아이디·구글/카카오 가입과 로그인, 개인 가입 이메일·문자 인증, 인증 후 연락처 잠금, 마이페이지·이메일 변경·비밀번호 변경/찾기·회원 탈퇴 |
| 구현 | 개인/병원 가입·로그인 구분, 사업자번호로 병원 조회·기본정보 자동 입력, 검증된 복수 병원의 사업자번호 공유, 가입 병원 선택 후 비밀번호 로그인 |
| 구현 | 등록 병원 검색·상세·진료과, 대화형 진료 목적·선호 확인. 기존 웹 근거 기반 전문 진료기관 추천 구현 유지 |
| AI 상담 | GPT가 대화를 진행하고 6개 읽기 전용 도구로 본인 방문·등록 병원·의료진·시간을 조회하는 상담, 리뷰 수 보정 3곳 추천, 채팅 내 최종 확인 예약. 검증·운영 반영은 해당 PR·Vercel production 기록 참고 |
| 구현 | 가입을 완료한 병원의 기본정보·계정 소속·운영 진료과를 한 문서에 저장하고 검색·추천·예약에 사용 |
| 구현 | 매일 새벽 01시 등록 병원 기본정보 갱신: 월~토 지역별 처리, 일요일에는 그 주 실패·중단 요청만 한 번 재시도 |
| 구현 | 병원 상세의 카카오 지도·위치 표시, 카카오맵 길찾기·검색 연결 (지도 키·도메인 설정 필요) |
| 구현 | 병원이 직접 의료진 등록·수정·삭제, 진료과·예약 시간·정원 설정, 자기 병원 예약 조회·변경·취소·진료 완료, 비밀번호 확인 후 병원 회원 탈퇴 |
| 구현 | 관리자 개인/병원 회원 목록 분리, 개인 이름·연락처/병원 사업자번호 검색·50건 페이지 조회·회원 삭제, 전화번호 또는 이메일 중복 가입 차단, 문자 인증 직후 기존 가입 방식 안내 |
| 구현 | 진료 완료 후 7일간 병원·의료진별 리뷰 작성, 평균 별점, 리뷰 좋아요·기본 좋아요순, 내 리뷰·좋아요 목록 |
| 구현 | 일반 경로 기반 화면 주소, 병원 상세 새로고침·공유, 검색 조건·스크롤 복원, 기존 해시 주소 자동 전환 |
| 구현 | CORS 사전 요청 처리, JWT 인증·역할별 권한, 컨트롤러 메서드 AOP 실행 기록, API 공통 예외 처리 |
| 핵심 검증 | 동시 예약 정원, 중복 요청, 개인 예약 소유자와 병원 소속 확인, 기본정보 수정 차단, 변경·취소·진료 완료 정합성 |
| 미구현·추후 검토 | 공공 병원평가 정보, NMC 진료요일 보완, 동의·보관 기간을 검토한 상담 이력, 예약 이메일 알림, 관리자 전체 예약 조회 |
| 범위 밖 | 실제 병원 접수, 진단·처방, 결제, 실시간 대기열, 사이트 내부 경로 계산·내비게이션, 모바일 앱 |

병원 찾기는 처음 진입하면 서울을 기본 지역으로 조회합니다. 왼쪽 **평점 높은순**이 기본 정렬이며 오른쪽 **리뷰 많은순**으로 바꿀 수 있습니다. 검색된 등록 병원 전체를 정렬한 뒤 15곳씩 페이지로 나누며 PC에서는 3열·5행으로 표시합니다. 전체 건수와 페이지를 확인할 수 있고, 정렬·지역·병원명·진료과를 변경하면 1페이지부터 조회합니다. 선택한 정렬은 페이지 이동·상세 화면에서 뒤로가기에도 유지합니다. 지역을 비우면 전국의 등록 병원을 검색합니다. 병원명 검색은 띄어쓰기와 영문 대소문자를 구분하지 않는 부분 검색입니다. `서울대학교병원`과 `서울 대학교 병원`을 같은 조건으로 찾으며, 저장된 병원명에 공백이 있어도 붙여서 검색할 수 있습니다.

시도 조건은 주소 첫 행정구역과 공식 명칭·별칭을 대조합니다. `서울`을 선택했을 때 다른 지역 주소의 `서울병원` 같은 건물명이 검색에 섞이지 않습니다. 뒤에 입력한 구·동은 기존 부분 검색을 유지하므로 `경기 광주`는 경기도 광주시, `광주`는 광주광역시를 찾습니다.

병원명은 식별 가능한 운영 법인·재단을 제외한 시설명으로 저장하고 표시합니다. 예를 들어 `의료법인 자산의료재단 제천서울병원`은 `제천서울병원`으로 보이며 대학교·분원 등 병원을 구별하는 이름은 유지합니다. 가입·기본정보 갱신·자료 입력에 같은 규칙을 적용하고, 공식 API 원문과 가입 확인 자료는 그대로 보관해 사업자 대조에 사용합니다. 병원 ID와 예약·리뷰 연결은 바뀌지 않으며, 과거 예약에 저장된 원본 사본은 보존하고 API 표시 이름만 정리합니다. [병원명 저장·표시 규칙](docs/hospital-catalog.md#병원명-저장과-표시)

화면 주소는 `/search`, `/mypage`, `/hospitals/{병원 ID}`처럼 일반 경로를 사용합니다. 기존 `/#/search`, `/#/hospitals/{병원 ID}` 링크로 들어와도 같은 일반 경로로 전환합니다. 병원 상세를 공유하거나 새로고침하면 해당 병원 정보를 다시 조회하며, 선택한 진료과는 주소의 `department` 조건에 반영합니다. 병원 검색 조건은 주소에, 검색 결과의 스크롤 위치는 현재 탭의 세션에 보관합니다. 뒤로가기와 **병원 목록**으로 돌아갈 때 결과가 로드된 후 위치를 복원합니다. 예약 변경은 별도 흐름을 유지하며 공개 병원 주소에 회원·예약 정보를 넣지 않습니다.

홈의 기본 대표 병원은 서울특별시의 **서울대학교병원**을 정확한 이름으로 조회합니다. 사용자가 지역·진료과를 바꾸거나 상담에서 병원을 선택하면 그 선택을 사용합니다.

우리 병원 관리의 의료진 목록은 처음에 전체를 표시하고, 진료과 선택과 이름 검색을 함께 적용할 수 있습니다. **초기화**로 전체 목록으로 돌아갑니다. 의료진·진료 일정·예약 관리의 필터는 좌우 같은 비율로 배치하고, 오른쪽 버튼을 포함해 입력칸과 높이를 맞춥니다. 좁은 화면에서는 세로로 배치합니다.

병원 예약 관리에서 **진료 완료**를 확인하면 해당 예약을 완료 처리합니다. 개인 내 예약은 **예약 중 → 완료 내역 → 취소 내역**으로 구분하며, 완료한 예약은 변경·취소할 수 없습니다. 예약 시각이 지나도 자동으로 완료되지 않으며, 병원이 실제 진료 여부를 확인해 직접 처리합니다. 완료 처리는 예약 자리를 다시 열지 않고 이력을 보관합니다.

개인 회원은 **완료 내역**에서 진료 완료 처리 후 7일 동안 예약당 **병원 리뷰와 의료진 리뷰를 각각 한 건씩** 작성할 수 있습니다. 각 리뷰는 별 1~5개와 선택 입력 글 50자까지 받습니다. 병원 찾기에는 병원 평균, 병원 상세의 의료진 카드에는 해당 의료진 평균이 표시됩니다. 병원 상세의 **방문자 리뷰**에서 병원 리뷰와 의료진 리뷰를 탭으로 나눠 볼 수 있습니다. 의료진 카드의 **리뷰 보기** 또는 의료진 리뷰 목록의 이름을 누르면 그 의료진의 후기만 확인할 수 있습니다.

병원·의료진 리뷰와 마이페이지의 **내가 작성한 리뷰**, **좋아요한 리뷰**는 기본으로 좋아요순으로 표시하며 최신순으로 바꿀 수 있습니다. 좋아요 수가 같으면 최신순으로 표시합니다. 별점 옆에는 작성자 이름을 `김*형`처럼 가려서 표시합니다. 로그인한 개인 회원은 하트를 눌러 좋아요를 남기거나 취소할 수 있습니다.

관리자 회원 검색은 이름 또는 번호의 일부로도 가능하며 번호의 하이픈·공백은 무시합니다. 운영자가 별도로 생성한 임시 개인 회원은 목록에 `임시 회원`으로 표시합니다. 임시 회원도 서로 다른 전화번호·이메일을 사용하며 일반 회원과 동일한 중복 제한을 적용합니다. 임시 연락처는 본인 인증에 사용하지 않습니다. [임시 회원 생성·관리 안내](docs/temporary-members.md)

기존 시연 병원의 계정·의료진·일정·예약은 병원 ID를 유지해 계속 사용합니다. 시연 병원은 지역별 분포와 병원 종별을 고려해 선정했으며 진료과마다 가상의 의료진을 배치했습니다. 일정은 날짜·요일·시간 규칙으로 보관하고 실제 예약 또는 개별 수정 시에만 해당 시간표를 저장합니다. 기존 수동 일정·휴진·정원이 우선합니다. [시연 병원 생성 기록](docs/temporary-hospitals.md)

병원 가입 조회 시 공단 고용·산재보험 정보를 동시에 확인하고 심평원 기본 API에서 후보를 찾습니다. 법인·의료원 명의로 지역 전체 조회가 필요한 경우 불필요한 이름 조회를 생략합니다. 병원명·주소·우편번호·전화번호는 기존 대조 규칙으로 확인한 값으로 채웁니다. 새 조회 요청은 외부 API를 다시 확인하고, 여러 후보 중 선택하는 단계와 가입을 완료하는 단계에서는 최초 조회 결과를 15분간 재사용합니다. [병원 정보 저장과 전환](docs/hospital-catalog.md)

가입 후 기본정보는 **한국시간 매일 새벽 01시**에 갱신합니다. 월 서울, 화 경기, 수 부산·전남광주·경남, 목 대구·인천·경북, 금 전북·충남·대전, 토 충북·강원·울산·제주·세종·광주 별도 순서입니다. 해당 지역의 활성 가입 병원만 심평원에서 조회하고 기관 식별값이 정확히 일치한 기본정보를 반영합니다. 월~토 실패 요청은 즉시 재시도하지 않으며, 일요일에는 그 주에 기록한 실패·중단 요청만 한 번 다시 요청합니다. 일요일에도 실패하면 다음 정기 갱신일까지 기존 정보를 유지합니다. 전국 병원 목록을 다시 저장하거나 계정·의료진·예약·리뷰를 변경하지 않습니다. [갱신 범위·일정·실패 처리](docs/hospital-catalog.md#등록-병원-기본정보-정기-갱신)

### 요청 처리 구조

화면은 React SPA가 구성하고 Spring Boot는 API 데이터를 JSON으로 반환합니다. `/hospitals/{병원 ID}`는 화면 주소이고 `/api/hospitals/{병원 ID}`는 병원 데이터를 읽는 API 주소입니다. 화면 주소를 직접 열거나 새로고침하면 Vercel이 `index.html`을 제공하고 React가 해당 경로를 표시합니다. API 요청은 내장 Tomcat과 서블릿 필터를 거쳐 `DispatcherServlet`이 매핑된 컨트롤러를 호출합니다.

```mermaid
flowchart LR
    Request["HTTP API 요청"] --> Tomcat["내장 Tomcat"]
    Tomcat --> Cors["CORS 필터"]
    Cors --> Filters["저장 구조 점검 · Spring Security · JWT 필터"]
    Filters --> Dispatcher["DispatcherServlet / HandlerAdapter"]
    Dispatcher --> Aspect["컨트롤러 AOP 프록시"]
    Aspect --> Controller["RestController → Service"]
    Controller --> Converter["반환값 → HttpMessageConverter"]
    Converter --> Response["JSON HTTP 응답"]
    Response --> View["React 화면 갱신"]
```

정상 API 요청의 흐름이며, 필터에서 거절된 요청이나 예외는 해당 단계에서 오류 응답으로 끝납니다. AOP는 컨트롤러 메서드를 감싸는 프록시로 실행되고, 컨트롤러가 반환한 뒤 JSON 변환이 진행됩니다. 서버에서 JSP·Thymeleaf 뷰를 선택하는 `ViewResolver` 단계는 이 API 응답 흐름에 사용하지 않습니다. [상세 구조와 코드 위치](docs/architecture.md#요청-처리-구조)

### CORS

CORS 필터를 가장 먼저 실행하여 허용한 화면 출처와 HTTP 메서드·헤더를 확인합니다. 허용 출처의 preflight `OPTIONS` 요청은 로그인 검사와 저장 구조 점검 전에 처리하며, 허용 출처에 반환하는 인증 오류 `401/403`과 점검 중 `503` 응답에도 필요한 CORS 헤더를 적용합니다. 로컬 개발 주소와 설정된 프론트엔드 주소만 허용하며 임의의 출처를 허용하지 않습니다. CORS는 출처 정책이고, 회원 인증과 역할 검사는 Spring Security·JWT 필터가 별도로 수행합니다. [SecurityConfig](backend/src/main/java/kr/dmu/hospital/config/SecurityConfig.java)

### AOP

공통 `@Around` 로직이 요청 매핑된 컨트롤러 메서드의 이름, 성공·오류 여부, 실행 시간을 기록합니다. 반환값은 그대로 전달하고 예외도 그대로 다시 던져 기존 API 응답과 트랜잭션 처리를 유지합니다. 요청 URL·본문·토큰·비밀번호·응답 데이터는 기록하지 않습니다. 이 시간은 컨트롤러 메서드의 실행 시간이며 JSON 변환과 브라우저 렌더링까지의 전체 응답 시간은 아닙니다. [ControllerLoggingAspect](backend/src/main/java/kr/dmu/hospital/common/ControllerLoggingAspect.java)

### 예외 처리

컨트롤러 처리 중 발생한 업무 오류는 `ApiException`의 상태와 안내 문구를 사용하고, JSON·파라미터 형식 오류는 `400`, 예상하지 못한 오류는 내부 정보를 제외한 공통 `500` 응답으로 변환합니다. 이 처리는 `@RestControllerAdvice`가 담당합니다. 컨트롤러에 도달하기 전의 인증·권한 오류와 저장 구조 점검 응답은 각 필터에서 처리합니다. 프론트엔드는 상태와 안내 문구를 받아 재로그인·재시도 등 필요한 동작을 표시합니다. [ApiErrorHandler](backend/src/main/java/kr/dmu/hospital/common/ApiErrorHandler.java)

### 화면별 요청 처리 예시

**화면 주소와 API 요청은 서로 다른 단계입니다.** `/search`를 직접 열면 Vercel이 정적 SPA를 제공하고 React가 병원 찾기 화면을 구성합니다. 그 화면에서 검색할 때 보내는 `/api/hospitals` 요청이 WAS인 내장 Tomcat으로 전달되어 필터와 `DispatcherServlet`을 거칩니다. `DispatcherServlet`은 URL·HTTP 메서드에 맞는 컨트롤러를 찾고 `HandlerAdapter`가 호출을 진행합니다. 다음 표는 실제 화면 동작과 구현 코드의 연결입니다.

#### 병원 검색

| 단계 (Process) | 연결 코드·역할 |
| --- | --- |
| 동작 | 병원 찾기에서 이름·지역·진료과 검색 |
| API | `GET /api/hospitals` |
| 검색조건 | 쿼리 파라미터 `query`, `region`, `department`, `sort`, `page`, `pageSize` 전달. 전체 검색 결과를 평점·리뷰 수 기준으로 정렬하고 전체 건수와 페이지별 목록 반환 |
| 컨트롤러 | [HospitalController](backend/src/main/java/kr/dmu/hospital/integration/HospitalController.java)<br>`search()` |
| 서비스 | [HospitalService](backend/src/main/java/kr/dmu/hospital/integration/HospitalService.java)<br>`search()` |
| 화면 | [App.tsx의 SearchPage](frontend/src/App.tsx)<br>병원 목록·평균 별점 표시 |
| CORS | [SecurityConfig](backend/src/main/java/kr/dmu/hospital/config/SecurityConfig.java)<br>`CorsFilter` 등록. 기본은 동일 출처이며, 타 출처의 검색 요청은 허용 정책 확인 |
| AOP | [ControllerLoggingAspect](backend/src/main/java/kr/dmu/hospital/common/ControllerLoggingAspect.java)<br>`search()` 실행 전후의 시간 측정·성공/오류 기록 |
| 예외처리 | [ApiErrorHandler](backend/src/main/java/kr/dmu/hospital/common/ApiErrorHandler.java)<br>지원하지 않는 진료과는 `400` · “지원하는 진료과를 선택해 주세요.” |

#### 개인 로그인

| 단계 (Process) | 연결 코드·역할 |
| --- | --- |
| 동작 | 개인 로그인에서 아이디·비밀번호 제출 |
| API | `POST /api/auth/login` |
| 컨트롤러 | [AuthController](backend/src/main/java/kr/dmu/hospital/auth/AuthController.java)<br>`login()` |
| 서비스 | [AuthService](backend/src/main/java/kr/dmu/hospital/auth/AuthService.java)<br>`login()` |
| 화면 | [App.tsx의 AuthDialog](frontend/src/App.tsx)<br>로그인 상태 반영 또는 오류 안내 |
| CORS | [SecurityConfig](backend/src/main/java/kr/dmu/hospital/config/SecurityConfig.java)<br>`CorsFilter` 등록. 기본은 동일 출처이며, 타 출처의 로그인 요청은 허용 정책 확인 |
| AOP | [ControllerLoggingAspect](backend/src/main/java/kr/dmu/hospital/common/ControllerLoggingAspect.java)<br>`login()` 실행 전후의 시간 측정·성공/오류 기록. 비밀번호는 기록하지 않음 |
| 예외처리 | [ApiErrorHandler](backend/src/main/java/kr/dmu/hospital/common/ApiErrorHandler.java)<br>아이디 또는 비밀번호 불일치는 `401` · “아이디 또는 비밀번호가 맞지 않습니다.” |

#### 병원 로그인

| 단계 (Process) | 연결 코드·역할 |
| --- | --- |
| 동작 | 사업자번호 조회 후 병원 선택·비밀번호 제출 |
| 조회 | `POST /api/auth/hospital/login/hospitals` |
| 로그인 | `POST /api/auth/hospital/login` |
| 컨트롤러 | [HospitalAccountController](backend/src/main/java/kr/dmu/hospital/auth/HospitalAccountController.java)<br>각 요청에 대응하는 `loginHospitals()`, `login()` |
| 서비스 | [HospitalAccountService](backend/src/main/java/kr/dmu/hospital/auth/HospitalAccountService.java)<br>각 요청에 대응하는 `loginHospitals()`, `login()` |
| 화면 | [HospitalAuthForm.tsx](frontend/src/HospitalAuthForm.tsx)<br>가입 병원 선택·로그인 결과 표시 |
| CORS | [SecurityConfig](backend/src/main/java/kr/dmu/hospital/config/SecurityConfig.java)<br>`CorsFilter` 등록. 기본은 동일 출처이며, 타 출처의 조회·로그인 요청은 허용 정책 확인 |
| AOP | [ControllerLoggingAspect](backend/src/main/java/kr/dmu/hospital/common/ControllerLoggingAspect.java)<br>`loginHospitals()`, `login()` 각각의 실행 시간·성공/오류 기록 |
| 예외처리 | [ApiErrorHandler](backend/src/main/java/kr/dmu/hospital/common/ApiErrorHandler.java)<br>유효한 병원 계정의 비밀번호만 틀리면 `401` · “비밀번호가 일치하지 않아요.” |

#### 예약 확정

| 단계 (Process) | 연결 코드·역할 |
| --- | --- |
| 동작 | 병원 상세에서 의료진·시간을 선택하고 예약 확정 |
| API | `POST /api/reservations` |
| 요청값 | 본문 `slotId`와 헤더 `Idempotency-Key` 전달 |
| 컨트롤러 | [BookingController](backend/src/main/java/kr/dmu/hospital/booking/BookingController.java)<br>`create()` |
| 서비스 | [BookingService](backend/src/main/java/kr/dmu/hospital/booking/BookingService.java)<br>`create()` |
| 화면 | [App.tsx의 BookingPage](frontend/src/App.tsx)와 [공용 BookingForm](frontend/src/BookingForm.tsx)<br>상세 예약 성공 후 내 예약으로 이동, AI 상담에서는 채팅에 완료 표시. 실패 시 시간 목록 갱신 |
| CORS | [SecurityConfig](backend/src/main/java/kr/dmu/hospital/config/SecurityConfig.java)<br>`CorsFilter` 등록. 타 출처 요청은 허용 정책을 확인하며, preflight에 `Idempotency-Key` 헤더 허용 여부도 적용 |
| AOP | [ControllerLoggingAspect](backend/src/main/java/kr/dmu/hospital/common/ControllerLoggingAspect.java)<br>`create()` 실행 전후의 시간 측정·성공/오류 기록 |
| 예외처리 | [ApiErrorHandler](backend/src/main/java/kr/dmu/hospital/common/ApiErrorHandler.java)<br>선택한 시간이 마감되면 `409` · “선택한 시간이 마감되었거나 예약할 수 없습니다. 다른 시간을 선택해 주세요.” |

#### 진료 완료

| 단계 (Process) | 연결 코드·역할 |
| --- | --- |
| 동작 | 우리 병원 관리에서 진료 완료 확인 |
| API | `POST /api/hospital/manage/reservations/{id}/complete` |
| 컨트롤러 | [HospitalManagementController](backend/src/main/java/kr/dmu/hospital/booking/HospitalManagementController.java)<br>`completeReservation()` |
| 서비스 | [BookingService](backend/src/main/java/kr/dmu/hospital/booking/BookingService.java)<br>`completeManagedReservation()` |
| 화면 | [HospitalManagement.tsx](frontend/src/HospitalManagement.tsx)<br>예약 상태·목록 갱신 및 완료 안내 |
| CORS | [SecurityConfig](backend/src/main/java/kr/dmu/hospital/config/SecurityConfig.java)<br>`CorsFilter` 등록. 기본은 동일 출처이며, 타 출처의 완료 요청은 허용 정책 확인 |
| AOP | [ControllerLoggingAspect](backend/src/main/java/kr/dmu/hospital/common/ControllerLoggingAspect.java)<br>`completeReservation()` 실행 전후의 시간 측정·성공/오류 기록 |
| 예외처리 | [ApiErrorHandler](backend/src/main/java/kr/dmu/hospital/common/ApiErrorHandler.java)<br>취소된 예약은 `409` · “취소된 예약은 진료 완료할 수 없습니다.” |

#### 리뷰 작성

| 단계 (Process) | 연결 코드·역할 |
| --- | --- |
| 동작 | 개인 완료 내역에서 병원·의료진 리뷰 저장 |
| API | `POST /api/reservations/{id}/review` |
| 요청값 | 본문 `target`, `rating`, `comment` 전달 |
| 컨트롤러 | [BookingController](backend/src/main/java/kr/dmu/hospital/booking/BookingController.java)<br>`submitReview()` |
| 서비스 | [BookingService](backend/src/main/java/kr/dmu/hospital/booking/BookingService.java)<br>`submitReview()` |
| 화면 | [HospitalReviews.tsx의 ReviewEditor](frontend/src/HospitalReviews.tsx)<br>작성 완료 상태 반영·리뷰 조회 캐시 갱신 |
| CORS | [SecurityConfig](backend/src/main/java/kr/dmu/hospital/config/SecurityConfig.java)<br>`CorsFilter` 등록. 기본은 동일 출처이며, 타 출처의 리뷰 저장 요청은 허용 정책 확인 |
| AOP | [ControllerLoggingAspect](backend/src/main/java/kr/dmu/hospital/common/ControllerLoggingAspect.java)<br>`submitReview()` 실행 전후의 시간 측정·성공/오류 기록. 리뷰 본문은 기록하지 않음 |
| 예외처리 | [ApiErrorHandler](backend/src/main/java/kr/dmu/hospital/common/ApiErrorHandler.java)<br>작성 기간이 지나면 `409` · “리뷰는 진료 완료 후 7일 동안 작성할 수 있어요.” |

표의 CORS·AOP·예외 처리 행은 각 화면이 함께 사용하는 **공통 코드와 적용 지점**입니다. Tomcat·`DispatcherServlet`·`HandlerAdapter`는 Spring Boot가 제공하고, 기능별 업무 규칙은 연결한 컨트롤러와 서비스에서 처리합니다. AOP는 컨트롤러 메서드 호출을 감싸며 화면이나 별도 URL을 만들지 않습니다.

운영 화면은 같은 도메인의 `/api`를 호출하고 로컬 개발도 Vite 프록시를 사용하므로 기본은 동일 출처입니다. 타 출처 요청에 브라우저가 사전 확인을 요구하면 `OPTIONS`를 먼저 보내며, CORS 필터가 로그인·DB 점검 전에 처리합니다. 모든 버튼 클릭마다 preflight가 발생하는 것은 아닙니다.

표에 든 업무 오류는 서비스가 `ApiException`으로 발생시키고 AOP가 그대로 전달하면 `ApiErrorHandler`가 안내 JSON으로 변환합니다. 반면 인증·권한 필터에서 거절한 `401/403`과 저장 구조 점검 필터의 `503`은 컨트롤러·AOP·Advice에 도달하기 전에 끝납니다.

각 API의 반환값은 `HttpMessageConverter`가 JSON HTTP 응답으로 변환하고, [공통 요청 함수 api.ts](frontend/src/api.ts)를 통해 React 상태와 위 화면 컴포넌트에 반영됩니다. 여기서 사용자가 보는 **View는 React 화면**이며 서버가 `ViewResolver`로 JSP를 골라 렌더링하는 단계는 없습니다.

## 4. 기술 스택과 구조

| 분야 | 현재 구현 |
| --- | --- |
| Frontend | React · TypeScript · Vite · TanStack Query |
| Backend | Java 21 · Spring Boot 3 · 내장 Tomcat · Spring Security · Spring AOP · Spring Data MongoDB · WebClient |
| Database | MongoDB Atlas의 `MediPick` 데이터베이스, 트랜잭션 가능한 replica set |
| AI / 외부 API | OpenAI · 심평원 병원정보/의료기관별상세정보 · 근로복지공단 고용/산재보험 현황정보 · 카카오 지도 Web SDK · Gmail SMTP · Google Identity Platform 문자 인증 |
| 배포 | Vercel Services: Vite FE + Java 21 Container BE, MongoDB Atlas |
| 협업 | GitHub PR · Notion, 기존 Issue는 협업 이력으로 보존 |

Gradle Wrapper·npm lockfile을 포함합니다. 기획서의 초기 PoC, 이번 코드의 자동 테스트, 실제 외부 API·배포 검증은 별도 증거로 관리합니다. 배포는 Vercel을 사용하며 API 키 등 운영 환경변수는 프로젝트 소유자가 관리합니다.

```mermaid
flowchart LR
    User[사용자] --> FE[React / TypeScript]
    FE --> BE[Spring Boot API]
    BE --> DB[(MongoDB)]
    BE --> Detail[심평원 상세 API / 필요 시]
    BE --> Business[근로복지공단 사업자정보 / 병원 가입 조회]
    BE --> Basic[심평원 병원 기본 API / 가입 후보 조회]
    BE --> AI[OpenAI]
```

상세 설계는 [아키텍처](docs/architecture.md), [API 계약](docs/api-contract.md), [DB 구조와 필드 설명](docs/database.md)를 함께 갱신합니다. 기존 병원 데이터 전환 절차는 [병원 정보 저장과 전환](docs/hospital-catalog.md)을 참고합니다.

## 5. 계획서와 발표자료

| 자료 | 위치 |
| --- | --- |
| 기준 기획서 | [노션 서비스 기획과 범위 및 첨부 PDF](https://app.notion.com/p/879b8822a70f82f789298129ce73194d) |
| 저장소 계획서 | [docs/project-plan.md](docs/project-plan.md) |
| 발표자료 | [docs/presentation/](docs/presentation/README.md), 작성 예정 |
| 제출 점검 | [docs/submission-checklist.md](docs/submission-checklist.md) |

2026년 **11/20~12/9의 4주 계획**으로 진행합니다. 1주차 준비 → 2주차 핵심 구현 → 3주차 통합·배포·검증 → 4주차 보고서·시연 준비 순서입니다. **12/2 기능 동결, 12/5 통합 검증, 12/8 준비 완료, 12/9 기말고사**를 기준으로 하며 과제 제출 시각은 별도 확인합니다. 주차별 산출물은 [프로젝트 계획서](docs/project-plan.md)에 정리합니다.

## 6. 시연 동영상

영상 URL은 미정입니다. [시연 시나리오](docs/demo-script.md)를 기준으로 구현 완료 후 촬영합니다.

## 7. 팀원 소개

| 이름 | GitHub | 담당 |
| --- | --- | --- |
| 박다윗 | [DavidPark04](https://github.com/DavidPark04) | 작업별 담당과 기여를 PR·프로젝트 기록에 정리 |
| 김도형 | [kdh0381](https://github.com/kdh0381) | React·Spring Boot 서비스 구현, 회원·병원·예약·리뷰·AI 기능 연동, MongoDB 데이터 관리, 화면 개선, 검증·배포·문서화 |

### 김도형 — 주요 구현 및 개선

- **서비스 구축**: React·Spring Boot·MongoDB 연동, CORS·JWT·AOP·공통 예외 처리.
- **회원·인증**: 개인·병원 가입, 일반·소셜 로그인, 문자·이메일 인증, 중복 가입 방지, 아이디·비밀번호 찾기, 정보 변경·탈퇴.
- **병원 가입·정보 관리**: 사업자번호·공공 API 대조와 자동 입력, 복수 병원 가입, 조회 속도 개선, 병원 저장 구조 통합·명칭 정리·지역별 자동 갱신.
- **병원 검색·지도**: 이름·지역·진료과 검색, 페이지 조회·평점·리뷰 정렬, 상세 화면·지도·길찾기, 주소 공유·검색 상태 복원.
- **의료진·예약**: 의료진·진료과·일정·정원·휴진 관리, 예약·변경·취소·진료 완료와 개인 진료 내역.
- **리뷰·좋아요**: 병원·의료진별 리뷰, 작성 기한·글자 수 제한, 평균 별점·이름 가림·좋아요·정렬·내 리뷰 목록.
- **AI 상담**: GPT와 DB 조회 연결, 진료 이력·초진·재진·지역·병원 규모에 따른 추천, 채팅 내 최종 확인 예약, 대화 흐름 개선.
- **관리자·데이터**: 회원 검색·관리, 시연 데이터 구성, 데이터 복구·용량 조절·연결 관계 검증.
- **화면·사용성**: 스크롤 애니메이션, 로고·파비콘, PC·모바일 반응형, 가입·예약 화면과 공통 너비·글씨·여백 개선.
- **검증·배포·문서**: 기능·통합·화면 테스트, Vercel·GitHub Actions 배포 관리, README·API·DB·운영 문서 정리.

세부 변경 내용과 검증·배포 결과는 작업별 PR과 Actions 기록에 정리합니다.

필요한 PR에 상대의 검토를 요청할 수 있습니다. FE/BE 주 담당이 정해져도 API 계약·DB 구조·배포 설정 변경은 문서와 PR에 공유합니다. 상대 승인은 병합 필수 조건이 아닙니다.

## 8. 배포 URL

작업 PR 한 개를 `main`에 병합하면 병합된 커밋을 검사합니다. `Repository checks`와 `Application checks`가 모두 성공하면 `Vercel production`이 `develop`을 같은 커밋으로 갱신하고 React 화면과 Spring API를 함께 배포합니다. [운영 사이트](https://medi-pick.vercel.app) · [배포 및 소셜 로그인 주소 설정](infra/README.md)

## 9. 폴더와 시작 방법

```text
hospital-reservation/
├── .github/                                    # PR 템플릿과 GitHub 자동화 설정
│   └── workflows/                              # 검사·배포 워크플로
│       ├── repository-checks.yml               # 문서·파일·저장소 규칙 검사
│       ├── application-checks.yml              # 프론트엔드·백엔드 빌드와 테스트
│       ├── vercel-production.yml               # 검사된 main을 develop에 반영하고 운영 배포
│       └── hospital-catalog-sync.yml           # 등록 병원 기본정보 지역별 갱신·일요일 재시도
├── backend/                                    # Java 21·Spring Boot JSON API
│   ├── src/main/java/kr/dmu/hospital/           # 백엔드 기능별 Java 패키지
│   │   ├── HospitalApplication.java            # Spring Boot 실행 진입점
│   │   ├── auth/                              # 개인·병원 로그인, OAuth, 연락처 인증
│   │   ├── member/                            # 회원정보 변경·탈퇴·관리자 회원 관리
│   │   ├── integration/                       # 병원 조회·외부 API·AI 추천·저장 구조 점검
│   │   ├── booking/                           # 의료진·진료 일정·예약·완료·리뷰·좋아요
│   │   ├── common/                            # 공통 API 오류, 컨트롤러 AOP 실행 기록
│   │   └── config/                            # CORS·Security·MongoDB·외부 연동 설정
│   ├── src/main/resources/                    # 실행 설정과 가입 조회용 지역 코드
│   │   ├── application.yml                    # 환경변수 기반 서버·DB·연동 설정
│   │   └── hira-signup-districts.tsv           # 심평원 가입 후보 조회에 사용하는 시·군·구 코드
│   ├── src/test/java/kr/dmu/hospital/          # 인증·예약·리뷰·연동·필터 통합 테스트
│   ├── build.gradle                           # 의존성·Java 버전·테스트·실행 파일 빌드
│   ├── gradlew / gradlew.bat                   # macOS·Linux / Windows Gradle Wrapper
│   └── Dockerfile                             # Vercel 백엔드 컨테이너 실행 환경
├── frontend/                                   # React·TypeScript·Vite SPA
│   ├── public/                                # 이미지·폰트 등 정적 리소스
│   ├── src/                                   # 화면·요청·상태·스타일과 단위 테스트
│   │   ├── main.tsx                           # React 실행과 탐색 이벤트 초기화
│   │   ├── App.tsx                            # 페이지 전환과 검색·예약·회원 화면
│   │   ├── navigation.ts                      # 일반 경로 탐색·이전 해시 주소 호환
│   │   ├── hospitalNavigation.ts              # 병원별 주소·검색 조건·스크롤 복원
│   │   ├── api.ts                             # API 요청·응답 타입과 공통 오류 처리
│   │   ├── HospitalManagement.tsx             # 병원 의료진·일정·예약·정보 관리
│   │   ├── HospitalDetailLayout.tsx           # 병원 상세 정보·탭 배치
│   │   ├── HospitalReviews.tsx                # 병원·의료진 리뷰와 좋아요
│   │   ├── MyReviewsPage.tsx                  # 내가 작성한 리뷰·좋아요한 리뷰
│   │   ├── HospitalAuthForm.tsx               # 사업자번호 조회·병원 가입·로그인
│   │   ├── PhoneVerification.tsx             # 문자 인증 입력·확인
│   │   ├── EmailVerification.tsx             # 이메일 인증 입력·확인
│   │   └── medipick/                          # 홈 스크롤 장면·대표 병원·상담 연결
│   ├── index.html                             # SPA HTML 진입 문서
│   ├── package.json                           # 화면 의존성·개발·테스트·빌드 명령
│   └── vite.config.ts                         # 개발 서버·API 프록시·번들 설정
├── docs/                                       # 기능·API·DB·검증·프로젝트 문서
│   ├── architecture.md                        # 요청 처리·화면·데이터 구조
│   ├── api-contract.md                        # API 경로와 요청·응답 계약
│   ├── database.md                            # MongoDB 컬렉션·관계·인덱스
│   ├── hospital-catalog.md                    # 가입 병원 저장 구조와 기존 데이터 전환
│   ├── progress-and-next.md                   # 현재 구현·검증과 남은 작업
│   └── presentation/                          # 발표자료 안내
├── infra/                                      # 배포·환경변수·OAuth·지도 설정 안내
├── scripts/                                    # 로컬 실행·검증·운영 데이터 관리 도구
│   ├── start.mjs                              # 로컬 MongoDB·백엔드·프론트엔드 실행
│   ├── mongo.mjs                              # 로컬 MongoDB replica set 준비
│   ├── check_repository.py                    # 저장소 파일·문서 규칙 검사
│   ├── smoke-http.mjs                         # HTTP 기능 확인
│   ├── migrate-registered-hospitals.mjs        # 기존 가입 병원 데이터 전환
│   ├── hospital-name.mjs                     # 공식 명칭에서 병원 시설명 분리
│   ├── normalize-registered-hospital-names.mjs # 기존 병원·소유 계정 이름 정리 모듈
│   ├── registered-hospital-schedule.mjs        # 한국시간 갱신 요일·주차와 지역 결정
│   ├── refresh-registered-hospitals.mjs        # 가입 병원 기본정보 갱신·실패 요청 관리
│   ├── fetch-registered-hospital-basics.py     # 심평원 기본정보 한 페이지 조회·기관 ID 대조
│   └── tests/                                 # 실행·동기화·데이터 도구 테스트
├── .env.example                                # 로컬 환경변수 항목과 예시
├── package.json                                # 통합 실행·운영 도구 의존성과 명령
├── start.cmd                                   # Windows 로컬 통합 실행
├── vercel.json                                 # FE·BE 서비스와 API·SPA 경로 연결
├── CONTRIBUTING.md                             # 브랜치·PR·검증·협업 규칙
└── README.md                                   # 서비스 기능과 실행 안내
```

주요 폴더와 파일을 표시했습니다. `node_modules`, `build`, `dist`, `.runtime` 같은 설치·빌드·로컬 작업 산출물은 구조 설명에서 제외했습니다.

```bash
git clone https://github.com/medipick-dev/hospital-reservation.git
cd hospital-reservation
git switch main
git pull --ff-only origin main
python3 scripts/check_repository.py
```

Java 21과 Node.js 22를 준비한 뒤 루트와 `frontend`에서 각각 `npm ci`를 실행합니다. 루트 `.env.example`을 참고해 로컬 환경변수를 설정하고 백엔드를 빌드합니다. Windows 통합 실행은 `start.cmd`, 개별 실행·검증은 [Backend](backend/README.md)와 [Frontend](frontend/README.md)를 따릅니다. 기본 화면은 `http://127.0.0.1:5174`, API는 `http://127.0.0.1:18081`입니다.

검색·AI 추천·신규 예약은 MongoDB의 활성 가입 병원에서 처리합니다. 빈 DB에서 시작하면 첫 병원이 가입할 때까지 공개 목록이 비어 있습니다. 진료과·특수진료·전문병원 지정 상세 3종은 병원을 선택할 때 조회하여 완전한 결과를 1시간 캐시합니다. 예약 가능한 진료과·의료진·일정은 각 병원이 직접 관리합니다.

병원 가입에는 서버 환경변수 `COMWEL_API_KEY`와 `HIRA_HOSPITAL_KEY`가 필요합니다. 사업자번호로 확인한 공단 사업장의 이름·주소와 심평원 기본 API 후보를 대조한 뒤 병원명·주소·우편번호·전화번호를 자동 입력하고 수정을 막습니다. 전화번호가 없으면 빈칸으로 등록합니다. 병원은 이메일과 소셜 가입을 사용하지 않습니다. 이 대조는 공개 병원 정보의 일치 확인이며 신청자의 실제 병원 운영 권한 인증을 의미하지 않습니다.

같은 사업자번호의 병원별 가입은 조회에서 서로 다른 병원이 두 곳 이상 검증된 경우에만 허용하며, 같은 병원은 계정을 하나만 만들 수 있습니다. 가입 가능한 병원이 한 곳이면 바로 기본정보를 표시하고, 두 곳 이상이면 가입할 병원을 선택합니다. 로그인은 사업자번호로 가입 병원을 조회한 뒤 병원을 선택하고 해당 병원의 비밀번호를 입력합니다. 가입 병원이 한 곳이면 자동으로 선택합니다.

선택한 병원의 계정과 활성 등록이 유효하고 비밀번호만 틀린 경우에는 **비밀번호가 일치하지 않아요.**로 안내합니다. 계정·등록 연결을 확인할 수 없는 경우에는 일반 로그인 오류로 처리합니다.

AI 상담은 가입 완료 개인 계정(`USER`, `ADMIN`)의 로그인을 요구합니다. GPT가 대화와 최신 발화에 따라 필요한 질문·조회를 결정하며 초진·재진·규모·지역의 고정 질문 순서를 강제하지 않습니다. 서버가 허용한 6개 읽기 전용 도구로 본인 방문, 이전 병원, 병원 검색, 병원 정보, 의료진, 잔여 시간을 조회합니다. 본인 이력은 최근 6개월의 `COMPLETED` 예약 최대 20건이며 병원·진료과·시각만 있습니다. 당시 증상·진단·처방·진료 내용은 저장되어 있지 않아 같은 진료과 이력만으로 같은 질병이라고 단정하지 않습니다.

추천은 활성 등록 병원과 운영 진료과·지역 또는 직선거리 30km·병원 규모 조건을 적용한 전체 후보에서 병원 평균 별점과 리뷰 수를 보정해 상위 3곳을 고릅니다. 화면 별점은 실제 리뷰 평균으로 유지하며 정렬은 진료의 질을 보장하지 않습니다. 종합·상급종합병원을 대학병원으로 단정하지 않습니다. 새 상담은 기존 웹 검색 경로를 자동 호출하지 않습니다.

추천 3곳은 한 줄의 카드로 비교하고 좁은 화면에서는 가로로 넘깁니다. 병원을 고르면 채팅 안에서 실제 의료진·시간을 선택하고 최종 요약과 확인 체크 후 사용자가 확정 버튼을 눌러 예약합니다. GPT의 예약 제안은 카드 클릭 뒤 실제 API로 다시 검증해 초안에만 반영하며, 조회 도구에는 생성·변경·취소 권한이 없습니다. 예약 날짜 범위는 오늘부터 365일입니다. 저장·정원·소유권 검사는 기존 예약 API가 담당합니다.

한 상담 요청은 최대 6번의 모델 왕복·8번의 도구 호출·90초 처리 예산을 사용하고 OpenAI 요청은 `store:false`입니다. 이전에 실제 조회한 근거는 회원에 묶인 AES-GCM 암호화 `contextToken`으로 이어갑니다. 토큰은 발급 후 60분 동안 유효하며 최근 도구 결과 최대 6개·32,000바이트만 담습니다. 화면은 React 메모리에만 보관해 다음 요청에 그대로 보내고 새 상담·계정 변경 시 비웁니다. 대화 원문·GPS는 토큰에 넣지 않고 DB에도 새로 영구 저장하지 않습니다. 현재 카드·의료진·예약 시간은 토큰만으로 확정하지 않고 다시 조회합니다.

과거 210개 단계 기반 시나리오와 `contextToken` 수정 전 200개 도구 시나리오 보고서는 각 실행 빌드의 기록이며 최신 변경 전체가 통과했다는 근거가 아닙니다. 새 검증은 별도 기록하며 **로컬 검증 범위와 실제 운영 반영 여부는 해당 PR·Vercel production 기록으로 확인합니다.** [추천 흐름과 한계](docs/recommendations.md), [변경 API 계약](docs/api-contract.md#ai-상담)을 참고하세요.

병원 상세 지도는 `VITE_KAKAO_MAP_JS_KEY`에 카카오의 **JavaScript 키**를 설정하고 카카오맵 사용 설정·SDK 도메인을 등록해야 표시됩니다. HIRA 좌표를 우선 사용하고, 좌표가 없으면 병원 주소로 위치를 확인합니다. 위치를 확정할 수 없으면 임의의 지점을 표시하지 않고 카카오맵 검색 링크를 제공합니다. 가상 샘플 병원은 지도·길찾기에서 제외하며 현재 위치를 수집하지 않습니다. 길찾기는 카카오맵 화면으로 연결합니다. 설정 방법은 [지도 배포 설정](infra/README.md#카카오-지도-설정)을 참고합니다.

구글·카카오에서는 계정 식별번호만 사용합니다. 개인의 일반·소셜 신규 가입 모두 이름·이메일·전화번호를 직접 입력하며 이메일 코드와 문자 코드 인증을 완료해야 합니다. 이메일은 Gmail SMTP, 문자는 Google Identity Platform과 Firebase 웹 SDK를 사용합니다. 인증된 연락처는 같은 잠금 색상으로 표시하고 수정을 막습니다. 가입 방식과 이름에 관계없이 전화번호 또는 이메일 중 하나라도 기존 회원과 같으면 가입을 막습니다. 서버가 가입용 문자 인증을 검증한 뒤 같은 번호의 가입 완료 개인 회원이 있으면 이름과 무관하게 일반·구글·카카오 가입 방식과 로그인 버튼을 즉시 안내합니다. 이메일·이름만으로 가입 방식을 공개하거나 계정을 자동 통합하지 않습니다. 최종 가입 중복 오류에는 공통 안내만 표시합니다. 가입 완료 전에는 정식 회원 목록에 등록하지 않으며 기존 회원의 누락된 이메일을 임의로 채우지 않습니다. [개인 인증 환경 설정](backend/README.md#개인-이메일문자-인증-설정)

일반·소셜 가입의 전화번호 입력에는 하이픈을 자동 표시합니다. 휴대전화는 `010-1234-5678`처럼 보이며, 전송·저장·중복 비교에는 기존의 숫자 형식을 사용합니다. 지역번호가 있는 국내 전화번호도 입력할 수 있습니다.

개인 로그인 버튼 아래에 `아이디 찾기 · 비밀번호 찾기`를 배치합니다. 아이디 찾기는 가입한 이름과 휴대전화의 문자 인증을 확인한 뒤 일반 가입 회원에게 아이디를 보여주고, 카카오·구글 가입 회원에게 해당 소셜 로그인 버튼을 표시합니다. 일반 가입 회원만 찾은 아이디가 입력된 메디픽 로그인 화면으로 이동하며, 소셜 회원은 해당 버튼에서 카카오·구글 로그인으로 바로 연결됩니다.

가입 중 문자 인증으로 기존 소셜 계정을 확인한 경우에도 같은 브랜드 버튼으로 해당 소셜 로그인을 바로 시작합니다. 이때 가입 화면 하단의 다른 소셜 로그인 버튼은 숨깁니다. 로그인 주소는 서버의 제공자 설정을 확인해 사용하며, 일시적인 조회 오류에는 화면을 유지하고 재시도 안내를 표시합니다.

개인 일반 로그인 회원은 마이페이지에서 현재 비밀번호와 등록 휴대전화의 문자 인증을 확인한 뒤 비밀번호를 변경합니다. 관리자·병원 계정은 기존 비밀번호 확인 흐름을 유지합니다. 변경 후 현재 화면의 로그인은 새 토큰으로 유지되고 이전 로그인 토큰은 무효화됩니다. 로그인 화면의 비밀번호 찾기는 일반 개인 회원의 아이디와 등록 휴대전화 문자 인증으로 재설정한 뒤 다시 로그인합니다. 구글·카카오 회원의 비밀번호는 해당 제공자에서 관리하며 이 서비스에서 별도 비밀번호를 만들지 않습니다. 이메일 변경은 새 이메일의 코드 인증을 요구합니다.

개인 회원 탈퇴는 등록 휴대전화의 문자 인증을 요구하며 일반 회원은 현재 비밀번호도 확인합니다. 회원정보 삭제·활성 예약 취소·예약 정원 반환은 한 트랜잭션으로 처리하며, 탈퇴 후 기존 로그인 토큰은 사용할 수 없습니다. 예약·이벤트의 UUID 기반 이력은 보존하고 관리자 계정은 탈퇴 대상에서 제외합니다.

관리자 회원 목록은 개인 회원과 병원 회원 탭으로 구분합니다. 관리자는 병원 회원도 확인 후 삭제할 수 있습니다. 병원 삭제 시 계정과 등록 연결을 제거하고 해당 병원의 활성 예약 취소·정원 반환·의료진 비활성화·일정 폐쇄를 한 트랜잭션으로 처리합니다. 기본 병원 정보와 예약 이력은 보존하며 같은 병원이 재가입해도 이전 의료진·일정은 자동으로 활성화되지 않습니다. 관리자 계정은 삭제할 수 없습니다.

병원 회원은 의료진 수정 창 왼쪽 아래의 **삭제하기**에서 확인 후 의료진을 삭제할 수 있습니다. 예정된 예약이 있으면 먼저 예약을 변경하거나 취소해야 합니다. 삭제된 의료진은 목록에서 제외하고 신규 예약·수정을 막으며 과거 예약 내역은 보존합니다. 병원 정보의 비밀번호 변경 아래에는 **탈퇴하기**가 있습니다. 병원은 가입 시 인증한 개인 휴대전화가 없으므로 현재 비밀번호로 확인하며, 탈퇴하면 계정·병원 등록을 제거하고 남은 예약 취소·정원 반환·의료진 비활성화·일정 폐쇄를 함께 처리합니다. 개인 이용자의 예약은 취소 내역으로 남고, 탈퇴한 병원의 로그인은 종료됩니다.

## 10. 협업 규칙

- 새 기능과 긴급 수정은 모두 최신 `main`에서 작업 브랜치를 만들고 `main`으로 PR 한 개를 엽니다.
- 변경 이유·검증·배포 결과는 PR에 기록합니다. 별도 Issue는 명시적으로 요청한 경우에만 생성합니다.
- PR 검사와 리뷰 대화를 확인한 뒤 작성자가 **Squash and merge**합니다. 팀원 리뷰는 선택 사항입니다.
- 제목은 `종류: 한국어 설명` 형식으로 작성합니다. PR 제목과 최종 squash 커밋에 GitHub가 발급한 실제 PR 번호를 붙입니다.
- `develop`은 검사된 `main`의 사본이며 배포 워크플로가 fast-forward 방식으로 갱신합니다. 파일 변경은 작업 브랜치에서 진행합니다.
- 비밀 키·DB URI·실제 사용자 데이터는 커밋하지 않습니다.

자세한 예시와 긴급 수정 절차는 [CONTRIBUTING.md](CONTRIBUTING.md), 실제 GitHub 적용 상태는 [저장소 설정 현황](docs/repository-settings.md)을 확인합니다.

구성 참고: [BOKJI-MUNTEOK/bokji-munteok](https://github.com/BOKJI-MUNTEOK/bokji-munteok). 문서 구성과 협업 흐름을 참고했으며, 서비스 코드는 가져오지 않았습니다.
