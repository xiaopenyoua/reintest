import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { generatePlaywrightCode, type CodegenInput } from "../src/codegen.js";

const root = resolve(import.meta.dirname, "../../../docs/agents/competitor-test-set");
const outDir = "/tmp/reintest-skill-regression";
await mkdir(outDir, { recursive: true });

const cases = JSON.parse(
  await readFile(join(root, "cases.json"), "utf8"),
) as Record<
  string,
  {
    title: string;
    goal: string;
    priority: string;
    steps: Array<{ type: string; description: string }>;
  }
>;

const selected = process.env.CASES?.split(',').map((item) => item.trim()).filter(Boolean);
const entries = Object.entries(cases).filter(([key]) => !selected || selected.includes(key));
const results: Array<Record<string, unknown>> = [];
let cursor = 0;

async function worker() {
  while (cursor < entries.length) {
    const index = cursor++;
    const [caseKey, item] = entries[index]!;
    const input: CodegenInput = {
      caseKey,
      title: item.title,
      goal: item.goal,
      priority: item.priority,
      baseUrl: "https://react.invoicing.co/demo",
      environmentName: "default",
      steps: item.steps.map((step) => ({
        type: step.type,
        description: step.description,
      })),
      runSteps: [],
      touches: [],
    };
    const started = Date.now();
    try {
      const existing = await readFile(join(outDir, `${caseKey}.py`), "utf8").catch(() => null);
      if (existing) {
        results.push({ caseKey, ok: true, cached: true, chars: existing.length, anchors: (existing.match(/@@ts-step/g) ?? []).length });
        console.log(JSON.stringify(results.at(-1)));
        continue;
      }
      const code = await generatePlaywrightCode(input);
      await writeFile(join(outDir, `${caseKey}.py`), code);
      results.push({
        caseKey,
        ok: true,
        durationMs: Date.now() - started,
        chars: code.length,
        anchors: (code.match(/@@ts-step/g) ?? []).length,
      });
    } catch (error) {
      results.push({
        caseKey,
        ok: false,
        durationMs: Date.now() - started,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    console.log(JSON.stringify(results.at(-1)));
  }
}

await Promise.all([worker(), worker()]);
await writeFile(
  join(outDir, "results.json"),
  JSON.stringify(results.sort((a, b) => String(a.caseKey).localeCompare(String(b.caseKey))), null, 2),
);
console.log(`wrote ${outDir}/results.json`);
