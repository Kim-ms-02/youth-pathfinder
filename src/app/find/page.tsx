import type { Metadata } from "next";
import { initialPurposeFrom } from "../components/purposes.ts";
import { FindApp } from "./FindApp.tsx";

export const metadata: Metadata = { title: "정책 찾기" };

// /find?purpose=housing picks the purpose in advance (from the purpose cards on the home page); plain /find picks none.
export default async function FindPage({ searchParams }: { searchParams: Promise<{ purpose?: string | string[] }> }) {
  const { purpose } = await searchParams;
  return <FindApp initialPurpose={initialPurposeFrom(purpose)} />;
}
