import type { Metadata } from "next";
import Link from "next/link";
import policyFile from "../../data/policies.json" with { type: "json" };
import policyListFile from "../../data/policy-list.json" with { type: "json" };
import centerFile from "../../data/youth-centers.json" with { type: "json" };
import { PURPOSES } from "./components/purposes.ts";

// The layout's title template does not apply to a page in the same folder, so the full title is written here.
export const metadata: Metadata = { title: { absolute: "홈 | Youth Pathfinder" } };

// Housing and job are judged (first layer); the other purposes show the second-layer list only.
const JUDGED = new Set(["housing", "job"]);
const CARD_LOOK: Record<string, { mark: string; tint: string; ink: string; desc: string }> = {
  housing: { mark: "주", tint: "#ffe3d1", ink: "#b83d0c", desc: "월세 지원, 전세대출, 공공임대주택" },
  job: { mark: "취", tint: "#dcebff", ink: "#1d4ed8", desc: "구직활동비, 내일배움카드, 일경험" },
  education: { mark: "교", tint: "#e3f4ea", ink: "#17633c", desc: "장학금, 교육비, 자격증 지원" },
  financeLiving: { mark: "금", tint: "#fff0d2", ink: "#7a4e00", desc: "자산형성, 생활비 지원" },
  culture: { mark: "문", tint: "#f1e6ff", ink: "#6b2fb3", desc: "문화패스, 공연·여가 지원" },
  health: { mark: "건", tint: "#ffe4ec", ink: "#a3214a", desc: "건강검진, 마음건강 지원" },
  welfareLegal: { mark: "복", tint: "#e0f5f5", ink: "#0f6464", desc: "안전, 돌봄, 법률 상담" },
  farmingFishing: { mark: "농", tint: "#edf5da", ink: "#4d6b12", desc: "청년 농어업인 정착 지원" },
};
const STEPS = [
  { title: "상황을 적어요", body: "나이, 사는 곳, 하고 싶은 것을 말하듯 편하게 적어 주세요. 고를 수 있는 칸도 있어요." },
  { title: "모자란 것만 물어요", body: "결과를 가르는 조건만 최대 10개까지 물어요. 모르면 \"모르겠어요\"를 눌러도 돼요." },
  { title: "신청 준비까지 정리해요", body: "신청 링크, 준비 서류, 신청서에 쓸 내용, 마감일 알림 파일(.ics)을 드려요." },
];

export default function HomePage() {
  const stats = [
    { value: `${policyFile.policies.length}개`, text: "원문과 대조해 자격까지 판단하는 주거·취업 정책" },
    { value: `${policyListFile.policies.length.toLocaleString("ko-KR")}개`, text: "행안부·온통청년의 지역별 정책 목록" },
    { value: `${centerFile.centers.length}곳`, text: "방문 상담을 안내하는 청년센터" },
  ];
  return (
    <main>
      <section className="container hero">
        <div>
          <p className="pill-label">청년을 위한 정책 길잡이</p>
          <h1>내가 받을 수 있는 청년정책,<br />질문 몇 개로 찾아요</h1>
          <p className="lead" style={{ margin: "20px 0 0", fontSize: 19 }}>
            지금 상황을 편하게 적어 주세요. 모자란 조건만 골라서 묻고, 신청 링크·준비 서류·마감일까지 한 번에 정리해 드려요.
          </p>
          <div className="row" style={{ marginTop: 28, gap: 12 }}>
            <Link className="btn btn-lg" href="/find">내 정책 찾기 →</Link>
            <Link className="btn btn-lg btn-ghost" href="/browse">지역별 정책 둘러보기</Link>
          </div>
          <p className="meta" style={{ margin: "16px 0 0" }}>회원가입 없음 · 입력한 내용은 저장하지 않아요</p>
        </div>
        <div aria-hidden="true">
          <div className="card card-lift" style={{ borderRadius: 28, display: "flex", flexDirection: "column", gap: 14 }}>
            <p className="meta" style={{ margin: 0 }}>예시 대화</p>
            <p className="bubble-user" style={{ margin: 0 }}>세종에서 월세 사는 26살 취준생이에요. 주소도 세종이에요.</p>
            <div className="bubble-agent">
              <p className="meta" style={{ margin: "0 0 4px" }}>질문 2 / 10</p>
              <p style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>본인 명의로 된 집이 있나요?</p>
            </div>
            <div className="chips">
              <span className="badge" style={{ background: "var(--accent)", color: "#fff", padding: "10px 16px", fontSize: 15 }}>아니요, 본인 명의 집이 없어요</span>
              <span className="badge" style={{ background: "#fff", border: "2px solid #f1d9c8", padding: "8px 16px", fontSize: 15 }}>모르겠어요</span>
            </div>
            <div className="dashed row" style={{ gap: 8 }}>
              <span className="meta">결과는 이렇게 나눠요</span>
              <span className="badge badge-likely">받을 가능성 높음</span>
              <span className="badge badge-check">확인 필요</span>
              <span className="badge badge-notEligible">해당 없음</span>
            </div>
          </div>
        </div>
      </section>

      <section className="container" style={{ paddingBottom: 56 }}>
        <h2 className="section-title">무엇이 궁금하세요?</h2>
        <p className="lead" style={{ margin: "0 0 24px" }}>주거와 취업은 자격까지 따져 드리고, 나머지는 사는 지역의 정책 목록을 보여 드려요.</p>
        <ul className="grid" style={{ ["--min" as string]: "230px", listStyle: "none", margin: 0, padding: 0 }}>
          {PURPOSES.map(([key, label]) => {
            const look = CARD_LOOK[key]!;
            const judged = JUDGED.has(key);
            return (
              <li key={key}>
                <Link className="purpose-card" href={judged ? `/find?purpose=${key}` : `/browse?field=${key}`}>
                  <span className="row-between">
                    <span className="mark" style={{ background: look.tint, color: look.ink }} aria-hidden="true">{look.mark}</span>
                    <span className={judged ? "badge" : "badge badge-notEligible"} style={judged ? { background: "var(--accent-soft)", color: "var(--accent-ink)" } : undefined}>
                      {judged ? "자격 판단" : "목록 보기"}
                    </span>
                  </span>
                  <span style={{ fontSize: 20, fontWeight: 700 }}>{label}</span>
                  <span className="lead" style={{ fontSize: 15 }}>{look.desc}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="band">
        <div className="container" style={{ paddingTop: 56, paddingBottom: 56 }}>
          <h2 className="section-title" style={{ textAlign: "center", marginBottom: 28 }}>이렇게 진행돼요</h2>
          <ol className="grid" style={{ ["--min" as string]: "260px", listStyle: "none", margin: 0, padding: 0 }}>
            {STEPS.map((step, index) => (
              <li key={step.title} className="card-soft" style={{ borderRadius: 24, padding: 26, display: "flex", flexDirection: "column", gap: 10 }}>
                <span className="step-no" aria-hidden="true">{index + 1}</span>
                <h3 style={{ margin: 0, fontSize: 21 }}>{step.title}</h3>
                <p className="lead" style={{ margin: 0, fontSize: 16 }}>{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="container hero" style={{ paddingTop: 56 }}>
        <div>
          <h2 className="section-title" style={{ lineHeight: 1.3 }}>자격은 코드가 계산하고,<br />AI는 묻고 설명해요</h2>
          <p className="lead">
            나이, 소득 구간, 신청 기간 같은 판정은 정해진 규칙으로 계산해요. AI는 글에서 조건을 읽고 다음 질문을 고르고, 결과를 쉬운 말로 풀어 줘요.
            애매하면 &quot;확인 필요&quot;로 솔직하게 알려 드려요.
          </p>
          <Link href="/about" style={{ fontWeight: 700 }}>판단 방법 자세히 보기 →</Link>
        </div>
        <ul className="grid" style={{ ["--min" as string]: "150px", listStyle: "none", margin: 0, padding: 0 }}>
          {stats.map((stat) => (
            <li key={stat.text} className="card" style={{ padding: 22 }}>
              <p className="stat">{stat.value}</p>
              <p className="lead" style={{ margin: "6px 0 0", fontSize: 15 }}>{stat.text}</p>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
