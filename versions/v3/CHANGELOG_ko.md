# 에코 트레킹 변경 및 검증 이력

## 2026-11-30 · EcoTrekking 0.3.2 아이디(이메일) 찾기 및 비밀번호 찾기·재설정 구현

- **개인정보 비노출형 아이디(이메일) 찾기 (`public.eco_id_lookup`, `CloudSyncManager.java`, `tracking.js`)**:
  - 가입 시(또는 로그인 후 계정 설정에서) 등록한 이름·연락처를 원문 저장 없이 `SHA-256` 해시와 마스킹된 이메일 힌트(`예: tls***99@gmail.com`)로만 보관하고, `SECURITY INVOKER` 조회 함수(`find_masked_account_emails`)로 대량 스크래핑을 차단하면서 본인 일치 시에만 힌트를 반환하도록 구현했다.
  - 동일 기기에서 로그아웃한 경우 최근 로그인 계정을 즉시 채워 주는 편의 기능을 함께 적용했다.
- **PC·모바일 겸용 비밀번호 찾기 및 재설정 (`CloudSyncManager.java`, `serve_preview.mjs`)**:
  - 재설정 메일 발송(`POST /auth/v1/recover`) 후 PC에서는 `http://localhost:3000` 전용 수신 창에서 바로 새 비밀번호를 저장할 수 있게 했고, 모바일 단독 환경에서도 메일의 재설정 링크(또는 주소창 URL·코드)를 앱에 붙여넣으면 리다이렉트 서버 없이 앱 내부에서 즉시 토큰 검증 후 새 비밀번호로 변경·로그인되도록 구현했다(로그인 상태 내 비밀번호 변경 포함).
- **빌드 및 배포**:
  - 동일 서명 키(`SHA-1: 30:32:2C:...`)로 `EcoTrekking-0.3.2.apk`(`versionCode=10`, SHA-256 `B449BF61B4DAB9E20DFA9F64D2FC95D04B517E68BAB788A1C2AD66C1801746BE`)를 빌드하여 구글 드라이브에 배포했다.

## 2026-11-30 · EcoTrekking 0.3.1 계정 복구 모달 열기 및 CSP 제출 차단 버그 수정

- **안드로이드 `계정 · 복구` 버튼 및 모달 제출 버그 수정 (`index.html`, `tracking.js`)**:
  - `index.html`에서 `tracking.js` 스크립트 실행 시점보다 뒤에 `<dialog id="accountModal">`이 배치되어 초기 DOM 참조가 `null`이 되던 순서 문제를 해결했다(`main` 내부 선배치 및 동적 지연 조회 `getAccountModal()` 적용).
  - 엄격한 보안 정책(`Content-Security-Policy: form-action 'none'`) 환경에서 `<form>` 기본 `submit` 이벤트가 브라우저/WebView에 의해 차단되던 문제를 `<div class="auth-fields">` 및 명시적 클릭·엔터 핸들러(`#authSubmitBtn`)로 전환해 완전히 해결했다.
- **빌드 및 배포**:
  - 동일 서명 키(`SHA-1: 30:32:2C:...`)로 `EcoTrekking-0.3.1.apk`(`versionCode=9`, SHA-256 `9A327E1095543906EC11D70379369E5F9DA17A3FF4BB93A1BA396154C34D0EE6`)를 빌드하여 구글 드라이브에 배포했다.

## 2026-11-30 · EcoTrekking 0.3.0 Supabase 회원가입·로그인, 기기 변경 자동 복구 및 절전 방지 구축

- **Supabase 클라우드 백업 스키마 및 RLS 보안 격리 (`public.eco_hikes`, `public.eco_user_sync_state`, `public.eco_keepalive`)**:
  - 절전 상태였던 서울 리전 Supabase 프로젝트를 재가동하고, 사용자 본인(`(select auth.uid()) = user_id`)만 자신의 산책·등산 기록을 읽고 쓸 수 있는 RLS 정책과 복합 인덱스(`(user_id, started_ms desc)`)를 적용했다(`security` 어드바이저 경고 `0건` 및 비인증 접근 `HTTP 401` 차단 검증 완료).
  - 무료 한도(`500 MB`) 효율 극대화를 위해 경로 좌표 배열을 단일 `jsonb` 컬럼으로 압축 저장하여 약 5만 건 이상의 기록을 추가 비용 없이 보관할 수 있도록 구성했다.
- **안드로이드 회원가입·로그인 및 새 휴대폰 기록 자동 복구 (`CloudSyncManager.java`, `HikeStore.java` v2, `tracking.js`)**:
  - 로컬 `hikes.db`를 스키마 버전 2(`client_uid`, `synced`, WAL 모드, 프로세스 단일 인스턴스)로 무손실 마이그레이션하여, 기존 `0.1.0`~`0.2.5`에서 기록된 산책들도 로그인 즉시 클라우드에 자동 업로드되도록 구현했다.
  - 새 휴대폰에서 동일 계정으로 로그인하면 클라우드의 모든 산책·등산 기록과 상세 GPS 경로를 중복 없이 즉시 복원하며, 보행 중에는 기존과 동일하게 오프라인 상태를 유지하다가 기록 종료 직후에만 백그라운드로 자동 백업한다.
- **무료 서버 7일 절전 방지 자동 스케줄러 (`CloudKeepAliveJobService.java`, `CloudSyncManager.java`)**:
  - 단말기 내부에 재부팅 후에도 유지되는 3일 주기 `JobScheduler` 작업(`CloudKeepAliveJobService`)을 등록해, 앱을 직접 열지 않는 주간에도 미백업 기록 동기화 및 읽기 전용 `eco_keepalive` 1행 조회로 외부 REST/DB 활성 상태를 자동 유지하도록 했다.
- **빌드 및 배포**:
  - 동일 서명 키(`SHA-1: 30:32:2C:...`)로 `EcoTrekking-0.3.0.apk`(`versionCode=8`, SHA-256 `54DD1E75E0086514B20295E04F4AB6E79DD0D057D48B214A20F97D91C6ABA5D2`)를 빌드하여 구글 드라이브에 배포했다.

## 2026-11-30 · EcoTrekking 0.2.5 상단 뒤로 가기 버튼 및 안드로이드 시스템 뒤로 가기 내비게이션 구현

- **화면 내 `← 뒤로` 버튼 및 단계별 화면 복귀 (`index.html`, `tracking.js`, `tracking.css`)**:
  - 홈(`산행`) 이외의 하위 화면(`산행 경로` 상세 지도, `동행 참가` 입력창, `지도`·`동행`·`기록` 탭) 진입 시 상단 헤더 좌측에 `← 뒤로` 버튼을 자동 표시하고, `산행 경로` 상세 화면의 목록 복귀 버튼도 `← 기록 목록`으로 명확히 표기했다.
  - 종료 인사 화면(`body.departed`)에 `처음 화면으로`와 함께 `앱 닫기` 버튼을 제공했다.
- **안드로이드 시스템 뒤로 가기 버튼·제스처 연동 (`TrekkingActivity.java`, `AndroidManifest.xml`)**:
  - Android 13~16 이상 `OnBackInvokedCallback`(`enableOnBackInvokedCallback="true"`)과 하위 버전 `onBackPressed()`를 모두 연결해, 단말기 자체 뒤로 가기 실행 시 앱이 즉시 종료되지 않고 `모달 닫기 → 상세 경로에서 기록 목록 → 하위 탭에서 홈` 순서로 자연스럽게 이동하도록 수정했다.
  - 최상위 홈 화면에서는 1회 입력 시 안내 문구를 띄우고 2초 이내 재입력 시 종료하며, 산행/동행 기록 중일 때는 `moveTaskToBack(true)`로 기록을 끊지 않고 백그라운드로 전환되도록 보호했다.
- **빌드 및 배포**:
  - 동일 서명 키(`SHA-1: 30:32:2C:...`)로 `EcoTrekking-0.2.5.apk`(`versionCode=7`, SHA-256 `5CE2A118FCC34647F692864911C3BEC8873E894BF647ADD66ED4DA988CB1E9C5`)를 빌드하여 구글 드라이브에 배포했다.

## 2026-11-30 · EcoTrekking 0.2.4 3D 입체 디오라마 뷰 및 도로 중심선 GPS 보정 이식 (`0.2.1` ~ `0.2.4`)

- **도로 중심선 벡터 추출 및 GPS 자석 보정 (`tracking-map.js`, `tracking.js`)**:
  - 별도의 외부 유료 도로 보정 API 추가 없이 기존 Google `Maps Static API`(한국 티맵 제휴 지도) 이미지에서 간선도로 우선·이면도로 보조 중심선 벡터장(Voronoi medial-axis)을 직접 추출해, 건물 쪽으로 흔들린 생 GPS 좌표를 실제 보행 도로 중심선으로 매끄럽게 보정했다(직각 모퉁이 보존 스무딩 포함).
  - 보행 말미에 건물 실내로 진입해 좁은 반경 안에서 겹쳐 튄 다중경로(Multipath) 꼬리 구간을 자동 감지·절단해 부풀려진 기록 거리를 실제 보행 거리로 교정하고, 원본 생 GPS 점선과 보정 꽃길(`GPS 보정` ↔ `원본 GPS`)을 비교할 수 있게 했다(오프라인 국립공원 등산로 벡터 스냅 포함).
- **구글어스풍 3D 입체 디오라마 뷰 (`tracking-map.js`, `tracking.css`)**:
  - 지면 수채화 레이어와 지형지물(오두막·소나무·참나무·수풀)을 분리하여, 비스듬히 기울어진 입체 나무 단면 보드 위에 옆벽·지붕·굴뚝을 갖춘 3D 오두막과 입체 숲언덕, 원경 수채화 산능선이 세워지는 3D 원근 투영 카메라(`3D 뷰` ↔ `2D 평면` 부드러운 전환 및 `지구본 비행` 시 3D 카메라 추적)를 구현했다.
- **모바일 120Hz 프레임 최적화 및 UI 마감 (`0.2.1` ~ `0.2.3`)**:
  - 고해상도 모바일 WebView에서 비용이 큰 실시간 `ctx.filter`, `shadowBlur`, 지도 탭 `backdrop-filter`를 전면 제거하고, 착륙 완료 후 3D 디오라마 전체를 `staticViewCanvas` 1장으로 캐싱해 반딧불이·나비·연기가 `60~120Hz` 네이티브 주사율(`~0.15ms`/프레임)로 유영하도록 개선했다.
  - 종료 인사 화면(`body.departed`)의 `처음 화면으로` 버튼 어두운 유리 테마 대비를 복원하고 잔여 코스 선택 컨트롤을 숨겼다.
- **빌드 및 배포**:
  - 동일 서명 키(`SHA-1: 30:32:2C:...`)로 `EcoTrekking-0.2.4.apk`(`versionCode=6`, SHA-256 `74147D9DA4DA51F46E1C26BCDBBFAA1E2DCEA03F8E241D0C01D52F2B90DD5246`)를 빌드하여 구글 드라이브에 배포했다.

## 2026-11-29 · EcoTrekking 0.2.0 동화 구역 지도 · 지구본 하강 연출 · 일상 산책 이식 완료

- **일상 산책 코스 및 Google Maps Static API 안전 연동 (`TrekkingActivity.java`, `build.ps1`)**:
  - 5대 국립공원 오프라인 등산로 외에 `일상 산책` 코스를 신설하고, 기존 `0.1.0`에서 국립공원 선택 상태로 일반 동네를 걸었던 기록도 경로 좌표 거리를 판별해 자동으로 동화 마을 지도로 매핑되도록 호환성을 확보했다.
  - 보행 기록 중(`TrackingService`)에는 네트워크를 일절 사용하지 않아 `0.1.0`의 오프라인 저전력 특성을 유지하며, 완료된 기록/지도 열람 시에만 `TrekkingActivity`가 `X-Android-Package` 및 `X-Android-Cert` 헤더로 `Maps Static API`를 호출해 앱 내부 캐시(`cache/maps/`)에 영구 저장한다(일일 50회 안전 상한 적용, API 키는 로컬 빌드 시 임시 에셋으로만 주입하고 Git 추적 및 JS 직접 접근 차단).
- **살아있는 동화 지도 및 지구본 하강 연출 (`tracking-map.js`, `tracking.js`, `tracking.css`)**:
  - 기록 열람 시 수채화 3D 지구본 → 한반도 권역 줌 → 2층 구름 활강 → 클로즈업 등속 붓질로 이어지는 약 6.5초 동화 하강 애니메이션을 구현했다.
  - 실제 도로망은 정확히 남기면서 나머지 블록들을 구역 성격(솔바람 숲언덕, 지붕 마을, 잔디 광장, 들꽃 정원, 시냇물)에 맞는 수채화 동화 풍경으로 자동 합성하고, 내가 걸어간 길 주변 구역부터 수채화 색채가 번져 피어나도록 연출했다(들꽃 개화, 나비·꿀벌·반딧불이, 팝업북 기억 미니어처, 야경 창문 불빛 포함).
- **실내 진입 시 GPS 반사파 표류 보정 (`TrackingService.java`)**:
  - 위치 정확도 허용 기준을 `50m → 28m`로 강화하고 최소 이동 거리 가중치를 조정해 건물 실내 진입 후 반사파로 인한 허위 거리 누적을 억제했다.
- **빌드 및 배포**:
  - 기존 서명 키(`eco-trekking-debug.keystore`, 인증서 SHA-1 `30:32:2C:...`)로 `EcoTrekking-0.2.0.apk`(`versionCode=2`, SHA-256 `ECC48B37...`)를 빌드하여 기존 앱 데이터(`hikes.db`) 유지 덮어쓰기 업데이트가 가능하도록 구글 드라이브에 배포했다.

## 2026-11-29 · EcoTrekking 0.1.0 야외 화면 잠금 실측 합격 및 구형 실험 일괄 폐기

- **야외 실측 검증 (갤럭시 S26+, 일반 도로 보행 구간)**:
  - 출발 편(화면 잠금·손/주머니 휴대, 약 15분): `0.91 km · 136개 위치` 연속 기록. 현장 축척 안내판 기준 실제 도로 길이(`약 0.90 km`) 및 굴곡 각도와 일치함을 확인했다.
  - 귀가 편(화면 잠금·주머니 휴대, 약 15분 + 실내 진입 후 4분 미종료): `1.15 km · 171개 위치` 연속 기록. 야외 구간 일치 및 실내 진입 후 4분간 GPS 반사파 표류(`+0.24 km`, `+35개 위치`) 특성을 확인했다.
  - 시간대별 배경 자동 전환(`10:08` 아침 꽃밭 → `12:28` 오후 소나무 숲) 및 배터리 소모(`10:08` 58% → `12:28` 55%, 미충전 2시간 20분간 `3%p` 감소)를 확인했다.
- **보안 백업 및 작업 폴더 대청소**:
  - `eco-trekking-debug.keystore`(SHA-256 `3FDC83DD...`, 인증서 SHA-1 `30:32:2C:...`)를 Git 외부 안전 경로에 다중 백업했다.
  - 사용자 결정에 따라 2026-11-28 이전의 구형 앱 실험(`gnss-assist`, `onehop`, `relay`), UNO R4 펌웨어, 50노드 연구 자료, 구형 로그인 웹사이트 코드를 작업 트리에서 일괄 폐기하고 에코 트레킹 MVP 전용 구조로 개편했다.

## 2026-11-28 ~ 2026-11-29 · EcoTrekking 0.1.0 Android MVP 및 단독 시연 HTML 구현

- `android/eco-trekking/`에 단독 산행(`TrackingService`, `HikeStore`) 및 Bluetooth RFCOMM 교대 동행(`GroupLink`), 내장 WebView UI(`TrekkingActivity`, `index.html`, `tracking.js`, `tracking-map.js`)를 구현하고 `EcoTrekking-0.1.0.apk`(SHA-256 `5E209D83...`)를 빌드했다.
- PC 웹브라우저에서 오프라인으로 디자인·시간대·날씨·가상 산행을 시연할 수 있는 미리보기 HTML을 구성했다.
