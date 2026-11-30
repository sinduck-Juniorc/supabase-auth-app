# 에코 트레킹 세션 재개 안내

## 1. 현재 기준 상태 (2026-11-30)

- **현재 제품**: `android/eco-trekking/` (`EcoTrekking 0.3.1`, `versionCode=9`, 패키지 `org.zetamesh.gnss.v3`)
- **최신 빌드 산출물**: `G:\내 드라이브\EcoTrekking-0.3.1.apk` (SHA-256 `9A327E1095543906EC11D70379369E5F9DA17A3FF4BB93A1BA396154C34D0EE6`, 기존 `0.1.0`~`0.3.0`과 동일 서명키 `SHA-1: 30:32:2C:...`로 서명되어 기존 `hikes.db` 기록 유지 업데이트 가능)
- **핵심 완료 내역 (`v0.2.0` ~ `v0.3.1`)**:
  - `v0.3.1`: 안드로이드 `계정 · 복구` 모달(`#accountModal`) DOM 파싱 순서 문제 및 CSP `form-action 'none'`으로 인한 모달 제출 차단 버그 수정
  - `v0.3.0`: **Supabase 이메일 회원가입·로그인** 및 **기기 변경 시 산책·등산 기록 자동 백업·복구**(`public.eco_hikes` + 사용자별 RLS 격리, `HikeStore` v2 마이그레이션), **서버 절전 방지 자동 스케줄러**(안드로이드 재부팅 유지형 3일 주기 `CloudKeepAliveJobService` + 앱 실행 시 자동 동기화 점검)
  - `v0.2.5`: 상단 헤더 **`← 뒤로` 버튼** 추가 및 안드로이드 단말기 **시스템 뒤로 가기 버튼/제스처(`OnBackInvokedCallback` / `onBackPressed`)** 연동(상세 경로 → 기록 목록 → 홈 순차 복귀, 홈 화면 2회 확인 후 종료·기록 중 백그라운드 전환)
  - `v0.2.4`: 도로 중심선 벡터(간선도로 우선 + 이면골목 보조) 추출 기반 **GPS 자석 보정** 및 실내 진입 후 **반사파 꼬리 뭉침 자동 절단**, **구글어스풍 3D 입체 디오라마 뷰**(입체 나무 단면 보드, 수채화 원경 산능선, 입체 오두막·숲언덕, `3D 뷰`/`2D 평면` 및 `GPS 보정`/`원본 GPS` 토글, 보정 거리 비교 표시)
  - `v0.2.3`: 산행 종료 인사 화면(`오늘도 잘 걸었어요.`)의 `처음 화면으로` 버튼 대비 복원 및 잔여 코스 선택 UI 숨김
  - `v0.2.1` ~ `v0.2.2`: 모바일 GPU 실시간 블러 제거 및 안착 화면 정적 뷰포트 캐싱(`staticViewCanvas`) + 광원 스프라이트 프리렌더링으로 착륙 이후 반딧불이·나비·연기 `60~120Hz` 네이티브 VSync 달성
  - `v0.2.0`: `일상 산책` 코스 신설, Android 네이티브 `Maps Static API` 프록시·디스크 캐시·일일 50회 상한, 3D 지구본→한반도→구름 동화 하강 연출, 구역별 동화 마을 풍경 합성 및 발걸음 수채화 번짐

## 2. 비공개 키 보관 위치 (절대 Git 커밋 금지)

- **Android 서명 키**: `C:\user kim\keystore-backup\eco-trekking-debug.keystore` (및 `C:\Users\tlsej\keystore-backup\`, `G:\내 드라이브\EcoTrekking-Keystore-Backup\`)
- **Google Maps API 키**: `C:\Users\tlsej\Desktop\api key 매우 즁요\구글 지도 api 키.txt` (`build.ps1` 실행 시 임시 작업 폴더 에셋으로만 주입 후 즉시 삭제됨, Git 추적 차단)
- **Supabase 공개 연결 설정**: `C:\Users\tlsej\Desktop\api key 매우 즁요\supabase-config.json` (`build.ps1` 실행 시 임시 에셋 주입 및 WebView 직접 조회 차단)

## 3. 바로 이어갈 다음 작업

1. **실물 단말기(`갤럭시 S26+`) `0.3.1` 업데이트 및 클라우드 복구 확인**:
   - 구글 드라이브의 `EcoTrekking-0.3.1.apk`를 기존 앱 위에 그대로 업데이트 설치한다(삭제 불필요, 기존 `hikes.db` 기록 유지 및 v2 자동 업그레이드).
   - 상단 `계정 · 복구`(또는 `기록` 탭 배너)에서 이메일 회원가입/로그인을 수행해 기존 산책 기록 자동 백업(`☁ 백업됨`)을 확인한다.
2. **차기 확장 기능 검토**:
   - 3D 동화 산책로 웹 링크 공유 기능 및 주간 걷기 거리 랭킹 기능 설계·구현을 검토한다.
