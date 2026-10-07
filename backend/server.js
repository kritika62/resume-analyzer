import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { callGroq, parseJSON } from "./llm.js";
import { computeScore } from "./scoring.js";

dotenv.config();
console.log("SERVER VERSION: guard-v2");
console.log("API KEY found:", process.env.GROQ_API_KEY ? "YES" : "NO - check your .env file");

const app = express();
app.use(cors({
  origin: "https://resume-analyzer-two-pied.vercel.app",
  methods: ["POST", "OPTIONS"],
  allowedHeaders: ["Content-Type"],
}));
app.use(express.json({ limit: "2mb" }));

// ---------- LLM helpers: the LLM READS text, code DECIDES the score ----------
async function extractRequirements(jd) {
  const out = await callGroq(
    "You extract hiring requirements. Reply with ONLY JSON.",
    `From this job description return:
{"required_skills":[short lowercase terms like "python","sql"],"nice_to_have_skills":[...],
"min_experience_years":<number, 0 if none>,"education":"none|diploma|bachelor|master|phd"}

JOB DESCRIPTION:
${jd}`
  );
  const r = parseJSON(out);
  r.required_skills = (r.required_skills || []).map((s) => String(s).toLowerCase());
  r.nice_to_have_skills = (r.nice_to_have_skills || []).map((s) => String(s).toLowerCase());
  return r;
}

async function extractFacts(resume) {
  const out = await callGroq(
    "You extract facts from resumes. Reply with ONLY JSON.",
    `From this resume return:
{"total_experience_years":<number of years of professional work experience, internships count half, projects/education do NOT count>,
"highest_education":"none|diploma|bachelor|master|phd"}

RESUME:
${resume}`
  );
  return parseJSON(out);
}

async function explain(resume, jd, result) {
  const out = await callGroq(
    "You are an HR assistant. You EXPLAIN a score that is already computed; never change or invent scores. In improved_bullets, NEVER invent numbers, metrics or facts that are not in the resume; use placeholders like [X%] instead. Reply with ONLY JSON.",
    `Verdict: ${result.verdict.label} (${result.total}/100)
Parameters: ${JSON.stringify(result.parameters)}
Matched skills: ${result.matched.join(", ")}
Missing skills: ${result.missing.join(", ")}

Return: {"summary":"2-3 sentences for a recruiter","strengths":[...],"improvements":[...],
"improved_bullets":[{"original":"bullet from resume","improved":"stronger rewrite"}]}

RESUME:
${resume}

JOB DESCRIPTION:
${jd}`
  );
  const parsed = parseJSON(out);
  // drop any rewritten bullet that contains a number not found in the resume
  parsed.improved_bullets = (parsed.improved_bullets || []).filter((b) =>
    (String(b.improved).match(/\d+(\.\d+)?/g) || []).every((n) => resume.includes(n))
  );
  return parsed;
}

// ---------- Routes ----------
app.post("/analyze", async (req, res) => {
  const { resumeText, jobDescription, requirements } = req.body;
  if (!resumeText) return res.status(400).json({ error: "Resume text is required" });
  if (!jobDescription) return res.status(400).json({ error: "Job description is required" });

  try {
    // requirements can be passed in by the frontend (reused when ranking many resumes)
    const [req_, facts] = await Promise.all([
      requirements ? Promise.resolve(requirements) : extractRequirements(jobDescription),
      extractFacts(resumeText),
    ]);
    const result = computeScore(resumeText, jobDescription, req_, facts);

    let text = { summary: "", strengths: [], improvements: [], improved_bullets: [] };
    try { text = await explain(resumeText, jobDescription, result); }
    catch (e) { console.error("Explain step failed (scores still returned):", e.message); }

    res.json({
      ats_score: result.total,
      verdict: result.verdict,
      parameters: result.parameters,
      score_breakdown: result.legacyBreakdown,   // keeps your current UI working
      matched_keywords: result.matched,
      missing_keywords: result.missing,
      requirements: req_,
      ...text,
    });
  } catch (err) {
    console.error("Server error:", err);
    res.status(500).json({ error: "Server error. Could not analyze resume." });
  }
});

// Agentic JD generation: draft -> reviewer pass
app.post("/generate-jd", async (req, res) => {
  const { title, level, notes } = req.body;
  if (!title) return res.status(400).json({ error: "Job title is required" });
  try {
    const draft = await callGroq(
      "You are a senior recruiter. Write a concise job description with sections: Summary, Responsibilities, Required Skills, Nice-to-have, Experience, Education. Plain text.",
      `Role: ${title}\nSeniority: ${level || "Mid"}\nNotes: ${notes || "none"}`
    );
    const final = await callGroq(
      "You are an HR reviewer. Make the requirements specific and clear, and remove vague or biased wording. Do NOT invent quotas, KPIs, SLAs, test scores or numeric thresholds that were not in the draft, and keep experience requirements realistic for the seniority. Keep the same sections. Return only the final JD as plain text.",
      draft
    );
    res.json({ jobDescription: final });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not generate job description." });
  }
});

app.listen(process.env.PORT || 5000, () => console.log("Server running..."));