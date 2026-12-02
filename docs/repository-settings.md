# 저장소 설정 현황

현재 저장소는 [medipick-dev/MediPick](https://github.com/medipick-dev/MediPick)입니다. 아래 초기 설정·소유자 기록은 당시 이력이며, 조직 이전과 저장소명 변경 내용은 마지막 절에 기록합니다.

아래 표는 2026-11-20 초기 설정 이력입니다. 팀원 승인 대기 없이 병합하도록 필수 승인 수를 0명으로 변경했습니다.

| 항목 | 설정 |
| --- | --- |
| 저장소 | 당시 `DavidPark04/hospital-reservation`, 비공개. 현재 주소는 [medipick-dev/MediPick](https://github.com/medipick-dev/MediPick) |
| 기본 브랜치 | `main` |
| 통합 브랜치 | `develop` |
| 공동 작업자 | 당시 `kdh0381`(현재 `do-hyng`) 초대 발송, 수락 대기. 수락 후 공동 작업 가능 |
| PR 필수 | `main`, `develop` 모두 적용 |
| 승인 | 필수 승인 0명, 상대 리뷰 선택, 작성자 병합 가능 |
| 검사 | `Repository checks` 성공, 최신 대상 브랜치 반영 |
| 리뷰 대화 | 해결 필수 |
| 강제 push·삭제 | 보호 브랜치에서 금지 |
| 관리자 | 초기 설정 완료 후 같은 보호 규칙 적용 |
| 병합 방법 | Squash·Merge commit 허용, Rebase merge 비활성 |
| 브랜치 자동 삭제 | 비활성. 작업 브랜치만 병합 후 직접 정리하여 `develop` 유지 |
| 작업 관리 | 초기 Issue 8개와 영역·우선순위 라벨 |

초기 설정 당시 보호 API에서 `main`·`develop`의 필수 승인 수 0명을 확인했습니다. 당시 기록에는 PR 사용, 최신 대상 브랜치 반영, `Repository checks`, 리뷰 대화 해결, 관리자 적용 및 강제 push·삭제 제한이 포함됩니다.

초기 CI는 저장소 구조·문서 상대 링크·PR 제목·병합 경로를 확인했습니다. Java·React 앱 검사는 초기 설정 Issue #1·#2에서 계획했습니다. 처음 워크플로 파일만 등록한 실행은 검사 스크립트 미등록으로 실패했고, 전체 파일을 올린 뒤 두 브랜치에서 성공을 확인했습니다.

설정 화면: [브랜치 보호](https://github.com/medipick-dev/MediPick/settings/branches) · [공동 작업자](https://github.com/medipick-dev/MediPick/settings/access) · [Actions](https://github.com/medipick-dev/MediPick/actions)

기준: [GitHub 보호 브랜치 안내](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches). GitHub 요금제·설정이 달라지면 실제 적용 상태를 다시 확인합니다.


## 기능 통합 후 확인 사항

초기에는 운영 배포와 브랜치 동기화를 별도 PR로 진행했습니다. [초기 릴리스 동기화 PR #15](https://github.com/medipick-dev/MediPick/pull/15)

이후 `Application checks`에 `Frontend build`와 `Backend tests`를 추가했습니다. 백엔드 검사에는 임시 MongoDB replica set을 사용하는 테스트, 테스트 생략 여부 확인, Docker 이미지 빌드가 포함됩니다.

2026-11-21에는 저장소를 공개하고 당시 `kdh0381`(현재 `do-hyng`) 공동 작업자 권한으로 PR 작성·검사 확인·병합을 진행했습니다. 당시 소유자는 `DavidPark04`였으며 현재 소유자는 `medipick-dev` 조직입니다.

메디픽 UI를 운영에 반영한 프로젝트는 `0381kdh-8885/medipick`입니다. [운영 반영 PR #42](https://github.com/medipick-dev/MediPick/pull/42) · [메디픽 운영 사이트](https://medi-pick.vercel.app)

GitHub Actions의 배포 작업은 `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, 배포 권한이 있는 `VERCEL_TOKEN`을 사용합니다. 토큰 만료일은 발급 설정에서 확인합니다. 서버의 DB·OAuth·외부 API 키는 Vercel Production 환경변수로 관리합니다. 병원 목록을 갱신하는 Actions와 Spring API의 `MONGODB_URI`는 같은 대상 DB를 가리키도록 설정합니다. [배포 및 환경변수 안내](../infra/README.md)

## 현재 브랜치 운영

2026-12-02 공개 저장소 메타데이터에서 조직·이름·고정 ID·기본 브랜치 `main`을 확인했습니다. 브랜치 보호·ruleset의 현재 강제 조건은 저장소 관리자 권한으로 확인해야 합니다. 이 문서의 초기 보호 설정 표는 설정 당시 이력입니다. [현재 브랜치 설정](https://github.com/medipick-dev/MediPick/settings/branches)

기능·긴급 수정 모두 `main`으로 PR 한 개를 열고 스쿼시 병합합니다. `Vercel production`은 같은 `main` 커밋의 push에서 저장소 검사와 앱 검사가 모두 성공해야 `develop`을 fast-forward하고 그 커밋을 배포합니다. 이를 위해 Actions에 `develop` 참조를 갱신할 쓰기 권한이 필요합니다. 실행 결과와 배포 SHA는 Actions에서 확인합니다. [Vercel production 실행 기록](https://github.com/medipick-dev/MediPick/actions/workflows/vercel-production.yml)

기존 방식에서 전환할 때는 두 브랜치의 파일 트리가 같은지 확인한 뒤 시작점을 `main`의 같은 SHA로 한 번 맞춥니다. 이후 두 브랜치 이력이 갈라지면 워크플로가 동기화와 배포를 중단합니다. [브랜치 운영 절차](branch-strategy.md)

## 조직 이전·저장소명 변경

2026-11-25 소유자를 `medipick-dev` 조직으로 옮겼고, 2026-12-01 저장소명을 `MediPick`으로 변경했습니다. 저장소 ID `1465066975`와 기존 커밋·PR 이력은 유지됩니다.

운영 배포와 01시 병원 정보 갱신은 고정 저장소 ID를 검증하고, GitHub API 요청에는 현재 `GITHUB_REPOSITORY` 주소를 사용합니다. 같은 이름을 재사용한 다른 저장소나 fork는 ID가 달라 실행되지 않습니다. 이름 변경 전 실행 기록도 같은 ID라면 검사할 수 있습니다.

배포·갱신의 성공 여부는 각 워크플로 실행 결과로 확인합니다. Vercel 운영 주소와 MongoDB 데이터베이스 이름은 변경하지 않습니다.

2026-12-02 김도형의 GitHub 계정명을 `kdh0381`에서 [do-hyng](https://github.com/do-hyng)로 변경했습니다. 저장소는 계속 `medipick-dev/MediPick` 조직 소유이며 주소와 ID는 동일합니다. 개인 프로필 링크는 새 계정명으로 갱신하고, 위 초기 작업 이력에는 당시 계정명을 함께 남깁니다. GitHub 계정명 변경은 별도로 관리하는 Vercel 팀·프로젝트 이름이나 운영 도메인의 변경을 뜻하지 않습니다.
