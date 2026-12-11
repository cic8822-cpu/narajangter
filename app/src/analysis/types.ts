export type Method = "일반경쟁" | "제한경쟁" | "2단계경쟁" | "수의계약" | "소액수의" | "기타";
export const COMPETITIVE: readonly Method[] = ["일반경쟁", "제한경쟁", "2단계경쟁"];

export interface Bid {
  id: string;
  date: string;
  schoolYear: number;
  agencyType: "교육청" | "학교";
  region: string;
  sigungu: string;
  method: Method;
  amount: number;
  winnerId: string;
  winnerRate?: number;
  bidders: string[];
  bidAmounts?: Record<string, number>;
  cancelled?: boolean;
  title?: string;
  agencyCode?: string;
  contractNo?: string;
  version?: number;
}

export type IndicatorId = "I1" | "I2" | "I3" | "I4" | "I5" | "I6";
export type Group = "가격" | "배분" | "참여";
export const INDICATORS: readonly IndicatorId[] = ["I1", "I2", "I3", "I4", "I5", "I6"];
export const GROUP_OF: Record<IndicatorId, Group> = { I1: "가격", I2: "가격", I3: "배분", I4: "배분", I5: "참여", I6: "참여" };
export const GROUPS: readonly Group[] = ["가격", "배분", "참여"];

export type Status = "해당없음" | "표본부족" | "발동" | "비발동";
export interface IndicatorResult { status: Status; n: number; k: number; p?: number; q?: number }

export type Grade = "중점 검토 후보" | "우선 검토" | "참고" | "비발동" | "등급 없음(지표만 나열)" | "표본부족";
export const GRADES: readonly Grade[] = ["중점 검토 후보", "우선 검토", "참고", "비발동", "등급 없음(지표만 나열)", "표본부족"];

export interface FirmResult {
  firmId: string;
  indicators: Record<IndicatorId, IndicatorResult>;
  applicableGroups: number;
  firedGroups: number;
  grade: Grade;
  gradeLabel: string;
}

export interface AnalysisConfig {
  minCohort: number;
  minFirmN: number;
  alpha: number;
  permI3: number;
  permI5: number;
  seed: number;
  thresholdVersion: string;
  marketBlockYears: number;
  minMarketCases: number;
  maxStructuralFirms: number;
  smallBidders: number;
  minI4Markets: number;
}

export const ENGINE_VERSION = "2";

export const DEFAULT_CONFIG: AnalysisConfig = {
  minCohort: 30, minFirmN: 5, alpha: 0.05, permI3: 200, permI5: 100, seed: 20261210,
  thresholdVersion: "임계값 v1", marketBlockYears: 3, minMarketCases: 10, maxStructuralFirms: 4, smallBidders: 2, minI4Markets: 20,
};

export interface CaseRate { evaluated: number; fired: number; rate: number }
export interface AnalysisResult {
  config: AnalysisConfig;
  firms: FirmResult[];
  caseRates: Record<IndicatorId, CaseRate>;
  excluded: { cancelled: number; smallCohort: number; structuralMarket: number };
  notes: string[];
  i6Structural: { evaluated: number; fired: number };
  cohortThresholds: { indicator: IndicatorId; key: string; size: number; threshold: number }[];
  gradeCounts: Record<Grade, number>;
}

export const NORMAL_REASONS: Record<IndicatorId, string> = {
  I1: "낙찰하한율·고정 낙찰률 제도나 학교주관구매 구조에서 낙찰률이 몰릴 수 있음",
  I2: "예정가격 공개·표준 단가 구조에서 투찰가가 비슷할 수 있음",
  I3: "지역제한·소수 공급자 시장에서 낙찰이 번갈아 나올 수 있음",
  I4: "지역제한·본점 소재지 요건으로 업체별 영업 지역이 나뉠 수 있음",
  I5: "소규모 지역 시장에서 같은 업체끼리 반복 응찰할 수 있음",
  I6: "지역제한·소액 계약에서 응찰 업체가 적을 수 있음",
};

export const isCompetitive = (m: Method): boolean => COMPETITIVE.includes(m);
