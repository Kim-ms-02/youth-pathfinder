import type { Metadata } from "next";
import Link from "next/link";
import policyFile from "../../../data/policies.json" with { type: "json" };
import policyListFile from "../../../data/policy-list.json" with { type: "json" };
import centerFile from "../../../data/youth-centers.json" with { type: "json" };

export const metadata: Metadata = { title: "이렇게 판단해요" };

const CODE_JOBS = [
  "만 나이 계산(정책별 기준일, 군 복무 기간 빼기)",
  "소득 구간을 기준 중위소득·도시근로자 소득 표와 비교",
  "신청 기간이 열렸는지, 마감됐는지 확인",
  "같이 받을 수 없는 정책 골라내기",
  "신청 링크·마감일·서류는 정책 데이터에서만 붙이기",
];
const AI_JOBS = [
  "자유롭게 쓴 글에서 조건 읽기(근거 문장과 함께, 근거 없는 조건은 코드가 버림)",
  "결과를 가장 많이 가르는 질문 고르기(이미 아는 조건은 코드가 막음)",
  "더 물어도 결과가 거의 안 바뀌면 멈추기",
  "판정 이유를 쉬운 말로 설명하기",
  "신청 순서 추천하기",
];
const STATUS_TEXT = [
  { tone: "likely", title: "받을 가능성 높음", body: "자격 조건이 모두 충족이에요. 기관이 직접 심사하는 항목이 있으면 \"아래 항목을 충족하면\"과 함께 보여 드려요." },
  { tone: "check", title: "확인 필요", body: "맞지 않는 조건은 없지만 아직 모르는 조건이 남았어요. 확인할 조건을 같이 알려 드려요." },
  { tone: "notEligible", title: "해당 없음", body: "맞지 않는 조건이 하나라도 있어요. 어떤 조건인지 한 줄로 알려 드려요." },
];
const PROMISES = [
  { title: "저장하지 않아요", body: "입력한 글과 답은 서버와 기록에 남기지 않아요. 대화 상태는 브라우저에만 있고, 창을 닫으면 사라져요." },
  { title: "대신 신청하지 않아요", body: "신청은 기관 사이트에서 직접 해 주세요. 링크, 서류 목록, 신청서에 쓸 내용, 마감 알림까지만 준비해 드려요." },
  { title: "민감한 건 먼저 묻지 않아요", body: "주민등록번호, 계좌번호, 정확한 소득은 묻지 않아요. 소득과 자산은 구간으로만 물어요." },
];

export default function AboutPage() {
  const sources = [
    { name: "각 기관 공고문·조례·안내 페이지", use: `주거·취업 정책 ${policyFile.policies.length}개의 자격 조건(원문과 대조)`, date: policyFile.snapshotDate },
    { name: "행정안전부 공공서비스(혜택) 정보", use: "정책 요약, 신청 방법, 준비 서류, 전국 정책 목록", date: policyListFile.snapshotDate },
    { name: "온통청년 청년정책", use: "지역별 청년정책 목록", date: policyListFile.youthCenterSnapshotDate },
    { name: "온통청년 청년센터", use: `방문 상담 안내(청년센터 ${centerFile.centers.length}곳)`, date: centerFile.snapshotDate },
    { name: "기준 중위소득·도시근로자 월평균소득 고시", use: "소득 기준 금액 비교", date: "2026년 적용분" },
  ];
  return (
    <main className="container page" style={{ display: "flex", flexDirection: "column", gap: 40 }}>
      <section style={{ maxWidth: 760 }}>
        <p className="eyebrow">이렇게 판단해요</p>
        <h1 style={{ margin: 0, fontSize: "clamp(30px, 6vw, 40px)", fontWeight: 900 }}>믿을 수 있는 결과를 위해<br />일을 나눴어요</h1>
        <p className="lead" style={{ margin: "16px 0 0" }}>
          AI는 사람의 말을 잘 알아듣지만, 나이 계산이나 기준 금액 비교는 틀릴 수 있어요. 그래서 자격 판정은 정해진 규칙으로 계산하고,
          AI는 대화와 설명을 맡아요. AI는 코드가 정한 분류를 바꿀 수 없어요.
        </p>
      </section>

      <section className="grid" style={{ ["--min" as string]: "300px" }}>
        {[["규칙으로 계산", "코드가 하는 일", CODE_JOBS, "#1d4ed8"], ["대화와 설명", "AI가 하는 일", AI_JOBS, "var(--accent)"]].map(([eyebrow, title, jobs, color]) => (
          <div key={title as string} className="card" style={{ borderRadius: 26 }}>
            <p className="eyebrow" style={{ color: color as string }}>{eyebrow as string}</p>
            <h2 style={{ margin: "0 0 14px", fontSize: 24, fontWeight: 900 }}>{title as string}</h2>
            <ul style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 8 }}>
              {(jobs as string[]).map((job) => <li key={job}>{job}</li>)}
            </ul>
          </div>
        ))}
      </section>

      <section>
        <h2 className="section-title" style={{ marginBottom: 16 }}>결과는 세 가지로 나눠요</h2>
        <div className="grid" style={{ ["--min" as string]: "240px" }}>
          {STATUS_TEXT.map((status) => (
            <div key={status.tone} className={`tone-${status.tone}`} style={{ borderRadius: 22, padding: 22 }}>
              <h3 style={{ margin: 0, fontSize: 19, fontWeight: 900 }}>{status.title}</h3>
              <p style={{ margin: "8px 0 0" }}>{status.body}</p>
            </div>
          ))}
        </div>
        <p className="meta" style={{ margin: "12px 0 0" }}>
          자격까지 판단하는 정책은 세종시와 전국 공통의 주거·취업 {policyFile.policies.length}개예요. 다른 정책은 목록과 원문 링크만 보여 드려요.
        </p>
      </section>

      <section className="card" style={{ borderRadius: 26 }}>
        <h2 style={{ margin: "0 0 14px", fontSize: 24, fontWeight: 900 }}>어디서 가져온 정보인가요?</h2>
        <div className="table-wrap">
          <table>
            <thead><tr><th scope="col">자료</th><th scope="col">쓰는 곳</th><th scope="col">기준일</th></tr></thead>
            <tbody>
              {sources.map((source) => (
                <tr key={source.name}><td style={{ fontWeight: 700 }}>{source.name}</td><td>{source.use}</td><td style={{ whiteSpace: "nowrap" }}>{source.date}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="meta" style={{ margin: "14px 0 0" }}>
          자료가 서로 다르면 그해 공고문 → 조례·법령 → 기관 안내 페이지 → 공공 데이터 순서로 따라요. 정책은 기준일의 스냅샷이라, 이후 바뀐 내용은 원문에서 확인해 주세요.
        </p>
      </section>

      <section className="grid" style={{ ["--min" as string]: "260px" }}>
        {PROMISES.map((promise) => (
          <div key={promise.title} className="card" style={{ background: "var(--bg)" }}>
            <h3 style={{ margin: 0, fontSize: 18 }}>{promise.title}</h3>
            <p className="lead" style={{ margin: "8px 0 0", fontSize: 15 }}>{promise.body}</p>
          </div>
        ))}
      </section>

      <div style={{ textAlign: "center" }}><Link className="btn btn-lg" href="/find">내 정책 찾으러 가기</Link></div>
    </main>
  );
}
