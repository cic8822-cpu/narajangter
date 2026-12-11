# task.md — 상태의 유일한 원본

상태: TODO / IN_PROGRESS / BLOCKED / DONE (DONE은 증빙 링크 필수)

| Phase | 담당 | 선행 | 상태 | 비고 |
|---|---|---|---|---|
| H0 하네스(에이전트 7·훅·deny·CLAUDE.md) | nj-pm | - | DONE(자동) | `.claude/` 참조. 훅 동작 검증은 P1에서 app/ 생성 후 |
| P0 API·데이터 사전 검증 | nj-api-data | 사용자 `.env` 입력 | BLOCKED(부분 완료) | 스파이크 ②③ 완료(한컴 열람 대기). 출처 조사 일부 완료(출처.md). API 실응답 검증은 키 대기 |
| P1 프로젝트 골격 | nj-backend | - | DONE(조건부) | 자동 검증 통과, 키 파일 이동 완료. 사용자의 /hooks·/permissions 로드 확인 대기 |
| P2 수집기 | nj-api-data | P0, P1 | IN_PROGRESS(조건부) | 분류·재시도·체크포인트·증분 코드와 모의 API 검증 완료. 실제 API 어댑터는 P0 후 |
| P3 저장·정규화 | nj-backend | P2 | IN_PROGRESS(조건부) | 스키마·멱등 upsert·최신 차수·안분·분리 완료. 실데이터 대조 60건 BLOCKED |
| P4 지표 엔진 | nj-analysis | P3, 사용자 H1·H4 | DONE(조건부) | 합성 데이터 기준, 위임으로 C1·C2 기본값 적용. 증빙 evidence/P4.json |
| P5 서버·대시보드 | nj-frontend | P1 | DONE(조건부) | 시험 데이터 기준. 증빙 evidence/P5.json |
| P6 보고서 | nj-report | P4, P5 | DONE(조건부) | 자동 검증 통과, 한컴 열람 확인 대기. evidence/P6.json |
| P7 배포 꾸러미 | nj-backend | P6 | DONE(조건부) | PATH 제한 실행 통과. OneDrive·직원 PC 접속 미검증. evidence/P7.json |
| P8 최종 검증 | nj-qa-review | P7 | IN_PROGRESS | 독립 리뷰 진행, 실데이터 항목 BLOCKED |
