# 에코 트레킹 세션 재개 안내

## 1. 현재 기준 상태 (2026-11-29)

- **현재 제품**: `android/eco-trekking/` (`EcoTrekking 0.2.0`, `versionCode=2`, 패키지 `org.zetamesh.gnss.v3`)
- **최신 빌드 산출물**: `G:\내 드라이브\EcoTrekking-0.2.0.apk` (SHA-256 `ECC48B37D5505CE513480BAFB9A6B6937CFC0DAE74D40CEBCD8B9657D6E39494`, 기존 `0.1.0`과 동일 서명키 `SHA-1: 30:32:2C:...`로 서명되어 기존 `hikes.db` 기록 유지 업데이트 가능)
- **핵심 완료 내역 (`v0.2.0`)**:
  - `일상 산책` 코스 추가 및 `0.1.0` 실측 기록 자동 동네 감지 호환
  - Android 네이티브 `Maps Static API` 프록시(`X-Android-Package` / `X-Android-Cert` 헤더 인증), 로컬 디스크 영구 캐시(`cache/maps/`), 일일 50회 안전 상한 적용
  - 수채화 3D 지구본 → 한반도 권역 줌 → 2층 구름 활강 → 클로즈업 등속 붓질 애니메이션(`~6.5초`)
  - 실제 도로는 보존하고 주변 블록을 동화 속 마을·숲·초원 구역으로 자동 합성하며 발걸음이 닿은 구역부터 수채화 색채가 피어나는 살아있는 동화 지도 엔진(들꽃, 나비·꿀벌·반딧불이, 팝업북 기억 미니어처, 야경 창문 불빛 포함)
  - 실내 진입 시 GPS 반사파 오차 필터 강화(`accuracy <= 28m`)

## 2. 비공개 키 보관 위치 (절대 Git 커밋 금지)

- **Android 서명 키**: `C:\user kim\keystore-backup\eco-trekking-debug.keystore` (및 `C:\Users\tlsej\keystore-backup\`, `G:\내 드라이브\EcoTrekking-Keystore-Backup\`)
- **Google Maps API 키**: `C:\Users\tlsej\Desktop\api key 매우 즁요\구글 지도 api 키.txt` (`build.ps1` 실행 시 임시 작업 폴더 에셋으로만 주입 후 즉시 삭제됨, Git 추적 차단)

## 3. 바로 이어갈 다음 작업

1. **실물 단말기(`갤럭시 S26+`) `0.2.0` 업데이트 확인**:
   - 구글 드라이브의 `EcoTrekking-0.2.0.apk`를 기존 앱 위에 그대로 업데이트 설치한다(삭제 불필요, 기존 `hikes.db` 기록 유지).
   - `기록` 탭에서 오늘 측정한 `0.91 km` / `1.15 km` 기록을 눌러 지구본 하강 애니메이션과 실제 동네 도로 기반 동화 마을 지도가 정상 렌더링되는지 확인한다.
2. **신규 `일상 산책` 야외 보행 및 실내 종료 실측**:
   - 홈 화면에서 `일상 산책 · 동화 마을 매핑`으로 기록 시작 후 실내 진입 시 반사파 표류가 줄어들었는지 확인한다.
