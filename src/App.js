import { useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import RankPanel from "./RankPanel";
import ResultTabs, { Loader } from "./ResultTabs"; // shared results view
pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.js";

// Local testing: set REACT_APP_API_URL=http://localhost:5000 in .env.local
const API = process.env.REACT_APP_API_URL || "https://resume-analyzer-b0qx.onrender.com";

const globalCSS = `
@import url('https://fonts.googleapis.com/css2?family=Playfair+Display&family=Poppins:wght@300;400;500&display=swap');

* { box-sizing: border-box; margin: 0; padding: 0; }

body {
  background: linear-gradient(135deg, #f8c8dc, #e6ccff);
  font-family: 'Poppins', sans-serif;
  overflow-x: hidden;
}

@keyframes float {
  0% { transform: translateY(0px); }
  50% { transform: translateY(-20px); }
  100% { transform: translateY(0px); }
}

.doodle {
  position: fixed;
  width: 85px;
  opacity: 0.4;
  animation: float 6s ease-in-out infinite;
  pointer-events: none;
  z-index: 0;
}

.doodle:nth-child(2) { animation-duration: 7s; }
.doodle:nth-child(3) { animation-duration: 5s; }
.doodle:nth-child(4) { animation-duration: 8s; }
.doodle:nth-child(5) { animation-duration: 6s; }
.doodle:nth-child(6) { animation-duration: 9s; }
.doodle:nth-child(7) { animation-duration: 7.5s; }

.blob {
  position: fixed;
  width: 300px;
  height: 300px;
  background: radial-gradient(circle, #f8c8dc, transparent);
  filter: blur(80px);
  opacity: 0.4;
  z-index: 0;
}

.title {
  font-family: 'Playfair Display', serif;
  font-size: 2.4rem;
  color: #5a4a66;
  text-align: center;
  margin-bottom: 10px;
}

textarea, input[type="text"], select {
  border-radius: 15px;
  border: 1px solid #333;
  padding: 12px;
  font-family: 'Poppins';
  outline: none;
  background: #1a1a22;
  color: white;
  font-size: 14px;
}

textarea:focus, input[type="text"]:focus, select:focus { border: 1px solid #e6ccff; }

button {
  background: #e6ccff;
  border: none;
  padding: 12px 25px;
  border-radius: 20px;
  cursor: pointer;
  font-size: 15px;
  transition: 0.3s;
}

button:hover { background: #f8c8dc; transform: scale(1.05); }
button:disabled { opacity: 0.5; cursor: not-allowed; transform: none; }

.tab-btn {
  background: transparent;
  border: 1px solid #333;
  color: #aaa;
  padding: 8px 16px;
  border-radius: 20px;
  cursor: pointer;
  font-size: 13px;
  font-family: 'Poppins';
  transition: 0.2s;
}

.tab-btn.active {
  background: #e6ccff;
  color: #1a1a22;
  border-color: #e6ccff;
}

.tab-btn:hover { transform: scale(1.03); }

.keyword-tag {
  display: inline-block;
  padding: 4px 12px;
  border-radius: 999px;
  font-size: 12px;
  margin: 4px;
}

@keyframes spin { to { transform: rotate(360deg); } }
`;

// One helper for every backend call; surfaces the server's own error message.
async function post(path, body) {
  const response = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}

async function extractTextFromPDF(file) {
  const reader = new FileReader();
  return new Promise((resolve, reject) => {
    reader.onload = async function () {
      try {
        const typedArray = new Uint8Array(this.result);
        const pdf = await pdfjsLib.getDocument(typedArray).promise;
        let text = "";
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const content = await page.getTextContent();
          text += content.items.map(item => item.str).join(" ") + "\n";
        }
        resolve(text);
      } catch (e) { reject(e); }
    };
    reader.onerror = reject;
    reader.readAsArrayBuffer(file);
  });
}

const card = {
  background: "#1a1a22",
  borderRadius: 16,
  padding: "16px",
  marginTop: 14,
  border: "1px solid #2a2a35",
};

export default function App() {
  const [resumeText, setResumeText] = useState("");
  const [jobDesc, setJobDesc] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState("single"); // NEW: "single" | "rank"

  // AI job-description generator
  const [showGen, setShowGen] = useState(false);
  const [genTitle, setGenTitle] = useState("");
  const [genLevel, setGenLevel] = useState("Mid");
  const [genNotes, setGenNotes] = useState("");
  const [genLoading, setGenLoading] = useState(false);

  const handleFileUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setError("");
    try {
      if (file.type === "application/pdf") {
        setResumeText(await extractTextFromPDF(file));
      } else {
        const reader = new FileReader();
        reader.onload = (ev) => setResumeText(ev.target.result);
        reader.readAsText(file);
      }
    } catch {
      setError("Could not read that file. Try a text-based PDF or paste the resume.");
    }
  };

  const generateJD = async () => {
    if (!genTitle.trim()) { setError("Enter a job title to generate a JD"); return; }
    setGenLoading(true); setError("");
    try {
      const data = await post("/generate-jd", { title: genTitle, level: genLevel, notes: genNotes });
      setJobDesc(data.jobDescription);
      setShowGen(false);
    } catch (e) {
      setError(e.message);
    }
    setGenLoading(false);
  };

  const analyze = async () => {
    if (!resumeText.trim()) { setError("Please add a resume"); return; }
    if (!jobDesc.trim()) { setError("Please add or generate a job description"); return; }
    setLoading(true); setError(""); setResult(null);
    try {
      const data = await post("/analyze", { resumeText, jobDescription: jobDesc });
      setResult(data);
    } catch (e) {
      setError(e.message || "Analysis failed. Is the server running?");
    }
    setLoading(false);
  };

  return (
    <>
      <style>{globalCSS}</style>

      <img src="/flower1.png" className="doodle" style={{ top: "5%", left: "5%" }} alt="" />
      <img src="/flower2.png" className="doodle" style={{ top: "15%", right: "10%" }} alt="" />
      <img src="/flower1.png" className="doodle" style={{ top: "40%", left: "2%" }} alt="" />
      <img src="/flower2.png" className="doodle" style={{ top: "60%", right: "5%" }} alt="" />
      <img src="/flower1.png" className="doodle" style={{ bottom: "10%", left: "10%" }} alt="" />
      <img src="/flower2.png" className="doodle" style={{ bottom: "5%", right: "5%" }} alt="" />
      <img src="/flower1.png" className="doodle" style={{ top: "30%", right: "25%" }} alt="" />

      <div className="blob" style={{ top: "10%", left: "20%" }} />
      <div className="blob" style={{ bottom: "10%", right: "20%" }} />

      <div style={{ minHeight: "100vh", display: "flex", justifyContent: "center", alignItems: "center", flexDirection: "column", padding: 20, position: "relative", zIndex: 1 }}>
        <h1 className="title">☆✧ Resume Analyzer ☆✧</h1>

        <div style={{ background: "#0f0f14", color: "white", padding: 35, borderRadius: 30, boxShadow: "0 15px 40px rgba(0,0,0,0.3)", marginTop: 20, width: "100%", maxWidth: "600px" }}>

          {/* NEW: mode toggle */}
          <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
            <button className={`tab-btn ${mode === "single" ? "active" : ""}`} onClick={() => { setMode("single"); setError(""); }}>Single resume</button>
            <button className={`tab-btn ${mode === "rank" ? "active" : ""}`} onClick={() => { setMode("rank"); setError(""); }}>Rank multiple</button>
          </div>

          {/* Upload + resume text: single mode only */}
          {mode === "single" && (
            <>
              <label style={{ display: "inline-block", padding: "10px 15px", background: "#e6ccff", borderRadius: 15, cursor: "pointer", marginBottom: 12, color: "#1a1a22" }}>
                Upload Resume
                <input type="file" accept=".pdf,.txt" onChange={handleFileUpload} hidden />
              </label>

              <textarea placeholder="Paste resume..." value={resumeText} onChange={(e) => setResumeText(e.target.value)} style={{ width: "100%", height: 100, marginBottom: 12 }} />
            </>
          )}

          {/* Job description: paste OR generate with AI (shared by both modes) */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <span style={{ color: "#aaa", fontSize: 13 }}>Job description (required)</span>
            <button className="tab-btn" onClick={() => setShowGen(!showGen)}>
              {showGen ? "Close" : "✨ Generate with AI"}
            </button>
          </div>

          {showGen && (
            <div style={{ ...card, marginTop: 0, marginBottom: 12 }}>
              <input type="text" placeholder="Job title (e.g. Data Analyst)" value={genTitle} onChange={(e) => setGenTitle(e.target.value)} style={{ width: "100%", marginBottom: 10 }} />
              <select value={genLevel} onChange={(e) => setGenLevel(e.target.value)} style={{ width: "100%", marginBottom: 10 }}>
                {["Intern", "Junior", "Mid", "Senior", "Lead"].map(l => <option key={l} value={l}>{l}</option>)}
              </select>
              <input type="text" placeholder="Extra notes (tech stack, domain...)" value={genNotes} onChange={(e) => setGenNotes(e.target.value)} style={{ width: "100%", marginBottom: 10 }} />
              <button onClick={generateJD} disabled={genLoading}>{genLoading ? "Generating..." : "Generate JD"}</button>
            </div>
          )}

          <textarea placeholder="Paste a job description, or generate one above (you can edit it)..." value={jobDesc} onChange={(e) => setJobDesc(e.target.value)} style={{ width: "100%", height: 140, marginBottom: 12 }} />

          {/* MOVED UP: error now shows in both modes */}
          {error && <p style={{ color: "#f87171", marginTop: 10, marginBottom: 10 }}>{error}</p>}

          {/* Ranking mode: always mounted, only hidden, so uploaded files and results survive switching modes */}
          <div style={{ display: mode === "rank" ? "block" : "none" }}>
            <RankPanel
              jobDesc={jobDesc}
              post={post}
              extractText={extractTextFromPDF}
              card={card}
              setError={setError}
            />
          </div>

          {/* Single-resume mode: button + loader + results */}
          {mode === "single" && (
            <>
              <button onClick={analyze} disabled={loading}>Analyze ✧･ﾟ</button>

              {loading && <Loader text="Analyzing..." />}

              {result && <ResultTabs result={result} />}
            </>
          )}
        </div>
      </div>
    </>
  );
}