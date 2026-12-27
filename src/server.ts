import { openDb } from './db.ts';
import { createApp } from './app.ts';
import { geminiLlm } from './llm.ts';
import { tickSimulator } from './commerce.ts';

const db = await openDb();
const key = process.env.GEMINI_API_KEY;
const port = Number(process.env.PORT ?? 3000);
createApp(db, key ? geminiLlm(key) : null).listen(port, () => {
  console.log(`Twiggy Genie on http://localhost:${port}`);
  if (!process.env.DATABASE_URL) console.warn('No DATABASE_URL: using embedded in-memory Postgres (data is lost on restart).');
  if (!key) console.warn('No GEMINI_API_KEY: using local MCP planner.');
});
setInterval(() => tickSimulator(db).catch((e) => console.error('simulator', e.message)), 5000);
