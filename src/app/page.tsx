import Link from "next/link";

// The full home page comes next. Until then the old flow lives at /find.
export default function HomePage() {
  return (
    <main className="container page">
      <h1>받을 수 있는 청년정책 찾기</h1>
      <Link className="btn btn-lg" href="/find">내 정책 찾기</Link>
    </main>
  );
}
