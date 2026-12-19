import type { Metadata } from "next";
import { isPurposeKey } from "../components/purposes.ts";
import { BrowseApp } from "./BrowseApp.tsx";

export const metadata: Metadata = { title: "정책 둘러보기" };

// /browse?field=culture picks the field in advance (from the purpose cards on the home page).
export default async function BrowsePage({ searchParams }: { searchParams: Promise<{ field?: string | string[] }> }) {
  const { field } = await searchParams;
  return <BrowseApp initialField={isPurposeKey(field) ? field : "job"} />;
}
