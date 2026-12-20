// The eight purposes, usable from both server pages (reading ?purpose=) and client screens.
export const PURPOSES = [
  ["housing", "주거"], ["job", "취업"], ["education", "교육·자격증"], ["financeLiving", "금융·생활"],
  ["culture", "문화"], ["health", "건강"], ["welfareLegal", "복지·법률"], ["farmingFishing", "농어업"],
] as const;
export type PurposeKey = (typeof PURPOSES)[number][0];
export const purposeLabel = (key: string) => PURPOSES.find(([value]) => value === key)?.[1] ?? key;
export const isPurposeKey = (value: unknown): value is PurposeKey => PURPOSES.some(([key]) => key === value);

// /find?purpose=job picks job in advance; plain /find picks nothing so the person has to choose.
export const initialPurposeFrom = (param: unknown): PurposeKey | null => (isPurposeKey(param) ? param : null);

export const canStart = ({ busy, input, purpose }: { busy: boolean; input: string; purpose: string | null }) =>
  !busy && input.trim() !== "" && purpose !== null;

// Titles after start follow what the server is working on, not the buttons on the first screen.
// Without state (list-only purposes) the purpose sent with the request is the one in use.
export const screenPurpose = (state: { purpose: string } | null, sent: string) => state?.purpose ?? sent;
