// Pure helpers for ranking. No Express, no network calls, so they are easy to test.

// Run fn over items, at most `limit` at a time (protects the Groq rate limit).
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const skillsPoints = (r) => r.parameters.find((p) => p.name === "Skills match")?.points ?? 0;

// Fit above Borderline above Not a fit, regardless of score.
const TIER = { Fit: 0, Borderline: 1, "Not a fit": 2 };
const tierOf = (r) => TIER[r.verdict?.label] ?? 2;
// Uncapped match score, so "Not a fit" candidates (all capped at 49) don't tie.
const rawOf = (r) => r.raw_score ?? r.ats_score;

// Order: tier, then uncapped score, then skills points, then name (keeps order stable).
export function sortAndRank(list) {
  return [...list]
    .sort((a, b) =>
      tierOf(a) - tierOf(b) ||
      rawOf(b) - rawOf(a) ||
      skillsPoints(b) - skillsPoints(a) ||
      a.name.localeCompare(b.name))
    .map((r, i) => ({ ...r, rank: i + 1 }));
}

// One plain-English line: why `better` outranks `worse`.
export function explainGap(better, worse, topN = 2) {
  // Different verdict tier: explain with the requirements the lower one failed.
  if (tierOf(better) !== tierOf(worse)) {
    const failures = worse.eligibility?.failures || [];
    const head = `${better.name} (${better.verdict.label}) ranks above ${worse.name} (${worse.verdict.label})`;
    if (failures.length) return `${head}, because ${worse.name} misses a requirement: ${failures.map((f) => f.message).join("; ")}.`;
    return `${head}.`;
  }

  const gap = +(rawOf(better) - rawOf(worse)).toFixed(1);
  if (gap === 0) {
    return `${better.name} and ${worse.name} have the same score (${rawOf(better)}); ranked by skills match, then name.`;
  }
  const diffs = better.parameters
    .map((p) => ({
      name: p.name,
      d: p.points - (worse.parameters.find((q) => q.name === p.name)?.points ?? 0),
    }))
    .filter((x) => x.d > 0)
    .sort((a, b) => b.d - a.d)
    .slice(0, topN);
  if (!diffs.length) return `${better.name} leads by ${gap} points overall.`;
  return `${better.name} leads by ${gap} points, mainly on: ${diffs
    .map((x) => `${x.name} (+${x.d.toFixed(1)})`)
    .join(", ")}.`;
}