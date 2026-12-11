# task.md — 상태의 유일한 원본

상태: TODO / IN_PROGRESS / BLOCKED / DONE (DONE은 증빙 링크 필수)

| Phase | 담당 | 선행 | 상태 | 비고 |
|---|---|---|---|---|
| H0 하네스(에이전트 7·훅·deny·CLAUDE.md) | nj-pm | - | DONE(자동) | `.claude/` 참조. 훅 동작 검증은 P1에서 app/ 생성 후 |
| P0 API·데이터 사전 검증 | nj-api-data | 사용자 `.env` 입력 | IN_PROGRESS(부분 완료) | 계약정보·낙찰정보·개찰결과 실응답 확인(P0_API검증.md). 응찰 전원 목록은 `getOpengResultListInfoOpengCompt`로 확보 가능(공고당 1회). 입찰공고 API 활용신청 미승인(사용자). 수집 범위 2026년만. 한컴 열람 대기 |
| P1 프로젝트 골격 | nj-backend | - | DONE(조건부) | 자동 검증 통과, 키 파일 이동 완료. 사용자의 /hooks·/permissions 로드 확인 대기 |
| P2 수집기 | nj-api-data | P0, P1 | IN_PROGRESS(조건부) | 실 어댑터 `collector/nara.ts`·`npm run collect` 완료, 실 API 3일치(142행) 수집·분석 엔진 구동 확인. 2026 전체 수집은 일일 한도로 여러 날 필요(미실시) |
| P3 저장·정규화 | nj-backend | P2 | IN_PROGRESS(조건부) | 스키마·멱등 upsert·최신 차수·안분·분리 완료. 실데이터 대조 60건 BLOCKED |
| P4 지표 엔진 | nj-analysis | P3, 사용자 H1·H4 | DONE(조건부) | 합성 데이터 기준, 위임으로 C1·C2 기본값 적용. 증빙 evidence/P4.json |
| P5 서버·대시보드 | nj-frontend | P1 | DONE(조건부) | 시험 데이터 기준. 증빙 evidence/P5.json |
| P6 보고서 | nj-report | P4, P5 | DONE(조건부) | 자동 검증 통과, 한컴 열람 확인 대기. evidence/P6.json |
| P7 배포 꾸러미 | nj-backend | P6 | DONE(조건부) | PATH 제한 실행 통과. OneDrive·직원 PC 접속 미검증. evidence/P7.json |
| P8 최종 검증 | nj-qa-review | P7 | IN_PROGRESS | 독립 리뷰 진행, 실데이터 항목 BLOCKED |
