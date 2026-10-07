// Small wrapper around Groq so every LLM call in the project goes through one place.
const MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";

export async function callGroq(system, user) {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error("Groq error: " + JSON.stringify(data));
  return data.choices?.[0]?.message?.content || "";
}

// Pull the first {...} block out of an LLM reply and parse it.
export function parseJSON(raw) {
  const m = raw.replace(/```json|```/g, "").match(/\{[\s\S]*\}/);
  if (!m) throw new Error("No JSON in LLM reply");
  return JSON.parse(m[0]);
}