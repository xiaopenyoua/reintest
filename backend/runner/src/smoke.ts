import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTestProject } from '@midscene/test/config';
import { config as loadEnv } from 'dotenv';

const here = dirname(fileURLToPath(import.meta.url));
const runnerRoot = resolve(here, '..');
const repoRoot = resolve(runnerRoot, '../..');

loadEnv({ path: resolve(repoRoot, '.env') });

// Keep Midscene work artifacts inside the runner package, not the fixture.
process.env.MIDSCENE_RUN_DIR = resolve(runnerRoot, 'midscene_run');

const requiredModelEnv = [
  'MIDSCENE_MODEL_BASE_URL',
  'MIDSCENE_MODEL_API_KEY',
  'MIDSCENE_MODEL_NAME',
  'MIDSCENE_MODEL_FAMILY',
] as const;
const missingModelEnv = requiredModelEnv.filter((name) => !process.env[name]);
if (missingModelEnv.length > 0) {
  console.error(
    `[smoke] missing model environment: ${missingModelEnv.join(', ')}`,
  );
  process.exit(1);
}

const projectRoot = resolve(runnerRoot, 'fixtures/todo');
const configPath = resolve(projectRoot, 'midscene.config.ts');
const resultDir = resolve(runnerRoot, 'midscene_run/smoke-results');

const printPaths = (result: {
  summaryPath: string;
  reportPath?: string;
  exitCode: number;
}) => {
  console.log(`summaryPath: ${result.summaryPath}`);
  console.log(`reportPath: ${result.reportPath ?? '(not generated)'}`);
  console.log(`exitCode: ${result.exitCode}`);
};

try {
  const result = await runTestProject({
    projectRoot,
    configPath,
    resultDir,
    onProgress: (message) => console.log(`[smoke] ${message}`),
  });
  printPaths(result);
  if (result.exitCode !== 0) {
    console.error(
      `[smoke] failed cases: ${result.summary.failed}, not run: ${result.summary.notRun}`,
    );
  }
  process.exitCode = result.exitCode;
} catch (error) {
  console.error('[smoke] runTestProject threw:', error);
  const failed = (
    error as {
      result?: { summaryPath?: string; reportPath?: string; exitCode?: number };
    }
  ).result;
  if (failed?.summaryPath) {
    printPaths({
      summaryPath: failed.summaryPath,
      reportPath: failed.reportPath,
      exitCode: failed.exitCode ?? 1,
    });
  }
  process.exitCode = 1;
}
