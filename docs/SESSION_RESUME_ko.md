# 에코 트레킹 세션 재개 안내

## 현재 작업 상태 (2026-12-02)

현재 작업 버전은 `0.4.22` (`versionCode=38`)이다. 운영 패키지는 `org.zetamesh.gnss.v3`, 테스트(Staging) 패키지는 `org.zetamesh.gnss.v3.staging` (`에코 트레킹 TEST`)이다.

- `0.4.22`는 테스트용 Supabase 프로젝트(`supabase-auth-app-staging`, `kqnjccflulkimvwkuvgk`)와 운영 프로젝트(`supabase-auth-app`, `bonejjsjfagjpdbxqwyz`)를 분리하고 `build.ps1 -Environment staging|prod` 파이프라인을 구축했다. 자세한 절차는 [배포 및 환경 분리 안내](DEPLOYMENT_ko.md)에 기록했다.
- `0.4.21`은 5대 국립공원(북한산 15 · 지리산 20 · 팔공산 13 · 무등산 12 · 내장산 12 = 총 72개 전 코스)을 국립공원공단 SHP 및 OSM 실제 연속 좌표로 연결·검증 완료했으며, 외곽 코스 등고선/위성/동화 3종 지도 타일 자동 맞춤과 초록 등산로 상시 표시를 통합했다.

- 로컬 0.4.13은 통과 순서대로 코스 이름을 생성하며, 지리산에 공식 좌표를 바탕으로 재생 가능한 12개 경로를 추가했다. 원본 위치와 확인한 범위는 [지리산 데이터 조사](JIRISAN_TRAIL_AUDIT_ko.md)에 기록했다.
- 0.4.12는 코스 지도에서 목적지 필터, 재생 경로와 번호 표식을 제공한다. 데이터 등록과 내장산 순환 코스의 좌표 확보 상태는 [등산로 등록](TRAIL_PREVIEW_ko.md)에 기록했다.
- GitHub의 `main`과 `development/v3`에 0.4.4 소스가 있다. 다른 PC에서 작업을 재개할 때는 저장소를 복제하고 `development/v3` 브랜치로 전환한 뒤 저장소 루트에서 `python tools/resume_check.py`를 실행한다.
- 기존 빌드는 `android/eco-trekking/build/EcoTrekking-0.4.3.apk`, 동일한 서명으로 검증한 업데이트는 `.local-test/verified-build/EcoTrekking-0.4.4.apk`이다. 업데이트 APK의 SHA-256은 `3F2BDB9EA780BA3A3459AC0FC5CD8B62F376AA66141709E9378C2A9A7A336658`이다.
- Android 15 에뮬레이터에서 0.4.3→0.4.4 업데이트, 합성 로그인 상태 유지, 이전 산행 원본 보존, 16만 좌표 복원 및 재부팅 후 3일 주기 작업 예약 유지를 확인했다. 로그아웃 상태에서 예약 작업을 강제 실행해 실제 Supabase 점검 행 조회도 확인했다. 실제 계정과 갤럭시 단말 검증은 다음 작업에 있다.

## 이전 배포 기록 (2026-11-30)

- **0.3.2 배포 파일**: `G:\내 드라이브\EcoTrekking-0.3.2.apk` (SHA-256 `B449BF61B4DAB9E20DFA9F64D2FC95D04B517E68BAB788A1C2AD66C1801746BE`, 기존 `0.1.0`~`0.3.1`과 동일 서명키 `SHA-1: 30:32:2C:...`로 서명되어 기존 `hikes.db` 기록 유지 업데이트 가능)
- **핵심 완료 내역 (`v0.2.0` ~ `v0.3.2`)**:
  - `v0.3.2`: **아이디(이메일) 찾기**(이름·전화번호 `SHA-256` 해시 대조 마스킹 이메일 힌트 + 기기 최근 계정 기억) 및 **비밀번호 찾기·재설정**(재설정 메일 발송 + 앱 내 링크/코드 직접 변경 + PC `localhost:3000` 인증·재설정 수신 창) 구현
  - `v0.3.1`: 안드로이드 `계정 · 복구` 모달(`#accountModal`) DOM 파싱 순서 문제 및 CSP `form-action 'none'`으로 인한 모달 제출 차단 버그 수정
  - `v0.3.0`: **Supabase 이메일 회원가입·로그인** 및 **기기 변경 시 산책·등산 기록 자동 백업·복구**(`public.eco_hikes` + 사용자별 RLS 격리, `HikeStore` v2 마이그레이션), **서버 절전 방지 자동 스케줄러**(안드로이드 재부팅 유지형 3일 주기 `CloudKeepAliveJobService` + 앱 실행 시 자동 동기화 점검)
  - `v0.2.5`: 상단 헤더 **`← 뒤로` 버튼** 추가 및 안드로이드 단말기 **시스템 뒤로 가기 버튼/제스처(`OnBackInvokedCallback` / `onBackPressed`)** 연동(상세 경로 → 기록 목록 → 홈 순차 복귀, 홈 화면 2회 확인 후 종료·기록 중 백그라운드 전환)
  - `v0.2.4`: 도로 중심선 벡터(간선도로 우선 + 이면골목 보조) 추출 기반 **GPS 자석 보정** 및 실내 진입 후 **반사파 꼬리 뭉침 자동 절단**, **구글어스풍 3D 입체 디오라마 뷰**(입체 나무 단면 보드, 수채화 원경 산능선, 입체 오두막·숲언덕, `3D 뷰`/`2D 평면` 및 `GPS 보정`/`원본 GPS` 토글, 보정 거리 비교 표시)
  - `v0.2.3`: 산행 종료 인사 화면(`오늘도 잘 걸었어요.`)의 `처음 화면으로` 버튼 대비 복원 및 잔여 코스 선택 UI 숨김
  - `v0.2.1` ~ `v0.2.2`: 모바일 GPU 실시간 블러 제거 및 안착 화면 정적 뷰포트 캐싱(`staticViewCanvas`) + 광원 스프라이트 프리렌더링으로 착륙 이후 반딧불이·나비·연기 `60~120Hz` 네이티브 VSync 달성
  - `v0.2.0`: `일상 산책` 코스 신설, Android 네이티브 `Maps Static API` 프록시·디스크 캐시·일일 50회 상한, 3D 지구본→한반도→구름 동화 하강 연출, 구역별 동화 마을 풍경 합성 및 발걸음 수채화 번짐

## 비공개 키 보관 위치 (절대 Git 커밋 금지)

- **Android 서명 키**: `C:\user kim\keystore-backup\eco-trekking-debug.keystore` (및 `C:\Users\tlsej\keystore-backup\`, `G:\내 드라이브\EcoTrekking-Keystore-Backup\`)
- **Google Maps API 키**: `C:\Users\tlsej\Desktop\api key 매우 즁요\구글 지도 api 키.txt` (`build.ps1` 실행 시 임시 작업 폴더 에셋으로만 주입 후 즉시 삭제됨, Git 추적 차단)
- **Supabase 공개 연결 설정**: `C:\Users\tlsej\Desktop\api key 매우 즁요\supabase-config.json` (`build.ps1` 실행 시 임시 에셋 주입 및 WebView 직접 조회 차단)

## 바로 이어갈 다음 작업

1. 갤럭시 S26+에 현행 소스로 검증한 APK를 기존 앱 위에 업데이트한다. 산행 기록 보존, 재시작 시 로그인 유지, 만료 시 토큰 갱신, 같은 계정의 산행 백업·복원을 확인한다.
2. **차기 확장 기능 검토**:
   - 3D 동화 산책로 웹 링크 공유 기능 및 주간 걷기 거리 랭킹 기능 설계·구현을 검토한다.
