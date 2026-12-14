import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import crypto from "crypto";
import { callGroq as rawCallGroq, parseJSON } from "./llm.js";
import { computeScore } from "./scoring.js";
import { mapLimit, sortAndRank, explainGap } from "./Ranking.js"; // must match the filename exactly (capital R)
dotenv.config();
console.log("SERVER VERSION: guard-v4 + rank-v2 (eligibility + cap + retry + cache)");
console.log("API KEY found:", process.env.GROQ_API_KEY ? "YES" : "NO - check your .env file");

const app = express();
app.use(cors({
  origin: ["https://resume-analyzer-two-pied.vercel.app", "http://localhost:3000"],
  methods: ["POST", "OPTIONS"],
  allowedHeaders: ["Content-Type"],
}));
app.use(express.json({ limit: "10mb" })); // many resumes in one request need more room

// ---------- Groq call with automatic retry on rate limits ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Groq's free tier limits tokens per minute. When it says "try again in Xs",
// wait that long (plus a little extra) and retry instead of failing.
async function callGroq(...args) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rawCallGroq(...args);
    } catch (e) {
      const msg = String(e.message);
      if (!msg.includes("rate_limit_exceeded") || attempt >= 5) throw e;
      const asked = /try again in ([\d.]+)s/i.exec(msg);
      const waitSec = (asked ? parseFloat(asked[1]) : 2) + 1 + attempt;
      console.log(`Rate limit hit, retrying in ${waitSec.toFixed(1)}s (attempt ${attempt + 1}/5)`);
      await sleep(waitSec * 1000);
    }
  }
}

// ---------- Caches: the same text is only "read" by the AI once ----------
// This keeps scores identical between runs (removing a resume from a batch can't change another one's score).
// The cache lives in memory, so it resets when the server restarts.
const hash = (s) => crypto.createHash("sha256").update(String(s).trim()).digest("hex");
const reqCache = new Map();    // JD text hash    -> requirements
const factsCache = new Map();  // resume text hash -> facts

// ---------- LLM helpers: the LLM READS text, code DECIDES the score ----------
async function extractRequirementsRaw(jd) {
  const out = await callGroq(
    "You extract hiring requirements. Reply with ONLY JSON.",
    `From this job description return:
{"required_skills":[short lowercase terms like "python","sql"],"nice_to_have_skills":[...],
"min_experience_years":<number, 0 if none>,"education":"none|diploma|bachelor|master|phd"}

Rules for "education": if the JD accepts several levels (e.g. "bachelor's or master's"), return the LOWEST accepted level. If it names only one level (e.g. "master's" or "MBA"), return that level.
Rules for "min_experience_years": if the JD gives a range (e.g. "3-5 years"), return the lowest number.

JOB DESCRIPTION:
${jd.slice(0, 6000)}`
  );
  const r = parseJSON(out);
  r.required_skills = (r.required_skills || []).map((s) => String(s).toLowerCase());
  r.nice_to_have_skills = (r.nice_to_have_skills || []).map((s) => String(s).toLowerCase());
  return r;
}

async function extractFactsRaw(resume) {
  const out = await callGroq(
    "You extract facts from resumes. Reply with ONLY JSON.",
    `From this resume return:
{"total_experience_years":<number of years of professional work experience, internships count half, projects/education do NOT count>,
"highest_education":"none|diploma|bachelor|master|phd"}

RESUME:
${resume.slice(0, 8000)}`
  );
  return parseJSON(out);
}

async function extractRequirements(jd) {
  const key = hash(jd);
  if (!reqCache.has(key)) reqCache.set(key, await extractRequirementsRaw(jd));
  return reqCache.get(key);
}

async function extractFacts(resume) {
  const key = hash(resume);
  if (!factsCache.has(key)) {
    const f = await extractFactsRaw(resume);
    // round to the nearest half year so tiny AI wobbles (2.0 vs 2.3) don't move the score
    f.total_experience_years = Math.round((Number(f.total_experience_years) || 0) * 2) / 2;
    factsCache.set(key, f);
  }
  return factsCache.get(key);
}

async function explain(resume, jd, result) {
  const failures = result.eligibility.failures.map((f) => f.message);
  const out = await callGroq(
    "You are an HR assistant. You EXPLAIN a score that is already computed; never change or invent scores. In improved_bullets, NEVER invent numbers, metrics or facts that are not in the resume; use placeholders like [X%] instead. Reply with ONLY JSON.",
    `Verdict: ${result.verdict.label} (headline score ${result.total}/100${result.capped ? `, capped from ${result.rawTotal} because a minimum requirement is not met` : ""})
${failures.length ? `Minimum requirements NOT met: ${failures.join("; ")}. The summary must state these clearly.` : "All minimum requirements are met."}
Parameters: ${JSON.stringify(result.parameters)}
Matched skills: ${result.matched.join(", ")}
Missing skills: ${result.missing.join(", ")}

Return: {"summary":"2-3 sentences for a recruiter","strengths":[...],"improvements":[...],
"improved_bullets":[{"original":"bullet from resume","improved":"stronger rewrite"}]}

RESUME:
${resume.slice(0, 8000)}

JOB DESCRIPTION:
${jd.slice(0, 6000)}`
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
      ats_score: result.total,                  // headline score (capped if a requirement fails)
      raw_score: result.rawTotal,               // "match before requirements"
      score_capped: result.capped,              // true when the cap lowered the score
      eligibility: result.eligibility,          // { passed, failures: [{check, found, required, message}] }
      verdict: result.verdict,
      parameters: result.parameters,
      score_breakdown: result.legacyBreakdown,  // keeps your current UI working
      matched_keywords: result.matched,
      missing_keywords: result.missing,
      requirements: req_,
      facts,
      ...text,
    });
  } catch (err) {
    console.error("Server error:", err);
    res.status(500).json({ error: "Server error. Could not analyze resume." });
  }
});

// Rank many resumes against ONE job description
const MAX_RESUMES = 20;

app.post("/rank", async (req, res) => {
  const { jobDescription, resumes, requirements } = req.body;
  if (!jobDescription) return res.status(400).json({ error: "Job description is required" });
  if (!Array.isArray(resumes) || resumes.length < 1)
    return res.status(400).json({ error: "Add at least one resume" });
  if (resumes.length > MAX_RESUMES)
    return res.status(400).json({ error: `Max ${MAX_RESUMES} resumes at a time` });

  try {
    // Requirements are extracted ONCE (and cached), so every resume is judged by the same yardstick
    const req_ = requirements || (await extractRequirements(jobDescription));

    // Score 1 resume at a time: the free Groq tier allows only ~8000 tokens per minute.
    // If you upgrade your Groq plan, you can raise this number.
    const outcomes = await mapLimit(resumes, 1, async (item) => {
      const name = String(item?.name || "resume");
      const text = String(item?.text || "");
      try {
        if (!text.trim()) throw new Error("No readable text (scanned/image PDF?)");
        const facts = await extractFacts(text);
        const r = computeScore(text, jobDescription, req_, facts);
        return {
          ok: true,
          data: {
            name,
            ats_score: r.total,
            raw_score: r.rawTotal,
            score_capped: r.capped,
            eligibility: r.eligibility,
            verdict: r.verdict,
            parameters: r.parameters,
            matched_keywords: r.matched,
            missing_keywords: r.missing,
            facts,
          },
        };
      } catch (e) {
        // one bad resume must not stop the batch
        console.error(`Rank failed for ${name}:`, e.message);
        return {
          ok: false,
          name,
          reason: e.message.startsWith("No readable") ? e.message : "Could not analyze this resume",
        };
      }
    });

    const ranked = sortAndRank(outcomes.filter((o) => o.ok).map((o) => o.data));
    const failed = outcomes.filter((o) => !o.ok).map((o) => ({ name: o.name, reason: o.reason }));

    res.json({
      ranked,
      failed,
      requirements: req_,
      why: ranked.length > 1 ? explainGap(ranked[0], ranked[1]) : "",
    });
  } catch (err) {
    console.error("Rank error:", err);
    res.status(500).json({ error: "Server error. Could not rank resumes." });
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