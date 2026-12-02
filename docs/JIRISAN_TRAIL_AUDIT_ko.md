# 지리산 원본 데이터 조사와 코스 등록

## 프로젝트 및 백업 조사

현행 프로젝트, 이전 작업 트리, `C:/Users/tlsej/codex-practice`의 복구 사본, Git 이력, Downloads의 압축파일 목록과 G 드라이브의 개발 백업을 확인했다. 기존에 첨부한 국립공원 원본 좌표 파일은 확인한 범위에서 찾지 못했다.

| 로컬 후보 | 형식 및 실제 내용 |
|---|---|
| [구버전 jirisan.json](<C:/user kim/tlsej/codex-practice/supabase-auth-app/android/eco-trekking/assets/jirisan.json>) | 45,785바이트. OpenStreetMap ODbL 1.0 정상 주변 보행로 32개와 좌표 1,848개. 데이터에 기재된 bbox는 `127.708,35.32,127.752,35.354`다. 탐방로 ID·명칭·고도·시간·난이도 필드가 없다. |
| [복구 사본 jirisan.json](<C:/Users/tlsej/codex-practice/supabase-auth-app-v3/android/eco-trekking/assets/jirisan.json>) | 45,785바이트. 같은 정상 주변 보행로 데이터. |
| [산림청 지리산 검색 결과](<C:/user kim/tlsej/codex-practice/supabase-auth-app-v3/.local-test/android-mvp/지리산.html>) | 지리산과 지리산_천왕봉의 SHP, GPX, GeoJSON 링크가 있는 HTML. |
| [482202301.zip](<C:/user kim/tlsej/codex-practice/supabase-auth-app-v3/.local-test/android-mvp/482202301.zip>), [488605302.zip](<C:/user kim/tlsej/codex-practice/supabase-auth-app-v3/.local-test/android-mvp/488605302.zip>) | 각각 7,250바이트. 실제 내용은 산림청 다운로드 팝업 HTML이다. 좌표 파일을 담고 있지 않다. 같은 폴더의 다른 숫자 이름 ZIP 5개도 같은 형식이다. |

0.4.12는 배경용 `lines` 32개와 미리보기용 `previews`를 분리해 사용했다. 지리산 `previews`에는 백무동 상행과 중산리 방면 상행, 백무동 왕복만 등록돼 있었다. 목적지 필터는 이 명시적 목록의 장소와 경유지를 대상으로 정상 동작했다. 정상 주변 배경 선분 전체를 이름 있는 코스로 변환할 연속 경로와 공식 메타데이터가 없었다. 이전 작업의 로컬 스크립트는 이름 없는 OpenStreetMap 선분 그래프에서 후보를 구하는 방식이어서 공식 원본 레코드의 순서와 ID를 보존하는 새 변환기를 사용했다.

## 추가 확보한 공식 원본

| 파일 | 검증한 내용 |
|---|---|
| [국립공원공단 선형시설 원본 ZIP](<C:/user kim/tlsej/codex-practice/supabase-auth-app-v3/.local-test/android-mvp/knps-FILE_000000002456374-original.zip>) | 1,360,094바이트. SHP, SHX, DBF, PRJ 등 7개 항목. 공간 시설 671개 중 탐방로 608개. 지리산 조사 범위에서 탐방로 51개, 64개 선형 파트, 25,514개 좌표. 속성은 시설명, 라벨, `ID_CD`. ITRF2000 / GRS80 TM 미터 좌표를 PRJ 정의대로 WGS84 경위도로 변환했다. [공공데이터포털](https://www.data.go.kr/data/15091972/fileData.do) |
| [국립공원공단 탐방로 속성 원본 CSV](<C:/user kim/tlsej/codex-practice/supabase-auth-app-v3/.local-test/android-mvp/knps-trails-original.csv>) | 99,213바이트. CP949, 834행. 시설명, 시작·경유·종착 지점, 길이, 상·하행 시간. 공간 좌표와 SHP의 `ID_CD` 필드가 없어 지리산 라벨 번호가 있는 행을 공식 안내와 공간 구간에 대조했다. 거리와 시간의 범위가 좌표 범위와 일치하는지 확인된 경우에만 앱 수치로 사용한다. [공공데이터포털](https://www.data.go.kr/data/15136193/fileData.do) |

산림청 3034022는 이미 저장돼 있던 산림청 포털과 같은 다운로드 페이지로 이어진다. 현재 패키지의 신규 코스 형상은 국립공원공단 선형시설에서 가져왔다. [산림청 등산로](https://www.data.go.kr/data/3034022/fileData.do) · [지리산 공식 탐방코스](https://www.knps.or.kr/front/portal/visit/visitCourseSubMain.do?menuNo=7020100&parkId=120100&parkNavGb=park)

## 실제 재생되는 지리산 코스

기존 좌표 3개에 국립공원공단 선형시설 ID 9개로 만든 경로 12개를 더했다. 아래는 대표 목적지별로 고를 수 있는 재생 코스다. 같은 코스가 경유지 목적지에도 표시된다.

| 목적지 | 선택할 수 있는 실제 경로 |
|---|---|
| 천왕봉 | 백무동 → 장터목 → 천왕봉, 중산리 방면 → 천왕봉, 백무동 → 장터목 → 천왕봉 → 장터목 → 백무동, 중산리 → 칼바위 → 로타리 → 천왕봉, 중산리 → 칼바위 → 로타리 → 천왕봉 → 로타리 → 칼바위 → 중산리, 유평 → 치밭목 → 천왕봉, 노고단고개 → 세석평전 → 장터목 → 천왕봉, 백무동 → 세석평전 → 장터목 → 천왕봉, 의신마을 → 세석평전 → 장터목 → 천왕봉 |
| 장터목대피소 | 백무동 → 장터목, 칼바위 → 장터목, 장터목을 지나는 천왕봉 코스 5개 |
| 세석평전 | 백무동 → 세석평전, 의신마을 → 세석평전, 세석평전을 지나는 천왕봉 코스 3개 |
| 노고단·노고단고개 | 성삼재 → 노고단고개 → 노고단 |
| 로타리대피소·칼바위 | 중산리 상행과 중산리 왕복 |
| 치밭목대피소 | 유평 → 치밭목 → 천왕봉 |
| 거림 1400고지 | 거림 → 1400고지 |
| 백무동·중산리 복귀점 | 각 들머리에서 출발해 같은 들머리로 돌아오는 왕복 코스 |

## 좌표가 더 필요한 경로

백무동~중산리, 거림, 중산리(장터목) 순환, 유평(대원사) 종주, 반야봉은 공식 안내의 주요 장소 순서를 앱에 넣었다. 여러 SHP 레코드가 만나는 지점의 정확한 연결 또는 도착까지의 전체 선형이 확인될 때까지 `미리보기 준비 중`으로 표시한다. 예를 들어 장터목 인접 SHP 원본의 두 선형은 약 21m 떨어져 있다. 반야봉 정상까지의 연결과 거림 코스의 세석대피소 연결도 추가 데이터가 필요하다. 그 밖의 지리산 공식 코스에는 해당 코스의 지명과 SHP ID를 연결할 원본 또는 전체 GPX·GeoJSON이 필요하다. [지리산 공식 탐방코스](https://www.knps.or.kr/front/portal/visit/visitCourseSubMain.do?menuNo=7020100&parkId=120100&parkNavGb=park)

## 재현 방법과 보존

[변환기](../tools/import_knps_trails.py)는 원본 ZIP을 직접 읽고, [지리산 등록 자료](../tools/jirisan-trail-recipes.json)의 SHP ID와 구간 인덱스에 따라 WGS84 좌표와 장소의 통과 인덱스를 새 파일로 쓴다. 다른 산은 같은 형식의 등록 자료를 사용할 수 있다. 서로 다른 SHP 피처는 좌표가 동일한 접점에서만 연결한다. 같은 피처 안에서 나뉜 파트의 0.1m 이내 중복 경계점은 합친다. 재생 목록의 실제 지명은 등록된 지점에서 생성하며, 동일한 장소가 여러 번 나오면 각각의 인덱스를 유지한다.

- 선형시설 ZIP SHA-256 `A4A378233FE491B35BCDC157420D58CA7F9E9F57E1C6AF4399DBAFCAD6BA9BAF`
- 탐방로 CSV SHA-256 `F96F7E934E3692BE847B73AB7ECAB4E77733CBE57EA3E34280F78B10DC559108`
