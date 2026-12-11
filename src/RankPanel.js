import { useState } from "react";
import ResultTabs from "./ResultTabs";

const VERDICT_COLOR = { Fit: "#6ee7b7", Borderline: "#fbbf24", "Not a fit": "#f87171" };
const MAX_RESUMES = 20; // must match the server

const readText = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = (e) => resolve(e.target.result);
    r.onerror = reject;
    r.readAsText(file);
  });

// stop spreadsheet apps from running cells that start with = + - @
const safe = (c) => (/^[=+\-@]/.test(String(c)) ? `'${c}` : c);

// "cv.pdf" taken -> "cv (2).pdf", so two different files never share a name
const uniqueName = (name, taken) => {
  if (!taken.has(name)) return name;
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let i = 2;
  while (taken.has(`${base} (${i})${ext}`)) i++;
  return `${base} (${i})${ext}`;
};

// Props come from App.js so we reuse its helpers instead of copying them.
export default function RankPanel({ jobDesc, post, extractText, card, setError }) {
  const [files, setFiles] = useState([]);      // [{ id, name, text }]
  const [data, setData] = useState(null);      // response from /rank
  const [rankedFor, setRankedFor] = useState(""); // the JD that was used for this ranking
  const [snap, setSnap] = useState({});        // { name: text } at ranking time
  const [full, setFull] = useState({});        // { name: { status, data?, error? } } AI feedback per resume
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(null);      // which row is expanded

  const addFiles = async (e) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = ""; // lets the same file be picked again later
    setError("");
    const read = await Promise.all(
      picked.map(async (f) => {
        const id = `${f.name}|${f.size}|${f.lastModified}`;
        try {
          const text = f.type === "application/pdf" ? await extractText(f) : await readText(f);
          return { id, name: f.name, text };
        } catch {
          return { id, name: f.name, text: "" }; // backend will report it as unreadable
        }
      })
    );
    setFiles((prev) => {
      const ids = new Set(prev.map((p) => p.id));
      const names = new Set(prev.map((p) => p.name));
      const added = [];
      for (const n of read) {
        if (ids.has(n.id)) continue; // the exact same file added twice
        ids.add(n.id);
        const name = uniqueName(n.name, names);
        names.add(name);
        added.push({ ...n, name });
      }
      return [...prev, ...added];
    });
  };

  const rank = async () => {
    if (!jobDesc.trim()) return setError("Please add or generate a job description");
    if (!files.length) return setError("Please add at least one resume");
    if (files.length > MAX_RESUMES) return setError(`Max ${MAX_RESUMES} resumes at a time. Remove some and try again.`);
    const jd = jobDesc; // freeze: the user may keep editing while we wait
    setLoading(true); setError(""); setData(null); setOpen(null); setFull({});
    try {
      const res = await post("/rank", { jobDescription: jd, resumes: files.map(({ name, text }) => ({ name, text })) });
      setData(res);
      setRankedFor(jd);
      setSnap(Object.fromEntries(files.map((f) => [f.name, f.text])));
    } catch (e) {
      setError(e.message || "Ranking failed. Is the server running?");
    }
    setLoading(false);
  };

  // Bullets + Feedback need the slow AI step, so we only run it for the resume the user opens.
  const loadFull = async (name) => {
    const cur = full[name];
    if (cur && (cur.status === "loading" || cur.status === "done")) return;
    setFull((p) => ({ ...p, [name]: { status: "loading" } }));
    try {
      const d = await post("/analyze", {
        resumeText: snap[name],
        jobDescription: rankedFor,
        requirements: data.requirements, // reuse: the JD is not analysed again
      });
      setFull((p) => ({ ...p, [name]: { status: "done", data: d } }));
    } catch (e) {
      setFull((p) => ({ ...p, [name]: { status: "error", error: e.message } }));
    }
  };

  const downloadCSV = () => {
    const names = data.ranked[0].parameters.map((p) => p.name);
    const head = ["Rank", "Resume", "ATS Score", "Match before requirements", "Verdict", "Requirements not met", ...names];
    const rows = data.ranked.map((r) => [
      r.rank,
      r.name,
      r.ats_score,
      r.raw_score ?? r.ats_score,
      r.verdict.label,
      (r.eligibility?.failures || []).map((f) => f.message).join("; "),
      ...r.parameters.map((p) => p.points),
    ]);
    const csv = [head, ...rows]
      .map((row) => row.map((c) => `"${String(safe(c)).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url; a.download = "resume_ranking.csv"; a.click();
    URL.revokeObjectURL(url);
  };

  const stale = data && rankedFor !== jobDesc;
  const top = data?.ranked?.[0];
  const topMeets = top && top.verdict.label !== "Not a fit";

  return (
    <div>
      <label style={{ display: "inline-block", padding: "10px 15px", background: "#e6ccff", borderRadius: 15, cursor: "pointer", marginBottom: 12, color: "#1a1a22" }}>
        Add resumes
        <input type="file" accept=".pdf,.txt" multiple onChange={addFiles} hidden />
      </label>

      {files.length > 0 && (
        <div style={{ ...card, marginTop: 0, marginBottom: 12 }}>
          {files.map((f) => (
            <div key={f.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 6 }}>
              <span>{f.name}</span>
              <span style={{ cursor: "pointer", color: "#f87171" }} onClick={() => setFiles(files.filter((x) => x.id !== f.id))}>remove</span>
            </div>
          ))}
        </div>
      )}

      <button onClick={rank} disabled={loading}>{loading ? "Ranking..." : `Rank ${files.length || ""} resumes`}</button>

      {data && (
        <div style={{ marginTop: 20 }}>
          {stale && (
            <p style={{ color: "#fbbf24", fontSize: 12, marginBottom: 8 }}>
              ⚠️ The job description changed after this ranking. Click Rank again to refresh it.
            </p>
          )}

          {top && (
            <>
              {topMeets ? (
                <p style={{ color: "#6ee7b7", fontWeight: 600 }}>🏆 Top candidate: {top.name} ({top.ats_score}/100)</p>
              ) : (
                <p style={{ color: "#f87171", fontWeight: 600 }}>
                  No candidate meets the minimum requirements. Closest match: {top.name} (match before requirements {top.raw_score ?? top.ats_score}/100)
                </p>
              )}
              {data.why && <p style={{ color: "#aaa", fontSize: 13, marginTop: 4 }}>{data.why}</p>}
            </>
          )}

          {data.ranked.map((r) => {
            const color = VERDICT_COLOR[r.verdict.label] || "#fbbf24";
            const f = full[r.name] || { status: "idle" };
            const merged = f.data ? { ...r, ...f.data } : r; // add summary/bullets/feedback once loaded
            const isOpen = open === r.name;
            const failures = r.eligibility?.failures || [];
            return (
              <div key={r.name} style={card}>
                {/* Only the header toggles, so clicking tabs inside does not collapse the row */}
                <div
                  style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, cursor: "pointer" }}
                  onClick={() => setOpen(isOpen ? null : r.name)}
                >
                  <span style={{ fontSize: 14 }}>{isOpen ? "▾" : "▸"} #{r.rank} &nbsp;{r.name}</span>
                  <span style={{ color, fontWeight: 600, textAlign: "right" }}>
                    {r.ats_score} · {r.verdict.label}
                    {r.score_capped && (
                      <span style={{ display: "block", color: "#888", fontSize: 11, fontWeight: 400 }}>
                        match before requirements: {r.raw_score}
                      </span>
                    )}
                  </span>
                </div>

                {/* Quick-scan reason under the header, so you don't have to open each row */}
                {failures.length > 0 && (
                  <p style={{ color: "#f87171", fontSize: 12, marginTop: 6 }}>
                    {failures.map((x) => x.message).join(" · ")}
                  </p>
                )}

                {isOpen && (
                  <ResultTabs
                    result={merged}
                    needsFull={!f.data}
                    fullStatus={f.status}
                    fullError={f.error}
                    onLoadFull={() => loadFull(r.name)}
                  />
                )}
              </div>
            );
          })}

          {data.failed.map((f) => (
            <p key={f.name} style={{ color: "#fbbf24", fontSize: 12, marginTop: 8 }}>⚠️ Skipped {f.name}: {f.reason}</p>
          ))}

          {data.ranked.length > 0 && (
            <button style={{ marginTop: 14 }} onClick={downloadCSV}>Download CSV</button>
          )}
        </div>
      )}
    </div>
  );
}