import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import {
  buildMinimalHostEnv,
  LIVE_PAGE_RECONNAISSANCE,
} from "@reintest/shared";
import type { EnvironmentCredentials } from "../environment-context.js";
import { getStorageState, verifyRedactor } from "../script-verify.js";
import { loadSkillText } from "./skills.js";
import { chat } from "./script-writer.js";

export interface ReconStepInput {
  description: string;
  type?: string;
}

export interface ReconElement {
  tag?: string;
  role?: string;
  name?: string;
  ariaLabel?: string;
  label?: string;
  placeholder?: string;
  testId?: string;
  dataTest?: string;
  type?: string;
  href?: string;
  id?: string;
  nameAttr?: string;
  options?: Array<{ value?: string; label?: string; selected?: boolean }>;
  disabled?: boolean;
  checked?: boolean | null;
  box?: { x: number; y: number; width: number; height: number };
}

export interface ReconSnapshot {
  url: string;
  title: string;
  status?: number | null;
  headings?: string[];
  h1?: string[];
  text?: string;
  aria?: string;
  elements?: ReconElement[];
  elementCount?: number;
  viewport?: { width: number; height: number } | null;
  screenshotPath?: string;
  error?: string;
}

export interface ReconAction {
  step: number;
  op: string;
  url?: string;
  locator?: Record<string, unknown>;
  value?: string;
  option?: string;
  key?: string;
  note?: string;
  first?: boolean;
}

export interface ReconActionResult {
  step: number;
  op: string;
  description: string;
  ok: boolean;
  skipped?: boolean;
  error?: string;
  note?: string;
  before?: ReconSnapshot;
  after?: ReconSnapshot;
  target?: {
    locator?: string;
    box?: { x: number; y: number; width: number; height: number };
    count?: number;
    label?: string;
  };
}

export interface ReconResult {
  evidence: string;
  actions: ReconActionResult[];
  pages: Array<{
    url: string;
    title?: string;
    status?: number | null;
    screenshotPath?: string;
    error?: string;
    at: string;
    elementCount?: number;
    elements?: ReconElement[];
    viewport?: { width: number; height: number } | null;
  }>;
  effectiveBaseUrl?: string;
  entryUrl?: string;
  blocked: boolean;
  engine: "stepwise" | "static-fallback";
}

export interface ReconInput {
  credentials: EnvironmentCredentials;
  caseKey: string;
  title: string;
  goal: string;
  steps: ReconStepInput[];
  needsLoggedOut: boolean;
  executionId?: string;
  outDir?: string;
  soul?: string | null;
  model?: string | null;
  timeoutMs?: number;
  /** Called whenever reconnaissance makes progress (live exploration UI). */
  onProgress?: (state: {
    status: "running" | "done" | "error";
    pages: ReconResult["pages"];
    actions: ReconActionResult[];
    activeIndex: number;
    error?: string | null;
  }) => void | Promise<void>;
}

const RECON_WORKER = String.raw`
import asyncio
import json
import os
import re
import sys
from pathlib import Path

from playwright.async_api import async_playwright


_ELEMENTS_JS = r"""
() => {
  const selector = 'a,button,input,textarea,select,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="option"],[role="checkbox"],[role="radio"],[role="switch"],[role="combobox"],[role="searchbox"],[role="spinbutton"],[contenteditable="true"]';
  const nodes = Array.from(document.querySelectorAll(selector)).filter((el) => {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  });
  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  return { total: nodes.length, items: nodes.slice(0, 200).map((el) => {
    const tag = (el.tagName || '').toLowerCase();
    const isInput = tag === 'input' || tag === 'textarea' || tag === 'select';
    let label = '';
    if (isInput) {
      const id = el.getAttribute('id');
      if (id) {
        try {
          const lbl = document.querySelector('label[for="' + CSS.escape(id) + '"]');
          if (lbl) label = clean(lbl.innerText || lbl.textContent);
        } catch (error) {}
      }
      if (!label && el.closest('label')) {
        label = clean(el.closest('label').innerText || el.closest('label').textContent);
      }
    }
    const inner = isInput ? '' : clean(el.innerText || '');
    const name = clean(
      el.getAttribute('aria-label') || inner ||
      el.getAttribute('placeholder') || el.getAttribute('title') ||
      (el.getAttribute('type') === 'submit' ? el.value : '') || ''
    );
    const rect = el.getBoundingClientRect();
    return {
      tag: tag,
      role: el.getAttribute('role') || '',
      type: el.getAttribute('type') || '',
      name: name.slice(0, 100),
      ariaLabel: clean(el.getAttribute('aria-label')).slice(0, 100),
      label: label.slice(0, 100),
      placeholder: clean(el.getAttribute('placeholder')).slice(0, 100),
      testId: el.getAttribute('data-testid') || el.getAttribute('data-test-id') || '',
      dataTest: el.getAttribute('data-test') || '',
      href: el.getAttribute('href') || '',
      id: el.getAttribute('id') || '',
      nameAttr: el.getAttribute('name') || '',
      options: tag === 'select'
        ? Array.from(el.options || []).slice(0, 30).map((opt) => ({
            value: opt.value,
            label: clean(opt.text || opt.label || opt.value),
            selected: opt.selected,
          }))
        : [],
      disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
      checked: typeof el.checked === 'boolean' ? el.checked : null,
      box: {
        x: Math.round(rect.x + window.scrollX),
        y: Math.round(rect.y + window.scrollY),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
    };
  }) };
}
"""


def _short(value, limit):
    text = str(value or "")
    return text if len(text) <= limit else text[:limit] + "…"


def _resolve_value(value):
    text = str(value if value is not None else "")
    mapping = {
        "\u0024{BASE_URL}": os.environ.get("BASE_URL", ""),
        "\u0024{TEST_USERNAME}": os.environ.get("TEST_USERNAME", ""),
        "\u0024{TEST_PASSWORD}": os.environ.get("TEST_PASSWORD", ""),
        "\u0024{TEST_TIMESTAMP}": os.environ.get("TEST_TIMESTAMP", ""),
    }
    for key, replacement in mapping.items():
        text = text.replace(key, replacement)
    return text


def _resolve_url(raw):
    value = str(raw or "").strip()
    base = os.environ.get("BASE_URL", "").strip()
    if value in ("", "\u0024{BASE_URL}"):
        return base
    if value.startswith("\u0024{BASE_URL}"):
        suffix = value[len("\u0024{BASE_URL}"):]
        return base if suffix == "" else base.rstrip("/") + "/" + suffix.lstrip("/")
    if re.match(r"^https?://", value, re.I):
        return value
    return base.rstrip("/") + "/" + value.lstrip("/")


def _locator_text(spec):
    if not isinstance(spec, dict):
        return str(spec)
    parts = []
    for key in ("role", "name", "label", "text", "placeholder", "test_id", "testId", "css"):
        if spec.get(key):
            parts.append("%s=%s" % (key, spec.get(key)))
    return " ".join(parts) or json.dumps(spec, ensure_ascii=False)


def _build_locator(page, spec):
    if not isinstance(spec, dict):
        raise ValueError("locator 必须是对象")
    exact = bool(spec.get("exact", False))
    regex = bool(spec.get("regex", False))
    name = spec.get("name")
    if regex and isinstance(name, str):
        name = re.compile(name, re.I)
        exact = False
    role = spec.get("role")
    if role:
        kwargs = {}
        if name is not None and name != "":
            kwargs["name"] = name
            if not regex:
                kwargs["exact"] = exact
        locator = page.get_by_role(str(role), **kwargs)
    elif spec.get("label"):
        locator = page.get_by_label(str(spec.get("label")), exact=exact)
    elif spec.get("text"):
        locator = page.get_by_text(str(spec.get("text")), exact=exact)
    elif spec.get("placeholder"):
        locator = page.get_by_placeholder(str(spec.get("placeholder")), exact=exact)
    elif spec.get("test_id") or spec.get("testId"):
        locator = page.get_by_test_id(str(spec.get("test_id") or spec.get("testId")))
    elif spec.get("css"):
        css = str(spec.get("css"))
        if css.strip().lower().startswith("xpath=") or css.strip().startswith("//"):
            raise ValueError("摸排禁止使用 XPath 定位")
        locator = page.locator(css)
    else:
        raise ValueError("locator 缺少 role/label/text/placeholder/test_id/css")
    if spec.get("first") is True:
        locator = locator.first
    elif isinstance(spec.get("nth"), int):
        locator = locator.nth(int(spec.get("nth")))
    return locator


async def _settle(page):
    """Wait for SPA/OIDC redirects and async rendering to stabilize."""
    try:
        await page.wait_for_load_state("load", timeout=5000)
    except Exception:
        pass
    try:
        await page.wait_for_load_state("networkidle", timeout=6000)
    except Exception:
        pass
    last = None
    for _ in range(10):
        try:
            state = (
                page.url,
                await page.title(),
                (await page.locator("body").inner_text(timeout=1500))[:400],
            )
        except Exception:
            state = None
        if state is not None and state == last:
            break
        last = state
        await asyncio.sleep(0.35)


async def _snapshot(page, out_dir, index, settle=False):
    snapshot = {
        "url": "",
        "title": "",
        "headings": [],
        "h1": [],
        "text": "",
        "aria": "",
        "elements": [],
    }
    if page is None:
        return snapshot
    if settle:
        await _settle(page)
    else:
        try:
            await page.wait_for_load_state("domcontentloaded", timeout=3000)
        except Exception:
            pass
        try:
            await asyncio.sleep(0.15)
        except Exception:
            pass
    try:
        snapshot["url"] = page.url
    except Exception:
        pass
    try:
        toplevel = await page.evaluate(
            "() => ({width: window.innerWidth, height: window.innerHeight})"
        )
        if isinstance(toplevel, dict):
            snapshot["viewport"] = toplevel
    except Exception:
        pass
    try:
        snapshot["title"] = await page.title()
    except Exception:
        pass
    try:
        headings = await page.evaluate(
            "() => Array.from(document.querySelectorAll('h1,h2,h3')).slice(0,40).map((el) => (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim()).filter(Boolean)"
        )
        snapshot["headings"] = [str(item)[:120] for item in (headings or [])]
        snapshot["h1"] = snapshot["headings"][:6]
    except Exception:
        pass
    try:
        text = await page.locator("body").inner_text(timeout=3000)
        snapshot["text"] = _short(text, 2400)
    except Exception:
        pass
    try:
        aria = await page.locator("body").aria_snapshot()
        snapshot["aria"] = _short(aria, 9000)
    except Exception:
        pass
    try:
        element_data = await page.evaluate(_ELEMENTS_JS)
        if isinstance(element_data, dict):
            items = element_data.get("items") or []
            snapshot["elements"] = items[:200] if isinstance(items, list) else []
            snapshot["elementCount"] = int(element_data.get("total") or len(snapshot["elements"]))
        elif isinstance(element_data, list):
            snapshot["elements"] = element_data[:200]
            snapshot["elementCount"] = len(element_data)
    except Exception:
        pass
    if out_dir:
        try:
            Path(out_dir).mkdir(parents=True, exist_ok=True)
            shot = str(Path(out_dir) / ("recon-step-%02d.png" % index))
            await page.screenshot(path=shot, type="png")
            snapshot["screenshotPath"] = shot
        except Exception:
            pass
    return snapshot


async def main():
    out_dir = os.environ.get("RECON_OUT_DIR") or ""
    start_url = _resolve_url(os.environ.get("RECON_START_URL") or "\u0024{BASE_URL}")
    state = os.environ.get("RECON_STORAGE_STATE") or None
    locale = os.environ.get("PAGE_LOCALE") or "zh-CN"
    counter = 0
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        context = await browser.new_context(
            viewport={"width": 1440, "height": 900},
            storage_state=state,
            locale=locale,
            ignore_https_errors=True,
        )
        page = await context.new_page()
        page.set_default_timeout(10_000)
        try:
            response = await page.goto(start_url, wait_until="domcontentloaded")
            start_status = response.status if response else None
        except Exception as error:
            start_status = None
            print(json.dumps({"type": "ready", "ok": False, "error": _short(error, 600), "startUrl": start_url}, ensure_ascii=False), flush=True)
        else:
            snap = await _snapshot(page, out_dir, counter, settle=True)
            print(json.dumps({"type": "ready", "ok": True, "status": start_status, "startUrl": start_url, "snapshot": snap}, ensure_ascii=False), flush=True)

        loop = asyncio.get_event_loop()
        while True:
            line = await loop.run_in_executor(None, sys.stdin.readline)
            if not line:
                break
            line = line.strip()
            if not line:
                continue
            try:
                command = json.loads(line)
            except Exception:
                continue
            cmd_id = command.get("id")
            op = str(command.get("op") or "")
            if op == "quit":
                print(json.dumps({"id": cmd_id, "ok": True, "bye": True}, ensure_ascii=False), flush=True)
                break
            before = await _snapshot(page, out_dir, counter)
            target = {}
            result = {"id": cmd_id, "ok": True, "op": op, "before": before, "target": target}
            try:
                if op == "goto":
                    url = _resolve_url(command.get("url"))
                    response = await page.goto(url, wait_until="domcontentloaded")
                    result["status"] = response.status if response else None
                elif op == "back":
                    await page.go_back(wait_until="domcontentloaded")
                elif op == "click":
                    locator = _build_locator(page, command.get("locator"))
                    count = await locator.count()
                    target["locator"] = _locator_text(command.get("locator"))
                    target["count"] = count
                    if count == 0:
                        raise RuntimeError("元素未找到（匹配 0 个元素）")
                    target["box"] = await locator.bounding_box()
                    await locator.wait_for(state="visible", timeout=8000)
                    await locator.click(timeout=8000)
                elif op == "fill":
                    locator = _build_locator(page, command.get("locator"))
                    count = await locator.count()
                    target["locator"] = _locator_text(command.get("locator"))
                    target["count"] = count
                    if count == 0:
                        raise RuntimeError("元素未找到（匹配 0 个元素）")
                    target["box"] = await locator.bounding_box()
                    await locator.wait_for(state="visible", timeout=8000)
                    await locator.fill(_resolve_value(command.get("value")), timeout=8000)
                elif op == "select":
                    locator = _build_locator(page, command.get("locator"))
                    count = await locator.count()
                    target["locator"] = _locator_text(command.get("locator"))
                    target["count"] = count
                    if count == 0:
                        raise RuntimeError("元素未找到（匹配 0 个元素）")
                    target["box"] = await locator.bounding_box()
                    option = command.get("option")
                    try:
                        await locator.select_option(label=str(option), timeout=8000)
                    except Exception:
                        await locator.select_option(value=str(option), timeout=8000)
                elif op == "press":
                    if command.get("locator"):
                        locator = _build_locator(page, command.get("locator"))
                        count = await locator.count()
                        target["locator"] = _locator_text(command.get("locator"))
                        target["count"] = count
                        target["box"] = await locator.bounding_box()
                        await locator.press(str(command.get("key") or "Enter"), timeout=8000)
                    else:
                        await page.keyboard.press(str(command.get("key") or "Enter"))
                elif op == "fill_and_click":
                    # one command for login-like sequences is not required; keep protocol explicit
                    raise RuntimeError("unsupported op")
                else:
                    raise RuntimeError("不支持的摸排动作: %s" % op)
                counter += 1
                result["after"] = await _snapshot(page, out_dir, counter, settle=True)
            except Exception as error:
                result["ok"] = False
                result["error"] = _short(error, 800)
                try:
                    result["after"] = await _snapshot(page, out_dir, counter, settle=True)
                except Exception:
                    result["after"] = before
            print(json.dumps(result, ensure_ascii=False), flush=True)
        try:
            await context.close()
            await browser.close()
        except Exception:
            pass


try:
    asyncio.run(main())
except KeyboardInterrupt:
    pass
`;

interface WorkerResponse {
  type?: string;
  ready?: boolean;
  id?: number;
  ok?: boolean;
  error?: string;
  startUrl?: string;
  status?: number | null;
  snapshot?: ReconSnapshot;
  before?: ReconSnapshot;
  after?: ReconSnapshot;
  target?: ReconActionResult["target"];
}

function computeEffectiveBaseUrl(configured: string, finalUrl?: string): string {
  const raw = configured.trim();
  if (!finalUrl) return raw;
  try {
    const configuredUrl = new URL(raw);
    const final = new URL(finalUrl);
    if (configuredUrl.origin !== final.origin) return raw;
    const basePath = configuredUrl.pathname.replace(/\/+$/, "");
    if (!basePath || basePath === "/") return raw;
    const finalPath = final.pathname.replace(/\/+$/, "");
    if (finalPath === basePath || final.pathname.startsWith(`${basePath}/`)) {
      return raw;
    }
    // The entry URL redirected outside its configured path prefix (e.g.
    // /demo -> /dashboard). Treat the origin root as the effective app root.
    return `${final.origin}/`;
  } catch {
    return raw;
  }
}

class ReconWorker {
  private child: ChildProcessWithoutNullStreams;
  private pending = new Map<
    number,
    { resolve: (value: WorkerResponse) => void; reject: (error: Error) => void }
  >();
  private stderr = "";
  private started: Promise<WorkerResponse>;

  constructor(
    scriptPath: string,
    env: Record<string, string>,
    timeoutMs: number,
  ) {
    this.child = spawn("python3", [scriptPath], {
      env: { ...buildMinimalHostEnv(process.env), ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const rl = createInterface({ input: this.child.stdout });
    let startResolve!: (value: WorkerResponse) => void;
    let startReject!: (error: Error) => void;
    this.started = new Promise<WorkerResponse>((resolveReady, rejectReady) => {
      startResolve = resolveReady;
      startReject = rejectReady;
    });
    const timer = setTimeout(() => {
      startReject(new Error("页面摸排启动超时"));
      this.kill();
    }, timeoutMs);
    rl.on("line", (line) => {
      let parsed: WorkerResponse;
      try {
        parsed = JSON.parse(line) as WorkerResponse;
      } catch {
        return;
      }
      if (parsed.type === "ready") {
        clearTimeout(timer);
        if (parsed.ok) startResolve(parsed);
        else startReject(new Error(parsed.error || "页面摸排启动失败"));
        return;
      }
      if (typeof parsed.id === "number") {
        const entry = this.pending.get(parsed.id);
        if (entry) {
          this.pending.delete(parsed.id);
          entry.resolve(parsed);
        }
      }
    });
    this.child.stderr.on("data", (chunk: Buffer) => {
      this.stderr += chunk.toString("utf8");
      if (this.stderr.length > 8000) this.stderr = this.stderr.slice(-8000);
    });
    this.child.on("error", (error) => {
      clearTimeout(timer);
      startReject(error);
      for (const entry of this.pending.values()) entry.reject(error);
      this.pending.clear();
    });
    this.child.on("close", () => {
      for (const entry of this.pending.values())
        entry.reject(new Error(this.stderr.slice(-1000) || "排查进程已退出"));
      this.pending.clear();
    });
  }

  ready(): Promise<WorkerResponse> {
    return this.started;
  }

  command(command: Record<string, unknown>, timeoutMs = 20_000): Promise<WorkerResponse> {
    const id = Math.floor(Math.random() * 1_000_000_000);
    return new Promise((resolveCommand, rejectCommand) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectCommand(new Error("页面摸排动作超时"));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolveCommand(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          rejectCommand(error);
        },
      });
      this.child.stdin.write(`${JSON.stringify({ id, ...command })}\n`);
    });
  }

  kill(): void {
    try {
      this.child.stdin.write(`${JSON.stringify({ op: "quit" })}\n`);
    } catch {
      // ignore
    }
    try {
      this.child.kill("SIGKILL");
    } catch {
      // ignore
    }
  }
}

function clip(value: unknown, max: number): string {
  const text = String(value ?? "");
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function renderElement(element: ReconElement): string {
  const options = Array.isArray(element.options) && element.options.length
    ? `options=[${element.options
        .slice(0, 16)
        .map((option) => `${option.label ?? option.value ?? ""}${option.selected ? "*" : ""}`)
        .join("|")}]`
    : "";
  const parts = [
    `tag=${element.tag || "?"}`,
    element.role ? `role=${element.role}` : "",
    element.name ? `name="${clip(element.name, 90)}"` : "",
    element.label ? `label="${clip(element.label, 80)}"` : "",
    element.placeholder ? `placeholder="${clip(element.placeholder, 60)}"` : "",
    element.testId ? `testid=${clip(element.testId, 60)}` : "",
    element.dataTest ? `data-test=${clip(element.dataTest, 60)}` : "",
    element.id ? `id=${clip(element.id, 50)}` : "",
    element.nameAttr ? `name_attr=${clip(element.nameAttr, 50)}` : "",
    element.href ? `href=${clip(element.href, 100)}` : "",
    element.type ? `type=${element.type}` : "",
    element.disabled ? "disabled=true" : "",
    element.checked !== null && element.checked !== undefined
      ? `checked=${element.checked}`
      : "",
    options,
  ].filter(Boolean);
  return `- ${parts.join(" ")}`;
}

function renderSnapshot(
  snapshot: ReconSnapshot | undefined,
  options: { ariaLimit?: number; elementLimit?: number; textLimit?: number } = {},
): string {
  if (!snapshot) return "";
  const lines = [
    `PAGE url=${snapshot.url} title="${clip(snapshot.title, 160)}"`,
  ];
  if (snapshot.error) lines.push(`ERROR ${clip(snapshot.error, 300)}`);
  if (snapshot.headings?.length) {
    lines.push(`HEADINGS ${snapshot.headings.slice(0, 10).join(" | ")}`);
  }
  if (snapshot.elements?.length) {
    const byName = new Map<string, ReconElement[]>();
    for (const element of snapshot.elements) {
      const name = (element.name || "").trim();
      if (!name) continue;
      const bucket = byName.get(name.toLowerCase()) ?? [];
      bucket.push(element);
      byName.set(name.toLowerCase(), bucket);
    }
    const duplicateWarnings = [...byName.entries()]
      .filter(([, bucket]) => bucket.length > 1)
      .slice(0, 12)
      .map(([, bucket]) => {
        const names = bucket
          .slice(0, 5)
          .map((element) => `${element.role || element.tag || "?"}`)
          .join(",");
        return `- DUPLICATE LOCATOR RISK: name="${clip(bucket[0]?.name, 80)}" appears ${bucket.length} times (${names}); scope to a container/row or use a more specific observed name.`;
      });
    lines.push(
      "INTERACTIVE ELEMENTS (authoritative; copy role/name/label/placeholder/testid exactly; if count>1 scope the locator):",
    );
    for (const warning of duplicateWarnings) lines.push(warning);
    for (const element of snapshot.elements.slice(0, options.elementLimit ?? 45)) {
      lines.push(renderElement(element));
    }
  }
  if (snapshot.aria) {
    lines.push(
      `ARIA:\n${clip(snapshot.aria, options.ariaLimit ?? 2400)}`,
    );
  }
  if (snapshot.text) {
    lines.push(`VISIBLE TEXT:\n${clip(snapshot.text, options.textLimit ?? 500)}`);
  }
  return lines.join("\n");
}

function snapshotKey(snapshot: ReconSnapshot | undefined): string {
  if (!snapshot) return "";
  return `${snapshot.url}\n${snapshot.title}\n${(snapshot.aria ?? "").slice(0, 180)}`;
}

function actionDescription(action: ReconAction): string {
  if (action.op === "goto") return `goto ${action.url ?? "${BASE_URL}"}`;
  const locator = action.locator
    ? Object.entries(action.locator)
        .filter(([, value]) => value !== undefined && value !== "" && value !== false)
        .map(([key, value]) => `${key}=${String(value)}`)
        .join(" ")
    : "";
  if (action.op === "click") return `click ${locator}`;
  if (action.op === "fill") return `fill ${locator} value=${action.value ?? ""}`;
  if (action.op === "select") return `select ${locator} option=${action.option ?? ""}`;
  if (action.op === "press") return `press ${action.key ?? "Enter"} ${locator}`;
  if (action.op === "back") return "back";
  return `${action.op} ${locator}`;
}

const DESTRUCTIVE_ACTION =
  /(^|\s)(delete|remove|logout|log\s*out|sign\s*out|pay|purchase|place\s+order|archive|publish|confirm\s+delete)(\s|$)|确认删除|删除|退出登录|注销|支付|下单|发布|归档/i;

function locatorLabel(action: ReconAction): string {
  const locator = action.locator ?? {};
  return [locator.name, locator.label, locator.text, locator.placeholder, locator.css]
    .filter((value) => typeof value === "string")
    .join(" ");
}

function validateAction(
  action: ReconAction,
  credentials: EnvironmentCredentials,
  steps: ReconStepInput[],
): string | null {
  if (!action || typeof action !== "object") return "动作必须是对象";
  const op = String(action.op ?? "");
  if (!["goto", "click", "fill", "select", "press", "back"].includes(op)) {
    return `不支持的 op: ${op}`;
  }
  if (!Number.isInteger(action.step) || action.step < 0 || action.step >= steps.length) {
    action.step = 0;
  }
  if (op === "goto") {
    const raw = String(action.url ?? "${BASE_URL}").trim();
    if (/\$\{/.test(raw.replace(/\$\{BASE_URL\}/g, ""))) {
      return "goto url 只能使用 ${BASE_URL} 占位符";
    }
    let candidate: URL;
    try {
      let resolved = raw;
      if (resolved === "${BASE_URL}" || resolved === "") resolved = credentials.baseUrl;
      else if (resolved.startsWith("${BASE_URL}")) {
        const suffix = resolved.slice("${BASE_URL}".length);
        resolved = credentials.baseUrl.replace(/\/+$/, "") + "/" + suffix.replace(/^\/+/, "");
      } else if (!/^https?:\/\//i.test(resolved)) {
        resolved = credentials.baseUrl.replace(/\/+$/, "") + "/" + resolved.replace(/^\/+/, "");
      }
      candidate = new URL(resolved);
    } catch {
      return "goto url 无效";
    }
    const allowed = new Set<string>();
    try {
      allowed.add(new URL(credentials.baseUrl).origin);
    } catch {
      // ignore
    }
    if (credentials.loginUrl) {
      try {
        allowed.add(new URL(credentials.loginUrl).origin);
      } catch {
        // ignore
      }
    }
    if (!allowed.has(candidate.origin)) return "goto 仅允许访问环境同源地址";
    if (
      /(^|\/)(delete|remove|logout|log-out|signout|sign-out|reset|destroy|purge)(\/|$|\?)/i.test(
        candidate.pathname,
      )
    ) {
      return "禁止主动打开破坏性路径";
    }
  }
  if (op === "click" && DESTRUCTIVE_ACTION.test(locatorLabel(action))) {
    return "保守摸排不执行最终破坏性点击（删除/支付/退出等）";
  }
  if ((op === "fill" || op === "select" || op === "click") && !action.locator) {
    return `${op} 缺少 locator`;
  }
  return null;
}

async function askReconActions(input: {
  soul: string;
  skill: string;
  credentials: EnvironmentCredentials;
  caseKey: string;
  title: string;
  goal: string;
  steps: ReconStepInput[];
  snapshot: ReconSnapshot | undefined;
  executed: ReconActionResult[];
  lastFailure?: string;
  needsLoggedOut: boolean;
  model?: string | null;
}): Promise<{ actions: ReconAction[]; done: boolean; summary?: string }> {
  const stepsText = input.steps
    .map(
      (step, index) =>
        `${index}. [${step.type === "assertion" ? "assertion" : "action"}] ${step.description}`,
    )
    .join("\n");
  const history = input.executed.length
    ? input.executed
        .map(
          (item) =>
            `- step ${item.step}: ${item.description} => ${
              item.skipped ? "跳过(破坏性)" : item.ok ? "成功" : `失败: ${item.error}`
            }`,
        )
        .join("\n")
    : "(尚未执行任何动作)";
  const snapshotText = renderSnapshot(input.snapshot, {
    ariaLimit: 3200,
    elementLimit: 60,
    textLimit: 700,
  });
  const prompt = [
    "## 任务：写脚本前的真实页面摸排",
    "你要根据自然语言用例的步骤，在真实浏览器里逐步走查页面，为后续编写 Playwright 脚本收集权威页面证据。",
    `- caseKey: ${input.caseKey}`,
    `- 用例标题: ${input.title}`,
    `- 用例目标: ${input.goal}`,
    `- 环境入口: ${input.credentials.baseUrl}`,
    `- 登录状态: ${input.needsLoggedOut ? "匿名上下文（未登录基线用例）" : "已注入登录会话（STORAGE_STATE）"}`,
    `- 测试账号: ${input.credentials.username ? "已配置，只能使用占位符 \${TEST_USERNAME} / \${TEST_PASSWORD}" : "未配置"}`,
    "",
    "### 用例步骤",
    stepsText || "(无步骤)",
    "",
    "### 已执行动作",
    history,
    input.lastFailure ? `\n### 上一次动作失败\n${input.lastFailure}` : "",
    "",
    "### 当前真实页面快照（最新状态）",
    snapshotText || "(无快照)",
    "",
    "### 输出规则",
    "只输出一个 JSON 对象，不要 Markdown 代码块、不要解释：",
    '{"actions":[{"step":0,"op":"goto|click|fill|select|press|back","url":"${BASE_URL}/path","locator":{"role":"link","name":"实际观察到的名称","exact":true},"value":"${TEST_TIMESTAMP}-QA","option":"选项","key":"Enter","note":"依据"}],"done":true,"summary":"..."}',
    "- actions 最多 12 个；按用例步骤顺序执行；每个动作的 step 必须是它准备/执行的步骤下标。",
    "- 不要凭计划猜想不存在的路径：如果快照/页面历史显示某个 URL 是 404、空白页或“Nothing to see here”，禁止继续访问该路径，改用当前页面真实观察到的导航/按钮/链接进入目标页面；如果入口地址发生重定向（当前 URL 不在配置入口路径下），后续 goto 使用实际观察到的应用路由（基于当前页面 URL 或页面中的真实链接），不要继续拼接旧入口前缀（如 /demo/...）。",
    "- 最多执行 12 个动作；优先使用页面真实可交互元素点击进入流程；如果步骤需要打开弹窗/菜单，先点击观察到的触发按钮再继续。",
    "- locator 只能使用当前/已观察快照中真实存在的 role/name/label/placeholder/test_id/css；名称必须逐字复制页面显示语言，禁止翻译、禁止猜测、禁止 XPath/自动生成 id。",
    "- 对于快照中没有 name/label/placeholder 的 select/input（例如只有 tag=select、name_attr=fromPort、options=[...]），不要用附近 heading 文案充当 name：使用 `{\"css\":\"select[name=fromPort]\"}` 或 `{\"role\":\"combobox\",\"nth\":0}`（仅当页面证据表明顺序稳定时允许 nth）。",
    "- select 的 option 使用快照 options 中观察到的 label 原文。",
    "- 同一 role+name 可能匹配多个元素时，使用更精确名称或先用证据限定；不要用 first 掩盖冲突。",
    "- 如果上一次动作失败（匹配 0 个元素/多个元素），必须依据最新快照修正 locator；不要重复同一个错误定位器。",
    "- 需要输入时用 ${TEST_USERNAME} / ${TEST_PASSWORD} / ${TEST_TIMESTAMP} / ${BASE_URL} 占位符；不要输出真实凭据。",
    "- 若当前页面是登录页且用例需要登录，可以填写观察到的账号/密码字段并点击登录按钮（用户名/密码用占位符），登录成功后继续。",
    "- 只做安全动作：不要点击最终确认删除/退出登录/支付/下单/发布/归档；走到目标表单、弹窗或确认前即可停止。",
    "- 若当前步骤是纯断言步骤（没有可执行动作），不要编造动作；保持当前页面并继续后续需要操作的步骤；在 summary 中说明已观察到的断言目标。",
    "- 如果所有步骤已摸排完成或无法安全继续，返回 `\"actions\": []` 且 `\"done\": true`。",
  ]
    .filter(Boolean)
    .join("\n");
  const response = await chat(
    prompt,
    input.model || process.env.LLM_MODEL || "DeepSeek-V4.1-Flash-1017",
    [input.soul, input.skill].filter(Boolean).join("\n\n"),
    2048,
    70_000,
  );
  const raw = response.content
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  let parsed: { actions?: unknown; done?: unknown; summary?: unknown };
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start < 0 || end <= start) throw new Error("摸排规划返回非 JSON");
    parsed = JSON.parse(raw.slice(start, end + 1)) as typeof parsed;
  }
  const actions = Array.isArray(parsed.actions)
    ? (parsed.actions as ReconAction[]).slice(0, 12)
    : [];
  return {
    actions,
    done: parsed.done !== false,
    summary: typeof parsed.summary === "string" ? parsed.summary : undefined,
  };
}

export async function reconCasePages(input: ReconInput): Promise<ReconResult | null> {
  const timeoutMs = Math.max(30_000, input.timeoutMs ?? 90_000);
  const startedAt = Date.now();
  const redact = verifyRedactor(input.credentials);
  const skill =
    loadSkillText(LIVE_PAGE_RECONNAISSANCE) ??
    "在写脚本前用真实浏览器按自然语言用例步骤逐步摸排页面，输出每步可交互元素与定位器证据。";
  const soul =
    input.soul?.trim() ||
    "你是 Reintest 的页面摸排 Agent。根据自然语言用例步骤在真实浏览器里逐步走查页面，输出结构化页面摸排报告；绝不猜测定位器。";
  const scriptPath = resolve(tmpdir(), `reintest-recon-${randomUUID()}.py`);
  await writeFile(scriptPath, RECON_WORKER, "utf8");
  const env: Record<string, string> = {
    BASE_URL: input.credentials.baseUrl,
    RECON_START_URL: "${BASE_URL}",
    PAGE_LOCALE: process.env.PAGE_LOCALE || "zh-CN",
    TEST_TIMESTAMP: new Date()
      .toISOString()
      .replace(/[-:TZ.]/g, "")
      .slice(0, 14),
  };
  if (input.outDir) env.RECON_OUT_DIR = input.outDir;
  if (input.credentials.username) env.TEST_USERNAME = input.credentials.username;
  if (input.credentials.password) env.TEST_PASSWORD = input.credentials.password;
  if (
    !input.needsLoggedOut &&
    input.credentials.username &&
    input.credentials.password
  ) {
    try {
      env.RECON_STORAGE_STATE = await getStorageState(input.credentials);
    } catch {
      // Fall through anonymously; the LLM will see the login page in the snapshot.
    }
  }
  let worker: ReconWorker | null = null;
  const actionsResult: ReconActionResult[] = [];
  const pages: ReconResult["pages"] = [];
  let blocked = false;
  const emitProgress = async (
    status: "running" | "done" | "error",
    activeIndex = pages.length - 1,
    error: string | null = null,
  ) => {
    if (!input.onProgress) return;
    try {
      await input.onProgress({
        status,
        pages: pages.map((page) => ({ ...page })),
        actions: actionsResult.map((action) => ({ ...action })),
        activeIndex,
        error,
      });
    } catch {
      // Progress updates must never interrupt reconnaissance.
    }
  };
  try {
    worker = new ReconWorker(scriptPath, env, timeoutMs);
    const ready = await worker.ready();
    let currentSnapshot = ready.snapshot;
    const effectiveBaseUrl = computeEffectiveBaseUrl(
      input.credentials.baseUrl,
      currentSnapshot?.url,
    );
    const pageEntry = (
      snapshot: ReconSnapshot,
      status?: number | null,
    ): ReconResult["pages"][number] => ({
      url: snapshot.url,
      title: snapshot.title,
      status: status ?? null,
      screenshotPath: snapshot.screenshotPath,
      error: snapshot.error,
      at: new Date().toISOString(),
      elementCount: snapshot.elementCount ?? snapshot.elements?.length ?? 0,
      elements: (snapshot.elements ?? []).slice(0, 200),
      viewport: snapshot.viewport ?? { width: 1440, height: 900 },
    });
    if (currentSnapshot) {
      pages.push(pageEntry(currentSnapshot, ready.status ?? null));
      await emitProgress("running");
    }
    let lastFailure: string | undefined;
    let totalActions = 0;
    let done = false;
    for (let round = 0; round < 2 && !done; round += 1) {
      if (Date.now() - startedAt > timeoutMs) break;
      const plan = await askReconActions({
        soul,
        skill,
        credentials: input.credentials,
        caseKey: input.caseKey,
        title: input.title,
        goal: input.goal,
        steps: input.steps,
        snapshot: currentSnapshot,
        executed: actionsResult,
        lastFailure,
        needsLoggedOut: input.needsLoggedOut,
        model: input.model,
      });
      done = plan.done;
      if (!plan.actions.length) break;
      let failedThisRound = false;
      for (const rawAction of plan.actions) {
        if (Date.now() - startedAt > timeoutMs) {
          blocked = true;
          lastFailure = "摸排时间预算耗尽";
          break;
        }
        if (totalActions >= 18) {
          blocked = true;
          lastFailure = "摸排动作数达到上限";
          break;
        }
        const action: ReconAction = {
          ...rawAction,
          step: Number.isInteger(rawAction.step) ? rawAction.step : 0,
        };
        const validationError = validateAction(action, input.credentials, input.steps);
        const description = actionDescription(action);
        if (validationError) {
          actionsResult.push({
            step: action.step,
            op: action.op,
            description,
            ok: false,
            skipped: true,
            error: validationError,
            note: action.note,
            before: currentSnapshot,
          });
          blocked = true;
          lastFailure = `动作被安全规则跳过：${description} —— ${validationError}`;
          failedThisRound = true;
          break;
        }
        totalActions += 1;
        const response = await worker.command({
          op: action.op,
          url: action.url,
          locator: action.locator,
          value: action.value,
          option: action.option,
          key: action.key,
        });
        const before = response.before ?? currentSnapshot;
        const after = response.after ?? before;
        const record: ReconActionResult = {
          step: action.step,
          op: action.op,
          description,
          ok: Boolean(response.ok),
          error: response.ok ? undefined : redact(clip(response.error, 500)),
          note: action.note,
          before,
          after,
          target: response.target,
        };
        actionsResult.push(record);
        if (after) {
          currentSnapshot = after;
          pages.push(pageEntry(after, response.status ?? null));
        }
        await emitProgress("running");
        if (!response.ok) {
          blocked = true;
          lastFailure = `动作失败：${description} —— ${clip(response.error, 400)}`;
          const redactedFailure = redact(lastFailure);
          failedThisRound = true;
          lastFailure = redactedFailure;
          break;
        }
      }
      if (!failedThisRound && plan.done) done = true;
    }
    // Build authoritative stepwise evidence, deduplicated by page and capped.
    const snapshotsByStep = new Map<number, Array<{ snapshot: ReconSnapshot; label: string }>>();
    const addSnapshot = (step: number, snapshot: ReconSnapshot | undefined, label: string) => {
      if (!snapshot) return;
      const list = snapshotsByStep.get(step) ?? [];
      const existing = list.find((item) => snapshotKey(item.snapshot) === snapshotKey(snapshot));
      if (!existing) list.push({ snapshot, label });
      snapshotsByStep.set(step, list);
    };
    const initial = ready.snapshot;
    if (initial) addSnapshot(0, initial, "起始页面");
    for (const item of actionsResult) {
      addSnapshot(item.step, item.before, "操作前页面（目标元素所在页面）");
      if (item.after) addSnapshot(item.step, item.after, "操作后页面");
    }
    if (currentSnapshot) {
      addSnapshot(Math.max(0, input.steps.length - 1), currentSnapshot, "摸排结束时页面");
    }
    const sections: string[] = [];
    const redirectInfo =
      effectiveBaseUrl !== input.credentials.baseUrl.trim()
        ? `；入口重定向: configured=${input.credentials.baseUrl} -> final=${
            initial?.url ?? currentSnapshot?.url ?? ""
          }；EFFECTIVE_BASE_URL=${effectiveBaseUrl}`
        : "";
    sections.push(
      `# 写前页面摸排报告（真实浏览器逐步走查，engine=stepwise，locale=${
        env.PAGE_LOCALE
      }，auth=${input.needsLoggedOut ? "anonymous" : env.RECON_STORAGE_STATE ? "logged-in-storage" : "anonymous-fallback"}${redirectInfo}）`,
    );
    if (effectiveBaseUrl !== input.credentials.baseUrl.trim()) {
      sections.push(
        `注意：环境配置入口 ${input.credentials.baseUrl} 实际重定向到 ${initial?.url ?? currentSnapshot?.url ?? ""}。后续应用路由请以观察到的真实地址/页面链接为准，拼接根路径使用 EFFECTIVE_BASE_URL=${effectiveBaseUrl}，不要继续把路径拼在旧入口前缀后面。`,
      );
    }
    if (blocked) sections.push("注意：部分步骤被阻塞或跳过，见各步骤说明；脚本不得猜测未观察到的定位器。");
    const renderedKeys = new Set<string>();
    for (let index = 0; index < input.steps.length; index += 1) {
      const step = input.steps[index]!;
      const lines = [
        `## STEP ${index} (${step.type === "assertion" ? "assertion" : "action"}) ${step.description}`,
      ];
      const stepActions = actionsResult.filter((item) => item.step === index);
      if (stepActions.length) {
        lines.push(
          "执行/观察动作：",
          ...stepActions.map(
            (item) =>
              `- ${item.description} => ${
                item.skipped
                  ? `跳过：${item.error}`
                  : item.ok
                    ? "成功"
                    : `失败：${item.error}`
              }${item.note ? `（依据：${item.note}）` : ""}${
                item.target?.box
                  ? ` · box=${JSON.stringify(item.target.box)}`
                  : ""
              }`,
          ),
        );
      } else {
        lines.push("本步骤未执行交互动作，以下为当时/最终页面证据：");
      }
      const snapshots = snapshotsByStep.get(index) ?? [];
      const seen = new Set<string>();
      for (const item of snapshots.slice(0, 3)) {
        const key = snapshotKey(item.snapshot);
        if (seen.has(key)) continue;
        seen.add(key);
        lines.push(`### ${item.label}`);
        if (renderedKeys.has(key)) {
          lines.push(
            `PAGE url=${item.snapshot.url} title="${clip(item.snapshot.title, 160)}"（同页面快照见上文，元素/ARIA 未变化）`,
          );
        } else {
          renderedKeys.add(key);
          lines.push(
            renderSnapshot(item.snapshot, {
              ariaLimit: 1800,
              elementLimit: 40,
              textLimit: 400,
            }),
          );
        }
      }
      sections.push(lines.join("\n"));
    }
    if (currentSnapshot) {
      const key = snapshotKey(currentSnapshot);
      sections.push(
        renderedKeys.has(key)
          ? `## 摸排结束时页面（最终状态）\nPAGE url=${currentSnapshot.url} title="${clip(currentSnapshot.title, 160)}"（同页面快照见上文）`
          : `## 摸排结束时页面（最终状态）\n${renderSnapshot(currentSnapshot, {
              ariaLimit: 2200,
              elementLimit: 45,
              textLimit: 500,
            })}`,
      );
    }
    const uniqueElementKeys = new Set<string>();
    for (const page of pages) {
      for (const element of page.elements ?? []) {
        uniqueElementKeys.add(
          [
            element.role || element.tag || "",
            element.name || "",
            element.label || "",
            element.placeholder || "",
            element.testId || element.dataTest || "",
            element.href || "",
          ].join("|"),
        );
      }
    }
    const summaryLine = `\n## 摸排摘要\n- 执行动作数：${actionsResult.length}\n- 访问页面快照数：${pages.length}\n- 摸排到的可交互元素（去重）：${uniqueElementKeys.size}\n- blocked：${blocked ? "是" : "否"}`;
    let evidence = redact(`${sections.join("\n\n")}${summaryLine}`);
    if (evidence.length > 22_000) {
      const tail = evidence.slice(-5_500);
      evidence = `${evidence.slice(0, 16_000)}\n\n[...中间证据已截断...]\n\n${tail}`;
    }
    await emitProgress("done", pages.length ? pages.length - 1 : -1, blocked ? "部分步骤被阻塞" : null);
    return {
      evidence,
      actions: actionsResult,
      pages,
      effectiveBaseUrl,
      entryUrl: input.credentials.baseUrl,
      blocked,
      engine: "stepwise",
    };
  } catch (error) {
    console.error(
      "[recon] stepwise reconnaissance failed:",
      error instanceof Error ? error.message : String(error),
    );
    await emitProgress("error", pages.length - 1, "页面摸排失败");
    return null;
  } finally {
    worker?.kill();
    await unlink(scriptPath).catch(() => undefined);
  }
}
