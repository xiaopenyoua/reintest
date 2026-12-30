import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const MAX_OUTPUT = 30 * 1024 * 1024;

async function run(command: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(command, args, {
      maxBuffer: MAX_OUTPUT,
      timeout: 30_000,
    });
    const output = String(stdout);
    return output.trim() ? output : null;
  } catch {
    return null;
  }
}

const PANDOC_CANDIDATES = ["pandoc", "/opt/homebrew/bin/pandoc"];

async function extractDocxHtml(path: string): Promise<string | null> {
  for (const command of PANDOC_CANDIDATES) {
    const html = await run(command, [
      "--embed-resources",
      "--standalone",
      "-f",
      "docx",
      "-t",
      "html",
      path,
    ]);
    if (html) return html;
  }
  return run("textutil", ["-convert", "html", "-stdout", path]);
}

async function extractLegacyDocHtml(path: string): Promise<string | null> {
  const textutil = await run("textutil", ["-convert", "html", "-stdout", path]);
  if (textutil) return textutil;
  return null;
}

async function findChromiumBinaries(): Promise<string[]> {
  const candidates: string[] = [];
  if (process.env.CHROME_BIN) candidates.push(process.env.CHROME_BIN);
  if (process.env.GOOGLE_CHROME_BIN) candidates.push(process.env.GOOGLE_CHROME_BIN);
  candidates.push(
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "google-chrome",
    "chromium",
    "chromium-browser",
  );
  const roots = [
    join(homedir(), "Library/Caches/ms-playwright"),
    join(homedir(), ".cache/ms-playwright"),
  ];
  for (const root of roots) {
    let entries: string[] = [];
    try {
      entries = await readdir(root);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (!name.startsWith("chromium_headless_shell-")) continue;
      for (const sub of [
        "chrome-headless-shell-mac-arm64",
        "chrome-headless-shell-mac-x64",
        "chrome-headless-shell-linux64",
      ]) {
        const candidate = join(root, name, sub, "chrome-headless-shell");
        try {
          await access(candidate);
          candidates.push(candidate);
        } catch {
          // ignore missing platform folder
        }
      }
    }
  }
  return candidates;
}

async function htmlToPdf(html: string): Promise<Buffer | null> {
  const dir = await mkdtemp(join(tmpdir(), "reintest-docpdf-"));
  try {
    const htmlPath = join(dir, "doc.html");
    const pdfPath = join(dir, "doc.pdf");
    await writeFile(htmlPath, html, "utf8");
    const binaries = await findChromiumBinaries();
    for (const command of binaries) {
      const headless = command.includes("headless-shell");
      const args = [
        ...(headless ? [] : ["--headless=new"]),
        "--disable-gpu",
        "--no-sandbox",
        `--user-data-dir=${join(dir, "profile")}`,
        "--no-pdf-header-footer",
        `--print-to-pdf=${pdfPath}`,
        pathToFileURL(htmlPath).href,
      ];
      try {
        await execFileAsync(command, args, {
          maxBuffer: MAX_OUTPUT,
          timeout: 30_000,
        });
      } catch {
        // try next binary; some Chrome builds exit non-zero after writing PDF
      }
      try {
        return await readFile(pdfPath);
      } catch {
        // no PDF produced by this binary, continue
      }
    }
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function libreOfficeToPdf(path: string): Promise<Buffer | null> {
  for (const command of ["soffice", "libreoffice"]) {
    const dir = await mkdtemp(join(tmpdir(), "reintest-lopdf-"));
    try {
      try {
        await execFileAsync(
          command,
          ["--headless", "--convert-to", "pdf", "--outdir", dir, path],
          { maxBuffer: MAX_OUTPUT, timeout: 60_000 },
        );
      } catch {
        continue;
      }
      try {
        return await readFile(join(dir, "doc.pdf"));
      } catch {
        continue;
      }
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
  return null;
}

/**
 * Convert Word documents to PDF so the preview preserves formatting and uses
 * the same PDF viewer as regular PDF documents.
 */
export async function extractOfficePdf(
  path: string,
  ext: "doc" | "docx",
): Promise<Buffer | null> {
  const viaLibreOffice = await libreOfficeToPdf(path);
  if (viaLibreOffice) return viaLibreOffice;
  const html = ext === "docx" ? await extractDocxHtml(path) : await extractLegacyDocHtml(path);
  if (!html) return null;
  return htmlToPdf(html);
}

const PYTHON_CANDIDATES = process.env.PYTHON_BIN
  ? [process.env.PYTHON_BIN, "python3"]
  : ["python3"];

async function runPythonJson<T>(code: string, args: string[]): Promise<T | null> {
  for (const python of PYTHON_CANDIDATES) {
    try {
      const { stdout } = await execFileAsync(python, ["-c", code, ...args], {
        maxBuffer: MAX_OUTPUT,
        timeout: 30_000,
      });
      const text = String(stdout).trim();
      if (!text) continue;
      return JSON.parse(text) as T;
    } catch {
      // try next interpreter
    }
  }
  return null;
}

const PAGE_COUNT_SCRIPT = [
  "import sys, json",
  "import pymupdf",
  "doc = pymupdf.open(sys.argv[1])",
  'print(json.dumps({"pageCount": doc.page_count}))',
].join("\n");

export async function getPdfPageCount(path: string): Promise<number | null> {
  const result = await runPythonJson<{ pageCount?: number }>(PAGE_COUNT_SCRIPT, [
    path,
  ]);
  return typeof result?.pageCount === "number" ? result.pageCount : null;
}

const RENDER_PAGE_SCRIPT = [
  "import sys, json, base64",
  "import pymupdf",
  "path, page_no, scale = sys.argv[1], int(sys.argv[2]), float(sys.argv[3])",
  "doc = pymupdf.open(path)",
  "if page_no < 1 or page_no > doc.page_count:",
  '    print(json.dumps({"error": "page_out_of_range", "pageCount": doc.page_count}))',
  "    sys.exit(0)",
  "page = doc.load_page(page_no - 1)",
  "pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False)",
  'data = base64.b64encode(pix.tobytes("png")).decode("ascii")',
  'print(json.dumps({"page": page_no, "pageCount": doc.page_count, "width": pix.width, "height": pix.height, "dataUrl": "data:image/png;base64," + data}))',
].join("\n");

export interface RenderedPdfPage {
  page: number;
  pageCount: number;
  width: number;
  height: number;
  dataUrl: string;
}

export async function renderPdfPage(
  path: string,
  page: number,
  scale: number,
): Promise<RenderedPdfPage | null> {
  return runPythonJson<RenderedPdfPage>(RENDER_PAGE_SCRIPT, [
    path,
    String(page),
    String(Math.max(0.3, Math.min(4, scale))),
  ]);
}

/** Resolve a PDF path for preview: PDFs are used directly; Word documents are
 * converted once and cached in the temp directory. */
export async function preparePreviewPdf(
  path: string,
  ext: "pdf" | "doc" | "docx",
): Promise<string | null> {
  if (ext === "pdf") return path;
  let info;
  try {
    info = await stat(path);
  } catch {
    return null;
  }
  const key = createHash("sha256")
    .update(`${path}:${info.size}:${info.mtimeMs}`)
    .digest("hex")
    .slice(0, 20);
  const cacheDir = join(tmpdir(), "reintest-docpdf-cache");
  await mkdir(cacheDir, { recursive: true });
  const target = join(cacheDir, `${key}.pdf`);
  try {
    await access(target);
    return target;
  } catch {
    // not cached yet
  }
  const pdf = await extractOfficePdf(path, ext);
  if (!pdf) return null;
  await writeFile(target, pdf);
  return target;
}
