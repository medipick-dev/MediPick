# 병원 가입 정보 저장과 기존 DB 전환

## 가입 조회와 저장

1. 서버가 입력한 사업자등록번호로 근로복지공단 고용·산재보험 정보를 동시에 조회한다. 두 응답을 모두 확인한 뒤 기존 보험 순서로 사업장의 이름·주소·우편번호를 모으며, 하나라도 실패하면 부분 결과로 가입을 진행하지 않는다. 서버 설정은 `COMWEL_API_KEY`와 `HIRA_HOSPITAL_KEY`다.
2. 공단 주소에서 시도·시군구를 찾아 심평원 병원 기본 API의 조회 범위를 정한다. 같은 지역에 법인·의료원 등 이름만으로 소속 병원을 모두 찾을 수 없는 사업장이 있으면 이름 조회를 생략하고 바로 해당 지역 전체를 확인한다. 그 외에는 기관명 조건을 먼저 사용하고 직접 일치를 확인하지 못할 때 해당 지역 전체를 확인한다. 같은 우편번호의 후보에서 병원명·도로명·건물번호·지점과 운영 법인을 대조한다. 같은 주소의 다른 기관과 법인·층·호가 충돌하는 후보를 걸러내고 이미 가입한 병원을 제외한다. 외부 조회를 끝내지 못하면 가입 확인값을 발급하지 않는다.
3. 한 곳이면 바로 기본정보를 표시한다. 여러 곳이면 사용자가 병원명·주소를 보고 한 곳을 선택한다. 서버는 최초 조회 때의 후보와 원본을 15분 동안 보관한다. 선택·가입 시에는 이 자료와 중복 여부를 확인한다.
4. 가입을 완료하면 `users` 계정과 `hospitals` 병원 한 건을 생성하고 확인값을 소모한다. 이 세 작업은 같은 트랜잭션이다. 새 DB에는 첫 병원이 가입하면 첫 병원 문서가 생긴다.

사업자번호 조회를 새로 요청할 때는 외부 API도 새로 조회한다. 반복 조회용 결과 캐시는 사용하지 않는다. 선택·가입 단계의 기존 15분 확인 문서는 그대로 유지한다.

공개 검색·추천·예약은 활성 가입 병원의 정보를 읽는다. `hospitals`의 `departmentCodes`와 `departments`는 병원이 등록한 활성 의료진의 운영 진료과다. `hospitalDetails`는 상세 API 결과를 재사용하고 과거 예약·리뷰에 필요한 병원 표시 정보를 보존한다. [API 계약](api-contract.md) · [DB 필드](database.md#hospitals)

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
