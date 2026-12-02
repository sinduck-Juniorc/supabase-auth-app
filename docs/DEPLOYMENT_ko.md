# 에코 트레킹 테스트 서버(Staging) ↔ 실제 배포(Production) 운영 안내

## 1. 환경 분리 구조

| 구분 | 테스트 서버 (Staging) | 운영 서버 (Production) |
| :--- | :--- | :--- |
| **Supabase 프로젝트명** | `supabase-auth-app-staging` | `supabase-auth-app` |
| **Project Ref** | `kqnjccflulkimvwkuvgk` | `bonejjsjfagjpdbxqwyz` |
| **리전** | 서울 (`ap-northeast-2`) | 서울 (`ap-northeast-2`) |
| **비공개 설정 파일 (Git 미추적)** | `Desktop/api key 매우 즁요/supabase-config-staging.json` | `Desktop/api key 매우 즁요/supabase-config.json` |
| **Android 패키지명** | `org.zetamesh.gnss.v3.staging` | `org.zetamesh.gnss.v3` |
| **휴대폰 표시 앱 이름** | `에코 트레킹 TEST` (기존 앱과 동시 설치 가능) | `에코 트레킹` |
| **빌드 산출물** | `EcoTrekking-TEST-<버전>.apk` | `EcoTrekking-<버전>.apk` |
| **작업 Git 브랜치** | `development/v3` | `main` |

- 두 서버 모두 동일한 DB 스키마(`eco_hikes`, `eco_user_sync_state`, `eco_keepalive`, `eco_id_lookup`, `find_masked_account_emails`)와 사용자별 RLS 격리 정책이 적용되어 있습니다.
- `에코 트레킹 TEST`는 별도 패키지(`org.zetamesh.gnss.v3.staging`)로 설치되므로 휴대폰에 설치된 기존 운영용 `에코 트레킹` 앱이나 로컬 산행 DB(`hikes.db`)에 전혀 영향을 주지 않습니다.

---

## 2. APK 빌드 명령어 (`android/eco-trekking` 경로)

```powershell
$base = "C:\user kim\tlsej\codex-practice\supabase-auth-app-v3\.local-test\android-mvp"
$jdk = (Get-ChildItem "$base\java" -Directory | Select-Object -First 1).FullName
$sdk = "$base\sdk"

# 1) 테스트 서버용 APK 빌드 (EcoTrekking-TEST-<버전>.apk)
.\build.ps1 -Sdk $sdk -Jdk $jdk -Environment staging

# 2) 실제 운영 서버용 APK 빌드 (EcoTrekking-<버전>.apk)
.\build.ps1 -Sdk $sdk -Jdk $jdk -Environment prod
```

---

## 3. 테스트 완료 후 `main` 병합 및 실제 배포 절차

1. `EcoTrekking-TEST-<버전>.apk`를 테스트 단말들에 설치해 로그인·백업·블루투스 동행·코스 지도를 검증합니다.
2. 이상이 없으면 `development/v3`를 `main`에 병합하고 운영용 APK(`-Environment prod`)를 생성합니다:
   ```powershell
   git checkout main
   git merge --ff-only development/v3
   git push origin main
   ```
3. 생성된 `EcoTrekking-<버전>.apk`를 배포 채널(GitHub Releases 등)에 등록합니다.
