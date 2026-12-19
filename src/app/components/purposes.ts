// The eight purposes, usable from both server pages (reading ?purpose=) and client screens.
export const PURPOSES = [
  ["housing", "주거"], ["job", "취업"], ["education", "교육·자격증"], ["financeLiving", "금융·생활"],
  ["culture", "문화"], ["health", "건강"], ["welfareLegal", "복지·법률"], ["farmingFishing", "농어업"],
] as const;
export type PurposeKey = (typeof PURPOSES)[number][0];
export const purposeLabel = (key: string) => PURPOSES.find(([value]) => value === key)?.[1] ?? key;
export const isPurposeKey = (value: unknown): value is PurposeKey => PURPOSES.some(([key]) => key === value);
