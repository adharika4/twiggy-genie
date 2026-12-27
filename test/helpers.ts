import { openDb } from '../src/db.ts';
import { createApp } from '../src/app.ts';
import type { Llm, Part } from '../src/llm.ts';

/** A scripted LLM: each entry is one model turn. Lets us test what code enforces when the model misbehaves. */
export function scripted(turns: Part[][]): Llm {
  return {
    async generate({ onText }) {
      const parts = turns.shift() ?? [{ text: 'done' }];
      for (const p of parts) if (p.text) onText(p.text);
      return { parts, inputTokens: 1, outputTokens: 1, model: 'scripted' };
    },
  };
}
export const callTool = (name: string, args: object): Part[] => [{ functionCall: { name, args } }];

export async function start(llm: Llm | null = null) {
  const db = await openDb('');
  const server = createApp(db, llm).listen(0);
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const stop = async () => { server.closeAllConnections(); server.close(); await db.close(); };
  const token = async (profile: object) => (await (await fetch(`${base}/api/eval/token`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(profile),
  })).json()).token as string;
  return { db, base, stop, token };
}
