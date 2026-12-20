# MediPick DB 구조와 필드 설명

기본 DB 이름은 **`MediPick`**이며 실제 연결 대상은 서버의 `MONGODB_URI`로 정한다. 이 문서는 현재 코드의 컬렉션·필드·인덱스와 데이터 연결을 설명한다.

회원·병원·의료진·시간표·예약이 핵심 컬렉션이다. 병원 회원은 `users`에 계정을, `hospitals`에 병원 기본정보와 등록 정보를 저장한다. `hospitalSignupVerifications`는 가입 전 API 조회 결과를 잠시 보관하고 `hospitalBusinessClaims`는 같은 사업자번호의 동시 가입을 제어한다. 방문 후기와 좋아요는 `reviews`와 `reviewLikes`에 저장한다. 임시 병원 생성 도구는 `hospitalSeedReceipts`에 처리 이력을 남긴다.

> 표의 이름·연락처·ID·건수는 설명용 가상 예시다. 실제 회원 정보, 비밀번호, API 키, DB 접속 정보는 포함하지 않는다. 같은 컬렉션 안에서도 가입 방식·문서 종류에 따라 선택 필드가 없을 수 있으며 운영 DB의 현재 건수·용량은 별도 조회로 확인한다.

## 읽는 순서

1. [사용자 동작으로 이해하기](#overview)
2. [타입·PK·UK·REF 등 용어](#terms)
3. [서비스 컬렉션 목록](#collections)
4. [핵심 5개 데이터](#core)
5. [병원 상세·추천 보조 데이터](#hospital-support)
6. [예약 요청·변경 이력·방문 리뷰](#booking-support)
7. [소셜·연락처 인증 임시 데이터](#social-support)
8. [데이터가 생기고 사라지는 흐름](#lifecycle)
9. [운영 규칙과 코드 위치](#operations)

<a id="overview"></a>

## 1. 사용자 동작으로 이해하기

| 사용자가 하는 일 | DB에서 하는 일 |
| --- | --- |
| 개인 회원가입을 완료한다 | 이메일·문자 인증 증명을 소모하면서 `users`에 회원 한 명을 저장한다. |
| 병원 회원가입을 한다 | 근로복지공단의 사업장과 심평원 기본 API 후보를 대조한 뒤 가입을 완료할 때 `users`와 `hospitals`를 함께 저장한다. |
| 병원을 검색한다 | `hospitals`에서 활성 가입 병원의 이름·주소·운영 진료과를 조회한다. |
| 병원을 선택한다 | 필요한 상세 정보를 `hospitalDetails`에서 읽고, 재사용할 수 없으면 API로 확인한다. 근거는 `hospitalEvidence`에도 저장한다. |
| 병원이 의료진·일정을 등록한다 | 자기 병원의 `doctors`와 `timeSlots`에 직접 입력한 정보를 저장한다. |
| 의료진과 시간을 고른다 | 등록 병원이 직접 설정한 활성 의료진과 예약 가능한 시간표를 읽는다. |
| 예약을 접수한다 | `reservations`에 예약을 저장하고 시간표의 예약 인원을 늘린다. `requests`는 중복 처리를 막고 `reservationEvents`는 이력을 남긴다. |
| 병원이 진료 완료를 확인한다 | 예약을 `COMPLETED`로 바꾸고 완료 시각·처리자와 이력을 저장한다. 이미 소비한 시간표의 예약 인원은 줄이지 않는다. |
| 개인이 진료 후 평가를 남긴다 | `reviews`에 병원 또는 담당 의료진에 대한 리뷰 한 건을 저장하고 해당 예약에 작성 여부를 표시한다. |
| 리뷰에 하트를 누르거나 해제한다 | 해당 회원과 대상별 리뷰의 연결을 `reviewLikes`에서 추가·삭제하고 리뷰의 좋아요 수를 같은 트랜잭션에서 조정한다. |
| 병원이나 특정 의료진의 평점을 확인한다 | 병원은 `hospitalRating`, 의료진은 `doctorRating`을 집계한다. 개별 의료진의 리뷰는 병원 ID와 의료진 ID로 조회한다. |
| 카카오·구글로 처음 로그인한다 | 소셜 인증에 성공해도 추가 정보 입력 전에는 `social_signups`에 가입 대기 정보만 둔다. 가입 완료 시 `users`로 정식 회원을 만든다. |

핵심 관계는 **회원이 특정 병원·의료진의 시간표를 골라 예약한다**는 것이다.

![메디픽 핵심 5개 컬렉션 ERD](images/database-core.svg)

[현재 핵심 관계도 크게 보기](images/database-core.svg)

핵심 그림은 가입 병원 통합 이후의 관계다. 병원 기본 정보와 상세 캐시는 같은 `_id`를 사용한다. 과거 예약 제외용 `isVirtual:true` 자료는 신규 예약에 제공하지 않으며, 별도 생성한 모의 예약용 의료진은 `temporary:true`, `isVirtual:false`로 구분한다.

<details>
<summary>병원 회원 추가 전 구조 참고</summary>

[2026-11-22의 16개 컬렉션 관계도](images/database-full.svg)는 병원 가입·리뷰·연락처 인증 추가 전 기록이다. 현재 구조와 필드는 이 문서의 목록과 표를 따른다.

</details>

```mermaid
flowchart LR
    U[users: 병원 계정] -->|hospitalId| H[hospitals: 가입 병원 정보]
    H -->|userId| U
    V[hospitalSignupVerifications: 15분 조회 확인] -->|hospitalId| H
    D[doctors: 병원이 등록한 의료진] -->|hospitalId| H
    S[timeSlots: 병원이 설정한 일정] -->|doctorId| D
    B[reservations: 개인 회원 예약] -->|slotId| S
    B -->|userId| M[users: 개인 계정]
    B -->|예약별 병원·의료진 각 1건| W[reviews: 방문 리뷰]
    W -->|hospitalId| H
    W -->|doctorId| D
    L[reviewLikes: 대상별 좋아요] -->|reviewId| W
    L -->|userId| M
```

<a id="terms"></a>

## 2. 먼저 알아둘 용어

### 컬렉션·문서·필드

엑셀에 비유하면 **컬렉션은 시트**, **문서는 한 행**, **필드는 열 이름**에 가깝다. 예를 들어 `users` 컬렉션 안에 회원 한 명의 문서가 있고, 그 문서에 `name`, `phone`, `email` 필드가 들어간다. MongoDB 문서에는 목록이나 다른 작은 객체를 함께 넣을 수도 있다.

### 타입은 어떤 종류의 값인지 알려 준다

| 표기 | 뜻 | 예시 |
| --- | --- | --- |
| `string` | 글자 데이터. 숫자처럼 보여도 문자열로 저장할 수 있다. | `"홍길동"`, `"01012345678"` |
| `bool` | 참 또는 거짓 | `true` / `false` |
| `int` | 정수 | 예약 인원 `2` |
| `double` | 소수점이 있는 숫자 | 위도 `37.5` |
| `number` | 숫자를 통틀어 적은 설명. 필드마다 저장 숫자 타입이 다를 수 있다. | 수집 건수 `100` |
| `date` | MongoDB의 날짜·시간 값 | `2026-11-22T06:30:00Z` = 한국 시간 15:30 |
| `object` | 여러 값을 담은 묶음 | `{latitude: 37.5, longitude: 127.0}` |
| `array` | 값이 여러 개 들어가는 목록 | `["01", "05"]` |
| `array<string>` / `array<object>` | 문자열 목록 / 객체 목록 | 진료과 코드 목록 / 코드·이름 묶음 목록 |
| `null` | 해당 값이 비어 있거나 확인되지 않았다고 명시한 값 | 자료 기준 기간을 모를 때 `null` |

`선택`은 모든 문서에 반드시 들어가는 필드가 아니라는 뜻이다. 예를 들어 소셜 회원에게는 일반 로그인용 `passwordHash`가 없다. 날짜는 UTC 기준으로 저장하고 화면에서 한국 시간으로 표시한다. 날짜처럼 보이는 ISO 문자열은 표에 `string`으로 따로 적었다.

### PK·UK·REF는 무엇인가?

| 표기 | 쉬운 뜻 | 메디픽 예시 |
| --- | --- | --- |
| **PK** | 데이터 한 건을 구분하는 기본 고유번호 | 모든 컬렉션의 `_id` |
| **UK** | 같은 값을 두 번 저장하지 못하게 하는 중복 방지키 | `users.loginId` |
| **UK\*** | 특정 조건을 만족하는 문서에만 적용하는 중복 방지키 | 가입 완료 회원의 비어 있지 않은 `phone`, `emailNormalized` 각각 |
| **복합 UK** | 필드 여러 개를 묶은 조합 전체가 같을 때 중복을 막는 키 | `(doctorId, startAt)` — 같은 의료진의 같은 시간표 중복 방지 |
| **REF** | 다른 문서의 고유번호를 저장해 연결하는 필드 | `reservations.userId` → `users._id` |
| **REF\*** | 조건에 따라 연결 대상이 달라지거나 선택적으로 있는 참조 | 로그인 티켓의 회원/가입 대기 ID |
| **조회 인덱스** | 자주 찾는 기준으로 검색을 빠르게 하는 색인 | 예약번호와 시각으로 변경 이력을 조회 |
| **TTL** | 만료 시각이 지난 문서를 MongoDB가 자동 정리하는 기능 | 60초 뒤 만료되는 소셜 로그인 티켓 |

PK·UK·REF는 그림의 설명 표시이며 그 이름의 필드를 따로 저장한다는 뜻이 아니다. **전화번호는 PK가 아니다.** 회원의 PK는 `_id`이고, 전화번호·이메일은 각각 중복 방지 조건에 사용한다. 회원·예약·리뷰 등은 UUID, 해시, 고정 이름 등으로 만든 문자열을 `_id`에 사용한다. `reviewLikes._id`는 MongoDB가 생성하는 ObjectId다.

MongoDB는 위 REF를 SQL 외래키처럼 강제하지 않는다. 앱이 대상 확인과 트랜잭션으로 관계를 관리한다. 회원 탈퇴 후에는 과거 예약의 `userId`가 가리키는 회원 문서가 없어질 수 있다.

### 자주 나오는 처리 용어

| 용어 | 쉬운 설명 |
| --- | --- |
| 정규화 값 | 같은 정보를 비교하기 쉽도록 표현을 통일한 값. 예: 이메일을 소문자로 바꾼 `emailNormalized` |
| 해시 | 원문을 그대로 쓰는 대신 계산해 만든 지문. 병원 정보 변경 비교, 비밀번호 검증 등에 사용하며 용도에 맞는 알고리즘을 쓴다. |
| 캐시 | 이미 가져온 정보를 다시 쓰기 위해 저장해 둔 것. API를 반복 호출하는 횟수를 줄인다. |
| 스냅샷 | 특정 시점의 정보 사본. 예: 예약 당시 병원 이름·주소 |
| 트랜잭션 | 여러 변경을 한 작업으로 묶어 전부 성공하거나 전부 되돌리는 방식 |
| 토큰 | 로그인한 사용자임을 서버에 보여 주는 확인값. `tokenVersion`은 기존 토큰을 더 이상 쓰지 못하게 할 때 사용하는 버전이다. |

TTL 정리는 정확히 만료 시각에 즉시 끝난다고 가정하지 않는다. 인증·캐시 코드는 만료 시각도 직접 확인한다. `expiresAt` 필드가 있다고 무조건 TTL이 적용되는 것은 아니다.

<a id="collections"></a>

## 3. 서비스 컬렉션 목록

| 구분 | 컬렉션 | 한 문장 설명 |
| --- | --- | --- |
| 핵심 | [`users`](#users) | 가입 완료 개인·병원 회원과 관리자 |
| 핵심 | [`hospitals`](#hospitals) | 가입한 병원의 기본정보·소유 계정·등록 상태·운영 진료과 |
| 핵심 | [`doctors`](#doctors) | 병원이 직접 등록한 의료진 |
| 핵심 | [`timeSlots`](#timeSlots) | 예약할 수 있는 시간과 자리 수 |
| 핵심 | [`reservations`](#reservations) | 개인 회원의 예약 |
| 병원 가입 | [`hospitalSignupVerifications`](#hospitalSignupVerifications) | 공단 사업장·심평원 기본 API 후보 대조 결과를 가입 때까지 임시 보관 |
| 병원 가입 | [`hospitalBusinessClaims`](#hospitalBusinessClaims) | 같은 사업자번호의 동시 가입을 순서대로 검사하도록 제어 |
| 병원·AI 보조 | [`hospitalDetails`](#hospitalDetails) | 선택한 병원의 상세 API 결과 캐시 |
| 병원 운영 | [`hospitalImportRuns`](#hospitalImportRuns) | 병원 저장 구조 전환 상태와 등록 병원 기본정보 갱신·실패 재처리 기록 |
| 병원 운영 | [`hospitalRefreshHistory`](#hospitalRefreshHistory) | 관리자용 최근 7일 Actions 실행 요약 |
| DB 운영 | [`schemaMigrations`](#schemaMigrations) | 기존 자료 보정의 버전별 실행·완료 기록과 동시 실행 제어 |
| 병원·AI 보조 | [`hospitalEvidence`](#hospitalEvidence) | 병원 공공 정보의 출처와 확인 시점 |
| 이전 추천 보조 | [`hospitalRecommendationEvidence`](#hospitalRecommendationEvidence) | 기존 웹 검색 근거 캐시. 현재 DB 기반 상담에서는 사용하지 않음 |
| 병원·AI 보조 | [`chat_usage`](#chat_usage) | 하루 상담 횟수 카운터 |
| 로그인 보조 | [`login_attempt_limits`](#login_attempt_limits) | 일반·병원 로그인 시도·실패 횟수 제한 |
| 예약 보조 | [`requests`](#requests) | 같은 예약 요청이 두 번 처리되는 것을 방지 |
| 예약 보조 | [`reservationEvents`](#reservationEvents) | 예약 생성·변경·취소·진료 완료 이력 |
| 방문 리뷰 | [`reviews`](#reviews) | 완료 예약의 병원 평가와 담당 의료진 평가 |
| 예약 보조 | [`reviewLikes`](#reviewLikes) | 개인 회원이 병원·의료진 리뷰에 남긴 좋아요 |
| 소셜 인증 보조 | [`social_signups`](#social_signups) | 추가 정보 입력 전의 소셜 가입 대기 |
| 소셜 인증 보조 | [`oauth_authorization_requests`](#oauth_authorization_requests) | 외부 인증 페이지로 갔다 돌아오는 요청 검증 |
| 소셜 인증 보조 | [`social_login_tickets`](#social_login_tickets) | 인증 결과를 앱 로그인으로 넘기는 일회용 티켓 |
| 소셜 인증 보조 | [`social_withdrawal_proofs`](#social_withdrawal_proofs) | 같은 소셜 계정으로 재인증한 탈퇴 확인서 |
| 연락처 인증 보조 | [`contactVerificationChallenges`](#contactVerificationChallenges) | 5분짜리 이메일 코드 확인 요청 |
| 연락처 인증 보조 | [`contactVerificationProofs`](#contactVerificationProofs) | 최종 작업에 한 번 쓰는 10분짜리 인증 증명 |
| 연락처 인증 보조 | [`contactVerificationLimits`](#contactVerificationLimits) | 이메일 재발송·아이디 찾기 증명 발급 횟수 제한 |
| 연락처 인증 보조 | [`phoneVerificationReceipts`](#phoneVerificationReceipts) | 같은 Firebase 문자 인증의 재교환 방지 |
| 선택 운영 기록 | `hospitalSeedReceipts` | [기존 시연 병원 생성·정리 배치 기록](temporary-hospitals.md#생성-기록과-보존-대상) |

운영 진료과는 병원이 등록한 활성 의료진의 진료과를 모아 `hospitals.departmentCodes`와 `hospitals.departments`에 저장한다. 앱의 `Departments` 코드표를 사용한다.

<a id="core"></a>

## 4. 핵심 5개 데이터

<a id="users"></a>

### `users` — 가입을 완료한 회원

개인 회원, 병원 회원, 관리자를 함께 저장하고 `role`로 구분한다. 개인은 기존 아이디 가입 또는 카카오·구글 가입을 사용한다. 병원은 사업자번호로 조회한 병원에 가입하며 이메일과 소셜 로그인을 사용하지 않는다. 로그인할 때는 사업자번호의 가입 병원을 조회·선택한 뒤 해당 병원의 비밀번호를 확인한다.

| 필드 | 타입 | 쉬운 설명 | 예시·저장 조건 |
|---|---|---|---|
| `_id` | string | 회원 한 명을 구분하는 고유번호(PK). 예약 등에서 이 번호로 회원을 연결한다. | 임의로 생성한 UUID 문자열 |
| `loginId` | string | 개인 로그인 아이디 또는 내부 관리용 아이디 | 개인: `member01` / 소셜: `kakao_`, `google_` 접두어 / 신규 병원: `hospital:` + 사업자번호 + `:` + 병원 ID. 기존 병원의 `hospital:` + 사업자번호는 유지하며 화면에서 직접 입력하지 않음 |
| `name` | string | 개인은 입력한 이름, 신규 병원 계정은 API 대조 후 운영 법인·재단을 제외한 시설명 | `홍길동` / `예시의원` |
| `nameNormalized` | string | 이름을 비교하기 위해 공백·유니코드·영문 대소문자를 정리한 값. 이름 자체에 중복 금지 제약은 없다. | `  Hong   Gil  ` → `hong gil` |
| `phone` | string | 개인은 정규화한 입력 연락처. 병원은 가입 시 확인한 심평원 전화번호를 사용 | 개인: `01012345678`. 병원 전화번호가 없으면 빈 문자열 |
| `email` | string, 선택 | 개인 회원이 직접 입력한 이메일. 병원 계정에는 저장하지 않는다 | `Member@example.com` |
| `emailNormalized` | string | 이메일 중복 검사에 쓰는 값. 앞뒤 공백을 제거하고 소문자로 저장한다. | `Member@example.com` → `member@example.com` |
| `passwordHash` | string | 비밀번호 원문 대신 저장하는 BCrypt 해시값. 로그인할 때 입력한 비밀번호와 비교한다. | 일반 개인·병원 계정에 저장. 소셜 계정에는 서비스 비밀번호가 없다. |
| `authProvider` | string | 어떤 방식으로 가입했는지. | `LOCAL` 일반 / `GOOGLE` 구글 / `KAKAO` 카카오 |
| `socialSubject` | string | 구글·카카오가 발급한 계정 고유번호를 문자열로 저장한 값. | 구글의 `sub` 또는 카카오의 `id`. 소셜 회원만 저장. |
| `socialIdentity` | string | 서비스 이름과 소셜 고유번호를 합친 값. 서로 다른 소셜 서비스의 번호를 구분하고, 같은 소셜 계정의 중복 회원 생성을 막는다. | `KAKAO:123456` / `GOOGLE:example-subject` |
| `role` | string | 개인 회원·병원 회원·관리자 구분 | `USER` / `HOSPITAL` / `ADMIN` |
| `businessNumber` | string, 병원만 | 병원 로그인에 사용하는 사업자등록번호. PK는 아니다 | 하이픈 없는 10자리 |
| `hospitalId` | string, 병원만 | 이 계정이 관리하는 병원의 고유번호(REF) | `hospitals._id` |
| `memberIdentityClaimed` | bool | 이 문서의 전화번호·이메일에 중복 제한을 적용하는지 표시한다. | 일반·소셜 가입 완료 시 `true`. 연락처가 없는 이전 데이터에는 없을 수 있다. |
| `testUser`, `seedBatchId` | bool / string, 임시 회원만 | 신뢰된 운영 스크립트로 만든 임시 회원과 생성 배치를 식별한다. 공개 가입 요청으로 설정할 수 없다. | `testUser:true`도 `memberIdentityClaimed:true`로 중복 제한을 적용. `emailVerified:false`, `phoneVerified:false`로 유지 |
| `profileComplete` | bool | 소셜 로그인 후 추가 정보 입력을 마쳤는지. | 소셜 가입 완료 시 `true`. 일반 회원은 이 필드가 없어도 가입 완료로 판단한다. |
| `profileCompletedAt` | date | 소셜 회원이 이름·이메일·전화번호 입력을 마친 시각. | 소셜 가입 완료 시 저장 |
| `emailSource` | string | 이메일을 어디서 가져왔는지. | 현재 가입 흐름은 직접 입력이므로 `USER`, 운영 스크립트의 가상 주소는 `TEST` |
| `emailVerified` | bool | 이메일 인증을 완료했는지 표시하는 값. | 신규 개인 가입·이메일 변경 성공 시 `true`. 기존 누락/`false`는 자동 승격하지 않음 |
| `phoneVerified` | bool | 저장된 휴대전화의 문자 인증 여부. | 신규 개인 가입·개인 비밀번호 변경/재설정 성공 시 `true` |
| `tokenVersion` | int | 현재 유효한 로그인 토큰의 버전. 숫자가 달라지면 이전 토큰을 사용할 수 없다. | 가입 시 `0`; 로그아웃·비밀번호 변경/재설정·이메일 변경 때 증가 |
| `bookingVersion` | int | 예약 처리와 회원 삭제가 동시에 일어날 때 충돌을 감지하기 위한 내부 번호. 사용자에게 보여 주는 값은 아니다. | 예약 생성·변경·취소 처리 중 증가. 예약 작업 전에는 없을 수 있다. |
| `createdAt` | date | 회원가입을 완료한 시각. | `2026-11-22T06:30:00Z` |
| `lastLoginAt` | date | 개인 아이디·비밀번호 또는 병원 로그인에 성공한 최근 시각. | 해당 로그인 성공 시 갱신. 현재 소셜 로그인 흐름에서는 갱신하지 않는다. |

`memberIdentityClaimed=true`는 **본인 인증·이메일 인증·전화번호 인증을 완료했다는 뜻이 아니다.** 연락처 중복 제한을 적용하기 위한 내부 값이다. 연락처 인증 여부는 `emailVerified`, `phoneVerified`로 별도 기록한다. 기존 회원의 미인증 상태도 유지할 수 있지만 새 개인 가입에는 두 인증이 필요하다.

임시 개인 회원은 `testUser:true`와 생성 배치 ID로 구분하며 아이디·BCrypt 비밀번호로 로그인합니다. `test0001`의 전화번호는 `010-0001-0001`, `test2000`은 `010-2000-2000`처럼 각각 다르며 일반 회원과 동일한 전화번호·이메일 중복 제한을 적용합니다. `testUser`는 unique 인덱스나 기존 데이터 보정·명시적 연락처 검증을 우회하지 않습니다. 연락처는 인증 완료로 처리하지 않으며 연락처 인증·계정 정보 변경·본인 탈퇴에 사용할 수 없고 관리자가 삭제합니다. 기존 가입 방식 안내에서는 임시 회원을 제외합니다. 데이터 생성은 [별도 운영 스크립트](temporary-members.md)로만 실행하며 앱 시작이나 배포가 계정을 자동 생성하지 않습니다.

병원 계정에는 개인용 연락처 중복 제한을 적용하지 않는다. 같은 병원에는 계정을 하나만 허용하며 `users.hospitalId`와 `hospitals`의 병원번호·계정번호 중복 제한으로 관리한다. 조회에서 서로 다른 병원이 두 곳 이상 검증된 경우에만 같은 사업자번호의 병원별 가입을 허용한다. 병원의 소속 정보는 로그인 토큰의 표시만 믿지 않고 DB의 활성 등록과도 대조한다. 개인 `USER`와 병원 `HOSPITAL`은 본인 탈퇴가 가능하며, 병원은 현재 비밀번호를 확인하고 문자 인증은 요구하지 않는다. 병원 탈퇴는 관리자 병원 삭제와 동일하게 계정·등록 해제 및 예약 정리를 한 트랜잭션으로 처리한다. 관리자는 개인·병원 회원을 삭제할 수 있으며 모든 `ADMIN` 계정은 삭제 대상에서 보호한다.

#### 중복을 막는 키

| 대상 | 규칙 | 실제 인덱스 이름 |
|---|---|---|
| `_id` | 모든 회원의 고유번호가 달라야 한다. | `_id_` |
| `loginId` | 아이디가 같으면 가입할 수 없다. | `user_login_id_v1` |
| `phone` | `memberIdentityClaimed=true`이고 비어 있지 않은 문자열일 때 전화번호 중복을 막는다. | `user_phone_v1` |
| `emailNormalized` | `memberIdentityClaimed=true`이고 비어 있지 않은 문자열일 때 이메일 중복을 막는다. | `user_email_v1` |
| `socialIdentity` | 문자열로 저장된 소셜 계정 식별값의 중복을 막는다. | `user_social_identity_v1` |
| `hospitalId` | `role=HOSPITAL`이고 문자열 병원 ID가 있으면 같은 병원의 계정 중복을 막는다. | `user_hospital_id_v1` |

전화번호와 이메일은 **각각 따로 중복을 막는 키**다. 두 필드를 합친 복합키가 아니며, 전화번호가 PK인 것도 아니다. 이름 및 이름+전화번호 조합에는 현재 유일 인덱스가 없다.

#### 중복 가입 안내 방식

전화번호 또는 이메일이 중복이면 가입은 막는다. 기존 가입 방식은 `SIGNUP` 문자 인증이 서버 검증을 통과한 뒤, 인증된 전화번호와 일치하는 가입 완료 개인 USER가 있을 때만 안내한다. 이름·이메일은 비교하지 않으며 관리자·병원·미완료 소셜 계정은 안내 대상에서 제외한다.

| 일치 조건 | 안내 |
|---|---|
| 인증된 전화번호가 일치, 가입 완료 개인 계정이 카카오 | 카카오로 가입된 번호예요. 카카오로 로그인해 주세요. |
| 위 조건이 일치, 기존 계정이 구글 | 구글로 가입된 번호예요. 구글로 로그인해 주세요. |
| 위 조건이 일치, 기존 계정이 일반 가입 | 아이디로 가입된 번호예요. 아이디로 로그인해 주세요. |
| 최종 가입 요청에서 전화번호 또는 이메일 중복 | 이미 가입된 정보가 있어요. 기존에 가입한 방법으로 로그인해 주세요. |

문자 인증 성공 응답은 인증 증명과 함께 선택 필드 `existingAuthProvider`를 반환하며, 기존 회원의 이름·이메일·회원번호는 공개하지 않는다. 해당 필드는 다른 인증 목적과 이메일 인증, 최종 가입의 중복 오류에는 포함하지 않는다. 일반·소셜 가입 화면은 전화번호 인증 상태와 잠금을 유지하면서 즉시 기존 방식의 로그인 버튼을 표시하고 가입 완료를 막는다. 연락처별 중복 방지 인덱스는 그대로 유지한다. 입력한 이름의 실명 여부를 확인하거나 기존 계정을 자동 통합하지는 않는다.

<a id="hospitals"></a>

### `hospitals` — 가입 병원의 기본정보와 운영 정보

가입 완료 병원 한 곳당 문서 한 건을 저장한다. 가입 조회에서는 근로복지공단 사업장과 심평원 병원 기본 API에서 받은 후보를 대조한다. 서버가 발급한 15분 확인 자료에서 선택한 병원의 기본정보를 읽고 계정과 함께 저장한다. 공개 검색·추천·예약은 등록 상태가 `ACTIVE`인 병원을 대상으로 한다.

| 필드 | 타입 | 의미 |
| --- | --- | --- |
| `_id` | string / PK | HIRA 기관 식별값으로 만든 병원 UUID. 의료진, 시간표, 예약, 상세 캐시가 같은 병원을 참조한다. |
| `storageVersion` | int | 가입 병원 통합 스키마 버전 `2` |
| `userId` | string / UK·REF | 병원 소유 계정의 `users._id` |
| `businessNumber` | string | 하이픈 없는 사업자등록번호 10자리. 검증된 여러 병원이 공유할 수 있다. |
| `status`, `active` | string, bool | 메디픽 등록 상태와 기본정보의 활성 여부 |
| `name` | string | 심평원 명칭에서 식별 가능한 운영 법인·재단을 제외한 시설명. 대학교·분원 등 시설 식별 표기는 유지한다. |
| `address`, `postalCode`, `tel` | string | 심평원 기본정보로 확정한 주소·우편번호·전화번호. 전화번호가 없으면 빈 문자열이다. |
| `provider`, `externalId` | string | 데이터 제공자와 제공자가 부여한 기관 식별값 |
| `apiFields` | object | 심평원 기본 API가 제공한 원본. `ykiho`, `yadmNm`, `addr`, `postNo`, `telno` 등을 포함한다. `yadmNm`은 법인·재단 명칭까지 원문 그대로 보존한다. |
| `location`, `latitude`, `longitude` | object/double, 선택 | 유효한 좌표가 있는 병원의 위치 |
| `source`, `sourceUrl`, `basicFetchedAt`, `fetchedAt` | string/date | 기본정보의 출처와 조회 시점 |
| `basicSourceHash` | string, 선택 | 기본정보 갱신으로 확인한 기본 API 원본의 SHA-256 해시 |
| `departments`, `departmentCodes` | array | 등록된 활성 의료진의 진료과 목록과 코드 |
| `managementVersion` | int, 선택 | 병원 관리 트랜잭션 간 충돌 감지 |
| `createdAt` | date | 병원 가입 완료 시각 |

원본 `apiFields`는 내부에서 보관한다. 공개 응답에는 병원의 기본 표시 필드만 포함한다. 계정번호, 사업자번호 및 의료진이 직접 설정한 진료과와 원본 정보는 각 용도에 맞는 필드로 구분한다.

가입·기본정보 갱신·대량 생성·자료 입력은 같은 시설명 규칙으로 `name`을 저장한다. 공개 병원명, 병원 로그인 후보·세션, 예약·리뷰 응답도 이 규칙을 적용한다. 새 예약은 시설명을 사본에 기록하며 기존 예약·리뷰와 예약 사본의 원본 이름은 보존하고 응답에서만 정리한다. 이름 정규화로 병원·회원·의료진·예약·리뷰·좋아요의 ID나 참조를 바꾸지 않는다. [시설명 규칙](hospital-catalog.md#병원명-저장과-표시)

수동으로 등록 병원을 갱신할 때는 월~토 지역별로 이름·지역을 조회하고 기존 `externalId`와 응답 `ykiho`가 일치할 때 기본정보만 갱신한다. 반영 필드는 `name`, `address`, `tel`, `postalCode`, `location`, `latitude`, `longitude`, `apiFields`, `basicSourceHash`, `basicFetchedAt`, `source`, `sourceUrl`이다. 응답에 없는 선택 연락처·좌표는 기존 값을 유지한다. `fetchedAt` 및 병원 ID·소유 계정·사업자번호·가입 상태·운영 진료과와 연결된 회원·의료진·일정·예약·리뷰·좋아요는 이 작업에서 변경하지 않는다.

기본정보를 저장할 때 조회 당시 소유 계정·가입 시점·기존 `basicFetchedAt`이 여전히 같은지 확인한다. 탈퇴·재가입 또는 다른 갱신이 먼저 반영된 병원은 이전 조회 결과로 덮어쓰지 않는다. 기본정보와 처리 완료 기록을 한 트랜잭션으로 반영하며 상세 캐시와 과거 예약에 저장된 병원명 사본은 보존한다. [지역·재시도 정책](hospital-catalog.md#등록-병원-기본정보-수동-갱신)

사업자번호·상태 조회 인덱스는 유일 제약이 없는 `hospital_registration_business_status_v2`, 계정번호 유일 인덱스는 `hospital_registration_owner_v1`이다. `_id`의 유일 제약으로 같은 병원은 두 번 등록할 수 없다. 병원 계정 생성과 이 등록 문서 생성은 하나의 트랜잭션으로 처리한다. 활성 의료진이 없으면 운영 진료과 목록도 비어 있다. 의료진 등록·수정과 운영 진료과 갱신 역시 같은 트랜잭션이다.

관리자가 병원 회원을 삭제하면 계정과 등록 문서의 병원 ID·소유자·사업자번호가 일치하는지 확인한 뒤 계정과 등록을 함께 삭제한다. 의료진은 `active:false`, 일정은 `closed:true`로 보존하고, 해당 병원의 활성 예약을 취소해 정원을 반환하며 이력을 남긴다. 가입 확인의 `hospitalId` 또는 선택 후보의 `candidates.id`에 삭제 병원이 포함된 인증 자료도 삭제하며, 같은 사업자번호의 다른 병원만을 위한 확인값은 보존한다. 이 작업은 하나의 트랜잭션이다. 탈퇴한 병원의 `hospitals` 문서는 삭제하고, 과거 예약과 리뷰의 병원명 표시에 필요한 정보는 `hospitalDetails`에 보존한다. 예약·이벤트 이력도 남긴다. 등록이 제거되므로 같은 병원의 재가입은 새 사업자 조회부터 가능하며 기존 의료진·일정은 자동으로 다시 열리지 않는다.

**자동 입력되는 병원명·주소·우편번호·전화번호는 사용자가 수정할 수 없다.** 전화번호는 심평원 기본 API 응답에 있으면 사용하고 없으면 빈칸으로 둔다. 가입 요청에서 보낸 기본정보는 무시하고 서버의 조회 확인 자료에 저장한 원본을 사용한다. 관리 화면의 기본정보도 현재 `hospitals`에서 읽는다.

<a id="hospitalImportRuns"></a>

### `hospitalImportRuns` — 저장 구조 전환과 기본정보 갱신 기록

기존 `hospital-registered-storage-v2` 문서는 `phase`·`collection` 등 병원 저장 구조의 전환 상태를 보존한다. 기본정보 갱신은 같은 컬렉션에 아래 병원·예약 날짜·실제 호출 날짜별 문서를 추가하며 회원·예약 데이터와는 구분한다.

| 구분 | 필드·보관 내용 |
| --- | --- |
| 병원별 작업 | `kind:REGISTERED_BASIC_REFRESH`, 주차와 가입 시점의 식별 정보 해시로 구성한 `_id` |
| 예약 날짜별 실행 | `kind:REGISTERED_BASIC_REFRESH_RUN`, `registered-basic-refresh-run:{날짜}` ID, `day`·`scheduledDate`·`weekStartKst`·`targetIds`에 원래 일정과 대상 목록, `status`·`remainingCount`에 진행 상태 |
| 목록 확정 | `plannedTargets`를 먼저 저장하고 병원별 작업을 생성한 뒤 제거. 중간에 종료돼도 같은 대상 목록으로 재개 |
| 실제 호출 날짜별 한도 | `kind:REGISTERED_BASIC_REFRESH_QUOTA`, 한국시간 실제 날짜별 `quotaStopped`. 지연된 서로 다른 예약 날짜의 작업도 같은 한도 중단 상태 사용 |
| 주차·상태 | `weekStartKst`, `initialDate`, `status`, 실패 원인 코드 `reason` |
| 반영 전 확인 | `snapshot`에 병원·계정·외부 기관 ID·사업자번호·가입 시각, `baseline`에 기존 기본정보 조회 시각, `query`에 이름·지역 조건 |
| 페이지 요청 | `requests`에 최초/일요일 요청별 페이지 번호, `CLAIMED/OK/FAILED`, 실제 호출 날짜 `requestedDate`, 실패 원인과 제공자 결과 코드 |
| 재시도 제어 | `retryClaimedAt`·`token`으로 일요일 중복 재처리 차단 |
| 반영 대기 | 기관 ID를 검증한 기본정보를 `prepared`에 잠시 저장. API 응답 뒤 중단되면 다시 조회하지 않고 반영 재개 |
| 만료 | `registeredRefreshExpiresAt`: 해당 주 월요일 00시(KST)부터 21일 뒤 |

병원별 상태는 미요청 `PENDING`, 처리 중 `RUNNING`, 실패 `FAILED`, 검증 응답 저장 `MATCHED`, 반영 완료 `UPDATED`, 소유 변경 등으로 제외 `SKIPPED`, 일요일 처리 종료 `EXHAUSTED`를 사용한다. 마지막 세 상태에서는 `snapshot`, `query`, `requests`, `prepared`, `token`, `baseline`을 제거하여 불필요한 대조·원본 자료를 남기지 않는다. 날짜별 실행은 `PLANNING`·`READY`·`PAUSED_QUOTA`·`COMPLETE`를 사용한다. 완료는 해당 최초 처리 또는 재시도가 끝났다는 뜻이며 최초 실패 기록은 일요일 대상으로 남을 수 있다.

`registered_basic_refresh_ttl_v1`은 `registeredRefreshExpiresAt`의 `expireAfterSeconds:0` TTL 인덱스다. 기존 전환 상태 문서에는 이 필드가 없어 자동 삭제되지 않는다. 한 묶음은 최대 50병원·50회 API 요청이며, 자정이 지나도 원래 날짜·주차를 유지한다. 7일 미만의 미요청·정상 응답 저장 작업은 재실행 또는 다음 월~토 작업에서 이어간다. 월~토 오류는 즉시 재요청하지 않고 같은 주 일요일에 기록된 실패·중단 페이지만 한 번 요청한다. 일요일에는 새 페이지·미요청 병원을 추가하지 않으며 다시 실패하면 다음 정기 요일까지 기존 기본정보를 사용한다. [실행 코드](../scripts/refresh-registered-hospitals.mjs) · [분할 실행기](../scripts/run-registered-hospital-refresh.mjs)

<a id="hospitalRefreshHistory"></a>

### `hospitalRefreshHistory` — 관리자 갱신 현황

Actions 실행·재실행 시도당 `github:{runId}:{attempt}` 한 문서를 저장하고 같은 문서의 진행 건수와 상태를 갱신한다. 병원별 복구 자료인 `hospitalImportRuns`와 독립적이며 병원·회원·예약 정보는 저장하지 않는다.

| 필드 | 보관 내용 |
| --- | --- |
| `runId`, `runNumber`, `attempt`, `event`, `runUrl` | 원본 Actions 실행 식별자·번호·시도·유형·링크 |
| `displayDate`, `scheduledDate`, `scheduledTime`, `day`, `regions` | 한국시간 표시 날짜, 확인된 예약 날짜·시각·요일·지역 코드. 날짜 선택 전 실패하면 예약 날짜는 null |
| `status`, `stage`, `reason`, `apply` | 진행·완료·일부 실패·실패·취소·한도 중단·점검 구분과 안전한 원인 코드 |
| `targetCount`, `updatedCount`, `failedCount`, `skippedCount`, `remainingCount` | 대상·반영·실패·제외·남은 건수. 확인되지 않은 과거 건수는 null |
| `unresolvedCount`, `pendingRetryCount` | 저장된 계획의 미해결 수·일요일 재시도 대기 수. 실행별 실패와 구분하며 기존 기록은 null |
| `requestCount`, `retryCount`, `batchCount` | 요청·재시도·분할 처리 수 |
| `startedAt`, `completedAt`, `updatedAt` | 실제 시작·종료·갱신 시각(BSON Date) |
| `expiresAt` | 표시 날짜부터 7일 뒤 한국시간 00시 |

`hospital_refresh_history_ttl_v1`은 `expiresAt`의 `expireAfterSeconds:0` 인덱스다. TTL 삭제가 지연돼도 조회 API가 최근 7일과 만료 시각을 함께 검사한다. API 응답 원문·병원 목록·비밀값·전체 로그는 보관하지 않아 진행 중 갱신 횟수에 비례해 문서 수가 늘지 않는다. 실행 성공이어도 병원 실패 건수가 있으면 `PARTIAL`, 점검은 `DRY_RUN`이다. [관리자 조회 API](api-contract.md#관리자-병원-갱신-기록)

미해결·재시도 대기 수는 저장된 병원별 최신 상태로 계산한다. 중복된 계획과 배치에서 같은 병원을 반복 합산하지 않으며, 이전 실패가 남아 있는 재실행은 `PARTIAL`을 유지한다. 실패 기록이 남아 있어도 자동으로 재시도하지 않는다.

<a id="hospitalSignupVerifications"></a>

### `hospitalSignupVerifications` — 병원 가입 전 조회 확인

공단 사업장과 심평원 병원 기본 API 후보를 대조한 뒤 이미 가입한 병원을 제외한다. 가입 가능한 병원이 한 곳이면 가입 확인 문서를 바로 만들고, 두 곳 이상이면 선택 문서에 후보 목록을 저장한다. 사용자가 후보를 고르면 서버는 선택 문서를 소비하고 가입 확인 문서를 같은 트랜잭션에서 만든다. 선택 문서에는 최초 응답의 후보 원본을, 가입 확인 문서에는 선택한 병원의 원본을 보관한다. 이미 가입한 병원을 제외하기 전의 검증된 병원 ID 목록도 함께 저장하므로, 가입 가능한 후보가 한 곳만 남아도 최초 조회에서 여러 병원이 검증됐는지 판단할 수 있다.

가입 화면의 시설명과 달리 이 문서의 병원·후보 원본 및 비교용 명칭은 법인 표기를 포함한 최초 응답 그대로 보관한다. 표시 정규화가 사업자 대조·운영 법인 충돌 검사·확인값의 원본 비교를 변경하지 않는다.

| 필드 | 타입 | 쉬운 설명 |
| --- | --- | --- |
| `_id` | string / PK | 일회용 `selectionToken` 또는 `verificationToken`의 SHA-256 해시 |
| `businessNumber` | string | 조회한 사업자등록번호 |
| `matchedHospitalIds` | array<string> | 서버가 조회에서 검증한 서로 다른 병원 ID 목록. 가입 완료 후보를 제외하기 전 목록이며 선택 문서에서 가입 확인 문서로 유지 |
| `candidates` | array | 선택 문서에 저장한 후보별 `id`, `name`, `address`, `postalCode`, `tel` |
| `hospitalId` | string / REF | 가입 확인 문서에 저장한 병원의 `hospitals._id` |
| `hospital` | object | 화면에 반환한 병원의 기본정보 |
| `candidateSources` | array | 선택 문서에 담긴 심평원 원본 후보 |
| `hospitalSource` | object | 가입 확인 문서에 담긴 선택한 병원의 원본 |
| `createdAt` | date | 해당 문서를 발급한 시각 |
| `expiresAt` | date | 최초 조회 후 15분. 후보 선택 후에도 같은 만료 시각 적용 |

가입 완료 시 확인 문서를 소모하며, 계정·등록 생성과 확인 문서 삭제를 같은 트랜잭션으로 처리한다. `matchedHospitalIds`에 서로 다른 병원이 두 곳 이상 있고 선택한 병원이 포함될 때만 같은 사업자번호의 추가 가입을 허용한다. 클라이언트가 보낸 허용 여부는 사용하지 않으며 필드가 없는 기존 확인 문서는 단일 병원 규칙을 따른다. 선택·가입에는 최초 조회의 원본을 사용하며 외부 API를 다시 호출하지 않는다. 원본을 확인할 수 없는 이전 형식의 확인 자료는 새로 조회한다. TTL 인덱스 `hospital_signup_verification_expiry_v1`이 만료 자료를 정리하고 서버도 만료 시각을 직접 검사한다.

**사업자 정보와 병원이 일치했다는 확인은 가입한 사람이 실제 병원 운영자인지 증명하지 않는다.** 실제 병원·환자가 이용하는 서비스에는 별도의 병원 운영 권한 확인이 필요하다. 현재 수업 프로젝트에는 관리자 승인·운영자 본인 인증 절차를 추가하지 않았다.

<a id="hospitalBusinessClaims"></a>

### `hospitalBusinessClaims` — 같은 사업자번호의 동시 가입 제어

가입 트랜잭션에서 사업자번호별 공통 문서를 먼저 갱신한 뒤 기존 등록을 검사한다. 서로 다른 단일 병원 확인값으로 동시에 가입을 시도해도 같은 문서의 쓰기 충돌을 통해 순서를 정하고, 재시도에서 앞선 가입 결과를 확인한다. 병원 탈퇴·관리자 삭제도 같은 문서를 갱신해 가입과의 충돌을 감지한다. 이 문서는 다중 가입 허가를 저장하는 곳이 아니며 허용 근거는 `hospitalSignupVerifications`에서 확인한다.

| 필드 | 타입 | 쉬운 설명 |
| --- | --- | --- |
| `_id` | string / PK | 하이픈 없는 사업자등록번호 10자리. 같은 번호는 공통 문서 하나를 사용 |
| `revision` | number | 가입·삭제 트랜잭션에서 1씩 증가시켜 동시 쓰기를 감지하는 64비트 정수 |

앱 시작 시 컬렉션을 준비하며 TTL은 없다. 트랜잭션 실패 시 증가도 함께 롤백한다. 병원 탈퇴 후에도 문서를 유지하고, 실제 가입 여부는 계정·등록 문서로 판단한다.

<a id="doctors"></a>

### `doctors` — 병원이 직접 등록한 의료진

병원 계정이 의료진 이름·진료과·전문 분야를 등록하고 수정한다. 공공 API에서 의사 실명 명단을 받지 않는다. 별도 운영 스크립트는 병원의 실제 진료과마다 가상의 한국어 이름을 가진 의료진 4명을 생성하며 **여자 이름 → 남자 이름 → 여자 이름 → 남자 이름** 순서로 표시한다. 이름에 임시 표시를 붙이지 않고 DB의 `temporary:true`와 `seedBatchId`로 생성 자료를 구분한다. 이름은 실제 의사 프로필과 연결하지 않으며 배치·병원·진료과·순번으로 정한다. 같은 배치로 한 병원에 생성한 이름끼리는 중복되지 않는다. 이들은 수업용 모의 예약 대상이므로 `isVirtual:false`를 사용한다. 예전 예약 제외 자료를 뜻하는 `isVirtual:true`와 구분하며 신규 예약 대상은 `isVirtual=false`, `active=true`인 미삭제 의료진이다.

| 필드 | 타입 | 쉬운 설명 | 예시 |
| --- | --- | --- | --- |
| `_id` | string | 의료진 한 명의 고유번호(PK) | 새 UUID |
| `hospitalId` | string | 어느 병원에 속하는지 나타내는 연결 번호(REF) | 해당 병원의 `_id` |
| `departmentCode` | string | 소속 진료과 코드 | `05` = 정형외과 |
| `departmentName` | string | 화면에 보여 줄 진료과 이름 | `정형외과` |
| `sampleCode` | string | 기존 복합 인덱스와 호환하기 위한 내부 식별값. 신규 값은 순번이 아님 | `managed-` + 의료진 UUID. 예전 자료에는 `sample-0` 등 |
| `name` | string | 병원에서 입력한 의료진 이름 또는 운영 스크립트가 만든 가상의 이름 | 설명용 예시 `김하늘` |
| `displayOrder` | int, 선택 | 생성한 의료진 4명의 진료과별 표시 순서. 기존 의료진 문서는 그대로 보존 | `1` 여자 이름, `2` 남자 이름, `3` 여자 이름, `4` 남자 이름 |
| `specialty` | string | 병원에서 입력한 전문 분야 | `관절 진료` |
| `active` | bool | 신규 예약을 받는 의료진인지 | `true` / `false` |
| `deleted` | bool, 선택 | 병원에서 삭제한 의료진인지. 기존 문서의 필드 누락은 미삭제 | 삭제 시 `true` |
| `deletedAt` | date, 선택 | 의료진 삭제 시각 | 삭제 시각 |
| `isVirtual` | bool | 예전 시연 자료인지 구분 | 병원 직접 등록은 `false` |
| `bookingVersion` | int, 선택 | 의료진 설정 변경과 예약이 겹칠 때 충돌을 감지하는 내부 번호 | 예약 처리 시 증가 |
| `createdAt` | date | 의료진 등록 시각 | 생성 시각 |
| `updatedAt` | date, 선택 | 의료진 정보 수정 시각 | 수정 시각 |
| `temporary`, `seedBatchId` | bool / string, 선택 | 운영자가 생성한 의료진과 배치를 DB에서 식별. 화면 이름에는 임시 표시를 붙이지 않음 | 실존 의사 명단이 아님 |
| `schedulePlan` | object, 선택 | 한정된 기간의 요일·시간·간격·정원 규칙 | 아래 설명 |

**중복 방지:** `(hospitalId, departmentCode, sampleCode)` 조합이 같으면 두 번 생성할 수 없다. `sampleCode` 하나가 전국에서 유일해야 한다는 뜻은 아니다. 서로 다른 병원은 각각 `sample-0`을 가질 수 있다.

예정된 예약이 있는 의료진의 진료과 변경은 거절한다. 의료진을 비활성화하면 신규 예약을 막지만 이미 있는 예약은 유지하므로 병원이 따로 변경·취소할 수 있다.

의료진 삭제도 예정된 `RESERVED` 예약이 있으면 거절한다. 삭제 시 문서를 제거하지 않고 `deleted:true`, `active:false`와 삭제 시각을 저장한다. 미래의 빈 일정은 닫고 운영 진료과 목록을 갱신하며 모두 한 트랜잭션으로 처리한다. 삭제된 의료진은 목록·일정 관리·신규 예약에서 제외하고 재활성화할 수 없다. 과거 예약·취소 기록과 참조 문서는 보존한다.

`schedulePlan`은 `version`, `zoneId:Asia/Seoul`, `dateFrom`, `dateTo`, `weekdays`(월=1~일=7), `windows`(자정부터 시작·종료 분), `intervalMinutes`, `capacity`를 저장한다. 종료일 포함 최대 31일, 겹치지 않는 시간 범위만 허용한다. 예를 들어 평일 09~12시·13~18시, 30분 간격, 정원 1명은 하루 16칸이다. 조회 시 해당 날짜의 시간을 계산하며 DB 문서를 만들지 않는다. 기존 수동 일정과 개별 변경 문서가 계산된 시간보다 우선한다.

선택적인 운영 컬렉션 `hospitalSeedReceipts`는 배치·병원별 생성 완료 기록을 계정·등록·의료진과 같은 트랜잭션에 저장한다. 같은 배치를 다시 실행해도 계정이나 의료진을 중복 생성하지 않으며 이후 사용자가 수정·삭제한 자료를 복구하지 않는다. 비밀번호 평문이나 해시는 이 기록에 저장하지 않는다. 입력 계획·출처·실행 절차는 [임시 병원 운영 안내](temporary-hospitals.md)를 따른다.

지역 목표는 시·구당 20곳이며 상급종합병원·종합병원·대학병원은 우선 포함하고, 우선 대상만으로 20곳을 넘는 지역도 유지한다. 목표 축소 시 이번 배치에서 만든 미사용 병원만 사전 점검·백업 후 정리한다. 취소를 포함한 예약 이력, 기존·추가 의료진, 수동 일정, 소유자 변경이 있으면 삭제를 거부한다. 기존 가입 병원 3곳과 원래 있던 의료진·예약, 공공 병원 기본정보는 보존한다.

정리한 병원의 생성 기록은 삭제하지 않고 `status:REMOVED`, `removedAt`, `removalReason`, `retainedRegionalQuota:20`과 점검 해시·삭제 건수를 기록한다. 계정·등록·의료진·빈 생성 일정의 삭제와 이 기록 갱신은 하나의 트랜잭션이다. 공유 사업자 잠금 기록도 유지한다. 이는 앱의 일반 회원 탈퇴·의료진 삭제와 별도인 [기존 운영 자료 정리 기록](temporary-hospitals.md#생성-기록과-보존-대상)이다. 종전 전국 목록을 전제로 한 생성·정리 도구는 통합 저장 구조에서 실행하지 않는다.

<a id="timeSlots"></a>

### `timeSlots` — 예약할 수 있는 시간과 자리 수

“김하늘 의료진의 11월 23일 오전 9시에는 4명까지 예약할 수 있다”를 한 문서로 저장한다. 병원이 메디픽에서 날짜·시작/종료 시간·간격·정원을 직접 설정한다. 다른 병원 접수 시스템과 자동 연동하는 기능은 없다.

| 필드 | 타입 | 쉬운 설명 | 예시 |
| --- | --- | --- | --- |
| `_id` | string | 시간표 한 칸의 고유번호(PK) | 의료진 ID와 시작 시각으로 만든 UUID |
| `doctorId` | string | 누구의 시간표인지(REF) | `doctors._id` |
| `startAt` | date | 진료 시작 날짜와 시간 | 한국 시간 `2026-11-23 09:00` |
| `capacity` | int | 이 시간에 받을 수 있는 최대 예약 인원 | `4` |
| `reservedCount` | int | 예약 중이거나 진료 완료하여 자리를 사용한 인원 | `2` |
| `closed` | bool | 이 시간을 휴진·예약 불가로 처리했는지 | `false` = 열림, `true` = 닫힘 |
| `isVirtual` | bool | 시연용 시간표인지 | 직접 등록한 일정은 `false` |
| `createdAt` | date | 이 시간표를 처음 만든 시각 | 생성 시각 |

**남은 자리**는 `capacity - reservedCount`로 계산한다. 예를 들어 정원 4명, 예약 2명이면 2자리다. API 응답의 `remaining`은 이 계산 결과이며 DB에 별도로 저장하는 필드는 아니다. `endAt` 필드도 현재 저장하지 않는다.

예약 취소는 자리를 반환하지만 진료 완료는 `reservedCount`를 유지한다. 완료한 자리를 다른 회원에게 다시 제공하지 않기 위해서다.

**중복 방지:** `(doctorId, startAt)`가 같으면 같은 의료진의 같은 시간표를 두 번 만들 수 없다. DB 자체 검사로 `0 ≤ reservedCount ≤ capacity`를 유지한다. 조회만으로 일정을 만들지 않는다. 같은 시간을 다시 생성해도 기존 정원·휴진 설정을 덮어쓰지 않으며, 수정 API로 정원·휴진을 변경한다. 예약 수보다 정원을 줄이거나 예약이 있는 시간을 휴진 처리하는 요청, 지난 일정 수정은 거절한다.

계획에서 계산한 시간은 처음 예약하거나 개별 정원·휴진을 수정할 때만 같은 트랜잭션에서 실제 문서로 저장한다. `schedulePlanVersion`과 선택 `seedBatchId`는 생성 근거다. 이후에는 기존 시간표와 같은 예약 인원 검사·변경·취소 규칙을 따른다. 따라서 4주간 320칸씩 제공하더라도 의료진마다 320개 문서를 미리 만들지 않는다.

<a id="reservations"></a>

### `reservations` — 개인 회원의 예약

“어떤 회원이 어느 병원·의료진의 어떤 시간을 예약했는지”를 저장한다. 의료진·병원 ID를 함께 저장하므로 예약 목록을 보여 줄 때 필요한 대상을 바로 알 수 있다.

목록은 기본 15건씩 조회한다. `userId_reservation_pages_v1`과 `hospitalId_reservation_pages_v1`은 각각 소유자 필드 뒤에 `startAt DESC`, `_id DESC`, `status`를 두어 본인·병원 범위의 기간·정렬 조회를 지원한다. 페이지 조회를 위해 기존 예약 문서를 변경하지 않는다.

| 필드 | 타입 | 쉬운 설명 | 예시 |
| --- | --- | --- | --- |
| `_id` | string | 예약 한 건의 고유번호(PK) | 새로 만든 UUID |
| `userId` | string | 예약한 회원번호(REF) | `users._id` |
| `slotId` | string | 선택한 시간표 번호(REF) | `timeSlots._id` |
| `hospitalId` | string | 예약 병원번호(REF) | 해당 병원의 `_id` |
| `doctorId` | string | 예약 의료진 번호(REF) | `doctors._id` |
| `startAt` | date | 예약한 진료 시작 시각 | 한국 시간 `2026-11-23 09:00` |
| `status` | string | 예약 상태 | `RESERVED` 예약 중 / `COMPLETED` 진료 완료 / `CANCELED` 취소 |
| `hospitalName` | string | 예약에 표시할 병원 이름 사본 | `예시병원` |
| `departmentCode` | string | 예약한 진료과 코드 사본 | `05` |
| `departmentName` | string | 예약한 진료과 이름 사본 | `정형외과` |
| `doctorName` | string | 예약한 의료진 이름 사본 | `김하늘` |
| `isVirtual` | bool, 선택 | 예전 시연 예약인지 | 신규 병원 등록 기반 예약은 `false`. 이전 자료에는 필드가 없을 수 있음 |
| `snapshot` | object | 예약 생성·변경 당시 병원과 의료진 정보를 따로 담은 묶음 | 아래 표 참고 |
| `createdAt` | date | 예약을 처음 만든 시각 | 예약 생성 시각 |
| `updatedAt` | date | 예약을 생성·변경·취소·완료한 최근 시각 | 마지막 처리 시각 |
| `completedAt` | date, 선택 | 병원이 진료 완료 처리한 서버 시각 | 완료한 예약에 저장 |
| `completedBy` | string, 선택 | 진료 완료를 처리한 병원 계정(REF) | 처리 당시 `users._id` |
| `hospitalReviewSubmitted` | bool, 선택 | 이 예약에서 병원을 평가했는지 | 병원 리뷰 등록 시 `true` |
| `doctorReviewSubmitted` | bool, 선택 | 이 예약에서 담당 의료진을 평가했는지 | 의료진 리뷰 등록 시 `true` |
| `reviewSubmitted` | bool, 선택 | 이전 통합 리뷰 작성 여부 | 기존 값이 `true`이면 두 대상을 모두 작성한 것으로 읽음 |

신규 예약에서는 두 작성 필드를 생략할 수 있다. 리뷰를 등록하면 해당 필드만 `true`로 저장한다. 개인 예약 API는 두 대상이 모두 작성됐을 때 응답의 `reviewSubmitted`를 `true`로 계산한다. [방문 리뷰 필드와 인덱스](#reviews)

`snapshot`은 **그 시점의 정보를 복사해 둔 것**이다. 나중에 병원 기본 정보가 바뀌더라도 당시 예약에 사용한 정보를 확인할 수 있다. 예약을 다른 일정으로 변경하면 새 일정의 정보로 갱신한다.

| `snapshot` 안의 필드 | 타입 | 뜻 |
| --- | --- | --- |
| `hospitalName` | string | 당시 병원 이름 |
| `address` | string | 당시 병원 주소 |
| `tel` | string | 당시 병원 전화번호 |
| `doctorName` | string | 당시 의료진 이름 |
| `isVirtual` | bool | 신규 병원 등록 기반 예약은 `false`. 예전 시연 예약은 `true` |
| `source` | string | 병원 정보의 출처 표시 |

**중복 방지:** `status=RESERVED`인 예약에만 `(userId, startAt)` 조합의 중복을 막는다. 한 회원이 같은 시각에 병원이 다른 예약을 두 개 유지할 수 없다. 완료·취소한 예약은 이 제한에서 제외한다. 완료된 예약이 차지한 시간표의 인원은 별도로 유지한다.

**완료:** 활성 등록을 가진 자기 병원 계정만 `RESERVED` 예약을 `COMPLETED`로 바꿀 수 있다. 완료 시각·처리자·수정 시각과 `HOSPITAL_COMPLETE` 이력, 요청 결과를 함께 저장한다. 이미 완료한 예약의 반복 요청은 최초 결과를 유지하고 완료 이력을 추가하지 않는다. 취소한 예약은 완료할 수 없고, 완료한 예약은 개인·병원 모두 변경·취소할 수 없다. 시각이 지나도 자동 완료하지 않으며, 병원의 완료 확인에는 예약 날짜·시각 제한이 없다.

**보관:** 완료·취소했다고 예약 문서를 삭제하지 않는다. 개인·병원 탈퇴 때도 `RESERVED` 예약만 취소하고 완료 상태와 예약 이력은 남긴다. 의료진 삭제 역시 완료 이력을 보존한다. 따라서 과거 `userId`·`completedBy`가 가리키는 회원이 현재 `users`에는 없을 수 있다.

**AI 상담의 본인 이력 조회:** 인증된 개인 회원의 `userId`, `status=COMPLETED`, 최근 6개월부터 현재까지의 `startAt`으로 최신 20건을 읽는다. 도구의 진료과 조건이 있으면 이 결과에서 해당 진료과만 반환하며 화면의 이전 방문 카드는 최대 3개다. 조회 필드는 `_id`, `hospitalId`, `hospitalName`, `departmentCode`, `departmentName`, `startAt`, `completedAt`뿐이다. 예약에 진단·증상·처방·진료 내용은 없으며 같은 증상인지 추정하지 않는다. 별도 진료·상담 이력 컬렉션을 만들거나 이 조회로 예약을 변경하지 않는다. 선택한 과거 예약은 소유권·기간·상태·진료과를 다시 확인하고 현재 병원의 등록·활성·운영 진료과를 별도로 대조한다.

**병원 권한:** 개인은 자기 예약을 조회·변경·취소하고, 병원은 자기 `hospitalId`로 들어온 예약만 조회·변경·취소·완료한다. 병원 화면에는 예약자의 이름·전화번호만 추가하고 이메일·비밀번호 해시·회원번호는 반환하지 않는다. 병원이 다른 병원 일정으로 예약을 옮길 수 없으며, 변경·취소 시 자리 수·요청 결과·이력을 함께 처리한다. 병원 계정은 개인용 진료 예약을 생성하지 못한다.

<a id="hospital-support"></a>

## 5. 병원 상세·추천 보조 데이터

<a id="hospitalDetails"></a>

### `hospitalDetails` — 선택한 병원의 상세 캐시

캐시는 **이미 가져온 정보를 잠시 재사용하려고 저장해 두는 것**이다. 가입 완료 병원의 기본정보는 `hospitals`에 있고, 사용자가 선택한 병원의 상세 API 결과는 여기에 쌓인다. 실제 병원은 `hospitals`와 `_id`를 공유하므로 별도의 `hospitalId` 필드가 없다. 시연용 `SAMPLE` 병원은 이 컬렉션에만 있을 수 있다.

| 필드 | 타입 | 쉬운 설명 | 가상 예시·값 |
| --- | --- | --- | --- |
| `_id` | string / PK·REF | 실제 병원은 기본 정보와 같은 병원 ID. 샘플은 별도 문자열 ID | `병원 UUID` / `sample-…` |
| `provider` | string | 자료 제공 구분 | `HIRA` / `SAMPLE` |
| `externalId` | string | 실제 기관 식별값 또는 샘플 ID | `HIRA 기관 식별값` |
| `name` | string | 선택 당시 저장한 병원 이름 사본 | `메디픽 예시병원` |
| `address` | string | 병원 주소 사본 | `서울특별시 예시구 예시로 10` |
| `tel` | string | 병원 전화번호 사본 | `02-0000-0000` |
| `location` | object 또는 null | 지도 좌표 묶음 | `{latitude: 37.5, longitude: 127.0}` |
| `latitude` | number, 선택 | 좌표가 있을 때의 위도 | `37.5` |
| `longitude` | number, 선택 | 좌표가 있을 때의 경도 | `127.0` |
| `source` | string | 실제 공공 자료인지 시연용 자료인지 | `LIVE` / `SAMPLE` |
| `departments` | array<object> | 상세 API로 확인한 진료과 목록. 공개 검색·예약은 병원이 설정한 운영 진료과를 사용 | `[{code: "01", name: "내과"}]` |
| `departmentCode` | string, 선택 | 화면·예약에서 대표로 선택한 진료과 코드 | `01` |
| `departmentName` | string, 선택 | 위 대표 진료과 이름 | `내과` |
| `evidence` | array<object> | 병원 기본·진료과·특수진료·전문병원 지정의 근거 목록 | 아래 `hospitalEvidence`와 같은 근거 구조 |
| `basicFetchedAt` | date 또는 null | 기본 자료의 조회 시각 사본. 오래된 자료는 확인 불가이면 null 가능 | 기본 조회 시각 |
| `detailFetchedAt` | date, 선택 | 가장 최근 상세 응답을 저장한 시각 | 상세 조회 시각 |
| `detailComplete` | bool, 선택 | 상세 3종을 모두 성공적으로 확인했는지 | `true`면 완전한 상세 캐시 |
| `fetchedAt` | date | 기본·상세 조회를 종합한 표시 시각 | 더 최근 조회 시각 |

**중요한 구분:** 기본 정보 사본이 있더라도 실제 병원 응답은 `hospitals`의 현재 기본 정보와 상세 캐시를 합쳐 만든다. 상세 문서에 있는 오래된 주소 사본을 그대로 최신 주소로 사용하지 않는다. 응답의 `source=CACHE`는 이번 요청이 저장된 정보를 재사용했다는 뜻이며, DB의 `source=LIVE`는 공공 API에서 온 자료라는 뜻이다.

**키:** `(provider, externalId)` 복합 UK. TTL 자동 삭제 인덱스는 없다.

**상세 3종 재사용 규칙:**

1. 진료과(`getDgsbjtInfo2.8`), 특수진료(`getSpclDiagInfo2.8`), 전문병원 지정 분야(`getSpclHospAsgFldList2.8`)를 필요할 때 호출한다.
2. 완전한 결과이고 `detailFetchedAt`이 1시간 이내이면 DB 캐시를 사용한다.
3. 캐시가 없거나 오래되었거나 일부만 성공했던 결과라면 다음 상세 요청에서 다시 확인한다. 1시간이 지났다고 DB 문서를 자동 삭제하지는 않는다.
4. 특수진료·전문병원 지정 조회 중 일부가 실패하면 실패한 종류의 과거 근거를 유지하고 `detailComplete:false`를 기록한다. 확인 실패를 “해당 진료를 하지 않음”으로 바꾸지 않는다.
5. 진료과 등 상세 조회 전체 흐름이 실패하면 마지막 저장 자료를 표시한다. 성공한 종류는 새 근거로 교체하며, 상세 문서와 분리된 근거 문서를 같은 트랜잭션에서 맞춘다.

<a id="hospitalEvidence"></a>

### `hospitalEvidence` — 공공 API 근거

“이 병원의 진료과가 내과라는 정보는 어디에서 언제 확인했는가?”를 저장한다. **웹 기사·블로그 추천 근거와는 다른 컬렉션**이다.

| 필드 | 타입 | 쉬운 설명 | 가상 예시·값 |
| --- | --- | --- | --- |
| `_id` | string / PK | 근거 한 건의 ID. 실제 근거는 병원 ID·종류·내용으로 같은 ID를 만든다 | `근거 UUID` |
| `hospitalId` | string / REF | 어느 병원의 근거인지 | `병원 UUID` |
| `kind` | string | 근거 종류 | `BASIC`, `DEPARTMENT`, `SPECIAL`, `DESIGNATION`, `SAMPLE` |
| `label` | string | 화면에 표시할 종류 이름 | `진료과목` |
| `value` | string | 확인한 내용 | `내과` |
| `sourceUrl` | string | 원본 API 안내 페이지. 샘플은 빈 문자열 | 공공데이터포털 상세정보서비스 페이지 |
| `basePeriod` | string 또는 null | 원본이 명시한 자료 기준 기간. 확인되지 않으면 null | `null` |
| `fetchedAt` | date | 이 근거를 가져온 시각 | API 조회 시각 |

`BASIC`은 병원명·주소·연락처, `DEPARTMENT`는 진료과, `SPECIAL`은 특수진료, `DESIGNATION`은 전문병원 지정 분야를 뜻한다. `fetchedAt`은 서버가 정보를 가져온 날짜이고 `basePeriod`는 원본 자료가 다루는 기간이므로 서로 대신 쓰지 않는다. 현재 새 공공 근거는 기준 기간을 알 수 없어 `basePeriod:null`로 저장한다.

`hospitalDetails.evidence`는 화면에서 함께 읽기 위한 내장 목록이고, 이 컬렉션은 근거를 병원·종류별로 갱신할 수 있도록 별도 문서로도 보관한다. 샘플의 내장 근거에는 `_id`·`hospitalId`가 없을 수 있지만 독립된 `hospitalEvidence` 문서에는 두 값이 있다. `_id` 외 별도 unique/TTL 인덱스는 현재 없다.

<a id="hospitalRecommendationEvidence"></a>

### `hospitalRecommendationEvidence` — 공개 웹 추천 근거 캐시

특정 진료 분야·희망 지역으로 찾은 웹 검색 결과를 24시간 재사용한다. 같은 분야를 다른 사용자가 물어봐도 같은 검색 조건이면 재사용할 수 있다. 사용자별 상담 기록 저장소가 아니다. 기존 웹 추천 구현의 캐시를 유지하며, 등록 병원 기반 상담은 이 웹 경로를 호출하지 않는다.

| 필드 | 타입 | 쉬운 설명 | 가상 예시·값 |
| --- | --- | --- | --- |
| `_id` | string / PK | 검색 버전·AI 모델·진료 분야·지역을 묶어 만든 SHA-256 식별값 | `64자리 해시값` |
| `version` | string | 검색·검증 규칙의 버전 | `hospital-expertise-v4` |
| `candidates` | array<object> | 웹 자료에서 찾은 후보 병원. 최대 5곳 | `[{name: "메디픽 예시병원", …}]` |
| `checkedAt` | date | 검색 결과를 확인해 캐시에 넣은 시각 | 검색 확인 시각 |
| `expiresAt` | date / TTL | 이 캐시가 유효한 마지막 시각 | `checkedAt`에서 24시간 뒤 |

후보 한 개의 구조:

| 중첩 필드 | 타입 | 쉬운 설명 | 가상 예시 |
| --- | --- | --- | --- |
| `candidates[].name` | string | 출처에 나온 병원명·분원명 | `메디픽 예시병원` |
| `candidates[].address` | string | 해당 병원을 구분하는 전체 주소 | `서울특별시 예시구 예시로 10` |
| `candidates[].specialty` | string | 검색한 질환·진료 분야 | `소화기내과` |
| `candidates[].reason` | string | 인용 출처를 바탕으로 작성한 짧은 후보 안내 이유 | `출처에서 소화기내과 진료 프로그램을 소개함` |
| `candidates[].sources` | array<object> | 후보 설명에 연결된 출처. 최대 3개 | 출처 목록 |
| `sources[].url` | string | 공개 웹 출처 링크 | `https://example.org/hospital-guide` |
| `sources[].title` | string | 출처 페이지 제목 | `예시 진료 프로그램 안내` |
| `sources[].checkedAt` | string | 해당 출처의 확인 시각을 ISO 문자열로 저장 | `2026-11-22T00:10:00Z` |

최상위 `checkedAt`은 MongoDB `date`지만 출처 안의 `checkedAt`은 **문자열**이라는 차이가 있다. `_id`가 유일하고 `expiresAt`에는 TTL 0초 인덱스가 있다. 앱에서도 `expiresAt`을 직접 검사하므로 TTL 삭제가 늦어져도 만료 캐시를 새 결과로 사용하지 않는다.

공식 자료를 우선하되 공개 기사·블로그·카페·SNS 자료도 사용할 수 있다. 후기·광고를 객관적인 치료 성과나 병원 순위로 저장하지 않으며, 출처가 연결되지 않는 후보는 제외한다. 캐시에는 사용자 ID·증상 원문·정밀 위치가 들어가지 않는다. **`hospitalId`는 없다.** 후보의 이름·주소를 기본 병원 목록과 맞추는 일은 추천 처리 코드가 별도로 한다.

<a id="login_attempt_limits"></a>

### `login_attempt_limits` — 로그인 시도·실패 제한

| 필드 | 보관 내용 |
| --- | --- |
| `_id` | 15분 구간·계정 또는 IP·시도 또는 실패 종류를 HMAC-SHA256으로 변환한 식별값 |
| `count` | 해당 구간의 시도 또는 실패 횟수 |
| `expiresAt` | 해당 15분 구간의 종료 시각 |

계정별 30회 시도·10회 실패, IP별 150회 시도·50회 실패를 제한한다. IP 카운터는 일반·병원 로그인이 공유한다. 원자적 조건부 증가와 고유 `_id`로 여러 서버의 동시 요청을 제한한다. 비밀번호·아이디·IP 원문은 저장하지 않으며 `login_attempt_expiry_v1`은 `expiresAt`의 TTL 0초 인덱스다. 새 시간 구간은 다른 식별값을 사용하므로 TTL 삭제가 늦어져도 지난 제한은 재사용하지 않는다.

<a id="chat_usage"></a>

### `chat_usage` — 하루 상담 사용량

서버가 여러 대여도 하루 상담 횟수를 같이 계산하기 위한 작은 카운터다. **채팅 내용 저장소가 아니다.**

| 필드 | 타입 | 쉬운 설명 | 가상 예시·값 |
| --- | --- | --- | --- |
| `_id` | string / PK | 한국 날짜와 호출자 구분값을 HMAC-SHA256으로 바꾼 64자리 해시. 날짜·IP·회원 ID가 평문으로 보이지 않는다 | `64자리 해시값` |
| `count` | int | 오늘 해당 호출자가 사용한 상담 요청 횟수 | `3` |
| `expiresAt` | date / TTL | 다음 한국 시간 자정 | 다음 날 00시의 UTC 시각 |

AI 상담에서는 가입 완료 개인 계정(`USER`, `ADMIN`)만 접근하고 하루 60회 제한을 사용한다. 사용량 계산기의 기존 비회원 20회 분기는 유지하지만 새 상담 API는 비로그인 요청을 먼저 거절한다. `_id`는 날짜가 바뀌면 달라지고 `expiresAt` TTL 0초 인덱스로 지난 카운터가 정리된다. 증상 원문·원본 IP·회원 ID는 이 문서에 저장하지 않는다. HMAC의 키로 앱의 JWT 비밀값을 사용하지만 비밀값 자체를 DB 카운터에 넣지 않는다.

<a id="booking-support"></a>

## 6. 예약 요청·변경 이력·방문 리뷰

<a id="requests"></a>

### `requests` — 같은 예약 요청의 두 번 처리를 막는 기록

사용자가 예약 버튼을 두 번 누르거나, 네트워크 오류로 같은 요청이 다시 전송되었을 때 예약이 두 번 만들어지는 것을 막는다. 모든 웹 접속을 기록하는 로그가 아니라 **예약 생성·변경·취소·병원 진료 완료 요청의 재처리 방지용**이다.

| 필드 | 타입 | 쉬운 설명 | 예시 |
| --- | --- | --- | --- |
| `_id` | string | 요청 처리 기록의 고유번호(PK) | 새 UUID |
| `userId` | string | 요청한 개인 또는 병원 계정(REF) | `users._id`. 병원이 변경·취소·완료한 예약에서는 예약한 환자가 아닌 처리한 병원 계정 |
| `key` | string | 프런트엔드가 요청에 붙인 재시도 구분값 | 요청 헤더 `Idempotency-Key`의 값 |
| `requestHash` | string | 요청 내용이 같은지 비교하는 해시값 | 요청 종류·예약/시간표 번호로 계산 |
| `responseSnapshot` | object | 처음 성공했을 때 돌려준 예약 결과 사본 | 예약 ID·상태·병원·진료 시각 등 |
| `createdAt` | date | 처음 성공적으로 처리한 시각 | 처리 시각 |

**중복 방지:** `(userId, key)`가 유일하다. 같은 회원이 같은 키와 같은 내용으로 요청하면 이전 성공 응답을 돌려준다. 같은 키를 다른 내용에 재사용하면 충돌로 거절한다.

독립적인 `reservationId` 필드는 없다. 예약 번호는 `responseSnapshot` 안의 응답에 포함될 수 있다. 이 컬렉션에는 TTL이 없고, 회원 삭제 때 해당 회원의 기록을 정리한다.

<a id="reservationEvents"></a>

### `reservationEvents` — 예약이 어떻게 바뀌었는지 남기는 이력

현재 예약 상태는 `reservations`에서 보고, “처음 생성하고 다른 시간으로 변경한 뒤 취소했다” 같은 과정은 이 컬렉션에서 확인한다.

| 필드 | 타입 | 쉬운 설명 | 예시 |
| --- | --- | --- | --- |
| `_id` | string | 변경 이력 한 건의 고유번호(PK) | 새 UUID |
| `reservationId` | string | 어느 예약의 이력인지(REF) | `reservations._id` |
| `actorId` | string | 누가 처리했는지(REF) | 개인·병원 계정 또는 관리자의 `users._id` |
| `action` | string | 수행한 작업 | `CREATE` 생성 / `CHANGE` 변경 / `CANCEL` 취소 / `HOSPITAL_CHANGE` 병원 변경 / `HOSPITAL_CANCEL` 병원 취소 / `HOSPITAL_COMPLETE` 병원 진료 완료 |
| `before` | object 또는 null | 작업 전 예약 응답의 사본 | 처음 생성할 때는 `null` |
| `after` | object | 작업 후 예약 응답의 사본 | 변경된 시각·상태 등 |
| `createdAt` | date | 작업한 시각 | 이력 발생 시각 |

`(reservationId, createdAt)`는 예약별 이력을 찾기 위한 **조회 인덱스**다. 중복 금지키가 아니므로 같은 시각에 이력이 여러 개 생길 수 있다. 회원이 탈퇴해도 이력은 남으며, `actorId`가 가리키는 현재 회원은 없을 수 있다.

<a id="reviews"></a>

### `reviews` 방문 리뷰

완료된 예약 한 건에는 병원 리뷰 한 건과 담당 의료진 리뷰 한 건을 쓸 수 있다. 작성 기한은 서버의 진료 완료 시각부터 정확히 7일이 되기 전까지다. 먼저 작성한 리뷰만 저장되며, 기한이 지나도 등록된 리뷰와 별점은 유지된다.

| 필드 | 타입 | 저장하는 값 |
| --- | --- | --- |
| `_id` | string / PK | 신규 리뷰는 `예약ID:HOSPITAL` 또는 `예약ID:DOCTOR`. 같은 예약·대상에 두 번째 리뷰를 저장하지 않도록 한다. |
| `publicId` | string | 공개 목록에서 `id`로 반환하는 UUID. 내부 예약 번호는 공개하지 않는다. |
| `target` | string | 신규 리뷰의 평가 대상인 `HOSPITAL` 또는 `DOCTOR`. 기존 통합 리뷰에는 없을 수 있다. |
| `hospitalId` | string / REF | 진료받은 병원의 `hospitals._id` |
| `doctorId` | string / REF | 담당 의료진의 `doctors._id`. 동명이인도 구분한다. |
| `doctorName` | string | 예약에 기록된 당시 의료진 이름 |
| `hospitalRating` | int, 선택 | 병원에 준 별점 1~5점 |
| `doctorRating` | int, 선택 | 의료진에게 준 별점 1~5점 |
| `comment` | string | 선택 입력한 글. 최대 50 유니코드 코드 포인트이며 글을 생략하면 빈 문자열이다. |
| `createdAt` | date | 리뷰를 저장한 서버 시각 |
| `hospitalName` | string, 선택 | 작성 당시 예약의 병원명. 과거 리뷰는 연결된 예약에서 읽는다. |
| `hospitalLikeCount`, `doctorLikeCount` | long, 선택 | 대상별 좋아요 수. 0개이면 필드를 생략하고, 마지막 하트가 해제되면 필드를 지운다. |

신규 리뷰는 대상에 해당하는 별점 필드 하나를 저장한다. 두 별점이 모두 있는 기존 통합 리뷰는 병원과 의료진 목록에 각각 표시하고 각각의 평균에 한 번씩 반영한다. `averageRating`과 `reviewCount`는 조회 시 계산한다. 병원·의료진 문서에 집계 필드를 추가하는 작업은 필요 없다.

작성자 표시 이름 `authorNameMasked`는 완료 예약의 `userId`로 회원 이름을 조회한 뒤 `김*형`처럼 가려서 응답한다. 작성자가 탈퇴했거나 연결된 예약을 찾을 수 없으면 `익명`으로 표시한다.

| 조회 인덱스 | 필드와 순서 | 사용처 |
| --- | --- | --- |
| `hospital_reviews_recent_v1` | `hospitalId` 오름차순, `createdAt`, `_id` 내림차순 | 병원별 최신 리뷰 목록 |
| `doctor_reviews_recent_v1` | `hospitalId`, `doctorId` 오름차순, `createdAt`, `_id` 내림차순 | 특정 병원·의료진의 최신 리뷰 목록. `doctorRating` 필드가 있는 문서만 포함한다. |

리뷰의 공개 ID에는 고유 인덱스 `review_public_id_v1`이 있다. 좋아요순 조회용 `hospital_reviews_popular_v1`(병원 후기)과 `hospital_doctor_reviews_popular_v1`(해당 병원의 모든 의료진 후기)은 병원 ID, 대상별 좋아요 수 역순, 작성 시각 역순, 내부 ID 역순으로 구성한다. 개별 의료진용 `doctor_reviews_popular_v1`은 병원 ID 다음에 의료진 ID를 포함한다. 이 세 인덱스는 해당 대상의 별점이 있는 문서만 포함한다.

내가 작성한 리뷰는 `member_completed_review_visits_v1` 인덱스로 현재 회원의 완료 예약을 찾고, 예약 ID로 기존 통합 리뷰 및 대상별 리뷰의 내부 키를 대조해 조회한다. 병원 ID도 일치해야 한다. 통합 리뷰는 병원·의료진 평가 두 항목으로 표시한다. 화면은 리뷰 작성일(한국시간)과 병원별로 묶고 병원 리뷰 위·의료진 리뷰 아래 순서로 표시하며 본인 이름은 생략한다. 앱 시작 시 인덱스를 준비하고, 과거 예약이나 리뷰를 일괄 변경하지 않는다.

<a id="reviewLikes"></a>

### `reviewLikes` 리뷰 좋아요

| 필드 | 타입 | 저장하는 값 |
| --- | --- | --- |
| `_id` | ObjectId / PK | MongoDB가 생성한 좋아요 기록 번호 |
| `userId` | string / REF | 좋아요를 누른 개인의 `users._id` |
| `reviewId` | string / REF | 서버 내부의 `reviews._id` |
| `target` | string | `HOSPITAL` 또는 `DOCTOR`. 통합 리뷰의 하트도 대상별로 구분한다. |
| `createdAt` | date | 회원이 하트를 누른 시각. 해제 후 다시 누르면 새 기록을 만든다. 개인의 좋아요 목록에서는 `likedAt`으로 제공한다. |

앱 시작 시 `member_review_target_v1` 고유 인덱스가 이 컬렉션을 생성하고 동일 회원·리뷰·대상 조합의 중복 저장을 방지한다. `member_likes_recent_v1`은 회원 ID, 좋아요 시각 역순, 내부 ID 역순으로 본인의 좋아요 기록을 조회한다. 좋아요를 추가·해제하거나 개인이 탈퇴할 때 연결과 대상별 좋아요 수를 한 트랜잭션에서 변경한다. 개인 탈퇴 후에도 이미 공개한 후기와 별점은 남는다. 등록이 종료된 병원은 개인 리뷰 내역에서 예약 당시 이름과 함께 표시하며, 기존 좋아요는 해제할 수 있다.

<a id="social-support"></a>

## 7. 소셜·연락처 인증 임시 데이터

소셜 인증 4개와 연락처 인증 4개 컬렉션은 회원 목록이 아니라 인증 중 필요한 임시 정보다. 소셜 가입 대기에는 이름·이메일·전화번호를 저장하지 않는다. 연락처 인증 요청·증명에는 검증 대상 연락처를 만료 시각까지 보관하고, 가입 완료 후 회원 연락처는 `users`에 저장한다.

<a id="social_signups"></a>

### `social_signups` — 소셜 인증 후 가입을 기다리는 임시 정보

처음 카카오·구글로 로그인했지만 아직 이름·이메일·전화번호 입력을 마치지 않은 상태다. 이때는 `users`에 회원을 만들지 않는다. 가입 완료 시 새 회원 UUID를 만들어 `users`에 저장하고 임시 문서를 삭제한다.

| 필드 | 타입 | 쉬운 설명 | 예시·저장 조건 |
|---|---|---|---|
| `_id` | string | 가입 대기 건의 임시 고유번호(PK). 정식 회원번호와 다르다. | `signup_` + UUID |
| `authProvider` | string | 어느 소셜 서비스로 인증했는지. | `GOOGLE` / `KAKAO` |
| `socialSubject` | string | 해당 서비스의 계정 고유번호. | 가상의 카카오 번호 `123456` |
| `socialIdentity` | string | 서비스 이름과 고유번호를 합친 값. 동일 소셜 계정의 가입 대기를 하나로 유지한다. | `KAKAO:123456` |
| `tokenVersion` | int | 가입 대기 인증의 버전. 같은 계정으로 새로 인증하면 증가하여 이전 가입 토큰을 무효화한다. | 첫 대기 생성은 `1`, 다시 인증하면 `2` |
| `createdAt` | date | 이 가입 대기 문서가 처음 만들어진 시각. | 다시 인증해도 최초 생성 시각 유지 |
| `expiresAt` | date | 가입 대기 인증이 끝나는 시각. | 마지막 소셜 인증 후 30분 |

- `socialIdentity`는 단독 유일키(`social_signup_identity_v1`)다.
- `expiresAt`에는 TTL 인덱스(`social_signup_expiry_v1`)가 있다. 가입 완료·가입 대기 중 로그아웃 때도 삭제한다.
- 이름·이메일·전화번호·비밀번호는 이 컬렉션에 저장하지 않는다.
- 코드의 `registrationPending`은 다음 로그인 단계에 전달하는 메모리상의 표시이며, 이 컬렉션에 저장되는 필드는 아니다.

<a id="oauth_authorization_requests"></a>

### `oauth_authorization_requests` — 소셜 로그인 왕복 과정의 임시 확인 정보

사용자가 메디픽에서 구글·카카오로 이동했다가 돌아올 때, 처음 요청한 브라우저의 로그인 요청이 맞는지 확인한다. OAuth는 외부 계정으로 인증하는 절차를 뜻한다.

| 필드 | 타입 | 쉬운 설명 | 예시·저장 조건 |
|---|---|---|---|
| `_id` | string | OAuth 요청의 `state`를 SHA-256으로 해시한 고유번호(PK). | 임의 확인값의 해시. 원문은 표에 적지 않는다. |
| `bindingHash` | string | 로그인을 시작한 브라우저와 돌아온 브라우저가 같은지 확인하는 쿠키값의 해시. | 브라우저 확인용 해시 |
| `provider` | string | 인증을 진행하는 소셜 서비스. | 이 컬렉션에서는 소문자 `google` / `kakao` |
| `authorizationUri` | string | 사용자를 보내는 소셜 서비스의 인증 페이지 주소. | 해당 제공자의 OAuth 인증 URL |
| `clientId` | string | 소셜 개발자 설정에 등록된 메디픽 앱 식별자. | 실제 발급 값은 문서에 기재하지 않는다. |
| `redirectUri` | string | 인증 완료 후 메디픽으로 돌아오는 주소. | `/login/oauth2/code/google`로 끝나는 콜백 URL |
| `scopes` | array(string) | 해당 요청에서 요구한 인증 범위 목록. | 요청 구성에 따른 범위 문자열 목록 |
| `parameters` | object | 제공자에게 함께 보내는 필요한 추가 인증 옵션. | 허용된 문자열 키만 저장 |
| `attributes` | object | 인증 검증·탈퇴 재인증에 필요한 내부 값. | 아래 중첩 필드 참고 |
| `expiresAt` | date | 요청이 끝나는 시각. | 생성 후 5분 |

`parameters`와 `attributes` 내부에는 다음 필드 중 필요한 것만 저장된다. 모두 `string`이다.

| 경로 | 쉬운 설명 |
|---|---|
| `parameters.nonce` | 인증 응답이 이번 요청에 해당하는지 확인하는 값 |
| `parameters.code_challenge` | 인증 코드를 가로채서 사용하는 것을 막기 위한 확인값 |
| `parameters.code_challenge_method` | 위 확인값을 생성하는 방식 |
| `parameters.prompt` | 로그인 화면이나 계정 선택 화면을 다시 보여 달라는 요청. 탈퇴 재인증에서는 카카오 `login`, 구글 `select_account` 사용 |
| `attributes.nonce` | 서버가 인증 응답을 검증할 때 사용하는 nonce 값 |
| `attributes.code_verifier` | 위 code challenge와 짝을 이루는 서버 측 확인값 |
| `attributes.withdrawal_user_id` | 탈퇴 재인증을 시작한 `users._id`. 일반 로그인에는 없다. |
| `attributes.withdrawal_identity` | 탈퇴하려는 회원의 `socialIdentity` |
| `attributes.withdrawal_version` | 탈퇴 시작 시점의 `tokenVersion`을 문자열로 저장한 값 |

콜백을 처리할 때 조회와 삭제를 함께 하므로 완료된 요청은 재사용할 수 없다. `expiresAt` TTL 인덱스는 `oauth_authorization_expiry_v1`이다. 이 컬렉션에 제공자의 액세스 토큰·프로필 정보·원본 브라우저 쿠키값을 저장하지 않는다.

<a id="social_login_tickets"></a>

### `social_login_tickets` — 소셜 인증 결과를 로그인 토큰으로 교환하는 일회용 티켓

소셜 인증 콜백 뒤 프런트엔드가 로그인 토큰을 받는 짧은 연결 단계다. 회원이거나 가입 대기 중인 대상을 가리킬 수 있다.

| 필드 | 타입 | 쉬운 설명 | 예시·저장 조건 |
|---|---|---|---|
| `_id` | string | 임의 발급한 교환 티켓의 SHA-256 해시(PK). | 티켓 원문 대신 해시 저장 |
| `userId` | string | 티켓을 받을 대상의 ID. 아래 `signupPending`에 따라 연결 대상이 달라진다. | `users._id` 또는 `social_signups._id` |
| `tokenVersion` | int | 티켓 생성 당시 대상의 인증 버전. 교환 시 현재 버전과 비교한다. | `0`, `1` 등 |
| `signupPending` | bool | 가입 대기 티켓인지. | `false`: 회원 로그인 / `true`: 추가 정보 입력 단계 |
| `expiresAt` | date | 티켓 사용 가능 시간이 끝나는 시각. | 생성 후 60초 |

`signupPending=false`이면 `userId → users._id`, `true`이면 `userId → social_signups._id`다. 두 컬렉션을 동시에 가리키는 뜻이 아니다. 교환할 때 문서를 삭제해 한 번만 사용할 수 있다. TTL 인덱스는 `social_login_ticket_expiry_v1`이다.

<a id="social_withdrawal_proofs"></a>

### `social_withdrawal_proofs` — 소셜 회원의 탈퇴 재인증 확인서

기존 소셜 OAuth 탈퇴 경로에서 같은 소셜 계정으로 다시 인증한 사실을 짧게 보관한다. 재인증만으로 탈퇴하지 않으며 최종 확정에는 이 확인서와 별도의 `WITHDRAWAL` 문자 인증 증명을 함께 요구한다. 현재 개인 탈퇴 화면은 등록 휴대전화 문자 인증을 사용하는 공통 `/api/members/me` 경로로 처리할 수 있다.

| 필드 | 타입 | 쉬운 설명 | 예시·저장 조건 |
|---|---|---|---|
| `_id` | string | 임의 발급한 탈퇴 확인서 값의 SHA-256 해시(PK). | 확인서 원문 대신 해시 저장 |
| `userId` | string | 탈퇴하려는 회원번호. | `users._id` 논리 참조 |
| `socialIdentity` | string | 재인증한 소셜 계정. 원래 가입한 계정과 같은지 확인한다. | `KAKAO:123456` |
| `tokenVersion` | int | 재인증 당시 회원의 로그인 버전. 중간에 로그인 상태가 바뀌었는지 확인한다. | 회원의 현재 `tokenVersion` |
| `expiresAt` | date | 확인서 사용 가능 시간이 끝나는 시각. | 생성 후 5분 |

확정할 때 한 번 사용하고 삭제한다. 새 탈퇴 인증 시작·탈퇴 취소·회원 삭제 때도 정리한다. TTL 인덱스는 `social_withdrawal_proof_expiry_v1`이다. 관리자(`ADMIN`)는 이 회원 탈퇴 흐름을 사용할 수 없다.

<a id="contactVerificationChallenges"></a>

### `contactVerificationChallenges` — 이메일 인증번호 확인 요청

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `_id` | string / PK | 무작위 `challengeId`의 SHA-256 해시 |
| `purpose`, `channel` | string | `SIGNUP` 또는 `EMAIL_CHANGE`, 채널은 `EMAIL` |
| `contact` | string | 소문자로 정규화한 검증 대상 이메일 |
| `userId`, `tokenVersion` | string, int | 익명 가입은 빈 ID·0, 소셜 가입은 임시 가입 ID·버전, 이메일 변경은 회원 ID·버전 |
| `codeHash` | string | `challengeId + ":" + 6자리 코드`의 SHA-256 해시. 코드 원문은 저장하지 않음 |
| `attempts` | int | 코드 확인 시도 횟수. 최대 5회 |
| `createdAt`, `expiresAt` | date | 발급 시각과 5분 뒤 만료 시각 |

같은 목적·연락처·회원의 코드를 다시 발급하면 이전 요청은 지운다. 코드 확인 성공 시 요청을 한 번 소모하고 다음 인증 증명을 발급한다. SMTP 전송에 실패하면 해당 요청을 제거한다.

<a id="contactVerificationProofs"></a>

### `contactVerificationProofs` — 최종 작업용 일회용 인증 증명

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `_id` | string / PK | 무작위 `verificationToken`의 SHA-256 해시 |
| `purpose` | string | `SIGNUP`, `EMAIL_CHANGE`, `PASSWORD_CHANGE`, `WITHDRAWAL`, `PASSWORD_RESET`, `LOGIN_ID_RECOVERY` |
| `channel` | string | `EMAIL` 또는 `PHONE` |
| `contact` | string | 정규화 이메일 또는 국내 형식 휴대전화 |
| `userId`, `tokenVersion` | string, int | 증명을 사용할 회원·임시 가입·익명 범위 및 버전 |
| `createdAt`, `expiresAt` | date | 발급 시각과 10분 뒤 만료 시각 |

모든 범위 필드와 만료를 일치 조건으로 조회하며 최종 가입·이메일 변경·비밀번호 변경/재설정·탈퇴 트랜잭션 안에서 삭제한다. 다른 목적, 연락처, 회원 또는 이전 버전의 증명은 사용할 수 없다. 작업이 실패하면 증명 삭제도 롤백되므로 유효 시간 안에 다시 시도할 수 있다. 회원 삭제 때 그 회원의 나머지 증명도 정리한다. 화면의 인증 완료 상태만으로는 서버 검증을 대신할 수 없다.

아이디 찾기의 `LOGIN_ID_RECOVERY` 증명은 익명 범위(`userId:""`, `tokenVersion:0`)에 인증한 전화번호를 묶는다. 이름 대조 전에 한 번 소모하며 이름 불일치에도 복구하지 않는다. 회원정보를 변경하는 위 작업과 달리 조회 시도 자체가 증명 사용 단위다. 기존 컬렉션을 재사용하며 별도 계정 복구 컬렉션은 추가하지 않는다.

<a id="contactVerificationLimits"></a>

### `contactVerificationLimits` — 이메일 발송·아이디 찾기 제한

15분 구간 문서는 `_id=window:` 뒤에 범위(이메일 또는 요청 IP)·구간 번호의 SHA-256 해시를 붙이고 `count`, 구간 끝의 `expiresAt`을 저장한다. 이메일별 5회, IP별 20회까지 조건부 원자 증가한다. 원본 IP를 저장하지 않는다.

아이디 찾기 증명 발급도 같은 구간 제한을 사용한다. `login-id-recovery:`와 전화번호로 구분한 범위를 해시해 전화번호별 15분 구간 최대 5회를 허용한다. Firebase 인증 토큰 재사용 방지 기록과 증명 발급이 성공할 때 제한 횟수도 함께 반영한다.

재발송 간격 문서는 `_id=cooldown:` 뒤에 이메일 해시를 붙이고 `availableAt`(60초 뒤), `expiresAt`(15분 뒤)을 저장한다. 이 컬렉션은 인증 완료 증명이 아니며 제한 초과 시 429를 반환한다.

<a id="phoneVerificationReceipts"></a>

### `phoneVerificationReceipts` — Firebase 인증 토큰 재교환 방지

서버가 Firebase 문자 인증 토큰을 검증한 뒤 `_id=SHA-256(subject + ":" + auth_time)`와 15분 뒤 `expiresAt`만 저장한다. 동일 Firebase 사용자·인증 시각으로 여러 메디픽 인증 증명을 발급하지 못하도록 `_id` 중복을 차단한다. 이 기록 생성과 인증 증명 발급은 같은 트랜잭션이다. Firebase ID 토큰 원문, SMS 코드, 제공자 세션 토큰을 DB에 저장하지 않는다.

위 연락처 인증 4개 컬렉션 모두 `expiresAt`에 `expireAfterSeconds:0`인 `contact_verification_expiry_v1` TTL 인덱스가 있다. 만료 시각은 서버도 직접 비교하며 TTL 정리가 끝날 때까지 기다리지 않는다. 이메일·SMS 환경 설정과 실제 발송 검증 범위는 [백엔드 안내](../backend/README.md#개인-이메일문자-인증-설정)를 참고한다.

<a id="lifecycle"></a>

## 8. 데이터가 생기고 사라지는 흐름

### 예약을 저장할 때 함께 바뀌는 것

| 사용자 동작 | 함께 처리하는 데이터 |
| --- | --- |
| 예약 생성 | `timeSlots` 자리 확보 → `reservations` 생성 → `requests` 성공 응답과 `reservationEvents` 생성 이력 저장 |
| 예약 변경 | 새 시간 자리 확보 → 기존 시간 자리 반환 → 예약 갱신 → 요청 결과·변경 이력 저장 |
| 예약 취소 | 예약을 `CANCELED`로 변경 → 자리 반환 → 요청 결과·취소 이력 저장 |
| 병원 진료 완료 | 자기 병원 소속 확인 → 예약을 `COMPLETED`로 변경·완료 시각·처리자 기록 → 요청 결과·완료 이력 저장. 자리 수는 유지 |
| 방문 리뷰 등록 | 예약 소유자·완료 상태·7일 기한·대상별 작성 여부 확인 → `reviews` 문서 생성과 `reservations`의 해당 작성 표시를 함께 저장 |
| 하트 등록·해제 | `reviewLikes`의 회원·리뷰·대상 조합을 추가 또는 삭제하고 같은 트랜잭션에서 해당 대상의 좋아요 수를 변경 |
| 회원 삭제 | `RESERVED` 예약 취소·자리 반환 → 회원과 관련 임시 기록 삭제 → 완료 상태·과거 예약·이력 보존 |
| 관리자 병원 회원 삭제 | 계정·등록 일치 확인 → 병원의 `RESERVED` 예약 취소·자리 반환·의료진 비활성·일정 폐쇄 → 계정·등록·관련 인증 자료 삭제 → 병원 표시 정보와 예약·의료진·일정·이력 보존 |
| 병원 가입 | `hospitalBusinessClaims` 공통 문서 갱신·중복 검사 → `users` 병원 계정 + `hospitals` 병원 문서 생성 → `hospitalSignupVerifications` 소모 |
| 의료진 등록·수정 | `doctors` 저장 → 활성 의료진 기준으로 등록 병원의 진료과 목록 갱신 |

이 작업들은 **트랜잭션**으로 묶는다. 중간에 실패하면 앞에서 바꾼 내용도 되돌려, 예약은 없는데 자리만 줄어드는 상태를 막는다. MongoDB Atlas 또는 트랜잭션을 지원하는 replica set 구성이 필요한 이유다.

### 회원·인증의 흐름

1. **일반 가입:** 이메일·문자 인증 → 인증된 전화번호가 기존 개인 회원과 일치하면 가입 방식과 로그인 안내 → 최종 입력·연락처 중복 및 두 `SIGNUP` 인증 증명 확인 → `users` 생성과 두 증명 소모를 같은 트랜잭션에서 처리 → 로그인 토큰 발급.
2. **첫 소셜 가입:** OAuth 요청 저장 → 외부 계정 인증 → `social_signups` 생성 → 60초 티켓 교환 → 이름·이메일·전화번호 입력 → 이메일·문자 인증 및 중복 검사 → `users` 생성·두 인증 증명 소모·가입 대기 삭제를 하나의 트랜잭션으로 처리.
3. **기존 소셜 로그인:** 같은 `socialIdentity`의 가입 완료 회원을 찾아 일회용 티켓을 통해 로그인. 소셜 계정의 이름·이메일을 새로 회원정보로 덮어쓰지 않는다.
4. **로그아웃·비밀번호 변경/재설정·이메일 변경:** 회원 `tokenVersion`을 올려 이전 로그인 토큰을 무효화한다. 개인 비밀번호 변경/재설정은 문자 인증, 이메일 변경은 새 주소의 이메일 인증 증명을 같은 트랜잭션에서 소모한다. 비밀번호 변경/재설정으로 소셜 계정에 로컬 비밀번호를 만들지 않는다. 관리자·병원 비밀번호 변경은 기존 비밀번호 확인 흐름을 유지한다.
5. **탈퇴·관리자 회원 삭제:** 개인 탈퇴는 `WITHDRAWAL` 문자 인증을 요구하고 LOCAL은 현재 비밀번호도 확인한다. `users`를 삭제하고 활성 예약을 취소한다. 회원의 `requests`, `social_login_tickets`, `social_withdrawal_proofs`, `contactVerificationProofs`도 삭제한다. 증명 소모·삭제·예약 처리를 한 트랜잭션으로 묶는다. 관리자 삭제는 `USER`와 `HOSPITAL`을 대상으로 하며 `ADMIN`은 보호한다. 병원 삭제는 위의 등록·의료진·일정 정리와 병원 예약 취소도 함께 처리한다. 예약 문서와 예약 변경 이력은 보관하므로 과거 예약의 `userId`·이벤트의 `actorId`에 대응하는 현재 회원이 없을 수 있다.
6. **병원 가입:** 사업자번호 조회 → 공단 사업장과 심평원 기본 API 후보 대조 → 가입 가능한 병원이 두 곳 이상일 때만 병원 선택 → 15분 확인값 발급 → 사업자번호·비밀번호로 가입. 가입 가능한 병원이 한 곳이면 선택 없이 바로 확인한다. 가입 완료 후보를 제외하기 전 검증된 병원이 두 곳 이상일 때만 같은 사업자번호의 병원별 계정을 허용하며 같은 병원은 항상 계정 하나로 제한한다. 병원명·주소·우편번호·전화번호는 서버에서 확정하고 이메일·소셜 가입은 사용하지 않는다.
7. **병원 로그인·관리:** 사업자번호의 가입 병원 목록 조회 → 한 곳이면 자동 선택, 여러 곳이면 병원 선택 → 선택한 병원 계정의 비밀번호와 활성 등록 확인 순서다. 기존 로그인 요청에서 병원 ID를 생략하면 활성 계정이 한 개일 때만 허용한다. 모든 관리 요청에서 로그인 계정과 등록 병원의 연결을 다시 확인한다. 병원 본인 탈퇴는 현재 비밀번호로 확인하고 계정·등록 제거와 예약 정리를 함께 처리한다. 개인용 가입·문자 인증 규칙은 기존 `USER` 기준으로 유지한다.
8. **아이디 찾기:** `LOGIN_ID_RECOVERY` 문자 인증 → 증명을 한 번 소모하고 이름·전화번호 대조 → 일반 가입의 아이디 또는 카카오·구글 가입 방법 반환. 이름 불일치에도 증명은 다시 사용할 수 없으며 로그인 토큰을 발급하지 않는다.

TTL은 만료 문서를 MongoDB가 백그라운드에서 정리하는 기능이다. 정확히 만료 시각에 물리적으로 삭제된다는 뜻은 아니다. 인증 코드는 `expiresAt`도 직접 비교하므로, 정리가 조금 늦어져도 만료된 인증을 사용할 수 없다. `users` 자체에는 TTL이 없다.

<a id="operations"></a>

## 9. 운영 규칙과 코드 위치

### 왜 저장소를 여러 개로 나눴는가?

| 나눈 부분 | 현재 구조에서 얻는 이점 |
| --- | --- |
| 병원 기본 정보와 상세 캐시 | 가입한 병원 기본정보는 검색에 쓰고, 실제로 선택한 병원만 상세 API를 조회·재사용한다. |
| 가입 완료 회원과 소셜 가입 대기 | 인증만 하고 추가 입력을 끝내지 않은 사람을 정식 회원 목록에 넣지 않는다. |
| 현재 예약과 변경 이력 | 현재 상태를 읽기 쉽게 유지하면서 이전 변경 과정도 남길 수 있다. |
| 예약과 중복 요청 기록 | 같은 요청이 재전송되어도 자리를 두 번 차지하지 않게 한다. |
| 임시 인증 정보와 회원 정보 | 60초·5분·30분처럼 수명이 다른 자료를 각각 정리한다. |

회원·병원·의료진·시간표·예약이 서로 연결되고, 보조 컬렉션이 인증·재시도·API 결과 재사용을 지원한다.

### 수집과 보관 원칙

- 병원 기본정보는 가입 시 조회 결과에서 선택한 한 건을 저장한다. 가입 전에 받은 외부 후보는 15분 확인 자료에만 남긴다.
- 상세 3종은 필요할 때 조회하고 완전한 결과를 1시간 재사용한다.
- 기존 웹 추천 근거 캐시는 24시간이며 현재 DB 기반 상담은 이 경로를 호출하지 않는다.
- 증상 원문과 상담 대화 이력은 기본 저장하지 않는다. 위치를 입력해 계산에 사용하더라도 정밀 위치를 DB에 보관하지 않는다.
- 회원 비밀번호 원문과 구글·카카오의 액세스/리프레시 토큰을 회원 문서에 저장하지 않는다.
- 병원 가입용 공단·심평원 기본 API 키는 서버 환경변수 `COMWEL_API_KEY`·`HIRA_HOSPITAL_KEY`로 보관하며 DB 병원 문서나 브라우저에 넣지 않는다.
- 회원 탈퇴 시 활성 예약 취소와 자리 반환을 함께 처리하고, 과거 예약·이력은 기존 보관 정책에 따라 유지한다.

기존 병원 데이터 전환은 [병원 정보 저장과 전환](hospital-catalog.md), 추천 기준과 제한은 [추천 흐름 문서](recommendations.md)를 참고한다.

<details>
<summary>기존 데이터 보정·동시 처리 등 구현 세부사항</summary>

<a id="schemaMigrations"></a>

`schemaMigrations`는 `_id`에 보정 버전(`user-member-contacts-v1`, `hospital-detail-schema-v1`), `status`에 `RUNNING`·`COMPLETE`·`FAILED`를 저장한다. 실행 중에는 `owner`, `startedAt`, `leaseUntil`로 동시 서버의 중복 실행을 막고, 성공한 뒤에만 `completedAt`과 완료 상태를 기록한다. 완료 기록에는 TTL을 두지 않는다. 실패한 작업은 재시도하며, 중단된 서버의 2분 임대가 만료되면 다른 서버가 이어서 재실행할 수 있다. 보정 자체도 재실행해도 안전해야 하며 완료 기록을 임의로 지우지 않는다.

완료된 버전은 다음 시작부터 전체 자료 조회를 건너뛴다. 최초 병원 상세 보정은 필요한 필드만 읽고 BASIC 출처를 한 번 조회해 병원별 묶음으로 재사용한다. 회원 최초 보정은 연락처 형식·중복을 먼저 검사하고, 검사 이후 값이 바뀌면 덮어쓰지 않고 재시도하도록 실패한다. 필수 unique·TTL 인덱스는 계속 확인하며 신규 가입·이메일 변경도 정규화와 중복 방지를 유지한다.

수동 변경·자료 가져오기 이후에는 별도 검증 과정에 `MIGRATIONS_AUDIT_MEMBER_CONTACTS=true`를 사용해 전체 회원 연락처를 읽기 전용으로 검사할 수 있다. 기본값은 `false`이며, 검사에서 잘못된 형식·중복·보정되지 않은 필드를 발견하면 준비 완료를 중단한다. 정상 검증 후에는 다시 `false`로 둔다. 00시 공공 정보 갱신과 요청 시 상세 캐시 갱신은 이 보정 완료 기록과 독립적으로 계속 실행한다.

신규 개인 일반·소셜 가입에는 이메일과 전화번호를 모두 요구한다. 병원 가입에는 이메일을 요구하지 않고 병원 전화번호도 심평원 기본정보에 없으면 빈칸으로 둔다. 이전 회원의 누락된 값은 임의로 만들지 않는다. 존재하는 유효한 개인 연락처에만 `memberIdentityClaimed`를 적용하며 이메일만 있는 기존 관리자도 이메일 중복 검사 대상이다.

전화번호·이메일의 두 유일 인덱스를 준비한 후 구형 이름+전화번호 조합 인덱스 `user_name_phone_v1`을 제거한다. 이름은 중복 가입 차단이나 가입 방식 안내 조건에 사용하지 않는다. 가입 방식 안내는 서버가 `SIGNUP` 문자 인증으로 확인한 번호와 가입 완료 개인 회원의 전화번호가 일치하는 경우에만 제공한다.

병원 인덱스 전환은 앱 시작 시 수행한다. 사업자번호·상태 조회용 `hospital_registration_business_status_v2`, `users`의 병원별 유일 인덱스 `user_hospital_id_v1`, 역할·사업자번호 조회용 `user_hospital_business_v1`과 동시 가입 제어 컬렉션을 먼저 준비한 뒤 기존 사업자번호 유일 인덱스 `hospital_registration_business_v1`을 제거한다. 병원 등록 `_id`와 계정번호의 유일 제약은 유지한다. 기존 병원 계정의 `loginId`, 비밀번호, 소속은 바꾸지 않으며 새 계정만 병원 ID를 포함한 내부 아이디를 사용한다.

개인 일반 회원 비밀번호 변경은 기존 `passwordHash`와 `tokenVersion`을 함께 조건으로 검사하고, 문자 인증 증명 소모·새 BCrypt 해시 저장·버전 증가를 같은 트랜잭션으로 처리한다. 새 JWT를 반환하고 이전 버전 토큰을 거절한다.

구형 `users`에 남아 있는 미완료 소셜 USER 자료는 버전별 최초 회원 보정 때 가입 대기 저장소로 옮긴다. 예약·요청·이벤트 참조가 있거나 완료 회원의 연락처가 중복되면 자동 삭제·병합하지 않고 시작을 중단해 데이터를 보존한다. 데이터 이전 전에는 백업과 기존 상태 확인이 필요하다.

소셜 가입 완료는 정식 회원 생성과 가입 대기 삭제를 하나의 트랜잭션으로 처리한다. 관리자 회원 목록에는 가입 완료 회원만 표시한다.

소셜 탈퇴 재인증의 회원·제공자 식별자·버전은 OAuth 요청의 서버 속성에 묶는다. 확인서 원문은 HttpOnly 쿠키로 전달하며 URL에 넣지 않는다. 탈퇴 확정 때 OAuth 확인서와 별도 문자 인증 증명 소모, 회원 삭제를 같은 트랜잭션으로 처리한다. ADMIN은 일반 회원 탈퇴·삭제 대상이 아니다.

예약 변경과 회원 삭제가 겹치면 `users.bookingVersion`을 사용하는 공통 문서 갱신에서 충돌을 감지한다. 트랜잭션에 실패하면 회원·예약·자리 수를 함께 되돌린다. 삭제된 회원의 토큰은 현재 회원 조회에서 거절한다.

병원 삭제와 신규 예약·병원 관리 작업이 겹치면 의료진·일정 및 병원 등록 문서의 공통 쓰기로 충돌을 감지한다. 재시도에서는 삭제된 등록과 비활성 의료진을 확인해 새 예약·관리를 거절한다. 관리자 화면은 개인 회원과 병원 회원을 분리해 표시한다.

자동 검증은 별도 로컬 MongoDB replica set의 테스트 DB를 사용한다. 운영 Atlas와 실제 소셜 계정은 테스트 DB와 구분한다.

</details>

### 구현을 확인할 파일

| 확인할 내용 | 코드 |
| --- | --- |
| 회원가입·로그인·프로필 완료·이메일/비밀번호 변경·재설정 | [AuthService.java](../backend/src/main/java/kr/dmu/hospital/auth/AuthService.java) |
| 병원 가입·로그인·사업자번호 대조 | [HospitalAccountService.java](../backend/src/main/java/kr/dmu/hospital/auth/HospitalAccountService.java), [ComwelClient.java](../backend/src/main/java/kr/dmu/hospital/auth/ComwelClient.java), [HospitalBusinessMatch.java](../backend/src/main/java/kr/dmu/hospital/auth/HospitalBusinessMatch.java) |
| 이메일·문자 인증 요청과 일회용 증명 | [ContactVerificationService.java](../backend/src/main/java/kr/dmu/hospital/auth/ContactVerificationService.java), [FirebasePhoneVerifier.java](../backend/src/main/java/kr/dmu/hospital/auth/FirebasePhoneVerifier.java), [VerificationMailSender.java](../backend/src/main/java/kr/dmu/hospital/auth/VerificationMailSender.java) |
| 회원 중복 방지 인덱스와 인증 TTL | [UserIndexes.java](../backend/src/main/java/kr/dmu/hospital/auth/UserIndexes.java) |
| DB 보정 버전·완료 기록과 재시도 | [DatabaseMigrations.java](../backend/src/main/java/kr/dmu/hospital/common/DatabaseMigrations.java) |
| 입력 정보 정규화와 중복 안내 | [MemberIdentity.java](../backend/src/main/java/kr/dmu/hospital/auth/MemberIdentity.java), [MemberIdentityConflict.java](../backend/src/main/java/kr/dmu/hospital/auth/MemberIdentityConflict.java) |
| 소셜 가입 대기와 로그인 티켓 | [SocialSignups.java](../backend/src/main/java/kr/dmu/hospital/auth/SocialSignups.java), [SocialLoginTickets.java](../backend/src/main/java/kr/dmu/hospital/auth/SocialLoginTickets.java) |
| OAuth 왕복 검증과 소셜 탈퇴 | [MongoAuthorizationRequests.java](../backend/src/main/java/kr/dmu/hospital/auth/MongoAuthorizationRequests.java), [SocialWithdrawalService.java](../backend/src/main/java/kr/dmu/hospital/auth/SocialWithdrawalService.java) |
| 회원 삭제와 관련 데이터 정리 | [MemberService.java](../backend/src/main/java/kr/dmu/hospital/member/MemberService.java) |
| 병원 기본 검색과 상세 캐시 병합 | [HospitalCatalog.java](../backend/src/main/java/kr/dmu/hospital/integration/HospitalCatalog.java), [HospitalService.java](../backend/src/main/java/kr/dmu/hospital/integration/HospitalService.java) |
| 등록 병원 기본정보 갱신·실패 재시도 | [refresh-registered-hospitals.mjs](../scripts/refresh-registered-hospitals.mjs), [registered-hospital-schedule.mjs](../scripts/registered-hospital-schedule.mjs), [fetch-registered-hospital-basics.py](../scripts/fetch-registered-hospital-basics.py) |
| 병원 기본·상세 인덱스 | [HospitalCatalogIndexes.java](../backend/src/main/java/kr/dmu/hospital/integration/HospitalCatalogIndexes.java), [HospitalIndexes.java](../backend/src/main/java/kr/dmu/hospital/integration/HospitalIndexes.java) |
| 웹 추천 근거와 상담 사용량 | [HospitalExpertiseSearchService.java](../backend/src/main/java/kr/dmu/hospital/integration/HospitalExpertiseSearchService.java), [ChatUsageLimiter.java](../backend/src/main/java/kr/dmu/hospital/integration/ChatUsageLimiter.java) |
| 현재 AI 상담의 허용 조회 도구·본인 진료 이력 | [ChatTools.java](../backend/src/main/java/kr/dmu/hospital/integration/ChatTools.java), [ChatVisitHistoryService.java](../backend/src/main/java/kr/dmu/hospital/integration/ChatVisitHistoryService.java) |
| 병원 의료진·일정 관리, 개인·병원 예약 권한·이력 | [BookingService.java](../backend/src/main/java/kr/dmu/hospital/booking/BookingService.java), [HospitalManagementController.java](../backend/src/main/java/kr/dmu/hospital/booking/HospitalManagementController.java), [BookingIndexes.java](../backend/src/main/java/kr/dmu/hospital/booking/BookingIndexes.java) |
| 가입 병원 기본 API 후보 조회 | [HospitalSignupCandidates.java](../backend/src/main/java/kr/dmu/hospital/auth/HospitalSignupCandidates.java), [HiraClient.java](../backend/src/main/java/kr/dmu/hospital/integration/HiraClient.java) |
| 진료과 코드표 | [Departments.java](../backend/src/main/java/kr/dmu/hospital/integration/Departments.java) |
| 방문 리뷰 입력, 대상별 평균과 개수 | [VisitReviewInput.java](../backend/src/main/java/kr/dmu/hospital/booking/VisitReviewInput.java), [ReviewRatings.java](../backend/src/main/java/kr/dmu/hospital/booking/ReviewRatings.java) |

API 응답과 서비스 구성은 [API 계약](api-contract.md)과 [아키텍처](architecture.md)에서 확인할 수 있다. 운영 DB의 반영 상태와 검증 결과는 해당 배포 PR에 기록한다.
