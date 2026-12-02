# 코스 지도 등산로 등록

산별 지도 JSON의 `lines`는 배경 등산로 배열이다. 화면은 선택한 코스의 `previews[].points`를 동일한 2D·3D 지도 투영에 올려 빨간 선으로 재생한다. 배경 등산로와 개인 GPS 기록은 각자 기존 데이터를 사용한다.

## 데이터 형식

- `places`에 장소 ID, `name`, `type`을 저장한다. `elevationMeters`는 알려진 경우 넣는다. 장소 유형에는 `summit`, `shelter`, `visitorCenter`, `viewpoint`, `temple`, `valley`, `waterfall`, `pass`, `ridge`, `gate`, `restArea`, `loopTrail`, `trailEnd`를 사용할 수 있다.
- `previews`에 `id`, `name`, 출발부터 종점까지 진행 순서대로 정렬된 `points`를 넣는다. 각 좌표는 `[경도, 위도]` 또는 `[경도, 위도, 해발 미터]`다. GPX 트랙이나 GeoJSON 선형 데이터를 등록할 때 원본 연결 순서가 확인된 좌표를 옮긴다. 끊긴 구간은 좌표를 확보할 때까지 재생을 보류한다.
- `stops`는 장소 ID인 `place`와 경로 위의 `pointIndex` 배열이다. 코스명과 지도 번호는 통과 순서대로 생성한다. 반복 방문은 각각 기록한다. `places`의 각 장소 객체에 `shortName`을 추가하면 화면 경로명에 그 약칭을 사용한다. `officialName`은 코스의 보조 표기이며, `arrivalMeters`와 `arrivalMinutes`는 해당 정차 지점까지의 출처가 확인된 누적 값이다. 출발지는 인덱스 0이다. 지명과 경로의 관계를 확인한 지점만 등록한다. 검색 가능한 목적지는 등록된 경유지와 도착지다.
- 목적지는 사용자가 선택한 장소, `destination`, `officialDestination`, 마지막 좌표에 등록된 장소 순으로 결정한다. `destination`과 `officialDestination`에 지정한 장소가 경유지에 있으면 해당 `pointIndex`를 함께 등록한다. 도착 지명이 없으면 지도에서 기록된 마지막 좌표에 목적지 역할만 표시한다.
- 순환은 `kind: "loop"`, 왕복은 `kind: "outAndBack"`을 지정한다. 전체 경로의 실제 복귀 좌표를 포함하고 첫 좌표와 마지막 좌표의 경도·위도를 동일하게 등록해야 한다. 경유지를 목적지로 골라도 코스의 복귀 구간을 재생한다.
- 공식 거리와 시간은 해당 좌표 범위와 일치할 때 `distanceMeters`, `durationMinutes`로 넣는다. `difficulty`, `ascentMeters`, `reference`도 알려진 경우 기록한다. 공식 거리가 없고 좌표가 유효하면 지도 좌표로 계산한 길이를 표시한다. 이름과 경유지를 확인한 코스는 `status: "pending"`을, 좌표가 없는 코스는 `status: "missing"`을 사용한다.

## 현재 데이터와 추가 확보 대상

기존 5대 산의 미리보기 좌표는 OpenStreetMap 등산로 데이터에서 가져온 구간이다. 공식 안내의 시간이나 거리는 해당 구간의 시작점과 종점이 일치하는 경우에만 사용한다.

- 지리산 백무동 왕복은 공단 안내에 따라 기존 백무동 → 장터목 → 천왕봉 좌표를 역순으로 되짚는 복귀 구간을 포함한다. [국립공원공단 백무동 코스](https://archive.knps.or.kr/archive/s/site/item/4055)
- 내장산 서래봉 순환과 원적골 자연관찰로는 순서가 검증된 전체 좌표가 필요하다. 코스명, 주요 경유지, 공식 거리와 시간은 지도 화면에 표시한다. [서래봉 코스](https://archive.knps.or.kr/archive/s/site/item/3886), [원적골 코스](https://www.knps.or.kr/front/portal/visit/visitCourseGuide.do?parkId=120600&vcursId=120600V001)
