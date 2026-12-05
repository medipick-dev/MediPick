# API 계약

현재 구현 기준입니다. 기본 경로는 `/api`, 일반 인증은 `Authorization: Bearer <JWT>`입니다. 날짜·시각 응답은 UTC ISO 형식이며 화면에서 한국 시간으로 표시합니다. 일정 조회처럼 날짜만 받는 필드는 `YYYY-MM-DD`를 사용합니다. 상세 응답 필드는 [구현 상세](implementation-contract.md), 실행 중 명세는 `/swagger-ui.html`에서 확인합니다.

| 기능 | 메서드·경로 | 권한 |
| --- | --- | --- |
| 상태·설정 | GET `/api/health`, `/api/meta` | 전체 |
| 일반 가입 | POST `/api/auth/register` | 비회원 |
| 아이디 로그인 | POST `/api/auth/login` | 비회원 |
| 병원 사업자번호 조회 | POST `/api/auth/hospital/lookup` | 비회원 |
| 가입할 병원 선택 | POST `/api/auth/hospital/lookup/select` | 후보를 조회한 비회원 |
| 로그인할 등록 병원 조회 | POST `/api/auth/hospital/login/hospitals` | 비회원 |
| 병원 가입·로그인 | POST `/api/auth/hospital/register`, `/api/auth/hospital/login` | 비회원 |
| 내 정보·로그아웃 | GET `/api/auth/me`, POST `/api/auth/logout` | 회원 또는 유효한 가입 임시 토큰 |
| 개인 인증 설정·코드 확인 | GET `/api/auth/verification/config`, POST `/api/auth/verification/email/send`, `/email/confirm`, `/phone/confirm` | 목적별 비회원·가입 임시 권한·USER |
| 비밀번호 변경 | PATCH `/api/auth/password` | 가입 완료 LOCAL 계정. USER는 현재 비밀번호와 문자 인증, ADMIN·HOSPITAL은 기존 비밀번호 확인 |
| 이메일 변경 | PATCH `/api/auth/email` | 가입 완료 USER, 새 이메일 인증 |
| 아이디·가입 방법 찾기 | POST `/api/auth/login-id/find` | 개인 회원의 이름과 등록 휴대전화 문자 인증, 로그인 불필요 |
| 비밀번호 찾기·재설정 | POST `/api/auth/password/reset` | LOCAL USER의 아이디와 등록 휴대전화 문자 인증 |
| 소셜 제공자 | GET `/api/auth/social/providers` | 전체 |
| 소셜 로그인 시작 | GET `/oauth2/authorization/{google\|kakao}` | 전체 |
| 제공자 콜백 | GET `/login/oauth2/code/{google\|kakao}` | OAuth state 검증 |
| 소셜 결과 교환 | POST `/api/auth/social/exchange` | 같은 origin·일회용 HttpOnly 교환 쿠키 |
| 소셜 가입 완료 | POST `/api/auth/social/profile` | 유효한 가입 임시 토큰 |
| 회원 본인 탈퇴 | DELETE `/api/members/me` | USER는 문자 인증, LOCAL은 비밀번호도 확인. HOSPITAL은 현재 비밀번호 확인 |
| 소셜 탈퇴 인증 시작 | POST `/api/auth/social/withdrawal/start` | 가입 완료 GOOGLE/KAKAO USER |
| 소셜 탈퇴 확정 | POST `/api/auth/social/withdrawal/confirm` | 시작한 회원의 JWT·OAuth 재확인 쿠키·문자 인증 |
| 소셜 탈퇴 취소 | POST `/api/auth/social/withdrawal/cancel` | 현재 회원의 JWT |
| 병원 검색·상세 | GET `/api/hospitals`, `/api/hospitals/{id}` | 전체 |
| AI 상담 | POST `/api/chat` | 가입 완료 개인 USER·ADMIN, 서버 사용량 제한 적용 |
| 병원 등록 의료진 | GET `/api/hospitals/{id}/doctors?department=01` | 전체, 등록 병원의 활성 의료진 |
| 병원 등록 일정 | GET `/api/slots?doctorId=...&date=YYYY-MM-DD` | 전체, 등록 병원의 예약 가능한 일정 |
| 내 예약·생성 | GET·POST `/api/reservations` | 가입 완료 회원 |
| 예약 변경·취소 | PATCH·DELETE `/api/reservations/{id}` | 예약 소유자 |
| 방문 리뷰 작성 | POST `/api/reservations/{id}/review` | 완료된 예약의 개인 소유자 |
| 병원·의료진별 방문 리뷰 | GET `/api/hospitals/{id}/reviews?target=HOSPITAL&page=0&size=10` | 전체, 등록 병원 |
| 리뷰 좋아요 추가·해제 | PUT 또는 DELETE `/api/reviews/{publicId}/like?target=HOSPITAL` | 가입을 완료한 개인 계정 |
| 내 작성·좋아요 리뷰 | GET `/api/members/me/reviews?scope=WRITTEN&sort=LIKES&page=0&size=10` | 가입을 완료한 개인 계정 |
| 관리자 일정 | GET·POST `/api/admin/slots`, PATCH `/api/admin/slots/{id}` | ADMIN |
| 회원 목록·삭제 | GET `/api/admin/members`, DELETE `/api/admin/members/{id}` | ADMIN |
| 병원 갱신 기록 | GET `/api/admin/hospital-refreshes` | ADMIN, 한국시간 최근 7일 실행 요약 |
| 병원 정보·의료진 관리 | GET `/api/hospital/manage/hospital`, GET·POST `/api/hospital/manage/doctors`, PATCH·DELETE `/api/hospital/manage/doctors/{id}` | HOSPITAL, 자기 병원 |
| 병원 일정 관리 | GET·POST `/api/hospital/manage/slots`, PATCH `/api/hospital/manage/slots/{id}` | HOSPITAL, 자기 병원 |
| 병원 예약 관리 | GET `/api/hospital/manage/reservations`, PATCH·DELETE `/api/hospital/manage/reservations/{id}` | HOSPITAL, 자기 병원 |
| 병원 진료 완료 | POST `/api/hospital/manage/reservations/{id}/complete` | HOSPITAL, 자기 병원의 활성 등록 확인 |

## 로그인 제한과 세션 복구

일반·병원 비밀번호 로그인은 MongoDB에 공유하는 15분 단위 제한을 사용합니다. 계정별 30회 시도 또는 10회 실패, IP별 150회 시도 또는 50회 실패 이후에는 `429`와 남은 대기 초인 `Retry-After` 헤더를 반환합니다. IP 제한은 일반·병원 로그인이 공유합니다. 없는 계정과 비밀번호 오류는 동일한 `401` 안내를 사용하며, 아이디·IP 원문은 제한 컬렉션에 저장하지 않습니다.

실패 횟수에는 `401`만 포함하고, 입력 오류·성공도 시도 횟수에는 포함합니다. 로그인 성공이 같은 구간의 누적 제한을 초기화하지는 않습니다.

새로고침 시 `/api/auth/me`가 `401`이면 세션을 종료합니다. 네트워크 오류·`408`·`5xx`에는 토큰을 보존하고 최대 3회 확인하며, 연결이 회복되지 않으면 다시 확인 버튼을 표시합니다. 뒤늦게 도착한 이전 요청은 새 로그인 상태를 변경하지 않습니다.

## 예약 목록 조회

GET `/api/reservations`, GET `/api/hospital/manage/reservations`는 아래 조건을 받습니다. 서버는 본인 또는 자기 병원 범위를 먼저 적용합니다.

| 항목 | 규칙 |
| --- | --- |
| `page` | 0부터 시작, 기본 0 |
| `size` | 기본 15, 1~50 |
| `from`, `to` | 선택한 한국시간 진료일 범위, `YYYY-MM-DD`, 양 끝 날짜 포함 |
| `status` | 생략·`ALL` 또는 `RESERVED`·`COMPLETED`·`CANCELED` |
| 병원 `date` | 이전 단일 날짜 요청 호환. `from/to`와 함께 보내면 400 |

응답은 `{items,total,page,size,totalPages,hasNext,hasPrevious,statusCounts}`입니다. `total`은 선택한 상태와 기간에 맞는 건수이며, `statusCounts`는 같은 회원·병원의 기간 내 상태별 건수입니다. `startAt`·`_id` 역순으로 정렬하고 해당 페이지에 필요한 예약만 표시용 정보와 결합합니다. 범위를 벗어난 페이지는 빈 `items`를 반환하며 화면은 마지막 유효 페이지로 이동합니다. 예약 생성·변경·취소·완료·리뷰의 소유권과 트랜잭션 규칙은 유지합니다.

## 관리자 병원 갱신 기록

GET `/api/admin/hospital-refreshes`는 `timezone:Asia/Seoul`, 현재 예약 시각 `scheduledTime:00:00`, `fromDate`, `toDate`와 최신 날짜부터 정확히 7개의 `days`를 반환합니다. 각 날짜에는 요일·예정 지역·상태·실행별 `records`가 있습니다. 같은 날짜의 실행도 최신순이며 점검용 실행보다 실제 갱신 결과를 날짜 대표 상태로 사용합니다.

`updatedCount`·`failedCount`·`skippedCount`는 이번 실행 건수입니다. 별도의 `unresolvedCount`는 저장된 계획의 미해결 수, `pendingRetryCount`는 그중 일요일 재시도를 기다리는 수입니다. 같은 병원이 여러 배치·계획에 포함돼도 최신 상태를 한 번만 집계하며, 기존 미해결이 남은 재실행을 `COMPLETED`로 표시하지 않습니다. 두 필드가 없는 이전 기록은 `null`입니다.

실행에는 예약 날짜·시각, 실제 시작·종료·최근 기록 시각, 반영·실패·제외·남은 대상·요청 건수와 Actions 링크가 포함됩니다. 확인되지 않은 건수는 `null`로 반환하며 0건과 구별합니다. `RUNNING`, `COMPLETED`, `PARTIAL`, `FAILED`, `CANCELED`, `QUOTA_STOPPED`, `DRY_RUN`을 구분하고, 실행이 없는 오늘의 예약 시각 전은 `WAITING`, 그 밖의 빈 날짜는 `NO_RECORD`입니다. 이전 01시 기록은 당시 예약 시각을 유지합니다. 서버는 MongoDB 요약만 조회하고 관리자 페이지 조회마다 GitHub나 공공 API를 호출하지 않습니다. 비로그인은 401, ADMIN 외 계정은 403입니다.

## 병원 가입·관리

개인 가입·로그인과 병원 가입·로그인을 분리합니다. 병원 가입에는 이메일·소셜 로그인을 사용하지 않습니다.

사업자번호 조회는 근로복지공단 고용·산재보험 API를 동시에 요청하고 두 결과를 모두 받은 뒤 심평원 병원 기본 API에서 후보를 찾습니다. 같은 지역에 법인·의료원 등 이름 조건만으로 소속 병원을 모두 찾을 수 없는 사업장이 있으면 바로 지역 전체를 확인합니다. 그 외에는 기관명 조건으로 직접 일치를 찾고 없으면 지역 전체를 확인합니다. 공단 사업장과 우편번호가 같은 후보에서 지점명을 포함한 병원명, 시군구, 도로명, 건물번호를 대조합니다. 학교법인·의료법인 등 법인 유형과 식별 가능한 운영 주체의 표기 차이를 허용합니다. 명시된 법인이 다르면 일치 대상에서 제외합니다. 새 조회 요청에는 기존 조회 결과 캐시를 사용하지 않습니다.

층과 호수는 각각 두 자료에 모두 적힌 경우 일치해야 합니다. 한쪽에서 생략한 상세주소는 같은 사업장의 다른 공단 기록에 명시된 층·호와 충돌하지 않아야 합니다.

병원명과 주소가 일치하는 병원을 확인합니다. 병원명이 직접 일치하는 곳이 없고 공단이 대학 의료원이나 운영 법인 명의로 응답하면, 같은 주소에서 같은 운영 주체를 확인할 수 있는 병원을 후보로 사용합니다. 후보가 없으면 404입니다. 이미 가입한 병원을 제외한 가입 가능 병원이 한 곳이면 바로 확인하고, 두 곳 이상이면 후보 목록을 반환합니다. 조회에서 서로 다른 병원이 두 곳 이상 검증된 경우에만 같은 사업자번호로 병원별 계정을 만들 수 있습니다. 이 판단은 이미 가입한 병원을 후보에서 제외하기 전에 하므로 한 곳만 남아도 해당 병원은 가입할 수 있습니다. 검증된 병원이 한 곳뿐이면 기존 사업자번호 중복 가입을 막으며, 같은 병원은 사업자번호와 무관하게 항상 계정 하나만 허용합니다. 중복 가입이거나 모든 후보가 가입을 마쳤으면 409입니다.

여러 병원을 허용하는 근거는 서버가 조회 확인 문서에 보관하고 병원 선택·가입 때 다시 검사합니다. 클라이언트가 병원 ID나 다중 가입 여부를 임의로 보내도 허용 범위를 넓힐 수 없습니다. 이전에 발급한 확인 문서에 이 근거가 없으면 단일 병원 가입 규칙을 적용합니다.

가입 가능한 병원이 한 곳이면 선택 목록이나 확인 창 없이 기존 “병원 정보를 확인했어요” 카드에 심평원 기본정보의 병원명, 주소, 우편번호, 전화번호를 읽기 전용으로 채웁니다. 두 곳 이상이면 후보를 눌러 병원명과 주소를 확인한 뒤 선택 여부를 결정합니다. 취소하면 목록으로 돌아가고, 선택을 확정하면 같은 읽기 전용 카드를 표시합니다. `hospital.name`은 식별된 운영 법인 표기를 제외하고 병원명의 띄어쓰기와 분원 표기를 유지합니다. `hospital.address`는 심평원 기본정보에 기록된 층·호를 포함한 전체 주소입니다.

가입 완료 시 `hospitals.name`과 병원 계정 이름에도 같은 시설명을 저장합니다. 로그인 후보와 병원 세션의 `user.name` 역시 시설명으로 반환합니다. `apiFields.yadmNm` 및 서버의 가입 확인 원본은 공식 명칭을 유지하며, 사업자·운영 법인 대조 규칙은 표시 정규화와 분리합니다. 개인 회원 이름에는 병원명 정규화를 적용하지 않습니다.

| 동작 | 요청 | 응답·규칙 |
| --- | --- | --- |
| 사업자번호 조회 | `{businessNumber}` | 가입 완료 병원을 제외하고 한 곳이면 `{businessNumber,hospital,verificationToken}`, 두 곳 이상이면 `{businessNumber,candidates,selectionToken}`. 각 병원에 `id,name,address,postalCode,tel` 포함 |
| 가입할 병원 선택 | `{businessNumber,selectionToken,hospitalId}` | 서버가 보관한 후보와 원본에서 병원을 확인하고 중복 등록을 검사한 뒤 `{businessNumber,hospital,verificationToken}` 반환. 선택 토큰은 일회용이며 가입 확인의 만료 시각은 최초 조회로부터 15분 |
| 병원 가입 | `{businessNumber,password,verificationToken}` | `{token,user}`. 조회 확인은 15분간 유효하고 한 번 사용. 서버가 보관한 원본을 사용하고 허용 병원 범위·중복 등록을 확인한 뒤 `users`와 `hospitals`에 함께 저장 |
| 로그인할 등록 병원 조회 | `{businessNumber}` | `{businessNumber,candidates}`. 해당 사업자번호의 계정과 연결된 활성 등록 병원만 반환. 각 후보는 `id,name,address,postalCode,tel`. 없으면 404 |
| 병원 로그인 | `{businessNumber,hospitalId,password}` | `{token,user}`. 선택한 병원 계정의 비밀번호와 활성 등록을 확인. 유효한 병원 계정에서 비밀번호만 틀린 경우 401과 `비밀번호가 일치하지 않아요.`를 반환. 계정이 없거나 활성 등록·소유 연결이 유효하지 않으면 기존 일반 로그인 오류를 유지. User에 `role:HOSPITAL,hospitalId,businessNumber` 포함. 기존 요청의 `hospitalId` 생략은 활성 계정이 한 개일 때만 허용하며 여러 개면 400 |
| 의료진 등록 | `{name,departmentCode,specialty?}` | Doctor 응답. 신규 `active:true,isVirtual:false` |
| 의료진 수정 | `{name,departmentCode,specialty?,active}` | 자기 병원 의료진만 수정. 예정된 예약이 있으면 진료과 변경 거절 |
| 의료진 삭제 | DELETE `/api/hospital/manage/doctors/{id}`, 본문 없음 | `{id,deleted:true}`. 자기 병원만 가능. 예정된 `RESERVED` 예약이 있으면 409. 반복 삭제는 같은 성공 응답 |
| 일정 생성 | `{doctorId,date,startTime,endTime,intervalMinutes,capacity}` | `{items}`. 날짜는 오늘부터 365일 이내, 미래 시간만 생성. 간격 15~120분, 정원 1~100 |
| 일정 수정 | `{capacity,closed}` | Slot 응답. 정원 0~100, 예약 인원 이하 축소·예약 있는 일정 휴진·지난 일정 수정 거절 |
| 병원 예약 목록 | 선택 쿼리 `date=YYYY-MM-DD`, `status=RESERVED\|COMPLETED\|CANCELED` | `{items}`. 예약 응답에 `patientName,patientPhone`만 추가 |
| 병원 예약 변경·취소 | 변경 `{slotId}`, 취소 본문 없음 | `Idempotency-Key` 필요. 같은 병원의 일정만 이동 가능. 완료된 예약의 변경·취소는 409 |
| 병원 진료 완료 | POST `/api/hospital/manage/reservations/{id}/complete`, 본문 없음 | `Idempotency-Key` 필요. `RESERVED`를 `COMPLETED`로 변경한 예약 응답. 이미 완료한 예약은 기존 완료 결과, 취소한 예약은 409 |

로그인 화면은 사업자번호 조회 → 가입된 병원 선택 → 해당 병원 비밀번호 입력 순서입니다. 후보가 한 곳이면 자동으로 선택하고, 여러 곳이면 병원명·주소를 보고 선택합니다. 사업자번호는 하이픈을 제거한 10자리로 처리합니다. 후보 조회에는 비밀번호나 회원 식별정보를 반환하지 않으며, 다른 사업자번호의 병원 또는 잘못된 비밀번호로 로그인하면 401입니다. 사업자번호나 병원 선택을 바꾸면 이전 비밀번호 입력을 지웁니다.

병원 정보 응답에는 기본정보와 `businessNumber`, 운영 진료과 `departments`, 의료진 등록용 `availableDepartments`가 있습니다. 병원명·주소·우편번호·전화번호는 읽기 전용이며 전화번호가 없으면 빈 문자열입니다. 등록된 병원이라도 의료진·일정을 직접 등록하기 전에는 예약 가능 항목이 비어 있습니다.

진료과 코드표는 치과·한방 세부 진료과를 포함한 47개 과목을 지원합니다. 병원 검색과 추천은 등록 병원의 활성 의료진으로 구성한 운영 진료과를 사용합니다. 예약 변경에는 예약에 저장한 `departmentCode`를 우선 사용합니다.

운영자가 각 진료과에 생성한 의료진 4명은 가상의 합성 이름이며 여자 이름 → 남자 이름 → 여자 이름 → 남자 이름 순서로 표시합니다. 서버가 내부 `displayOrder`로 목록을 정렬하므로 클라이언트는 응답 순서를 유지합니다. 기존 의료진의 이름은 변경하지 않으며 실제 의사 명단이나 성별을 조회한 자료가 아닙니다.

운영자가 생성한 임시 의료진은 제한된 기간의 `schedulePlan`을 가질 수 있습니다. 일정 조회의 응답 형태는 같으며 `id`는 불투명한 문자열입니다. 클라이언트는 `ps1.`으로 시작하는 일정 ID도 그대로 예약·수정 요청에 전달하고 UUID 여부로 검증하거나 분해하지 않습니다. 조회는 DB에 일정을 저장하지 않습니다. 예약·개별 수정 시 서버가 현재 계획과 소속·권한·시간을 다시 검사한 뒤 기존 UUID 규칙으로 시간표를 저장합니다. 예약 응답에는 실제 저장된 `slotId`가 반환됩니다. 동일 시간의 기존 저장 일정이 계획보다 우선하며 예약 취소 후에도 개별 정원·휴진 설정을 보존합니다.

의료진 삭제는 `deleted:true`, `active:false`, `deletedAt` 기록, 미래의 빈 시간표 마감과 운영 진료과 갱신을 한 트랜잭션으로 처리합니다. 삭제된 의료진은 병원·개인 목록에서 제외하며 재수정·재활성화·일정 변경·신규 예약을 거절합니다. 이미 저장한 과거 예약·완료·취소 이력은 유지합니다. 병원 수정 창에서 삭제 확인 후 요청하고, 예정 예약으로 인한 409는 예약 변경·취소 후 다시 시도하도록 안내합니다.

모든 병원 관리 요청은 JWT 계정과 활성 `hospitals` 문서의 소유자와 계정 소속을 서버에서 확인합니다. 병원 계정은 개인 예약을 생성할 수 없고, 병원 정보 화면에서 현재 비밀번호를 확인해 본인 탈퇴할 수 있습니다. 사업자 정보 대조는 실제 운영자 신원 인증이 아니며, 실제 병원·환자가 이용하는 서비스로 운영하려면 별도 권한 확인 절차가 필요합니다. 현재 수업 프로젝트 구현에는 운영자 승인 절차가 없습니다.

## 가입과 로그인

일반 가입 요청은 `{name,loginId,password,email,phone,emailVerificationToken,phoneVerificationToken}`, 로그인은 `{loginId,password}`입니다. 신규 가입의 이메일과 휴대전화, 두 연락처에 대한 `SIGNUP` 인증 증명이 모두 필수입니다. 기존 전화번호 입력 정규화와 별도로 실제 문자 인증은 한국 휴대전화만 지원합니다. 아이디는 소문자로 정규화합니다. 신규 연락처는 공백·하이픈을 제거하고 0으로 시작하는 국내 9~11자리 숫자로 저장합니다. 이메일은 앞뒤 공백을 제거해 저장하며 중복 검사에는 소문자로 정규화한 `emailNormalized`를 사용합니다. 기존 이메일·전화번호가 없는 LOCAL 회원의 로그인은 유지하고 누락된 값을 임의로 채우지 않습니다.

로그인 응답은 `{token,user}`입니다. 공개 User 필드는 `id,name,loginId,role,authProvider,profileComplete,emailVerified,phoneVerified`와 선택 `email,phone`입니다. 비밀번호 해시, 제공자 식별번호, 제공자 토큰, 프로필 이미지는 공개하지 않습니다.

Google은 `openid`만 요청하고 Kakao는 별도 개인정보 scope를 요청하지 않습니다. 최초 소셜 인증은 임시 가입 상태만 만들며 `users`에는 등록하지 않습니다. 임시 응답은 빈 이름·아이디, `profileComplete:false`이고 이메일·전화번호가 없습니다. 임시 JWT는 상태 조회·가입 목적 이메일/문자 인증·가입 완료·로그아웃에만 사용할 수 있습니다.

가입 완료 요청은 `{name,email,phone,emailVerificationToken,phoneVerificationToken}`입니다. 입력 검증과 중복 검사, 두 연락처의 `SIGNUP` 증명 검증을 통과하면 정식 회원 생성·인증 증명 소모·임시 가입 자료 소모를 하나의 트랜잭션으로 처리하고 새 회원 JWT를 반환합니다. 신규 일반·소셜 개인 회원의 `emailVerified`, `phoneVerified`는 모두 `true`입니다. 기존 미인증 회원의 상태를 임의로 인증 완료로 바꾸지는 않습니다. 기존 임시 JWT는 회원 JWT로 바뀌지 않으며 재사용할 수 없습니다. 이미 가입된 같은 제공자 계정으로 로그인하면 직접 입력한 회원 정보를 유지합니다.

일반·구글·카카오 가입을 통틀어 정규화한 전화번호 또는 이메일 중 하나라도 기존 회원과 일치하면 이름과 무관하게 HTTP 409로 가입을 차단합니다. 최종 일반 가입·소셜 가입 완료 요청의 연락처 중복 응답은 다음 공통 안내만 반환하며, 가입 방식이나 회원 식별정보를 포함하지 않습니다.

```json
{
  "message": "이미 가입된 정보가 있어요. 기존에 가입한 방법으로 로그인해 주세요.",
  "code": "MEMBER_ALREADY_EXISTS"
}
```

가입 방식은 `SIGNUP` 문자 인증을 서버가 검증한 직후에만 안내합니다. 인증한 전화번호가 가입 완료된 개인 USER의 번호와 일치하면 `/api/auth/verification/phone/confirm`의 HTTP 200 응답에 선택 필드 `existingAuthProvider`(`LOCAL`, `GOOGLE`, `KAKAO`)를 추가합니다. 이름·이메일은 비교하지 않으며 관리자·병원·미완료 소셜 계정은 안내 대상에서 제외합니다. 다른 인증 목적과 이메일 인증 응답에는 이 필드를 포함하지 않습니다.

일반·소셜 가입 화면은 인증 증명과 전화번호 잠금을 유지하고 기존 가입 방식의 로그인 버튼을 표시하며 가입 완료를 막습니다. 안내는 “{가입 방법}로 가입된 번호예요. {가입 방법}로 로그인해 주세요.”이며 가입 방법은 카카오·구글·아이디 중 하나입니다. 기존 계정이 확인되면 하단의 공통 소셜 가입 버튼은 숨깁니다. 카카오·구글은 브랜드 버튼에서 해당 OAuth로 바로 연결하고 일반 아이디만 메디픽 로그인 창으로 이동합니다. 소셜 가입 대기 중 전환할 때는 기존 임시 가입 인증을 먼저 종료합니다. 아이디 중복은 409이며 이름의 실명 확인이나 자동 계정 통합은 하지 않습니다. 별도의 아이디 찾기는 아래 `LOGIN_ID_RECOVERY` 흐름을 사용합니다.

회원 로그아웃은 토큰 버전을 폐기하고, 가입 진행 중 로그아웃은 임시 가입 자료를 제거합니다. 프론트는 저장한 JWT를 지웁니다.

## 개인 연락처 인증

병원 회원가입에는 이 절차를 적용하지 않습니다. 개인 일반 가입과 소셜 가입 완료에는 이메일·휴대전화 인증이 모두 필요합니다. 인증 완료된 이메일·휴대전화 입력은 같은 잠금 색상과 읽기 전용 상태로 표시합니다. 이메일 변경은 새 이메일을, 비밀번호 변경·탈퇴는 회원정보에 등록된 휴대전화를 인증합니다. 비밀번호 찾기는 아이디와 등록 휴대전화가 일치하는 LOCAL 개인 회원만 사용할 수 있습니다.

| 메서드·경로 | 요청 | 응답·규칙 |
| --- | --- | --- |
| GET `/api/auth/verification/config` | 없음 | `{emailEnabled,phoneEnabled,firebase:{apiKey,authDomain,projectId}}`. 브라우저용 공개 설정만 반환하며 SMTP 비밀값은 반환하지 않음 |
| POST `/api/auth/verification/email/send` | `{purpose,email}` | `purpose`는 `SIGNUP` 또는 `EMAIL_CHANGE`. Gmail SMTP로 6자리 코드 전송. `{challengeId,expiresIn:300,retryAfter:60}` |
| POST `/api/auth/verification/email/confirm` | `{challengeId,code}` | 성공 시 `{verificationToken,expiresIn:600,contact}`. 코드는 5분간 최대 5회 확인 가능 |
| POST `/api/auth/verification/phone/confirm` | `{purpose,idToken,loginId?}` | `purpose`는 `SIGNUP`, `PASSWORD_CHANGE`, `WITHDRAWAL`, `PASSWORD_RESET`, `LOGIN_ID_RECOVERY`. `PASSWORD_RESET`에는 `loginId` 필수. 성공 시 HTTP 200 `{verificationToken,expiresIn:600,contact,existingAuthProvider?}`. 마지막 필드는 `SIGNUP`에서 인증한 번호와 일치하는 가입 완료 개인 회원이 있을 때만 포함 |

문자 발송·코드 입력은 브라우저의 Firebase Phone Auth와 reCAPTCHA로 진행합니다. 서버는 Firebase ID 토큰의 서명, 프로젝트·발급자·수신자, 만료, `phone` 로그인 방식과 최근 5분 안의 인증 시각을 검증하고 한국 휴대전화 번호를 국내 형식으로 정규화합니다. 다른 Firebase 프로젝트나 tenant 토큰은 허용하지 않습니다. Firebase 세션은 메디픽 로그인 세션을 대신하지 않습니다.

`SIGNUP`은 비회원 또는 유효한 소셜 가입 임시 JWT에서 사용하고, `EMAIL_CHANGE`, `PASSWORD_CHANGE`, `WITHDRAWAL`은 가입 완료 USER의 현재 JWT가 필요합니다. `PASSWORD_RESET`은 로그인 없이 사용할 수 있지만 아이디·인증한 휴대전화와 저장된 계정이 일치해야 합니다. 소셜 가입 임시 JWT는 회원 기능 대신 가입 목적 인증만 수행할 수 있습니다.

`LOGIN_ID_RECOVERY`는 로그인 없이 휴대전화에 묶인 익명 증명을 발급합니다. 이 단계에서는 가입 여부·아이디·가입 방법을 반환하지 않습니다. 증명 발급은 전화번호별 15분 구간에 최대 5회이며, 기존 Firebase 인증 토큰 재사용 방지도 적용합니다. 계정 정보는 아래 아이디 찾기 요청에서 이름까지 일치해야 반환합니다.

인증 결과는 용도·채널·정규화 연락처·회원/임시 가입 ID·토큰 버전에 묶인 10분짜리 일회용 증명입니다. 일반 가입은 익명 범위(`userId:""`, 버전 0)이며 소셜 가입은 임시 가입 범위입니다. 최종 작업에 `emailVerificationToken` 또는 `phoneVerificationToken`으로 전달하고 서버가 회원 변경과 같은 트랜잭션에서 소모합니다. 실패하면 증명 소모도 롤백됩니다. 화면의 인증 완료 표시나 클라이언트가 보낸 `emailVerified`·`phoneVerified` 값으로 통과할 수 없습니다. 입력한 연락처를 바꾸면 다시 인증해야 합니다.

이메일 발송은 주소별 60초 재발송 간격, 15분 구간당 이메일별 5회·요청 IP별 20회 제한을 적용합니다. 제한 초과는 429, 인증 누락·불일치·만료·재사용은 400, 로그인 필요는 401, 해당 계정에서 허용하지 않는 요청은 400 또는 403, 발송 설정 누락·메일 전송 실패는 503입니다. 같은 Firebase 사용자와 인증 시각의 토큰은 서버 증명으로 한 번만 교환할 수 있습니다.

## 비밀번호 변경

PATCH `/api/auth/password`의 개인 USER 요청은 `{currentPassword,newPassword,phoneVerificationToken}`입니다. `PASSWORD_CHANGE` 문자 인증 증명이 필요합니다. ADMIN·HOSPITAL의 기존 요청은 `{currentPassword,newPassword}`를 유지합니다. 대상 회원은 현재 JWT로 결정하며 요청에 다른 회원 ID를 넣어 변경할 수 없습니다. 가입 완료된 LOCAL 개인·관리자·병원 계정만 사용할 수 있고 소셜 회원·가입 임시 권한은 사용할 수 없습니다. 비밀번호 앞뒤 공백을 제거하지 않으며 새 비밀번호는 8자 이상, UTF-8 72바이트 이하여야 합니다. 현재 비밀번호와 같은 값은 거절합니다. 화면의 새 비밀번호 확인값은 프런트에서 일치 여부를 확인합니다.

현재 비밀번호 불일치·새 비밀번호 입력 오류는 400이며 기존 비밀번호와 세션을 유지합니다. 인증 없음·만료는 401, 소셜 회원 등 권한 부족은 403입니다. 서버는 인증된 토큰 버전과 기존 비밀번호 해시가 유지된 경우에만 문자 인증 증명 소모(USER), 새 BCrypt 해시 저장, 토큰 버전 증가를 한 트랜잭션으로 수행합니다.

성공 응답은 로그인과 같은 `{token,user}`입니다. 변경 전 JWT는 모두 무효화되고 프런트는 응답의 새 JWT로 현재 로그인을 이어 갑니다. 새 로그인에는 변경된 비밀번호를 사용합니다. 로그아웃 상태의 비밀번호 찾기는 아래 재설정 API를 사용합니다. 소셜 제공자 계정의 비밀번호를 변경하지는 않습니다.

## 이메일 변경·아이디 찾기·비밀번호 찾기

PATCH `/api/auth/email`은 `{email,emailVerificationToken}`을 받고 새 주소의 `EMAIL_CHANGE` 증명을 요구합니다. 가입 완료 개인 USER는 LOCAL·GOOGLE·KAKAO 모두 사용할 수 있습니다. 현재 주소와 같으면 400, 이미 가입된 주소면 409입니다. 증명 소모, 이메일·정규화 값·인증 상태 갱신, `tokenVersion` 증가를 한 트랜잭션으로 처리하고 `{token,user}`를 반환합니다. 프런트는 새 세션으로 교체하며 이전 JWT는 무효화됩니다.

로그인 화면의 비밀번호 찾기는 아이디 입력 → 등록 휴대전화 문자 인증 → 새 비밀번호 입력 순서입니다. POST `/api/auth/password/reset` 요청은 `{loginId,newPassword,phoneVerificationToken}`이며 `PASSWORD_RESET` 증명이 필요합니다. 일반 개인 계정만 허용하고 관리자·병원·소셜 계정은 대상이 아닙니다. 증명 소모·비밀번호 변경·토큰 버전 증가를 함께 처리하고 `{message}`를 반환합니다. 기존 세션은 모두 만료되며 자동 로그인하지 않고 새 비밀번호로 로그인합니다.

아이디 찾기는 이름·휴대전화 입력 → `LOGIN_ID_RECOVERY` 문자 인증 → POST `/api/auth/login-id/find` 순서입니다. 요청은 `{name,phone,phoneVerificationToken}`입니다. 정규화한 이름과 인증한 휴대전화가 가입 완료 개인 회원 한 명과 일치하면 일반 가입은 `{authProvider:"LOCAL",loginId}`, 소셜 가입은 `{authProvider:"GOOGLE"}` 또는 `{authProvider:"KAKAO"}`를 반환합니다. 관리자·병원·임시 테스트 회원·가입 미완료 소셜 계정은 제외하며, 같은 전화번호의 대상 계정이 여러 개면 임의로 선택하지 않습니다.

이 조회는 이름 대조 전에 익명 인증 증명을 한 번 소모합니다. 이름 불일치·대상 없음도 증명을 복구하지 않아 같은 문자 인증으로 이름을 바꿔 반복 조회할 수 없습니다. 조회 실패 시 새 문자 인증이 필요하며 로그인 토큰 발급이나 회원정보 변경은 수행하지 않습니다.

## 회원 탈퇴

일반 회원은 DELETE `/api/members/me`에 `{password,phoneVerificationToken}`을 전달합니다. `WITHDRAWAL` 문자 인증은 등록된 휴대전화와 일치해야 합니다. 소셜 개인 회원은 같은 경로에 `{phoneVerificationToken}`을 전달하며 메디픽 비밀번호는 요구하지 않습니다. 삭제 대상은 요청의 ID가 아니라 현재 JWT 회원으로 정하며 저장된 BCrypt 해시와 현재 비밀번호를 비교합니다. 비밀번호 누락은 400, 불일치는 403이고 실패 시 계정·예약을 유지합니다. 문자 인증이 누락되거나 맞지 않으면 400입니다. 관리자·병원·가입 대기 계정은 개인 회원 탈퇴 대상이 아닙니다.

기존 소셜 OAuth 재확인 경로도 유지합니다. POST `/api/auth/social/withdrawal/start`로 `{authorizationUrl}`을 받아 기존 OAuth 경로에서 가입한 계정을 다시 확인합니다. 콜백의 제공자 고유번호가 시작한 회원과 일치해야 하며 일반 로그인·가입 처리로 전환하지 않습니다. 인증 결과는 `/mypage?withdrawal=verified`로 돌아오고, 프론트는 결과 쿼리를 지운 뒤 최종 확인 창을 표시합니다. 취소·실패·다른 계정 선택 시 탈퇴하지 않습니다. 최종 POST `/api/auth/social/withdrawal/confirm`은 본문 `{phoneVerificationToken}`, 현재 JWT, 유효한 일회용 HttpOnly OAuth 증명 쿠키를 함께 요구합니다. 이 경로도 `WITHDRAWAL` 문자 인증을 생략할 수 없습니다. OAuth 콜백 방문만으로 회원을 삭제하지 않습니다.

성공 응답은 `{message,deletedUserId,canceledReservations}`입니다. 문자 인증 증명 소모, 회원정보·요청 키·로그인 교환 티켓·회원별 연락처 인증 증명 삭제와 활성 예약 취소·정원 반환을 한 트랜잭션으로 처리합니다. 실패하면 전체를 되돌리고, 성공하면 기존 회원 JWT가 무효화됩니다. 프론트는 세션과 회원별 캐시를 비우고 홈으로 이동합니다. 예약·이벤트 이력은 UUID로 보존합니다. 탈퇴한 이메일·전화번호는 신규 가입에 다시 사용할 수 있으며, 재가입은 새 회원 ID를 발급합니다. 카카오·구글 자체 계정 삭제나 해당 서비스의 연결 해제를 수행하는 기능은 아닙니다.

## 병원·상담

검색 파라미터는 `query`, `region`, `department`, `exactName`, `sort`, `page`, `pageSize`입니다. 기본 병원명 검색은 검색어와 저장된 이름의 공백·영문 대소문자를 무시하는 부분 일치입니다. 일반 공백·연속 공백·탭·유니코드 구분 공백을 허용하며 정규식 특수문자는 문자 그대로 검색합니다. `exactName=true`이면 입력한 병원명 전체가 공백·대소문자까지 일치하는 자료를 조회합니다. `hospitals`에서 등록 상태가 `ACTIVE`이고 기본정보가 활성인 HIRA 병원만 조회하며, `department`는 병원이 등록한 활성 의료진의 운영 진료과를 검색합니다. 검색 요청은 기본 공공 API를 호출하지 않으며 저장된 자료의 `source`는 `CACHE`입니다. 등록 병원이 없으면 빈 목록을 반환하며 미등록 병원이나 시연 병원으로 대체하지 않습니다. AI 추천 후보도 같은 등록 조건을 적용합니다.

`region`의 첫 토큰이 지원하는 시도 명칭·별칭이면 주소 시작 부분과 대조하고 시도명 뒤에 공백 또는 주소 끝이 있어야 일치합니다. 따라서 `서울`은 주소 중간의 서울병원·서울로 등으로 다른 시도의 병원을 포함하지 않습니다. 첫 시도 뒤의 구·동 토큰과 시도명이 아닌 지역 검색어는 기존 부분 검색을 유지합니다. `region=광주`는 광주광역시, `region=경기 광주`는 경기도 광주시 조건입니다. 빈 `region`은 전국 검색입니다.

병원 목록·상세의 `name`은 운영 법인·재단을 분리한 시설명이며 대학교·분원 표기는 유지합니다. `query`와 `exactName`도 저장된 시설명을 대상으로 합니다. 병원 ID·공유 주소는 바뀌지 않습니다. 예약·리뷰 응답의 병원명도 정규화하지만 기존 DB의 예약 사본·리뷰 원본은 다시 쓰지 않습니다.

`page`는 1부터 시작하고 `pageSize`는 기본 15, 최대 100입니다. 응답은 `{items,source,message?,fetchedAt?,total,page,pageSize,totalPages,hasNext,sort}`이며 `total`은 같은 조건에 맞는 전체 병원 수입니다. 서버에서 전체 검색 결과를 정렬한 다음 요청한 페이지의 병원 정보·평균 별점·리뷰 수를 반환합니다. `page<1` 또는 `pageSize`가 1~100 범위를 벗어나면 400입니다. 마지막 페이지보다 큰 요청은 마지막 페이지로 보정하며, 검색 결과가 없으면 `total:0`, `page:1`, `totalPages:1`, `hasNext:false`를 반환합니다.

`sort=RATING`이 기본이며 표시되는 소수점 한 자리 평균 평점 내림차순, 동점이면 병원 리뷰 수 내림차순입니다. `sort=REVIEWS`는 병원 리뷰 수 내림차순, 동점이면 같은 평균 평점 내림차순입니다. 그다음 이름·ID 오름차순으로 순서를 고정합니다. 별점만 있는 병원 리뷰와 기존 통합 리뷰의 병원 별점도 포함하며, 의료진 전용 리뷰는 제외합니다. 리뷰가 없는 병원은 `averageRating:null`, `reviewCount:0`으로 뒤쪽에 표시합니다. 내부 홈·관리자 병원 선택 목록은 기존 이름·ID 순서를 유지하는 `sort=NAME`을 명시합니다. 세 값 이외의 `sort`는 400이며, AI 상담의 별도 추천 순위 계산에는 영향을 주지 않습니다.

병원 찾기 화면은 처음 진입할 때 서울·평점 높은순을 기본으로 사용하고 15곳씩 표시합니다. 평점 높은순은 왼쪽, 리뷰 많은순은 오른쪽에 배치하며 정렬을 변경하면 다른 검색 조건은 유지하고 1페이지로 이동합니다. 저장·공유된 검색 조건·정렬·페이지는 유지하며, 명시적으로 지역을 비우면 전국 검색입니다. API 자체의 빈 `region`은 전국 조건이므로 관리자 일정의 병원 선택에도 사용할 수 있습니다.

상세는 가입 병원의 기본 필드와 상세 캐시를 합칩니다. 상세 3종(진료과·특수진료·전문병원 지정)은 기존처럼 필요할 때 조회하고 완전한 결과를 1시간 캐시합니다. 이때 성공한 외부 상세 조회는 `LIVE`, 저장된 상세 재사용은 `CACHE`이며, 근거마다 출처·조회 시점을 포함합니다. 가입 정보가 없거나 등록 상태가 중지된 병원은 404, 활성 등록 병원의 기본정보가 비활성인 경우는 410입니다. 검색과 상세에는 가입한 병원의 실제 등록 의료진을 사용합니다.

비활성 병원에는 새 가상 의료진·일정 조회와 예약 생성·변경을 허용하지 않습니다. 이미 저장한 예약 조회·취소와 과거 이력은 보존합니다. 원본 `apiFields`, 암호화된 `externalId`와 내용 비교용 해시는 공개 병원 응답에 포함하지 않습니다.

병원 정보의 선택 필드 `latitude`, `longitude`는 HIRA가 제공한 유효 좌표입니다. 프런트 지도는 이 좌표를 우선 사용하고, 없는 경우 카카오 지도 SDK로 병원 주소를 변환합니다. 주소가 모호하거나 위치를 확인하지 못하면 좌표를 추정해 표시하지 않습니다. `SAMPLE` 병원은 실제 위치 안내에서 제외합니다. 지도·외부 길찾기 연결을 위한 새 서버 API나 사용자 현재 위치 수집은 추가하지 않습니다.

## AI 상담

아래는 GPT 대화·DB 조회 도구의 API 계약입니다. 로컬 검증 범위와 실제 운영 반영 여부는 해당 PR·Vercel production 기록으로 확인합니다. `POST /api/chat`은 가입 완료 개인 계정(`USER`, `ADMIN`)만 사용합니다. 비로그인 401, 병원·가입 미완료 계정 403이며 응답은 `Cache-Control: private, no-store`입니다. 이력 조회의 회원 ID는 JWT에서 정하고 본문이나 모델 인수로 바꾸지 않습니다.

요청은 `{messages:[{role,content}],region?,location?:{latitude,longitude},action?,visitContext?,contextToken?:string}`입니다. 메시지는 `user/assistant` 역할, 1~20개, 각각 1~1500자, 총 9000자 이하이고 마지막은 `user`입니다. 위치는 명시적으로 제공한 국내 좌표만 사용합니다. `action:{type,reservationId?}`은 기존 `FIRST_VISIT/FOLLOW_UP/SAME_HOSPITAL/OTHER_HOSPITAL/CLINIC/LARGE/ANY/KEEP_REGION/NATIONWIDE/CHOOSE_REGION` 선택과 호환하며 예약 쓰기 명령이 아닙니다.

GPT가 전체 대화와 최신 발화를 읽어 질문·조회·설명을 결정합니다. 서버는 고정된 초진·재진·규모·지역 질문 순서를 강제하지 않습니다. `visitContext`와 `action`은 화면 참고값이며 권한·DB 사실·진료기록으로 신뢰하지 않고 필요한 자료는 도구로 재조회합니다.

병원 조회 도구의 지역은 프로젝트에 포함된 시군구 목록으로 도·도시 조합을 정규화합니다. `경기 화성`, `충북 청주`, `전북 전주`처럼 시·군 접미사를 생략해도 해당 시·군 조건을 유지하며, 추가 구·동 조건을 버리거나 도 전체로 검색 범위를 넓히지 않습니다. 증상 문장이나 부정 표현을 지역명으로 받지는 않습니다.

`contextToken`은 `visitContext`와 별개의 불투명 문자열입니다. 서버의 `ChatEvidence`가 성공한 도구 조회의 제한된 필드와 관찰 시각(`observedAt`)을 회원에 묶어 AES-GCM으로 암호화합니다. 발급 후 60분 유효하며 최신 6개 근거만 유지하고 직렬화된 근거가 32,000바이트를 넘으면 오래된 것부터 제외합니다. 토큰 문자열은 최대 65,536자입니다. 대화 원문·GPS·임의 모델 인수는 담지 않고 토큰·근거를 DB에 영구 저장하지 않습니다.

화면은 응답 토큰을 React 메모리에만 보관해 다음 요청 최상위에 그대로 전달합니다. 표시·로그·브라우저 영구/세션 저장소에 남기지 않으며 새 상담·계정 변경 또는 응답의 토큰 생략 시 현재 토큰을 초기화합니다. 재시도는 원래 토큰을 포함한 요청 스냅샷을 사용합니다. 토큰 생략·빈 문자열은 이전 근거 없음으로 처리하며, 변조·다른 회원·만료 토큰은 구분 없이 400과 새 상담 안내를 반환합니다. 이전 근거는 관찰 당시의 사실 설명에만 사용하고 현재 표시할 병원 카드·의료진·평점·잔여 시간과 예약 권한은 새로 조회합니다.

| `visitContext` 필드 | 의미 |
| --- | --- |
| `visitType` | `UNKNOWN / FIRST_VISIT / FOLLOW_UP` |
| `hospitalChoice` | `UNDECIDED / SAME_HOSPITAL / OTHER_HOSPITAL` |
| `reservationId?`, `departmentCode?` | 이전 방문·진료과 참고값. 이력 사용 시 소유권·완료 상태·기간·진료과 재검사 |
| `facilityPreference` | `UNDECIDED / CLINIC / LARGE / ANY` |
| `searchScope?`, `searchRegion?` | `UNDECIDED / LOCAL / NATIONWIDE` 및 지역명 |
| `scopeConfirmationRequired?` | 기존 화면과의 호환 필드. 필수 질문 단계가 아님 |
| `recommendationIds?` | 최근 표시한 DB 병원 ID 배열 |
| `selectedHospitalId?`, `selectedDoctorId?`, `selectedDate?` | 선택 병원·의료진 ID와 `YYYY-MM-DD` 날짜. 사용 시 실제 연결과 이용 가능 여부 재검사 |

허용된 함수는 아래 여섯 개뿐입니다. 모델은 임의 쿼리·회원·컬렉션·URL을 지정할 수 없고 예약 생성·변경·취소 도구는 없습니다.

| 도구 | 범위 |
| --- | --- |
| `get_recent_visits` | 본인의 최근 6개월 완료 예약 최대 20건, 선택적 진료과 |
| `get_previous_hospital` | 본인의 특정 완료 예약과 현재 같은 진료과 병원 이용 가능 여부 |
| `search_hospitals` | 진료과·지역/현재 위치·규모·이전 병원 제외 조건의 등록 병원 상위 3곳 |
| `get_hospital` | 활성 병원과 운영 진료과의 공개 정보 |
| `get_hospital_doctors` | 해당 병원·진료과의 활성 등록 의료진 최대 30명 |
| `get_doctor_slots` | 해당 의료진의 특정 날짜 잔여 시간 최대 100개. 오늘부터 365일 이내 |

한 요청은 최대 6번의 모델 왕복·8번의 도구 호출·90초 처리 예산을 사용하고 동일 인수 조회를 반복하지 않습니다. OpenAI Responses 요청은 `store:false`이며 앱은 증상·도구 조회 이력을 새로 영구 저장하지 않습니다. 한국 날짜 기준 하루 60회 사용량만 기록합니다. 모델·조회 오류나 한도 초과에는 `mode:FALLBACK`과 완료하지 못했다는 안내를 반환하고 임의 병원·시간표·예약 성공을 생성하지 않습니다.

응답은 기존 `reply,hospitals,departmentCode?,departmentName?,needsMoreInfo,emergency,mode,source?,notice?,carePreference,careGuidance,followUpOptions,specialty,stage,promptCare`를 유지하며 아래 필드를 포함할 수 있습니다. `mode`는 `AI/FALLBACK`입니다. `stage`의 기존 enum은 호환하지만 새 흐름의 `CONTEXT/RETURN_VISIT/RESULTS/EMERGENCY`는 화면 표시용이며 순차 진행을 뜻하지 않습니다.

| 필드 | 형태·용도 |
| --- | --- |
| `followUpOptions` | GPT가 제안한 선택적 일반 문구 `string[]`. 화면에서 고정 질문을 보충하지 않음 |
| `followUpActions` | 기존 `[{type,label,reservationId?}]`와 호환. 임의 기록 ID로 권한을 얻을 수 없음 |
| `visitContext` | 위 구조를 다음 요청으로 전달. ID 배열을 포함한 스냅샷으로 재시도 |
| `contextToken?` | 회원에 묶인 암호화된 이전 조회 근거. 다음 요청에 그대로 전달하며 화면·저장소에 노출하지 않음 |
| `previousVisits` | `[{reservationId,hospitalId,hospitalName,departmentCode,departmentName,startAt,completedAt:null|string,hospitalAvailable:boolean}]` |
| `bookingSuggestion?` | `{hospitalId,doctorId?,date?,slotId?}`. 이번 요청에서 DB 조회로 검증한 예약 초안 제안 |
| `toolsUsed?` | 이번 응답에서 사용한 허용 조회 도구 이름 배열. 예약 실행 내역이 아님 |

이력은 인증된 본인의 `COMPLETED` 예약 중 `startAt`이 한국 시간 기준 최근 6개월부터 현재까지인 최신 20건입니다. `completedAt`은 완료 처리 시각입니다. 진단·당시 증상·처방·진료 내용은 저장되어 있지 않아 같은 진료과 방문만으로 동일 질환을 판단하지 않습니다. 모델은 제한된 이력 도구 결과를 참고하고 그중 표시할 방문을 선택합니다. 화면은 서버가 검증해 반환한 `RETURN_VISIT.previousVisits`만 최대 3개 표시합니다. 이력 카드 내용을 프런트엔드가 다음 대화 메시지에 다시 합치지는 않습니다.

모델이 표시할 병원·이전 방문 ID는 이번 요청의 도구 결과에 있어야 합니다. 병원 카드의 이름·평점·리뷰 수·주소는 DB 조회값이며 `RESULTS`에서 표시합니다. 응급 응답에는 카드·예약을 연결하지 않고 응급 안내를 표시합니다.

진행 중인 상담에서 현재 위치를 선택하면 단계와 무관하게 좌표와 “현재 위치를 기준으로 찾아주세요.”를 전송합니다. 첫 발화 전에는 좌표만 설정합니다. `CHOOSE_REGION` 선택 시 화면 좌표를 해제합니다. 전국 조회에는 지역·좌표 제한을 적용하지 않으며 현재 위치 조회는 직선거리 30km 범위입니다. `search_hospitals.excludePreviousHospitals:true`이면 서버가 본인의 최근 동일 진료과 방문 병원을 제외합니다. 후보가 부족해도 이 조건을 완화해 수를 채우지 않습니다.

추천은 활성 HIRA 기본정보·가입 상태·관리 진료과와 지역·규모 조건을 적용한 전체 후보에서 병원 리뷰를 집계합니다. `CLINIC`은 진료과에 맞는 의원·병원 등, `LARGE`는 종합·상급종합병원, `ANY/UNDECIDED`는 두 규모 범위입니다. `(averageRating*reviewCount+3.8*20)/(reviewCount+20)`로 정렬한 상위 3곳을 반환하고 동점은 리뷰 수·거리·이름·ID로 정렬합니다. 화면은 실제 평균 별점과 리뷰 수를 표시하며 무평가는 `null/0`입니다. 순위는 진료의 질을 보장하지 않으며 종합·상급종합을 대학병원 인증으로 표시하지 않습니다. 새 경로는 기존 웹 검색이나 기본 공공 API를 자동 호출하지 않습니다.

예약 제안만으로 폼이나 예약을 자동 실행하지 않습니다. 사용자가 일치하는 병원 카드를 누르면 `GET /api/hospitals/{id}/doctors?department=...`와 필요한 `GET /api/slots?doctorId=...&date=YYYY-MM-DD`로 등록 의료진·날짜·잔여 시간을 재확인합니다. 불일치·마감은 직접 선택, 조회 실패는 재시도로 안내하고 취소·새 발화·종료 후 늦은 응답을 무시합니다.

사용자가 최종 요약과 확인 체크를 마치고 확정할 때만 `POST /api/reservations`에 `{slotId}`와 `Idempotency-Key`를 전달합니다. 중복 클릭을 막으며 결과 불명 오류는 같은 요청·키로 확인합니다. 기존 상세 예약과 변경 API는 유지하고 성공 응답 전에는 완료로 표시하지 않습니다. 검증 결과는 실행한 커밋과 범위를 함께 기록하며 [추천 동작](recommendations.md)을 참고하세요.

## 예약 정합성

리뷰 작성 본문은 `{target, rating, comment?}`입니다. 완료 시각부터 정확히 7일이 되기 전까지 병원(`HOSPITAL`)과 담당 의료진(`DOCTOR`)을 각각 한 번씩 평가할 수 있습니다. 대상마다 별점은 정수 1~5이며 글은 선택 사항으로 최대 50 유니코드 코드 포인트까지 입력할 수 있습니다. 같은 대상에 다시 쓰거나 작성 기한이 지나면 409, 타인의 예약이면 404입니다. 개인 예약의 `hospitalReviewSubmitted`, `doctorReviewSubmitted`가 대상별 작성 여부를 나타내며, 두 대상에 모두 작성하면 `reviewSubmitted`도 참입니다. 한 번도 작성하지 않은 예약은 세 필드를 생략할 수 있습니다.

병원의 공개 리뷰 목록은 `target=HOSPITAL`(기본값) 또는 `target=DOCTOR`로 나누어 기본으로 좋아요순의 `{items, page, hasNext}`를 반환합니다. `target=DOCTOR&doctorId={id}`는 해당 병원과 의료진 ID가 모두 일치하는 리뷰만 조회합니다. `doctorId`를 생략하면 해당 병원 의료진 전체를 조회하고, 일치하는 리뷰가 없으면 빈 목록을 반환합니다. 빈 `doctorId`를 보내거나 병원 리뷰에 이 필터를 지정하면 400입니다.

각 항목에는 공개 리뷰 ID인 `id`, 조회 대상 `target`, 예약 당시 의료진 이름 `doctorName`, 해당 대상의 `rating`, `comment`, 작성 시각 `createdAt`이 있습니다. 의료진 리뷰 항목은 의료진 목록과 같은 공개 ID `doctorId`를 함께 제공합니다. 이전 통합 리뷰에는 두 목록에서 각 대상의 별점과 원문이 표시되며 `isCombinedReview: true`가 추가됩니다. 병원 검색과 상세의 `averageRating`은 병원 별점 평균, 의료진 목록의 `averageRating`은 해당 병원의 해당 의료진 별점 평균입니다. 평균은 소수점 한 자리로 반올림하고 `reviewCount`는 각각의 평가 수입니다. 평가가 없으면 각각 `null`, `0`입니다.

작성 응답과 공개·개인 리뷰 목록의 `authorNameMasked`는 작성자의 현재 이름을 가린 표시명입니다. 한 글자 이름은 `*`, 두 글자 이름은 `이*`, 세 글자 이상은 첫 글자와 마지막 글자 사이를 글자 수만큼 가려 `김*형`처럼 표시합니다. 조합형 문자와 이모지는 화면에 보이는 한 글자 단위로 셉니다. 기존 리뷰도 예약과 현재 회원을 연결해 같은 방식으로 처리하며, 탈퇴·이름 누락·예약 정보 누락 시에는 `익명`입니다.

리뷰 항목의 `likeCount`는 대상별 좋아요 수이며 `likedByMe`는 요청한 회원의 하트 상태입니다. 비로그인 조회는 `likedByMe: false`입니다. 공개 목록과 개인 목록 모두 `sort=LIKES`(기본) 또는 `sort=LATEST`를 지원하며, `sort`를 생략하면 좋아요순으로 반환합니다. 좋아요 수가 같으면 최신순입니다. 정렬을 적용한 뒤 페이지를 나누고 `page`는 0부터, `size`는 1~50입니다. 회원별 응답은 `Cache-Control: no-store, private`로 제공합니다.

가입을 마친 USER 및 ADMIN은 공개 ID와 대상(`HOSPITAL` 또는 `DOCTOR`)으로 하트를 추가하거나 해제할 수 있습니다. 요청 본문 없이 PUT으로 추가하고 DELETE로 해제합니다. 성공 응답은 `{id, target, likedByMe, likeCount}`입니다. 같은 요청을 반복해도 수가 중복 반영되지 않습니다. 기존 통합 리뷰의 병원·의료진 하트는 같은 공개 ID에서도 독립적입니다. 병원 계정은 403, 없는 리뷰·대상 조합은 404입니다.

개인 목록은 `scope=WRITTEN`(기본, 작성한 리뷰) 또는 `scope=LIKED`(좋아요한 리뷰)이고 응답은 `{items, page, hasNext}`입니다. 각 항목은 공개 항목에 `hospitalId`, `hospitalName`, `hospitalAvailable`을 추가합니다. 작성 목록에서 최신은 후기 작성 시각, 좋아요 목록에서 최신은 하트를 누른 시각이며 이 시각은 `likedAt`으로도 제공합니다. 운영이 종료된 병원도 개인 기록에서 확인하거나 기존 하트를 해제할 수 있습니다. 해당 병원에 새 하트를 추가할 수 없습니다.

작성한 리뷰 화면은 `sort=LATEST`로 읽어 작성일(한국시간)·병원별로 묶고, 병원 리뷰 위·의료진 리뷰 아래로 배치하며 본인 이름은 생략합니다. 그룹 기준은 진료일이 아닌 `createdAt`입니다. 좋아요한 리뷰 화면은 좋아요순·최신순 선택을 유지합니다.

생성·변경 본문은 `{slotId}`입니다. 생성·변경·취소·병원 진료 완료 모두 `Idempotency-Key` 헤더를 전달합니다. 사용자·키와 정규화한 작업 내용의 SHA-256 해시를 저장합니다. 같은 키·같은 작업은 기존 응답, 다른 작업은 409입니다. 요청 키에는 자동 TTL을 두지 않으며 회원 삭제 시 해당 회원 키를 제거합니다.

예약 상태는 `RESERVED`, `COMPLETED`, `CANCELED`입니다. 변경은 `reservationEvents.action=CHANGE`로 기록하며 `CHANGED` 상태를 만들지 않습니다. 서버에서 소유권·참조 ID·정원·휴진을 확인합니다. 정원 확보/반환, 예약·응답·이력 저장은 하나의 트랜잭션이며 실패하면 롤백합니다. 반복 취소는 정원을 두 번 반환하지 않습니다. 개인 내 예약은 예약 중·완료 내역·취소 내역으로 구분하고, 병원 예약 목록도 완료 상태로 필터링할 수 있습니다.

병원에서 수행한 변경·취소·완료 이력은 `HOSPITAL_CHANGE`, `HOSPITAL_CANCEL`, `HOSPITAL_COMPLETE`로 기록하고 `actorId`는 병원 계정입니다. 개인 신규 예약은 등록 병원의 활성 의료진과 `isVirtual:false`인 일정만 가능합니다. 예전 개인 예약 내역과 취소 기능은 유지합니다.

진료 완료는 로그인한 `HOSPITAL` 계정의 활성 등록과 예약의 병원 소속을 확인한 후에만 가능합니다. `RESERVED`에서 `COMPLETED`로 변경하면서 서버 시각인 `completedAt`, 처리한 병원 계정의 `completedBy`, `updatedAt` 및 요청 결과·이력을 한 트랜잭션으로 저장합니다. 예약 응답은 선택 필드 `completedAt`을 포함하며, 개인에게 완료 처리 권한은 없습니다. 이미 완료한 예약에 다시 완료를 요청해도 최초 완료 시각·처리자와 이력을 중복 갱신하지 않습니다.

완료할 때 `timeSlots.reservedCount`는 줄이지 않으므로 소비한 예약 자리를 다른 회원에게 다시 제공하지 않습니다. 완료한 예약은 개인·병원 모두 변경·취소할 수 없습니다. 예약 날짜·시각에 따른 자동 완료나 완료 요청 시각 제한은 없으며, 병원이 실제 진료 여부를 확인한 뒤 직접 완료합니다. 회원·병원 탈퇴 또는 의료진 삭제 시에도 완료 상태와 이력을 보존하며, 탈퇴로 인한 예약 취소는 `RESERVED`에만 적용합니다.

관리자 일정 생성 본문은 `{doctorId,date,startTime,endTime,intervalMinutes,capacity}`, 변경은 `{capacity,closed}`입니다. 기존 예약보다 작은 정원이나 예약이 있는 일정의 휴진 변경은 409로 거부합니다.

관리자 회원 목록은 가입 완료 회원만 반환합니다. 화면은 개인 회원(`USER`, `ADMIN`)과 병원 회원(`HOSPITAL`) 탭으로 나누며, 병원 목록에는 사업자등록번호와 전화번호를 표시합니다. 병원 회원 응답에만 `hospitalId`, `businessNumber`를 추가합니다. 모든 ADMIN 계정은 삭제 대상에서 제외합니다.

GET `/api/admin/members`는 `type=personal|hospital|all`(기본 `all`), `q`(최대 100자), `page`(기본 1), `pageSize`(기본 50, 1~100)를 받습니다. 개인은 이름 또는 연락처, 병원은 사업자등록번호로 부분 검색합니다. 번호의 하이픈·공백·괄호를 무시하며 정규식 문자는 일반 글자로 취급합니다. 병원 검색에 숫자가 아닌 문자를 넣으면 결과가 없습니다. 응답은 `{items,total,page,pageSize,personalCount,hospitalCount}`이며 `total`은 현재 검색 결과 수, 두 유형별 건수는 검색 전 전체 수입니다. 범위를 벗어난 페이지는 마지막 페이지로 보정합니다. 화면의 검색·초기화·유형 전환은 1페이지부터 표시합니다.

신뢰된 운영 스크립트가 생성한 임시 회원은 목록에 `testUser:true`를 추가해 표시합니다. 이 값은 공개 가입 요청으로 설정할 수 없습니다. 임시 회원도 개인별로 다른 전화번호·이메일을 사용하며 일반 회원과 동일한 중복 제한을 적용합니다. 임시 회원의 아이디 로그인은 가능하지만, 가상 연락처를 이용한 이메일·문자 인증, 비밀번호 변경/찾기, 이메일 변경과 본인 탈퇴는 403으로 거절합니다. 관리자는 기존 삭제 API로 임시 회원을 삭제할 수 있습니다. 문자 인증 후 기존 가입 방식 안내에서는 임시 회원을 제외합니다.

DELETE `/api/admin/members/{id}`는 관리자만 개인·병원 회원을 삭제할 수 있습니다. 개인 회원은 기존대로 회원 삭제·활성 예약 취소·정원 반환·요청 키 제거를 한 트랜잭션으로 처리합니다. 병원 회원은 계정과 일치하는 등록의 병원 ID·소유자·사업자등록번호를 확인하고, 계정·`hospitals` 병원 문서·관련 요청 및 인증 자료를 삭제하면서 병원 의료진을 비활성화하고 일정을 닫습니다. 해당 병원의 `RESERVED` 예약을 취소하고 정원을 반환하며, 관리자 ID와 `CANCEL` 이벤트를 기록합니다. 이 전체 작업이 한 트랜잭션이므로 등록 정보 불일치(409)나 처리 실패 시 함께 되돌립니다.

병원 탈퇴 후에도 과거 예약·리뷰의 병원명을 표시할 수 있도록 `hospitalDetails`에 표시 정보를 남깁니다. 의료진·일정 문서와 예약·이벤트 이력은 보존합니다. 삭제 후 공개 검색·신규 예약·기존 병원 계정의 로그인과 관리는 차단됩니다. 같은 병원은 사업자 조회부터 다시 진행해 새 계정으로 가입할 수 있으나 기존 의료진과 일정은 자동으로 활성화하지 않습니다. 삭제 응답은 `{message,deletedUserId,canceledReservations}`를 유지합니다.

병원 본인의 탈퇴는 DELETE `/api/members/me`에 `{password}`를 전송합니다. 서버가 현재 로그인한 LOCAL 병원 계정과 현재 비밀번호를 확인한 뒤 위와 같은 병원 정리 작업을 한 트랜잭션으로 실행합니다. 본문의 다른 회원 ID로 대상을 바꿀 수 없습니다. 병원 계정에는 문자 인증을 요구하지 않으며 개인 USER의 문자 인증과 ADMIN 탈퇴 금지는 그대로 유지합니다. 성공하면 `{message,deletedUserId,canceledReservations}`를 반환하고 모든 기존 세션은 사용할 수 없습니다. 화면에서는 로그인·캐시를 비우고 홈으로 이동합니다.

## 오류

일반 오류 본문은 `{message}`입니다. 잘못된 입력 400, 인증 없음·만료 401, 권한 부족 403, 없는 자료 404, 중복·정합성 충돌 409, 상담 제한 429를 사용합니다. 최종 가입 중복 오류에는 기존 가입 방식을 포함하지 않습니다. 가입 방식 안내는 위의 `SIGNUP` 문자 인증 성공 응답에서만 제공합니다. 프론트는 입력 내용과 안내를 유지하며 인증 재시작·직접 검색·재시도 동작을 제공합니다.
