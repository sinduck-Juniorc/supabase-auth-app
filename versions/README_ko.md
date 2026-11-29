# 버전 관리 규칙

- 현재 활성 개발 대상은 `android/eco-trekking/`의 **에코 트레킹(EcoTrekking)** 앱(`org.zetamesh.gnss.v3`)이다.
- 변경 및 실물 검증 이력은 `versions/v3/CHANGELOG_ko.md`에 기록한다.
- 과거 `zetamesh-v2.0.0` 태그는 Git 이력 아카이브로만 보존하며 현행 코드에 혼합하지 않는다.
- 서명 키(`*.keystore`), 외부 API 키(`*api*key*`, `.env*`), 개인 위치 사진은 공개 저장소에 절대 커밋하지 않는다.
