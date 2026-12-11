# P0_API검증.md — 실응답 검증 결과 (2026-12-11)

방법: `NARA_SERVICE_KEY`(사용자 영역 `.env`)로 실제 호출. 키 값은 출력·기록하지 않음. 표본은 2026-11 주간 구간.
기본 URL: `https://apis.data.go.kr/1230000/{경로}/{오퍼레이션}?serviceKey=…&type=json`

## 1. 호출 가능 여부

| 서비스 | 경로 | 확인한 오퍼레이션 | 결과 |
|---|---|---|---|
| 계약정보 | `ao/CntrctInfoService` | `getCntrctInfoListThngPPSSrch` | **정상**(resultCode `00`). `…ListThng`는 필수값 오류(08, 파라미터 미확정) |
| 낙찰정보 | `as/ScsbidInfoService` | `getScsbidListSttusThngPPSSrch`, `getOpengResultListInfoThng(PPSSrch)` | **정상** |
| 입찰공고 | `ad/BidPublicInfoService` | `getBidPblancListInfoThngPPSSrch` | **이 키로 사용 불가**: 에러 30 "등록되지 않은 서비스키". 공공데이터포털에서 해당 서비스 활용신청 필요(사용자 작업) |

- 1차 범위 3종 중 입찰공고만 미승인. 입찰공고 필드는 이번에 확인하지 못함.
- 오퍼레이션명·경로는 명세 페이지(data.go.kr 15129427)에 목록이 없어 실호출로 확정. 용역·공사 오퍼레이션은 이번 범위(교복=물품) 밖이라 미확인.

## 2. 호출 규칙(실측)

| 항목 | 계약정보 | 낙찰정보·개찰결과 |
|---|---|---|
| 기간 파라미터 | `inqryDiv=1`, `inqryBgnDate`·`inqryEndDate` **8자리**(YYYYMMDD). 12자리는 DATE Format 에러(06) | `inqryDiv=1`, `inqryBgnDt`·`inqryEndDt` **12자리**(YYYYMMDDHHMM) |
| 조회 기간 상한 | **7일**(7일 OK, 8일 입력범위값 초과 07). 포털 공지: 2026-11-10부터 1개월→7일로 축소 | 미측정(1주 구간 OK) |
| 제목 검색 | `cntrctNm=교복` — **부분 문자열 일치**: "학교복합시설" 같은 오탐이 섞임 → 수집 후 제목 재분류 필수 | `bidNtceNm=교복` |
| 페이지 크기 | `numOfRows` 100 정상, 1000 요청 시 10으로 축소 | 100 정상 |
| 정상 코드 | `header.resultCode == "00"` (classify.ts의 가정과 일치) | 동일 |
| 오류 형태 | HTTP 200 + `nkoneps.com.response.ResponseError.header`(06 날짜형식, 07 범위초과, 08 필수값) / 게이트웨이 오류는 HTTP 400·403 + `OpenAPI_ServiceResponse.cmmMsgHeader`(12 서비스없음, 30 키미등록) | 동일 |

수집량은 5장 참조(2026년만). 일일 한도(개발계정 1,000회)가 있어 체크포인트로 여러 날에 나눠 수집해야 함(운영계정은 활용사례 등록 후 증설 신청).

## 3. 필드 매핑

### 계약정보(`getCntrctInfoListThngPPSSrch`)
| 용도 | 필드 | 비고 |
|---|---|---|
| 계약 식별 | `untyCntrctNo`(통합계약번호), `dcsnCntrctNo`(확정계약번호), `cntrctRefNo` | 자연키 후보. 변경 이력은 `chgDt` |
| 연결 키 | `ntceNo`(공고번호), `reqNo`(요청번호) | 낙찰정보 `bidNtceNo`와 연결 후보. 일부 계약은 공란일 수 있음 |
| 제목·금액·일자 | `cntrctNm`, `totCntrctAmt`(총액, 0일 수 있음), `thtmCntrctAmt`(금차), `cntrctCnclsDate`, `cntrctPrd` | 총액 0 사례 확인 → 금액은 `thtmCntrctAmt` 병용 규칙 필요 |
| 계약방법 | `cntrctCnclsMthdNm`("수의계약" 등) | 코드표는 값 분포 수집 후 작성 |
| 기관 | `cntrctInsttCd/Nm`(계약기관), `dminsttList`(수요기관 문자열 `[순번^코드^기관명^유형^…]`) | **시·도 필드 없음** → 기관명(예: "경상남도교육청 …")에서 파싱 |
| 업체 | `corpList` 문자열 `[순번^역할^단독/공동^업체명^대표자^국가^지분^…^사업자번호]`, `cmmnCntrctYn`(공동수급) | 마지막 값이 사업자번호. 대표자명 포함 → **수집하지 않고 버림**(기본값). **소재지 없음** |
| 취소·변경 | `chgDt`, `lngtrmCtnuDivNm`("신규" 등), `rgstDt` | 삭제 이력은 별도 오퍼레이션(미확인) |

### 낙찰정보(`getScsbidListSttusThngPPSSrch`)
`bidNtceNo/Ord`(공고 키), `bidNtceNm`, `prtcptCnum`(참여 업체 수), `bidwinnrNm`, `bidwinnrBizno`, `bidwinnrAdrs`(**낙찰업체 소재지 있음**), `sucsfbidAmt`, `sucsfbidRate`(**낙찰률**), `rlOpengDt`, `dminsttCd/Nm`.

### 개찰결과(`getOpengResultListInfoThng`·`…PPSSrch`)
`bidNtceNo/Ord`, `prtcptCnum`, `progrsDivCdNm`(개찰완료·유찰 등), `opengCorpInfo`(`업체^사업자번호^대표자^투찰금액^투찰률`), `opengRsltNtcCntnts`(단독응찰 등).

## 4. 지표(I1~I6) 영향

| 확인 결과 | 영향 |
|---|---|
| 낙찰률·낙찰업체·참여 업체 수 있음 | I1(낙찰률), I6(응찰 수) 계산 가능 |
| 낙찰업체 소재지 있음(낙찰정보), 계약정보에는 없음 | I4 업체 소재지 기반 정의 가능. 현재 구현은 계약 지역 기반이므로 확장 여부 판단 필요 |
| `opengCorpInfo`(목록 오퍼레이션)는 참여 3곳 이상인 건(21건)에서도 항상 1개 업체만 포함 | 목록만으로는 응찰 전원을 못 얻음 |
| **`getOpengResultListInfoOpengCompt`(공고번호·차수로 호출)가 응찰 전원을 반환**(3곳 건에서 3행 확인) | 필드: `opengRank`, `prcbdrBizno`(사업자번호), `prcbdrNm`, `bidprcAmt`(투찰금액), `bidprcrt`(투찰률), `bidprcDt`. **I2·I5 입력 확보 가능**. 단 공고 1건당 1회 호출이라 호출량이 공고 수만큼 늘어남 |
| 입찰공고 API 미승인 | 공고 단위 필드(기초금액, 공고 지역 등) 미확인 |

## 5. 수집 범위: 계약 2026년만 (사용자 지시 2026-12-11)
- 범위: 계약체결일 2026-01-01 ~ 수집일. 이전 연도는 수집하지 않음(지표의 연도 간 비교·학년도 추이는 2026 한 해로 제한됨).
- 계약정보 7일 구간 약 50개 × 구간당 교복 후보 51~292건(오탐 포함, 6개 구간 표본) → 100건/쪽 기준 계약정보 수십~백여 호출. 2026-01 초 구간도 정상 조회됨(첫 호출은 일시 네트워크 오류, 재호출 정상 → 재시도 필요).
- 응찰 전원 목록은 공고당 1회 호출이므로 수천 호출 규모로 추정(미실측). 개발계정 일일 1,000회 한도 때문에 며칠로 나눠 수집.

## 5-1. 신청한 다른 서비스 조사 (2026-12-11, 같은 키로 실호출)

| 서비스 | 결과 |
|---|---|
| **공공데이터개방표준서비스** `ao/PubDataOpnStdService` | **사용 가능**. 아래 참조 |
| 입찰공고정보서비스 `ad/BidPublicInfoService` | 여전히 에러 30(키 미등록). 신청 직후 반영 지연이거나 신청이 이 키에 연결되지 않은 것으로 추정(확인 못 함). 키 자체는 정상(계약정보 호출 성공, 키 문자열 비교로 txt와 동일 키 확인) |
| 사전규격정보 `ao/HrcspSsstndrdInfoService/getPublicPrcureThngInfoThng` | 호출 성공(1,205건/주). **2차 범위**라 필드 분석·구현 안 함 |
| 발주계획현황 `ao/OrderPlanSttusService/getOrderPlanSttusListThng` | 키 인정(에러 08, 필수값 부족). 2차 범위, 미분석 |
| 가격정보현황·민간입찰공고·쇼핑몰품목·조달통계 | 추정한 경로가 모두 에러 12(서비스 없음). 경로를 몰라 승인 여부 판단 불가 |

**공공데이터개방표준서비스로 입찰공고정보서비스의 빈자리를 메울 수 있음.**
- `getDataSetOpnStdBidPblancInfo`(입찰공고, 기간 **7일 상한**, 6일 OK·7일 초과): 공고번호, 공고명, 계약방법, 낙찰자결정방법, 기초금액·추정가격, **지역제한 `rgnLmtYn`·참가가능지역 `prtcptPsblRgnNm`**, 공고기관·수요기관, 개찰일시. → 계획이 입찰공고정보에서 기대한 "계약방법, 지역"을 충족.
- `getDataSetOpnStdCntrctInfo`(계약, 기간 **1일 상한**): 계약번호, 계약방법, 계약금액, **`bidNtceNo` 연결 키**, 수요기관, **대표업체 `rprsntCorpBizrno`(사업자번호)·`rprsntCorpAdrs`(소재지)**. → 계약정보 서비스에 없던 업체 소재지를 수의계약까지 포함해 확보. 대표자명(`rprsntCorpCeoNm`)은 수집하지 않음.
- 제목 필터 파라미터는 미확인. 필터가 없으면 1일 단위 전 업무구분 약 300건/일 × 약 345일 → 100건/쪽 기준 1,400호출 안팎(미실측).
- `getDataSetOpnStdScsbidInfo`(낙찰)는 필수값 에러 08, 파라미터 미확정.

## 6. 다음 조치
1. (사용자) 공공데이터포털에서 **조달청_나라장터 입찰공고정보서비스 활용신청**(자동승인). 승인 후 입찰공고 필드 확인.
2. 실 어댑터(P2) 작성: 2026-01-01부터 7일 분할, 100건/쪽, 제목 재분류, 개찰결과 전원 목록은 공고별 호출, 일일 한도 대비 체크포인트 재개, 일시 오류 재시도.
3. 서버 수집 엔드포인트와 화면의 "증분 수집" 버튼 연결, 수집 범위 2026 기본값 반영.
