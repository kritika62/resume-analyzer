import { useState } from "react";

const VERDICT_STYLE = {
  "Fit": { color: "#6ee7b7", icon: "✅" },
  "Borderline": { color: "#fbbf24", icon: "🟡" },
  "Not a fit": { color: "#f87171", icon: "❌" },
};

const card = {
  background: "#1a1a22",
  borderRadius: 16,
  padding: "16px",
  marginTop: 14,
  border: "1px solid #2a2a35",
};

function ScoreRing({ score, color }) {
  const r = 54;
  const circ = 2 * Math.PI * r;
  const offset = circ - (score / 100) * circ;
  return (
    <svg width="140" height="140" viewBox="0 0 140 140">
      <circle cx="70" cy="70" r={r} fill="none" stroke="#333" strokeWidth="10" />
      <circle cx="70" cy="70" r={r} fill="none" stroke={color} strokeWidth="10"
        strokeDasharray={circ} strokeDashoffset={offset} strokeLinecap="round"
        style={{ transform: "rotate(-90deg)", transformOrigin: "70px 70px", transition: "stroke-dashoffset 1s ease" }}
      />
      <text x="70" y="65" textAnchor="middle" fill={color} fontSize="26" fontWeight="800">{+Number(score).toFixed(1)}</text>
      <text x="70" y="85" textAnchor="middle" fill="#aaa" fontSize="11">/100</text>
    </svg>
  );
}

export function Loader({ text }) {
  return (
    <div style={{ display: "flex", gap: 10, color: "#aaa", marginTop: 12 }}>
      <div style={{ width: 20, height: 20, border: "2px solid #333", borderTop: "2px solid #e6ccff", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
      <span>{text}</span>
    </div>
  );
}

// result      : same shape the /analyze route returns
// needsFull   : true when summary / bullets / feedback have not been generated yet (ranked rows)
// fullStatus  : "idle" | "loading" | "error" | "done"
// onLoadFull  : called when the user opens Bullets or Feedback and they are still missing
export default function ResultTabs({ result, needsFull = false, fullStatus = "done", fullError = "", onLoadFull }) {
  const [tab, setTab] = useState("score");
  const vs = VERDICT_STYLE[result?.verdict?.label] || VERDICT_STYLE["Borderline"];
  const failures = result?.eligibility?.failures || [];
  const rawScore = result?.raw_score;

  const select = (t) => {
    setTab(t);
    if (needsFull && (t === "bullets" || t === "feedback") && fullStatus !== "loading") onLoadFull?.();
  };

  const pending =
    fullStatus === "error" ? (
      <div style={card}>
        <p style={{ color: "#f87171", fontSize: 13 }}>{fullError || "Could not load the AI feedback."}</p>
        <button style={{ marginTop: 10 }} onClick={() => onLoadFull?.()}>Try again</button>
      </div>
    ) : (
      <Loader text="Generating AI feedback..." />
    );

  return (
    <div style={{ marginTop: 20 }}>
      {/* Tabs */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
        {["score", "keywords", "bullets", "feedback"].map((t) => (
          <button key={t} className={`tab-btn ${tab === t ? "active" : ""}`} onClick={() => select(t)}>
            {t === "score" && "✨ Score"}
            {t === "keywords" && "🔍 Keywords"}
            {t === "bullets" && "✏️ Bullets"}
            {t === "feedback" && "💬 Feedback"}
          </button>
        ))}
      </div>

      {/* Score Tab */}
      {tab === "score" && (
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 20, flexWrap: "wrap" }}>
            <div style={{ textAlign: "center" }}>
              <ScoreRing score={result.ats_score} color={vs.color} />
              {/* Shown only when the cap actually lowered the score */}
              {result.score_capped && rawScore != null && (
                <p style={{ color: "#aaa", fontSize: 12, marginTop: 4 }}>
                  Match before requirements: <span style={{ color: "#e6ccff", fontWeight: 600 }}>{+Number(rawScore).toFixed(1)}</span>/100
                </p>
              )}
            </div>
            <div style={{ flex: 1, minWidth: 200 }}>
              <p style={{ color: vs.color, fontWeight: 600, fontSize: 20, marginBottom: 4 }}>
                {vs.icon} {result.verdict?.label}
              </p>
              {/* When requirements failed, the list below says it better than the one-line reason */}
              {!failures.length && <p style={{ color: "#ccc", fontSize: 13, marginBottom: 8 }}>{result.verdict?.reason}</p>}
              <p style={{ color: "#aaa", fontSize: 13, lineHeight: 1.6 }}>{result.summary}</p>
            </div>
          </div>

          {/* Minimum requirements that were not met */}
          {failures.length > 0 && (
            <div style={{ ...card, border: "1px solid #f8717166" }}>
              <p style={{ color: "#f87171", marginBottom: 8, fontWeight: 500 }}>⚠️ Minimum requirements not met</p>
              {failures.map((f) => (
                <p key={f.check} style={{ color: "#ccc", fontSize: 13, lineHeight: 1.6 }}>• {f.message}</p>
              ))}
              {result.score_capped && (
                <p style={{ color: "#888", fontSize: 11, marginTop: 8 }}>
                  The ATS score is capped at {result.ats_score} because a minimum requirement is not met. The parameter bars below show the uncapped marks.
                </p>
              )}
            </div>
          )}

          {result.parameters && (
            <div style={card}>
              <p style={{ color: "#e6ccff", marginBottom: 12, fontWeight: 500 }}>ATS score breakdown</p>
              {result.parameters.map((p) => (
                <div key={p.name} style={{ marginBottom: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 4 }}>
                    <span>{p.name}</span>
                    <span style={{ color: "#e6ccff" }}>{p.points}/{p.weight}</span>
                  </div>
                  <div style={{ height: 6, background: "#2a2a35", borderRadius: 3 }}>
                    <div style={{ height: "100%", width: `${(p.points / p.weight) * 100}%`, background: "linear-gradient(90deg, #e6ccff, #f8c8dc)", borderRadius: 3, transition: "width 1s ease" }} />
                  </div>
                  <p style={{ color: "#888", fontSize: 11, marginTop: 3 }}>{p.detail}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Keywords Tab */}
      {tab === "keywords" && (
        <div>
          <div style={card}>
            <p style={{ color: "#6ee7b7", marginBottom: 10, fontWeight: 500 }}>✅ Matched required skills</p>
            <div>
              {result.matched_keywords?.length ? result.matched_keywords.map((kw, i) => (
                <span key={i} className="keyword-tag" style={{ background: "#6ee7b722", color: "#6ee7b7", border: "1px solid #6ee7b755" }}>{kw}</span>
              )) : <p style={{ color: "#aaa", fontSize: 13 }}>No required skills matched</p>}
            </div>
          </div>
          <div style={card}>
            <p style={{ color: "#f87171", marginBottom: 10, fontWeight: 500 }}>❌ Missing required skills</p>
            <div>
              {result.missing_keywords?.length ? result.missing_keywords.map((kw, i) => (
                <span key={i} className="keyword-tag" style={{ background: "#f8717122", color: "#f87171", border: "1px solid #f8717155" }}>{kw}</span>
              )) : <p style={{ color: "#aaa", fontSize: 13 }}>None missing</p>}
            </div>
          </div>
        </div>
      )}

      {/* Bullets Tab */}
      {tab === "bullets" && (needsFull ? pending : (
        <div>
          {result.improved_bullets?.length ? result.improved_bullets.map((b, i) => (
            <div key={i} style={card}>
              <p style={{ color: "#aaa", fontSize: 12, marginBottom: 4 }}>ORIGINAL</p>
              <p style={{ fontSize: 13, color: "#ccc", lineHeight: 1.6, marginBottom: 10 }}>{b.original}</p>
              <div style={{ height: 1, background: "#2a2a35", margin: "10px 0" }} />
              <p style={{ color: "#e6ccff", fontSize: 12, marginBottom: 4 }}>IMPROVED ✨</p>
              <p style={{ fontSize: 13, color: "white", lineHeight: 1.6 }}>{b.improved}</p>
            </div>
          )) : <div style={card}><p style={{ color: "#aaa", fontSize: 13 }}>No safe rewrites to suggest for this resume.</p></div>}
        </div>
      ))}

      {/* Feedback Tab */}
      {tab === "feedback" && (needsFull ? pending : (
        <div>
          <div style={card}>
            <p style={{ color: "#6ee7b7", marginBottom: 12, fontWeight: 500 }}>💪 Strengths</p>
            {result.strengths?.map((s, i) => (
              <div key={i} style={{ display: "flex", gap: 8, marginBottom: 10, alignItems: "flex-start" }}>
                <span style={{ color: "#6ee7b7" }}>→</span>
                <p style={{ fontSize: 13, lineHeight: 1.6, color: "#ccc" }}>{s}</p>
              </div>
            ))}
          </div>
          <div style={card}>
            <p style={{ color: "#fbbf24", marginBottom: 12, fontWeight: 500 }}>🔧 Improvements</p>
            {result.improvements?.map((s, i) => (
              <div key={i} style={{ display: "flex", gap: 8, marginBottom: 10, alignItems: "flex-start" }}>
                <span style={{ color: "#fbbf24" }}>→</span>
                <p style={{ fontSize: 13, lineHeight: 1.6, color: "#ccc" }}>{s}</p>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}