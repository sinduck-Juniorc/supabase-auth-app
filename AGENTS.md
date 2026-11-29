# 에코 트레킹 (EcoTrekking) 개발 및 보안 규칙

1. **현행 코드 기준**: 현재 제품은 `android/eco-trekking/`(`org.zetamesh.gnss.v3`)과 상위 폴더의 단독 시연 HTML(`eco-trekking-mvp-preview.html`, `eco-trekking-preview.html`)이다. 2026-11-28 이전의 구형 실험(GNSS 보조, 1홉/EcoRelay BLE, UNO R4, 50노드 시뮬레이션, 구형 로그인 웹앱)은 모두 폐기되었으므로 재도입하거나 참조하지 않는다.
2. **절대 비공개 항목 (Git 커밋 금지)**:
   - Android 서명 키(`*.keystore` — 별도 안전 경로 및 바탕화면 `api key` 폴더에 보관)
   - Google Maps API 키 등 외부 API 키 파일(`*api*key*`, `.env*`, `local.properties` 등)
   - 거주지·동네 지명이 포함된 실물 지도 사진 및 개인 위치 원자료
3. **서명 일관성 유지**: 단말기 내 기존 산행 기록(`hikes.db`)을 보존한 채 업데이트할 수 있도록 빌드 시 항상 백업된 동일 서명 키(`eco-trekking-debug.keystore`)를 사용한다.
4. **세션 재개 및 기록**: 새 대화에서는 `project-state.json`, `docs/SESSION_RESUME_ko.md`, `versions/v3/CHANGELOG_ko.md`를 먼저 읽고 다음 작업부터 이어간다. 검증 없는 실물 성공 주장을 하지 않으며, 기능 단위 완료 시 `CHANGELOG_ko.md`에 기록한다.
