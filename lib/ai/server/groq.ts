import { DEFAULT_GROQ_MODEL, GROQ_ENDPOINT, LIMITS } from "./config";
import type { ChatTurn } from "./validate";

export type GroqOutcome =
  | { kind: "ok"; reply: string; model: string }
  | { kind: "blocked" | "empty_response" | "timeout" | "configuration_error" | "authentication_error" | "model_unavailable" | "provider_unavailable" }
  | { kind: "rate_limited"; retryAfterSeconds: number };
export type GroqConfig = { apiKey: string; model: string };

/** Server only. No credentials, provider response bodies or prompts are logged. */
export function readGroqConfig(): GroqConfig | null {
  const apiKey = process.env.GROQ_API_KEY?.trim().replace(/^["']|["']$/g, "").trim();
  if (!apiKey || /\s/.test(apiKey)) {
    console.error("[whisper-ai] GROQ_API_KEY is missing or invalid; configure the server and redeploy.");
    return null;
  }
  const requested = process.env.GROQ_MODEL?.trim();
  const model = requested && /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,100}$/.test(requested) && !requested.includes("..")
    ? requested : DEFAULT_GROQ_MODEL;
  return { apiKey, model };
}

function retryAfter(response: Response): number {
  const value = response.headers.get("retry-after");
  const seconds = value && Number.isFinite(Number(value)) ? Number(value)
    : value ? (Date.parse(value) - Date.now()) / 1000 : 60;
  return Number.isFinite(seconds) ? Math.max(1, Math.min(600, Math.ceil(seconds))) : 60;
}

function cleanReply(value: string, truncated: boolean, charLimit: number = LIMITS.MAX_REPLY_CHARS) {
  let text = value.replace(/<think>[\s\S]*?(<\/think>|$)/gi, "").replace(/<\|[^|]+\|>/g, "").trim();
  const capped = text.length > charLimit;
  text = text.slice(0, charLimit);
  if (truncated || capped) {
    const end = Math.max(text.lastIndexOf(". "), text.lastIndexOf(".\n"), text.lastIndexOf("!"), text.lastIndexOf("?"), text.lastIndexOf("\n"));
    if (end > text.length * 0.5) text = text.slice(0, end + 1).trim();
  }
  return text;
}

export async function askGroq(config: GroqConfig, system: string, history: ChatTurn[], question: string, mode: "default" | "translation" = "default"): Promise<GroqOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIMITS.PROVIDER_TIMEOUT_MS);
  try {
    const response = await fetch(GROQ_ENDPOINT, {
      method: "POST", cache: "no-store", redirect: "error", signal: controller.signal,
      headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: config.model,
        messages: [{ role: "system", content: system }, ...history, { role: "user", content: question }],
        stream: false, temperature: LIMITS.TEMPERATURE, max_completion_tokens: mode === "translation" ? 4096 : LIMITS.MAX_RESPONSE_TOKENS,
        ...(config.model.startsWith("openai/gpt-oss-") ? { reasoning_effort: "low", include_reasoning: false } : {}),
      }),
    });
    if (response.status === 429) return { kind: "rate_limited", retryAfterSeconds: retryAfter(response) };
    if (response.status === 401 || response.status === 403) return { kind: "authentication_error" };
    if (response.status === 404) return { kind: "model_unavailable" };
    if (!response.ok) return { kind: "provider_unavailable" };
    const body = await response.json();
    const choice = body?.choices?.[0];
    if (choice?.finish_reason === "content_filter" || choice?.message?.refusal) return { kind: "blocked" };
    if (typeof choice?.message?.content !== "string") return { kind: "empty_response" };
    if(mode === "translation" && (choice.finish_reason === "length" || choice.message.content.length > 12000)) return { kind: "empty_response" };
    const reply = cleanReply(choice.message.content, choice.finish_reason === "length", mode === "translation" ? 12000 : LIMITS.MAX_REPLY_CHARS);
    return reply ? { kind: "ok", reply, model: config.model } : { kind: "empty_response" };
  } catch {
    return { kind: controller.signal.aborted ? "timeout" : "provider_unavailable" };
  } finally { clearTimeout(timer); }
}
