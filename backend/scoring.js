// Deterministic ATS scoring: same resume + same JD requirements => same score, every time.
export const WEIGHTS = {
  "Skills match": 40,
  "Content relevance": 20,
  Experience: 15,
  Education: 10,
  "Resume structure": 10,
  "Contact & formatting": 5,
};
export const FIT_AT = 70, BORDERLINE_AT = 50, MIN_SKILL_RATIO = 0.5;
export const CAP_SCORE = 49;          // headline score can't exceed this if a hard requirement fails
export const YEARS_TOLERANCE = 0.25;  // an AI reading of 3.9 yrs vs 4 required still passes. Set to 0 for strict.

const EDU_RANK = { none: 0, diploma: 1, bachelor: 2, master: 3, phd: 4 };
const EDU_LABEL = { none: "no degree", diploma: "diploma", bachelor: "bachelor's", master: "master's", phd: "PhD" };
const eduKey = (x) => (String(x || "none").toLowerCase() in EDU_RANK ? String(x || "none").toLowerCase() : "none");

// canonical skill -> other spellings that count as the same skill
const ALIASES = {
  "machine learning": ["ml"], javascript: ["js"], "node.js": ["nodejs", "node js"],
  kubernetes: ["k8s"], postgresql: ["postgres"], "ci/cd": ["cicd", "ci cd"],
  "power bi": ["powerbi"], nlp: ["natural language processing"],
  "natural language processing": ["nlp"], "scikit-learn": ["sklearn"],
  aws: ["amazon web services"], gcp: ["google cloud"], rest: ["rest api", "rest apis", "restful"],
};
const STOP = new Set("a an the and or of to in for on with at by from is are was were be been this that as it its you your we our will can should must have has had not but if their they them his her than then also such etc".split(" "));

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const has = (text, term) => new RegExp(`(?<![a-z0-9])${esc(term)}(?![a-z0-9])`, "i").test(text);

export function matchSkills(text, skills = []) {
  const matched = [], missing = [];
  for (const sk of skills) {
    const names = [sk.toLowerCase(), ...(ALIASES[sk.toLowerCase()] || [])];
    (names.some((n) => has(text, n)) ? matched : missing).push(sk);
  }
  return { matched, missing };
}

// term-frequency cosine similarity between JD and resume (0..1)
function similarity(a, b) {
  const tf = (t) => {
    const m = new Map();
    for (const w of t.toLowerCase().match(/[a-z][a-z0-9+#.]{1,}/g) || [])
      if (!STOP.has(w)) m.set(w, (m.get(w) || 0) + 1);
    return m;
  };
  const A = tf(a), B = tf(b);
  let dot = 0, na = 0, nb = 0;
  for (const [w, c] of A) { na += c * c; if (B.has(w)) dot += c * B.get(w); }
  for (const c of B.values()) nb += c * c;
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

const clamp = (x) => Math.max(0, Math.min(1, x));
const fmtYears = (n) => `${+n.toFixed(1)} ${+n.toFixed(1) === 1 ? "yr" : "yrs"}`;

// req   = { required_skills, nice_to_have_skills, min_experience_years, education }   (from the JD)
// facts = { total_experience_years, highest_education }                                (from the resume)
export function computeScore(resumeText, jdText, req, facts) {
  const { matched, missing } = matchSkills(resumeText, req.required_skills);
  const nice = matchSkills(resumeText, req.nice_to_have_skills).matched;
  const nReq = (req.required_skills || []).length;
  const ratio = nReq ? matched.length / nReq : 1;

  const sim = similarity(jdText, resumeText);
  const years = Number(facts.total_experience_years) || 0;
  const needYears = Number(req.min_experience_years) || 0;
  const haveEduKey = eduKey(facts.highest_education);
  const needEduKey = eduKey(req.education);
  const haveEdu = EDU_RANK[haveEduKey];
  const needEdu = EDU_RANK[needEduKey];

  const core = [/\b(experience|employment)\b/i, /\beducation\b/i, /\bskills\b/i].filter((r) => r.test(resumeText)).length;
  const extra = /\b(projects|summary|objective|certifications?)\b/i.test(resumeText);
  const contact = [
    /[\w.+-]+@[\w-]+\.[\w.]+/.test(resumeText),
    /\+?\d[\d\s().-]{8,}\d/.test(resumeText),
    /linkedin\.com/i.test(resumeText),
    (resumeText.split(/\s+/).length >= 200 && resumeText.split(/\s+/).length <= 1500),
  ];

  const parts = {
    "Skills match": [clamp(ratio + (nice.length ? 0.1 : 0)), `${matched.length}/${nReq} required skills found`],
    "Content relevance": [clamp(sim / 0.45), `text similarity ${sim.toFixed(2)}`],
    Experience: [needYears <= 0 ? 1 : clamp(years / needYears), `${years} yrs vs ${needYears} required`],
    Education: [haveEdu >= needEdu ? 1 : haveEdu === needEdu - 1 ? 0.5 : 0, `${facts.highest_education || "none"} vs required ${req.education || "none"}`],
    "Resume structure": [(core / 3) * 0.8 + (extra ? 0.2 : 0), `core sections ${core}/3${extra ? ", extras present" : ""}`],
    "Contact & formatting": [contact.filter(Boolean).length / 4, `${contact.filter(Boolean).length}/4 checks passed`],
  };

  const parameters = Object.entries(parts).map(([name, [score, detail]]) => ({
    name, weight: WEIGHTS[name], score: +score.toFixed(2),
    points: +(score * WEIGHTS[name]).toFixed(1), detail,
  }));
  // "match before requirements": how well the resume matches, ignoring the pass/fail checks
  const rawTotal = +parameters.reduce((s, p) => s + p.points, 0).toFixed(1);

  // ---------- Step 1: eligibility (pass/fail, runs before the verdict) ----------
  const failures = [];
  if (nReq > 0 && ratio < MIN_SKILL_RATIO) {
    const minNeeded = Math.ceil(nReq * MIN_SKILL_RATIO);
    failures.push({
      check: "Skills",
      found: `${matched.length} of ${nReq}`,
      required: `at least ${minNeeded} of ${nReq}`,
      message: `Skills: ${matched.length} of ${nReq} required skills found, at least ${minNeeded} needed`,
    });
  }
  if (needYears > 0 && years + YEARS_TOLERANCE < needYears) {
    failures.push({
      check: "Experience",
      found: fmtYears(years),
      required: fmtYears(needYears),
      message: `Experience: ${fmtYears(years)} found, ${fmtYears(needYears)} required`,
    });
  }
  if (haveEdu < needEdu) {
    failures.push({
      check: "Education",
      found: EDU_LABEL[haveEduKey],
      required: EDU_LABEL[needEduKey],
      message: `Education: ${EDU_LABEL[haveEduKey]} found, ${EDU_LABEL[needEduKey]} required`,
    });
  }
  const eligible = failures.length === 0;

  // ---------- Step 2: headline score + verdict ----------
  // If a hard requirement fails, the headline score can't go above CAP_SCORE.
  // rawTotal is still returned so the UI can show "match before requirements".
  const total = eligible ? rawTotal : Math.min(rawTotal, CAP_SCORE);
  const capped = !eligible && rawTotal > CAP_SCORE;

  let label, reason;
  if (!eligible) {
    label = "Not a fit";
    reason = `Does not meet minimum requirements. ${failures.map((f) => f.message).join("; ")}.`;
  } else if (total >= FIT_AT) [label, reason] = ["Fit", "Strong match across skills, experience and relevance."];
  else if (total >= BORDERLINE_AT) [label, reason] = ["Borderline", "Partial match - worth a manual review."];
  else [label, reason] = ["Not a fit", "Overall score is below the shortlisting threshold."];

  const pt = (n) => parts[n][0];
  return {
    total,                 // headline ATS score (capped if ineligible)
    rawTotal,              // uncapped "match before requirements"
    capped,                // true when the cap actually lowered the score
    eligibility: { passed: eligible, failures },
    verdict: { label, reason }, parameters, matched, missing,
    // same 4 buckets (each /25) your current UI already shows
    legacyBreakdown: {
      keyword_match: Math.round(pt("Skills match") * 25),
      relevance: Math.round(((pt("Content relevance") + pt("Experience") + pt("Education")) / 3) * 25),
      completeness: Math.round(pt("Resume structure") * 25),
      formatting: Math.round(pt("Contact & formatting") * 25),
    },
  };
}