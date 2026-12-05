# 배포와 운영

GitHub 저장소 `medipick-dev/MediPick`을 사용하고, **김도형의 Vercel 프로젝트에서 프론트와 Java 백엔드를 함께 운영**합니다. 운영 대상은 [medi-pick.vercel.app](https://medi-pick.vercel.app)입니다. 저장소는 조직 이전과 이름 변경 후에도 같은 ID와 커밋·PR 이력을 유지합니다.

버전별 운영 반영은 해당 PR·Actions·Vercel 배포 결과에서 확인합니다. 서버 환경변수는 Vercel Production, 배포·병원 갱신용 비밀값은 GitHub Actions에서 각각 관리합니다. 소셜 로그인은 공급자 콘솔에 운영 callback이 등록된 상태에서 승인된 시험 계정으로 검증합니다.

## Vercel 프로젝트 설정

| 항목 | 적용 값 |
| --- | --- |
| 소유 scope / 프로젝트 | `0381kdh-8885` / `medipick` |
| 소스 저장소 | `medipick-dev/MediPick` |
| 운영 브랜치·배포 방식 | `main`에서 검증한 커밋을 `develop`에 동기화하고 GitHub Actions에서 Vercel CLI로 배포 |
| Root Directory | 기존 `frontend` 대신 저장소 루트: 입력란 비우기 |
| 프로젝트 Build / Install / Output | 기존 정적 사이트 override를 해제하고 저장소 설정 사용 |
| 배포 구성 | 저장소 루트 [vercel.json](../vercel.json)의 `services` |
| frontend service | `frontend/`, Vite, `npm ci`, `npm run build`, `dist` |
| backend service | `backend/`, Container Runtime, [Dockerfile](../backend/Dockerfile) |
| 백엔드 실행 지역 | 루트 `vercel.json`에 서울 `icn1` 지정. DB 클러스터 지역은 Atlas 설정에서 확인 |
| 운영 주소 | `https://medi-pick.vercel.app` |

`frontend/vercel.json`만 읽는 기존 Root Directory 설정을 유지하면 Java 백엔드가 함께 배포되지 않습니다. 루트 설정은 API·OAuth·OpenAPI 경로를 backend, 나머지 경로를 frontend로 전달합니다. `/search`, `/hospitals/{병원 ID}`, `/mypage`, `/auth/social/callback` 등 화면의 직접 접속·새로고침은 SPA 진입점으로 처리합니다. 기존 `/#/…` 링크는 프런트엔드가 쿼리를 보존하여 일반 경로로 전환합니다. 서버용 `/login/oauth2/code/{provider}`는 SPA 경로가 아니며 계속 backend에서 인증을 처리합니다.

Java 21 컨테이너는 `PORT=8080`에 HTTP 서버를 열며 외부 프록시의 HTTPS 정보를 사용합니다. Vercel도 같은 포트로 전달하도록 프로젝트 환경변수에 `PORT=8080`을 설정합니다. 서비스 구성과 Container Runtime은 Vercel Beta 기능이므로 실제 프로젝트의 배포 로그·지원 상태를 확인합니다. [Vercel Container Runtime](https://vercel.com/docs/functions/runtimes/container), [Vercel Services](https://vercel.com/docs/services)

## GitHub 자동 배포 설정

GitHub Actions에서 검사한 커밋을 배포하는 [공식 외부 CI 방식](https://vercel.com/docs/git/external-pipelines)을 사용합니다. 저장소 Settings → Secrets and variables → Actions에 아래 **Repository secrets**를 등록합니다.

| Secret | 값 |
| --- | --- |
| `VERCEL_TOKEN` | `medipick` 프로젝트 배포 권한이 있는 토큰. 발급 시 지정한 만료일을 확인 |
| `VERCEL_ORG_ID` | `0381kdh-8885` scope의 실제 ID (`team_...`), 표시 이름이 아님 |
| `VERCEL_PROJECT_ID` | `medipick`의 프로젝트 ID |

배포 CLI는 저장소 루트의 소스를 업로드하고 Vercel이 두 서비스를 빌드하므로 배포 작업에 DB·OAuth·OpenAI 키를 전달하지 않습니다. 병원 가입 조회에 필요한 공단·심평원 API 키를 포함한 서버 비밀값은 아래 Vercel Production 환경변수에서 관리합니다. 로컬 `.runtime`, `.env`, 의존성·빌드 결과는 [.vercelignore](../.vercelignore)로 업로드에서 제외합니다.

기능 개발과 긴급 수정은 최신 `main`에서 작업 브랜치를 만든 뒤 `main`을 대상으로 PR 한 개를 제출합니다. PR 검사를 통과하면 **Squash and merge**로 병합합니다. GitHub가 부여한 실제 PR 번호와 병합 커밋 SHA로 변경 내용을 추적합니다.

`main` 푸시의 앱 검사 또는 저장소 검사가 끝나면 `Vercel production`이 시작됩니다. **동일한 `main` 푸시 SHA**에서 두 검사의 최신 실행이 모두 성공했는지 확인합니다. 다른 검사가 진행 중이면 변경 없이 종료하고, 그 검사의 완료 이벤트에서 다시 확인합니다. 이미 같은 SHA를 성공적으로 배포했다면 자동 중복 배포는 건너뛰며, 수동 재배포는 허용합니다. [Application checks](../.github/workflows/application-checks.yml) · [Repository checks](../.github/workflows/repository-checks.yml)

최신 `main`이 여전히 그 커밋이면 `develop`을 해당 SHA로 fast-forward하고 같은 워크플로에서 Vercel에 배포합니다. `GITHUB_TOKEN`으로 `develop`을 갱신하면 새 `push` 워크플로가 시작되지 않으므로 배포까지 한 실행에서 처리합니다. [Vercel production](../.github/workflows/vercel-production.yml)

`develop`은 검증된 `main`을 따라갑니다. `develop`에 `main`으로 병합되지 않은 커밋이 있어 fast-forward가 불가능하면 동기화와 배포를 중단합니다. 이때 `git fetch origin` 후 `git log --left-right origin/main...origin/develop`으로 양쪽 고유 커밋을 확인하고 저장소 소유자와 이력을 정리합니다. 워크플로는 강제 푸시를 사용하지 않습니다.

루트 `vercel.json`의 `git.deploymentEnabled=false`는 기존 팀원 프로젝트를 포함한 Vercel 기본 Git 자동 배포를 중지합니다. 기존 배포 사이트는 삭제하지 않으며, 새 운영 배포는 위 Actions의 CLI 명령으로만 실행합니다. 이 설정은 CLI 배포를 막지 않습니다. [Vercel Git 설정](https://vercel.com/docs/project-configuration/git-configuration#turning-off-all-automatic-deployments)

환경변수만 변경한 뒤에는 Actions → Vercel production → Run workflow에서 `main`을 선택합니다. 수동 재배포에도 현재 `main`의 정확한 SHA로 발생한 `main` 푸시에서 `Repository checks`와 `Application checks`가 모두 성공한 기록이 필요합니다. 워크플로 파일과 배포에 필요한 GitHub Actions secrets를 먼저 설정합니다.

자동 배포 토큰이 만료되면 기존 사이트는 유지되지만 새 배포 인증이 실패합니다. Vercel에서 같은 프로젝트 범위의 토큰을 다시 발급해 GitHub의 `VERCEL_TOKEN`만 교체한 뒤 `main` 재배포를 실행합니다.

## 병원 저장소 전환

기존 DB를 사용하는 경우 새 버전 배포 전 가입 병원에 심평원 기본정보를 병합하고 검증합니다. 새 앱이 브리지 상태에서 공개 검색·로그인·예약을 처리하는지 확인한 뒤 최종 컬렉션 이름을 전환합니다. 빈 DB에서는 앱을 시작하고 병원 가입부터 진행할 수 있습니다. [전환 명령과 검증 절차](../docs/hospital-catalog.md#구형-운영-db-전환)

## 등록 병원 기본정보 자동 갱신

[Registered hospital basic refresh](../.github/workflows/hospital-catalog-sync.yml)는 한국시간 매일 **18:00**에 예약합니다. UTC cron은 같은 날 **09:00**이며, `main`의 워크플로가 활성 가입 병원만 갱신합니다. 종전 전국 기본 목록 수집은 재개하지 않습니다. 월~토 지역별 대상과 일요일 실패 재시도 정책은 [갱신 일정](../docs/hospital-catalog.md#등록-병원-기본정보-정기-갱신)을 따릅니다.

이 작업은 사이트 배포와 별도이며 아래 **GitHub Repository secrets**가 필요합니다. Vercel에 같은 이름의 값이 있어도 Actions에 자동 전달되지는 않습니다.

| Secret | 용도 |
| --- | --- |
| `MONGODB_URI` | 통합 저장 구조가 적용된 대상 DB 연결 URI. DB명과 replica set 연결 확인 |
| `HIRA_HOSPITAL_KEY` | 심평원 병원 기본정보 API 조회 인증키 |

계정과 연결된 `storageVersion:2`·`ACTIVE` 병원의 기본정보만 반영하며, 기존 소유자·가입 시점·조회 시각이 달라지면 저장하지 않습니다. 의료진·운영 진료과·일정·예약·리뷰·좋아요는 유지합니다. 실행 기록은 `hospitalImportRuns`의 전용 문서와 21일 TTL로 관리합니다.

한 묶음은 최대 50개 병원·50회 외부 요청으로 제한하고 완료할 때까지 다음 묶음을 순서대로 처리합니다. 대상과 페이지별 진행 위치를 저장하므로 중단 후 재실행하거나 다음 월~토 정기 실행에서 미처리 대상을 이어갑니다. 월~토의 실패·호출 결과 미확인 요청은 즉시 재요청하지 않고 같은 주 일요일에 한 번 재시도합니다. 일요일에는 미요청 병원을 추가하지 않으며 다시 실패하면 다음 정기 요일까지 기존 정보를 유지합니다. 실제 호출 날짜의 API 한도 중단 상태는 모든 예약 날짜의 작업에 공통 적용합니다. 동시 실행은 직렬화하고 기존 실행을 취소하지 않습니다.

Actions 실행의 **Summary**에서 원래 날짜·주차, 묶음 수·반영·실패·요청·재시도 건수와 날짜별 남은 대상을 확인합니다. 실행기는 최대 200묶음·90분 뒤에도 작업이 남으면 `PARTIAL`로 종료하고 진행 기록을 보존합니다. 지역 코드가 누락된 자료는 주소로 보완하고, 시도를 확정하지 못한 건은 `missingRegionCount`로 집계합니다. 자정이 지나도 원래 지역·주차를 유지하며 복구 날짜는 한국시간 날짜 차이 7일 미만만 허용합니다.

수동 복구는 Actions → Registered hospital basic refresh → Run workflow에서 `main`을 선택합니다. `day`와 선택값 `scheduled_date`(YYYY-MM-DD)를 원래 일정에 맞춥니다. `today`는 가장 최근 도래한 18시 일정으로, 당일 18시 전이면 전날을 선택합니다. `today`에 날짜를 함께 주면 그 날짜의 요일을 사용합니다. 미래 날짜·요일 불일치·7일 이상 지난 날짜는 거부합니다. 준비 단계에서 실패해 DB 대상 목록이 없는 작업은 이 방식으로 날짜를 지정해야 복구할 수 있습니다. `dry_run`을 켜면 일정·DB 대상을 읽어 확인하고 병원 API를 호출하거나 병원 정보를 변경하지 않습니다. 관리자용 점검 실행 요약은 저장합니다. 오류 로그에는 안전한 원인 코드와 cron·실행 시각만 남기고 API 키·DB URI·개인정보는 출력하지 않습니다.

관리자는 `/admin/hospital-refreshes`에서 최근 7일의 실행 현황을 조회합니다. 시작·분할 처리 결과는 `hospitalRefreshHistory`의 같은 실행 문서에 갱신하고, [완료 기록 워크플로](../.github/workflows/hospital-refresh-history.yml)가 준비 실패·지역 선택 실패·취소까지 원본 Actions 실행과 대조합니다. 이 워크플로도 기존 `MONGODB_URI` secret을 사용하며 새 secret은 필요하지 않습니다. 요약 기록은 7일 TTL로 정리하고 상세 원문·병원 목록은 저장하지 않습니다. DB 접속이나 GitHub 자체 장애로 기록이 저장되지 않으면 화면에서 완료로 추정하지 않고 해당 Actions 로그를 확인합니다.

## Production 환경변수

비밀 값은 기존에 발급한 값을 **Vercel 프로젝트의 서버 환경변수**로 입력합니다. Git·PR·README·프론트 `VITE_` 변수에 복사하지 않습니다. 로컬 `.env`나 `.runtime` 파일을 Git에 올려 전달하지 않습니다.

| 변수 | 값 또는 용도 |
| --- | --- |
| `MONGODB_URI` | 기존 Atlas의 `MediPick` DB 연결 URI |
| `JWT_SECRET` | 모든 backend 인스턴스가 공유하는 고정된 충분히 긴 비밀값 |
| `APP_FRONTEND_URL` | `https://medi-pick.vercel.app` |
| `APP_BACKEND_URL` | `https://medi-pick.vercel.app` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | 기존 Google 웹 OAuth 클라이언트 |
| `KAKAO_CLIENT_ID`, `KAKAO_CLIENT_SECRET` | 기존 Kakao REST API 키·Client Secret |
| `VITE_KAKAO_MAP_JS_KEY` | 지도용 공개 JavaScript 키. frontend 빌드에 반영하며 서버 비밀값과 구분 |
| `OPENAI_API_KEY` | 기존 OpenAI API 키 |
| `OPENAI_MODEL` | `gpt-6.1-sol` |
| `OPENAI_REASONING_EFFORT` | `xhigh` — 상담·구조화 응답·전문 분야 검색의 추론 강도 |
| `HIRA_HOSPITAL_KEY` | 병원정보서비스 인증키. 병원 가입 후보의 심평원 기본정보 조회에 사용 |
| `HIRA_DETAIL_KEY` | 선택한 병원의 상세 3종 조회용 인증키 |
| `COMWEL_API_KEY` | 병원 가입에 필수인 근로복지공단 고용/산재보험 현황정보 인증키. 사업자등록번호로 사업장을 조회하고 심평원 기본 API 후보와 대조 |
| `SMTP_USERNAME`, `SMTP_PASSWORD` | 개인 이메일 인증용 Gmail 발신 주소와 앱 비밀번호. 비밀번호는 서버에서만 사용 |
| `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID` | 기존 Google Cloud Identity Platform 프로젝트의 공개 웹 설정과 서버 토큰 검증 대상 |
| `PORT` | `8080` |
| `SERVER_ADDRESS` | `0.0.0.0` (컨테이너 기본값) |
| `SERVER_FORWARD_HEADERS_STRATEGY` | `framework` (배포 프록시용 컨테이너 기본값) |
| `DEMO_ENABLED` | 샘플 병원 생성 여부. 운영은 `false` 권장. 공개 화면은 별도로 활성 등록 병원만 허용 |

`SERVER_PORT`를 따로 설정하면 `PORT`와 동일하게 맞춥니다. `HOSPITAL_API_FILE`은 로컬 보조 입력용이므로 운영에 설정하지 않습니다. DB URI에는 대상 DB명을 지정하고, Atlas 네트워크 허용 설정에서 Vercel 실행 환경이 접속할 수 있는지 확인합니다. 로컬 PC IP만 허용한 상태로는 클라우드 서버 접속이 보장되지 않습니다.

Preview 검증에는 해당 환경의 origin·callback·DB·환경변수를 설정합니다. 운영 환경변수 변경 후에는 Production 배포에서 적용 여부를 확인합니다.

### GPT 키 변경

Vercel에서 `0381kdh-8885` → `medipick` 프로젝트 → **Settings → Environment Variables**를 열고 `OPENAI_API_KEY`의 **Production** 값을 수정합니다. 키는 서버용 비밀값으로 저장하고, 모델·추론 강도를 변경할 때는 `OPENAI_MODEL`과 `OPENAI_REASONING_EFFORT`도 함께 확인합니다. 프런트 공개 변수인 `VITE_` 접두사는 붙이지 않습니다.

환경변수를 저장해도 기존 배포에는 적용되지 않습니다. 코드 변경과 함께 배포할 때는 해당 PR의 운영 배포를 기다리고, 환경변수만 변경한 경우 GitHub **Actions → Vercel production → Run workflow → main**으로 재배포합니다. 배포 후 `/api/health`에서 모델과 서버 상태를 확인할 수 있으며 키 값은 반환되지 않습니다. [Vercel 환경변수 관리](https://vercel.com/docs/environment-variables/managing-environment-variables)

## 개인 연락처 인증 설정

Gmail SMTP는 587 포트와 STARTTLS를 사용합니다. `SMTP_USERNAME`, `SMTP_PASSWORD`와 Firebase 공개 웹 설정 3개를 Production에 저장하고 재배포합니다. `GET /api/auth/verification/config`에서 이메일·전화 인증 활성화 여부를 확인할 수 있습니다.

Identity Platform에서 Phone 공급업체를 활성화하고 승인 도메인에 `medi-pick.vercel.app`을 등록합니다. SMS 허용 지역은 Firebase 콘솔의 Authentication → Settings → SMS region policy에서 대한민국(`KR`)을 허용하거나 같은 프로젝트의 Identity Toolkit 관리 API로 설정합니다. 실제 문자 수신을 시험할 번호는 테스트 전화번호 목록에서 해제합니다. [Google SMS 지역 정책 안내](https://docs.cloud.google.com/identity-platform/docs/admin/sms-regions)

배포 후 시험 계정으로 이메일·SMS 수신, 인증 완료 후 입력칸 잠금, 가입·비밀번호 찾기·비밀번호 변경·이메일 변경·탈퇴를 확인합니다. 자동 테스트의 모의 인증 결과와 실제 전달·수신 확인은 구분해 PR에 기록합니다. 상세 요청과 만료·재사용 규칙은 [API 계약](../docs/api-contract.md)을 따릅니다.

## 병원 계정 운영

개인 회원의 아이디·소셜 로그인과 마이페이지는 유지합니다. 병원 계정은 사업자등록번호·비밀번호로 가입·로그인하고 이메일·소셜 가입을 사용하지 않습니다. 근로복지공단 조회 결과와 심평원에서 조회한 병원 정보가 일치하면 병원명·주소·우편번호·전화번호를 자동 입력하고 서버에서도 수정값을 받지 않습니다. 전화번호가 없으면 빈칸으로 등록합니다. 공개 사업자 정보의 일치 확인은 신청자의 실제 병원 운영 권한 인증을 뜻하지 않습니다.

가입을 완료한 병원의 기본정보·소유 계정·사업자번호를 `hospitals`에 함께 저장하고 활성 가입 병원만 검색·추천·상세·신규 예약에 공개합니다. 운영 DB에 등록 병원이 없으면 공개 목록은 비어 있습니다. 로컬 시험 가입이나 의료진·시간표를 운영으로 복사하지 않습니다. 병원이 직접 등록한 의료진·진료과·일정·정원으로 예약하며 서버가 매 요청의 병원 소속을 확인합니다. 병원은 자기 병원 예약만 조회·변경·취소·진료 완료 처리할 수 있습니다.

수업용 앱이며 외부 병원 접수 시스템(HIS)과 연결하지 않습니다. 앱 내부에서 예약을 저장해도 실제 병원 접수가 완료되는 것은 아닙니다.

## 카카오 지도 설정

1. 기존 카카오 개발자 앱의 **카카오맵 → 사용 설정**을 확인하고 해당 앱에서 지도 API를 사용할 수 있게 설정합니다.
2. **앱 → 플랫폼 키 → JavaScript 키**의 JavaScript SDK 도메인에 `https://medi-pick.vercel.app`, `http://127.0.0.1:5174`, `http://localhost:5174`를 등록합니다. 다른 개발 포트를 사용하면 그 origin도 별도로 등록합니다.
3. 해당 JavaScript 키를 Vercel **Production**의 `VITE_KAKAO_MAP_JS_KEY`에 입력합니다. 이는 브라우저에 공개되는 지도 전용 설정이며 `KAKAO_CLIENT_ID`의 REST API 키나 Client Secret으로 대체하지 않습니다.
4. 환경변수를 저장한 뒤 frontend를 다시 빌드·배포하고 실제 병원 상세에서 지도 마커와 길찾기 목적지를 확인합니다. 미등록 Preview 도메인에서는 지도가 표시되지 않을 수 있습니다.

지도는 JavaScript 키의 SDK 도메인을, 소셜 로그인은 OAuth Redirect URI를 각각 등록합니다. [Kakao 지도 Web API 가이드](https://apis.map.kakao.com/web/guide/)

무료 쿼터와 초과 사용 조건은 개발자 앱에 적용된 최신 정책을 확인합니다. [카카오맵 사용 방법·쿼터](https://developers.kakao.com/docs/ko/kakaomap/common)

2026-11-21 기존 앱의 카카오맵 활성화·무료 쿼터 적용, 위 세 SDK 도메인 저장과 Vercel Production의 공개 JavaScript 키 설정을 확인했습니다. 운영 지도 표시와 길찾기 검증은 해당 기능의 PR·배포 결과로 확인합니다.

## 소셜 로그인 callback 설정

로컬 callback을 유지하면서 아래 운영 callback을 추가합니다.

- Google 승인된 리디렉션 URI: `https://medi-pick.vercel.app/login/oauth2/code/google`
- Kakao Redirect URI: `https://medi-pick.vercel.app/login/oauth2/code/kakao`
- 각 콘솔의 웹 사이트 origin 설정이 필요하면 `https://medi-pick.vercel.app`을 사용합니다.

기존 동의 범위는 유지합니다. Google은 `openid`, Kakao는 추가 개인정보 scope 없이 계정 식별번호만 사용하고 이름·이메일·전화번호는 앱의 추가 입력 화면에서 받습니다. 개인 가입의 이메일·SMS 인증은 위 연락처 인증 설정을 사용하며 소셜 로그인 동의 범위와 별도로 처리합니다.

## 배포 순서와 검증

1. 프로젝트 소유자가 Vercel Production 환경변수와 GitHub Actions secrets를 적용합니다. 작업 브랜치에서 `main`으로 올린 PR의 저장소·프론트·백엔드 검사가 통과하면 Squash로 병합합니다.
2. 병합 커밋의 `main` 푸시 검사 두 개와 Vercel production 결과를 확인합니다. 배포가 끝나면 `git ls-remote origin refs/heads/main refs/heads/develop`으로 두 브랜치가 배포한 SHA를 가리키는지 확인합니다.
3. Vercel에서 두 service의 빌드와 Ready 상태를 확인합니다. React 화면 HTTP 200만으로 backend 성공을 판단하지 않습니다.
4. `/`, `/login`, `/mypage` 직접 접속·새로고침, JS/CSS 자원, `/api/health`, `/api/meta`, 병원 검색을 확인합니다. 검색은 활성 가입 병원만 반환하고 기본 API는 호출하지 않습니다. 병원 상세와 신규 예약도 등록 상태를 검사합니다.
5. 운영 callback을 확인하고 일반 로그인·소셜 인증·추가 입력·중복 안내·로그아웃·관리자 목록을 검증합니다. 가입 미완료 자료는 `users`나 관리자 목록에 없어야 합니다.
6. 사용자가 정한 시험 계정으로 개인/병원 가입·로그인, 기본정보 수정 차단, 의료진·일정·정원·휴진과 예약 생성·변경·취소를 확인합니다. 다른 병원 관리 요청이 차단되는지도 확인합니다. 서비스의 실제 계정을 임의로 생성·삭제하지 않습니다.
7. 유휴 상태에서 서버가 다시 시작돼도 기존 회원·예약이 유지되고 로그인·검색이 다시 되는지 확인합니다. 운영 결과와 미완료 항목을 해당 PR 및 [진행 현황](../docs/progress-and-next.md)에 기록합니다.

## 자동 검사와 현재 확인 범위

GitHub Actions는 Node.js 22 프론트 단위 테스트·빌드, 배포 동기화 테스트, Java 21 테스트·JAR 빌드, 임시 MongoDB 8.0.16 replica set 기반 통합·데이터 도구 테스트, backend Docker image 빌드를 수행합니다. 외부 API 키 없이 실행하고 백엔드 테스트가 생략되면 실패 처리합니다. 실제 검사 건수와 통과 여부는 해당 커밋의 Actions 결과를 확인합니다.

운영 화면·API 상태, 실제 이메일·문자 수신, 소셜 로그인 완료, 시험 계정 예약은 실행한 범위와 결과를 PR에 별도로 기록합니다. [검사 워크플로](../.github/workflows/application-checks.yml)

OAuth 요청은 5분, 교환 티켓은 60초의 MongoDB TTL 저장소에서 인스턴스 간 공유하고 원자적으로 한 번만 사용합니다. 가입 임시 권한은 30분입니다. AI 상담은 개인 로그인 후 이용하며, 공유 MongoDB 카운터로 회원당 한국 시간 하루 60회까지 제한합니다. DB 저장은 PC나 Java 프로세스의 수명과 분리됩니다.

## 되돌리기

문제가 있으면 프로젝트 소유자가 Vercel의 직전 정상 배포로 Rollback하고, Git에도 원인을 설명한 revert PR을 만듭니다. 데이터베이스 회원·예약을 자동 삭제하거나 백업으로 덮어쓰지 않습니다. 병원 저장소를 이미 `FINAL`로 전환했다면 전국 카탈로그를 요구하는 이전 배포는 해당 DB 형식과 호환되지 않습니다. 현재 저장 형식과 호환되는 버전을 선택하고 [DB 전환 기록](../docs/hospital-catalog.md)을 함께 확인합니다.
