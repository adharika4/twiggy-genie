/** Minimal Gemini REST client with streaming and function calling. */
export interface Part { text?: string; thought?: boolean; functionCall?: { name: string; args?: any; id?: string }; functionResponse?: { name: string; response: any; id?: string }; thoughtSignature?: string }
export interface Content { role: 'user' | 'model'; parts: Part[] }
export interface LlmTurn { parts: Part[]; inputTokens: number; outputTokens: number; model: string }
export interface Llm {
  generate(req: { system: string; contents: Content[]; tools: object[]; onText: (t: string) => void }): Promise<LlmTurn>;
}

const BASE = process.env.GEMINI_BASE_URL ?? 'https://generativelanguage.googleapis.com/v1beta';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function geminiLlm(apiKey: string): Llm {
  // Tried in order, so a retired or rate-limited model does not take the demo down.
  const models = [...new Set([process.env.GEMINI_MODEL, 'gemini-flash-latest', 'gemini-flash-lite-latest'].filter(Boolean))] as string[];
  return {
    async generate({ system, contents, tools, onText }) {
      let lastError = 'no model available';
      for (let round = 0; round < 2; round++) {
        for (const model of models) {
          const res = await fetch(`${BASE}/models/${model}:streamGenerateContent?alt=sse`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: system }] }, contents,
              tools: [{ functionDeclarations: tools }], generationConfig: { temperature: 0.2 },
            }),
            signal: AbortSignal.timeout(45_000),
          }).catch((e) => e as Error);
          if (res instanceof Error) { lastError = res.message; continue; }
          if (!res.ok || !res.body) { lastError = `${model}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`; continue; }

          const turn: LlmTurn = { parts: [], inputTokens: 0, outputTokens: 0, model };
          let buffer = '';
          const decoder = new TextDecoder();
          for await (const chunk of res.body as any) {
            buffer += decoder.decode(chunk, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop()!;
            for (const l of lines) {
              if (!l.startsWith('data:')) continue;
              const data = JSON.parse(l.slice(5));
              for (const part of (data.candidates?.[0]?.content?.parts ?? []) as Part[]) {
                turn.parts.push(part); // kept verbatim: thought signatures must be sent back
                if (part.text && !part.thought) onText(part.text);
              }
              if (data.usageMetadata) {
                turn.inputTokens = data.usageMetadata.promptTokenCount ?? 0;
                turn.outputTokens = (data.usageMetadata.candidatesTokenCount ?? 0) + (data.usageMetadata.thoughtsTokenCount ?? 0);
              }
            }
          }
          if (turn.parts.length) return turn;
          lastError = `${model}: empty response`;
        }
        if (round === 0) await sleep(Number(process.env.LLM_RETRY_MS ?? 8000));
      }
      throw new Error(`Gemini unavailable (${lastError})`);
    },
  };
}
