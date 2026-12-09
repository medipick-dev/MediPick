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

개인 회원은 AI 상담 또는 직접 검색으로 병원을 찾고, 의료진·날짜·시간을 선택해 최종 확인 후 예약합니다. 내 예약에서는 변경·취소·완료 내역을 확인하고, 마이페이지에서는 회원정보와 작성·좋아요한 리뷰를 관리합니다.

병원 회원은 사업자번호와 공공 API로 기본정보를 조회해 가입한 뒤 의료진·진료 일정·정원·예약을 관리합니다. 가입을 완료한 활성 병원만 검색·추천·신규 예약 대상으로 사용합니다. 수업용 서비스로, 앱 내부 예약은 실제 병원 접수 시스템(HIS)과 연동되지 않습니다.

## 2. 주제 선택 이유

병원명이나 진료과를 먼저 알아야 하는 검색 방식은 디지털 예약이 익숙하지 않은 사용자에게 어렵습니다. 평소 말하듯 조건을 입력하고 한 번에 하나씩 선택하는 흐름으로 검색부터 예약 확인까지 연결하려 합니다.

## 3. 주요 기능

| 기능 | 핵심 내용 |
| --- | --- |
| 화면·탐색 | 3D 진료 핀·스크롤 연동 인터랙션(Scrollytelling), 상담·리뷰 자동 시연, PC·모바일 반응형, 병원별 공유 주소, 검색 조건·페이지·스크롤 복원 |
| 회원·인증 | 일반·카카오·구글 로그인, 이메일·문자 인증, 중복 가입 방지, 아이디·비밀번호 찾기, 정보 변경·탈퇴 |
| 병원 가입 | 사업자번호로 공단·심평원 정보를 대조해 기본정보 자동 입력, 법인명을 제외한 병원 시설명 표시, 검증된 복수 병원 선택 가입 |
| 병원 찾기 | 기본 지역 서울, 이름·지역·진료과 검색, **평점 높은순(기본) / 리뷰 많은순**, 전체 결과를 15곳씩 조회(PC 3열·5행), 상세·지도·길찾기 |
| AI 상담 | 개인 로그인 후 진료 이력·희망 지역·진료과·규모를 반영한 대화형 추천, DB 조회 도구로 최대 3곳 제시, 채팅 내 예약 연결 |
| 의료진·예약 | 의료진 등록·수정·삭제와 진료과·이름 필터, 일정·정원 설정, 예약·일정 변경·취소·진료 완료, 내 예약 상태별 조회 |
| 리뷰·좋아요 | 병원·의료진별 리뷰와 평균 별점, 좋아요·최신순 정렬, 작성자 이름 마스킹, 내가 작성한 리뷰·좋아요한 리뷰 |
| 관리자 | 개인·병원 회원 목록 분리, 이름·연락처·사업자번호 검색, 페이지 조회·회원 삭제 |
| 정보 동기화 | GitHub Actions에서 한국시간 **매일 00시 실행 예약**. 지역별 활성 가입 병원을 API 요청 최대 50회씩 나눠 갱신하고 저장한 진행 위치부터 재개. 그 주 실패 요청은 일요일 한 번 재시도. 관리자는 최근 7일 갱신 현황·완료 기록 조회 |

예약은 동시 요청의 정원·중복·소유권을 검사합니다. **진료 완료는 병원이 직접 처리**하며, 완료 후 7일 동안 예약당 병원·의료진 리뷰를 각각 한 건씩 작성할 수 있습니다. 별점은 1~5점, 글은 선택 사항으로 **최대 50자**입니다. 병원 상세와 좋아요한 리뷰는 **좋아요순이 기본**이며 최신순으로 바꿀 수 있습니다. 내가 작성한 리뷰는 **최근 작성일 순으로 날짜·병원별로 묶어**, 병원 리뷰 아래에 의료진 리뷰를 표시합니다.

AI는 허용된 읽기 전용 도구로 본인의 완료 예약·병원·의료진·잔여 시간을 조회합니다. 진료 이력에는 병원·진료과·시각만 있으며 진단·처방 내용은 없습니다. **사용자의 최종 확인 클릭에서만 예약을 저장**하고, 상담 원문·GPS는 DB에 영구 저장하지 않습니다.

공공 병원평가·예약 이메일 알림·관리자 전체 예약 조회는 미구현입니다. 진단·처방, 결제, 실시간 대기열, 앱 내부 내비게이션은 범위에 포함하지 않습니다. 상세 동작은 [화면 안내](frontend/README.md), [AI 추천 구조](docs/recommendations.md), [병원 정보·갱신 정책](docs/hospital-catalog.md), [진행 현황](docs/progress-and-next.md)을 참고합니다.

### 요청 처리 구조

React SPA가 화면을 구성하고 Spring Boot는 JSON API를 제공합니다. 화면 주소를 직접 열거나 새로고침하면 Vercel이 `index.html`을 제공하며, 데이터 요청은 내장 Tomcat을 거쳐 아래 순서로 처리됩니다.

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

`DispatcherServlet`이 요청에 맞는 컨트롤러를 찾고 `HandlerAdapter`가 호출합니다. 반환값은 JSON으로 변환되고 React가 View를 렌더링합니다. 서버에서 JSP·Thymeleaf를 선택하는 `ViewResolver`는 사용하지 않습니다.

### CORS

[SecurityConfig](backend/src/main/java/kr/dmu/hospital/config/SecurityConfig.java)의 **CORS 필터**가 허용 출처·메서드·헤더를 확인하고, 허용된 사전 요청(`OPTIONS`)을 인증·DB 점검 전에 처리합니다. 회원 인증과 역할 검사는 Spring Security·JWT가 별도로 수행합니다. 운영 화면과 로컬 프록시는 기본적으로 동일 출처를 사용하므로 모든 요청에 사전 요청이 발생하지는 않습니다.

### AOP

[ControllerLoggingAspect](backend/src/main/java/kr/dmu/hospital/common/ControllerLoggingAspect.java)의 `@Around`가 **컨트롤러 메서드 실행 전후**에 이름·성공/오류·실행 시간을 기록합니다. 비밀번호·토큰·요청 본문은 기록하지 않으며, 반환값과 예외는 그대로 전달합니다. 이는 메서드를 감싸는 프록시 방식으로, MVC `HandlerInterceptor`와는 적용 지점이 다릅니다.

### 예외 처리

[ApiErrorHandler](backend/src/main/java/kr/dmu/hospital/common/ApiErrorHandler.java)의 `@RestControllerAdvice`가 업무 오류(`ApiException`)·입력 오류(`400`)·예상하지 못한 오류(`500`)를 상태 코드와 안내 JSON으로 변환합니다. 인증·권한 오류(`401/403`)와 저장 구조 점검(`503`)은 컨트롤러에 도달하기 전 **각 필터에서 처리**합니다. React는 [공통 요청 함수](frontend/src/api.ts)에서 오류를 받아 재로그인·입력 확인·재시도를 안내합니다.

### 화면별 요청 처리 예시

아래 API는 위의 공통 처리 구조를 사용합니다. `/search` 같은 화면 주소와 `/api/hospitals` 같은 데이터 요청 주소는 구분합니다.

| 화&#8288;면&nbsp;동&#8288;작 | API와 구현 코드 |
| --- | --- |
| 병&#8288;원&nbsp;검&#8288;색 | `GET /api/hospitals`<br>[HospitalController.search](backend/src/main/java/kr/dmu/hospital/integration/HospitalController.java) → [HospitalService.search](backend/src/main/java/kr/dmu/hospital/integration/HospitalService.java) |
| 개&#8288;인&nbsp;로&#8288;그&#8288;인 | `POST /api/auth/login`<br>[AuthController.login](backend/src/main/java/kr/dmu/hospital/auth/AuthController.java) → [AuthService.login](backend/src/main/java/kr/dmu/hospital/auth/AuthService.java) |
| 병&#8288;원&nbsp;로&#8288;그&#8288;인 | `POST /api/auth/hospital/login/hospitals` → `POST /api/auth/hospital/login`<br>[HospitalAccountController](backend/src/main/java/kr/dmu/hospital/auth/HospitalAccountController.java) → [HospitalAccountService](backend/src/main/java/kr/dmu/hospital/auth/HospitalAccountService.java) |
| 예&#8288;약&nbsp;확&#8288;정 | `POST /api/reservations`<br>[BookingController.create](backend/src/main/java/kr/dmu/hospital/booking/BookingController.java) → [BookingService.create](backend/src/main/java/kr/dmu/hospital/booking/BookingService.java) |
| 진&#8288;료&nbsp;완&#8288;료 | `POST /api/hospital/manage/reservations/{id}/complete`<br>[HospitalManagementController.completeReservation](backend/src/main/java/kr/dmu/hospital/booking/HospitalManagementController.java) → [BookingService.completeManagedReservation](backend/src/main/java/kr/dmu/hospital/booking/BookingService.java) |
| 리&#8288;뷰&nbsp;작&#8288;성 | `POST /api/reservations/{id}/review`<br>[BookingController.submitReview](backend/src/main/java/kr/dmu/hospital/booking/BookingController.java) → [BookingService.submitReview](backend/src/main/java/kr/dmu/hospital/booking/BookingService.java) |

예를 들어 비밀번호 불일치는 `401`, 마감된 시간의 예약이나 리뷰 작성 기한 초과는 `409`와 안내 문구를 반환합니다. 자세한 처리 지점은 [아키텍처](docs/architecture.md#요청-처리-구조), 요청·응답 필드는 [API 계약](docs/api-contract.md)에 정리했습니다.

## 4. 기술 스택과 구조

| 분야 | 현재 구현 |
| --- | --- |
| Frontend | React · TypeScript · Vite · TanStack Query |
| Backend | Java 21 · Spring Boot 3 · 내장 Tomcat · Spring Security · Spring AOP · Spring Data MongoDB · WebClient |
| Database | MongoDB Atlas의 `MediPick` 데이터베이스, 트랜잭션 가능한 replica set |
| AI / 외부 API | OpenAI · 심평원 병원정보/의료기관별상세정보 · 근로복지공단 고용/산재보험 현황정보 · 카카오 지도 Web SDK · Gmail SMTP · Google Identity Platform 문자 인증 |
| 배포 | Vercel Services: Vite FE + Java 21 Container BE, MongoDB Atlas |
| 협업 | GitHub PR · Notion, 기존 Issue는 협업 이력으로 보존 |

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

데이터 관계와 인덱스는 [DB 구조](docs/database.md), 시연 데이터 관리는 [임시 회원](docs/temporary-members.md)·[시연 병원](docs/temporary-hospitals.md) 문서를 참고합니다.

## 5. 계획서와 발표자료

| 자료 | 위치 |
| --- | --- |
| 기획서·차수별 보고서 원본 | [기획서](docs/reports/기획서.pdf) · [1차](docs/reports/1차%20보고서.pdf) · [2차](docs/reports/2차%20보고서.pdf) · [3차](docs/reports/3차%20보고서.pdf), [자료 안내](docs/reports/README.md). 1~3차 보고서 작성: 박다윗 |
| 결과보고서 | [결과보고서.pdf](docs/reports/결과보고서.pdf) (2026-12-09 개정, 20쪽), 작성: 박다윗·김도형 |
| 기준 기획서 | [노션 서비스 기획과 범위 및 첨부 PDF](https://app.notion.com/p/879b8822a70f82f789298129ce73194d), 팀 접근 권한 필요 |
| 저장소 계획서 | [docs/project-plan.md](docs/project-plan.md) |
| 발표자료 | [메디픽 발표.html](docs/presentation/메디픽%20발표.html) · [자료 안내](docs/presentation/README.md), 작성: 박다윗 |
| 제출 점검 | [docs/submission-checklist.md](docs/submission-checklist.md) |

첨부 PDF는 작성 당시의 원본이며, 현재 구현은 이 README와 연결된 기술 문서를 기준으로 확인합니다. 발표자료는 브라우저에서 열어 클릭·방향키로 넘깁니다. 준비 일정은 [프로젝트 계획서](docs/project-plan.md)에서 관리합니다.

## 6. 시연 동영상

[메디픽 시연 영상 (YouTube, 2분 29초)](https://youtu.be/WwhnUVWAc9I)

병원 찾기 → 로그인·접근 권한 → 회원가입 → 로그인 실패(401)·성공 → 내 예약 → 예약 → 같은 시각 중복 예약 차단(409) → 로그아웃 순서로, 발표자료의 흐름을 운영 사이트에서 보여 줍니다. 시연 계정의 이메일·전화번호는 가려서 촬영했고, 촬영 중 만든 예약은 촬영 후 취소했습니다.

## 7. 팀원 소개

| 이름 | 맡은 일 | GitHub |
| --- | --- | --- |
| 박&#8288;다&#8288;윗 | **서비스 기획·범위 설정** — 사용자 흐름·필수/확장 기능 범위 정의, 노션 서비스 기획·주차별 일정·팀 규칙 구성<br><br>**DB 설계·요청 처리 구조 문서화** — MongoDB ERD와 핵심 컬렉션 정의, 무결성 제약·인덱스, 예약 트랜잭션 처리 설계 정리. 필터·CORS·Spring Security/JWT·AOP·전역 예외 처리로 이어지는 요청 처리 구조와 시스템 아키텍처·데이터 흐름 도식화<br><br>**기획서·보고서 작성** — 1차(11/20)·2차(11/23)·3차(11/30) 기획서와 결과보고서(12/3) 작성, 화면 설계·기능 구조도·메뉴별 권한·REST API 정리, 구현 변경에 맞춘 개정<br><br>**저장소·협업 체계 설계** — 초기 폴더 구조, 브랜치 전략, 협업 규칙(CONTRIBUTING), Issue·PR 템플릿, 커밋 규칙<br><br>**초기 CI·배포 구성** — 저장소 검사 워크플로·문서 링크 검사 스크립트, Vercel 사전 안내 화면과 첫 운영 배포<br><br>**발표·시연 자료** — 최종 발표자료, 교수님 미팅용 코드 흐름 설명 자료, 시연 영상 제작<br><br>**운영 점검·개선** — 운영 사이트 점검(HTTPS·새로고침·CORS·오류 응답)과 제출 점검 기록, 서버 시작 지연으로 인한 `/api/health` 503 개선(#120), 링크 공유 미리보기 추가(#121) | [DavidPark04](https://github.com/DavidPark04) |
| 김&#8288;도&#8288;형 | **화면 설계·구현** — React UI·Three.js 실시간 3D 홈, 스크롤 연동 인터랙션(Scrollytelling), PC·모바일 반응형 레이아웃, 기기별 동작 줄이기 감지·안내 및 WebGL 대체 화면<br><br>**백엔드·데이터 모델링** — Spring Boot REST API·MongoDB 연동, 데이터 모델 설계, CORS·JWT·Spring AOP·전역 예외 처리<br><br>**회원 인증·계정 관리** — 일반·카카오·구글 인증, SMS·이메일 인증, 중복 가입 방지, 로그인 시도 제한·일시적 통신 오류 시 세션 복구, 계정 복구·정보 변경·탈퇴<br><br>**병원 정보 연동·검색** — 사업자번호·공공 API 대조·정규화·자동 입력, 조건별 검색·정렬·페이지네이션, 상세·지도·길찾기<br><br>**의료진·예약 관리** — 의료진·진료 스케줄·정원 관리, 예약 생성·일정 변경·취소·진료 완료 처리, 상태·기간별 예약 조회·페이지네이션<br><br>**리뷰·평점 시스템** — 병원·의료진 리뷰, 평균 평점 집계, 좋아요·정렬, 사용자별 리뷰 이력 관리<br><br>**LLM 기반 상담·예약 연계** — 도구 호출 기반 DB 조회, 진료 이력·진료과·지역·병원 규모에 따른 대화형 추천, 채팅 내 예약 흐름<br><br>**운영 자동화·데이터 관리** — 관리자 회원·최근 7일 병원 갱신 이력 관리, 지역별 분할 동기화·진행 상태 저장·중단 복구·실패 재시도, 버전별 초기 데이터 보정·동시 실행 보호, 시연 데이터 구성, DB 용량·정합성 관리<br><br>**테스트·CI/CD·기술 문서화** — 단위·통합·회귀 테스트, GitHub Actions·Vercel 배포, README·API 명세·DB 스키마·아키텍처 문서<br><br>**발표자료 수정** — 코드·설명 검토, 줄번호·소스 링크 갱신, 적용 기술·아이콘 최신화 | [do-hyng](https://github.com/do-hyng) |

## 8. 배포 URL

작업 PR 한 개를 `main`에 병합하면 병합된 커밋을 검사합니다. `Repository checks`와 `Application checks`가 모두 성공하면 `Vercel production`이 `develop`을 같은 커밋으로 갱신하고 React 화면과 Spring API를 함께 배포합니다. [운영 사이트](https://medi-pick.vercel.app) · [배포 및 소셜 로그인 주소 설정](infra/README.md)

## 9. 폴더와 시작 방법

```text
MediPick/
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
│   ├── reports/                              # 기획서·1·2·3차 보고서 PDF 원본
│   └── presentation/                          # 발표자료와 안내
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

### 로컬 실행

Java 21·Node.js 22를 준비하고 의존성을 설치합니다.

```bash
git clone https://github.com/medipick-dev/MediPick.git
cd MediPick
npm ci
npm --prefix frontend ci
```

루트 `.env.example`을 참고해 `.env`를 설정하고 [백엔드 빌드 안내](backend/README.md#실행)를 따릅니다. Windows에서는 `start.cmd`로 로컬 MongoDB replica set·백엔드·프론트엔드를 함께 실행합니다. 기본 화면은 `http://127.0.0.1:5174`, API는 `http://127.0.0.1:18081`입니다. 빈 DB에서는 병원이 가입하기 전까지 공개 병원 목록이 비어 있습니다.

외부 기능에는 각 API 설정이 필요합니다. [서버 실행·인증 설정](backend/README.md), [프론트엔드 실행](frontend/README.md), [지도·OAuth·배포 환경변수](infra/README.md)를 확인하세요. 비밀 키·DB URI·실제 사용자 데이터는 커밋하지 않습니다.

### 검증

저장소 검사는 `python scripts/check_repository.py`로 실행합니다(macOS·Linux는 `python3`). 프론트엔드·백엔드 테스트와 빌드 명령은 각 실행 안내에 있으며, 실행 범위와 결과는 작업 PR에 기록합니다.

## 10. 협업 규칙

- 최신 `main`에서 작업 브랜치를 만들고 `main`으로 PR 한 개를 엽니다. 별도 Issue는 명시적으로 요청한 경우에만 생성합니다.
- PR에 변경 내용·검증 결과를 기록하고 검사 통과 후 **Squash and merge**합니다. 팀원 리뷰는 선택 사항입니다.
- PR 제목과 최종 squash 커밋은 `종류: 한국어 설명 (#실제 PR 번호)` 형식을 사용합니다.
- `develop`은 배포 워크플로가 검사된 `main`과 동기화합니다. API·DB·배포 설정 변경 시 관련 문서도 함께 수정합니다.

상세 규칙은 [CONTRIBUTING.md](CONTRIBUTING.md), [브랜치 안내](docs/branch-strategy.md), [저장소 설정 현황](docs/repository-settings.md)을 참고합니다.
