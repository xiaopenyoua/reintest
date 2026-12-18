/**
 * Build execution chains from test-case metadata.
 *
 * A chain is a set of cases that must run in a fixed order because of an
 * explicit dependency or a shared mutable resource. Cases that are not in the
 * same chain are independent and may generate/execute concurrently.
 */
export interface SchedulableCase {
  caseKey: string;
  testCaseId: string;
  categorySlug: string | null;
  title: string;
  runSettings: unknown;
  steps: Array<{ type: string; description: string }>;
}

interface CaseMeta {
  dependsOn: string[];
  mutates: string[];
  isolationScope: string | null;
  orderIndex: number;
}

const WRITE_VERB =
  /(创建|新增|添加|编辑|更新|保存|提交|删除|归档|启用|停用|\b(?:create|add|edit|update|save|submit|delete|archive|enable|disable)\b)/i;

const RESOURCE_WORDS: Array<[RegExp, string]> = [
  [/客户|\bclients?\b/i, "clients"],
  [/发票|\binvoices?\b/i, "invoices"],
  [/付款|支付|\bpayments?\b/i, "payments"],
  [/报价|\bquotes?\b/i, "quotes"],
  [/费用|支出|\bexpenses?\b/i, "expenses"],
  [/任务|\btasks?\b/i, "tasks"],
  [/产品|\bproducts?\b/i, "products"],
  [/供应商|\bvendors?\b/i, "vendors"],
  [/项目|\bprojects?\b/i, "projects"],
  [/用户|成员|\busers?\b/i, "users"],
];

function readMeta(item: SchedulableCase, index: number): CaseMeta {
  const raw =
    item.runSettings && typeof item.runSettings === "object"
      ? (item.runSettings as Record<string, unknown>)
      : {};
  const dependsOn = Array.isArray(raw.dependsOn)
    ? raw.dependsOn.filter((value): value is string => typeof value === "string")
    : [];
  const explicitMutates = Array.isArray(raw.mutates);
  let mutates = explicitMutates
    ? (raw.mutates as unknown[]).filter(
        (value): value is string => typeof value === "string",
      )
    : [];
  const text = [item.title, ...item.steps.map((step) => step.description)]
    .join(" ")
    .replace(/\$\{[^}]+\}/g, " ");
  // 001 decision 5 (default A): relation metadata comes only from explicit
  // dependsOn/mutates/isolationScope. The keyword fallback is opt-in legacy
  // behavior (SCHEDULING_KEYWORD_FALLBACK=1), never enabled for missing
  // runSettings by default.
  if (
    !explicitMutates &&
    process.env.SCHEDULING_KEYWORD_FALLBACK === "1" &&
    WRITE_VERB.test(text)
  ) {
    mutates = RESOURCE_WORDS.filter(([pattern]) => pattern.test(text)).map(
      ([, resource]) => resource,
    );
  }
  const orderIndex = Number.isInteger(raw.orderIndex)
    ? Number(raw.orderIndex)
    : index;
  return {
    dependsOn,
    mutates,
    isolationScope:
      typeof raw.isolationScope === "string" ? raw.isolationScope : null,
    orderIndex,
  };
}

export function caseRelationMeta(
  item: SchedulableCase,
  index: number,
): CaseMeta {
  return readMeta(item, index);
}

export function isAuthPrerequisite(
  key: string,
  meta: CaseMeta | undefined,
): boolean {
  return Boolean(
    meta?.isolationScope === "auth" ||
      /(^|[-_])(auth|login|logout|session)([-_]|$)/i.test(key) ||
      /登录|登出|会话/.test(key),
  );
}

export function missingDependencyEdges<T extends SchedulableCase>(
  items: T[],
  selectedKeys: string[],
): Array<{ from: string; to: string; authPrerequisite: boolean }> {
  const metas = new Map(
    items.map((item, index) => [item.caseKey, readMeta(item, index)]),
  );
  const selected = new Set(selectedKeys);
  const edges: Array<{ from: string; to: string; authPrerequisite: boolean }> = [];
  for (const key of selectedKeys) {
    const meta = metas.get(key);
    if (!meta) continue;
    for (const dep of meta.dependsOn) {
      if (dep === key || selected.has(dep)) continue;
      edges.push({
        from: dep,
        to: key,
        authPrerequisite: isAuthPrerequisite(dep, metas.get(dep)),
      });
    }
  }
  return edges;
}

export function buildExecutionChains<T extends SchedulableCase>(
  items: T[],
): Array<{ groupKey: string; cases: T[] }> {
  if (!items.length) return [];
  const byKey = new Map(items.map((item, index) => [item.caseKey, { item, index }]));
  const meta = new Map(
    items.map((item, index) => [item.caseKey, readMeta(item, index)]),
  );

  const parent = new Map(items.map((item) => [item.caseKey, item.caseKey]));
  const find = (key: string): string => {
    let current = key;
    while (parent.get(current) !== current) current = parent.get(current)!;
    while (parent.get(key) !== current) {
      const next = parent.get(key)!;
      parent.set(key, current);
      key = next;
    }
    return current;
  };
  const union = (a: string, b: string) => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootB, rootA);
  };

  const edges = new Map<string, Set<string>>();
  const addEdge = (from: string, to: string, joinComponent = true) => {
    if (from === to || !byKey.has(from) || !byKey.has(to)) return;
    const set = edges.get(from) ?? new Set<string>();
    set.add(to);
    edges.set(from, set);
    if (joinComponent) union(from, to);
  };

  const authPrerequisite = (key: string) => {
    const info = meta.get(key);
    return (
      info?.isolationScope === "auth" ||
      /(^|[-_])(auth|login|logout|session)([-_]|$)/i.test(key) ||
      /登录|登出|会话/.test(key)
    );
  };

  for (const item of items) {
    for (const dependency of meta.get(item.caseKey)!.dependsOn) {
      // A shared auth setup is not a data dependency. Keeping every dependent
      // case in one giant chain delayed the whole run until all scripts were
      // generated. Only data dependencies join a component; auth prerequisites
      // are recorded as ordering edges and supplied by the runner's login.
      addEdge(dependency, item.caseKey, !authPrerequisite(dependency));
    }
  }

  // Cases that write the same resource family are serialized in plan order.
  const mutatingByResource = new Map<string, string[]>();
  for (const item of items) {
    for (const resource of meta.get(item.caseKey)!.mutates) {
      const list = mutatingByResource.get(resource) ?? [];
      list.push(item.caseKey);
      mutatingByResource.set(resource, list);
    }
  }
  for (const list of mutatingByResource.values()) {
    list.sort((a, b) => {
      const metaA = meta.get(a)!;
      const metaB = meta.get(b)!;
      return metaA.orderIndex - metaB.orderIndex || a.localeCompare(b);
    });
    for (let index = 1; index < list.length; index += 1) {
      addEdge(list[index - 1]!, list[index]!);
    }
  }

  // Each case runs in its own browser context, so auth-state cases do not
  // need to be serialized. Chaining them delayed the whole run until every
  // script finished generating while the first case executed.

  const components = new Map<string, T[]>();
  for (const item of items) {
    const root = find(item.caseKey);
    const list = components.get(root) ?? [];
    list.push(item);
    components.set(root, list);
  }

  const orderOf = (key: string) =>
    meta.get(key)!.orderIndex ?? byKey.get(key)?.index ?? 0;

  return [...components.values()]
    .map((component) => {
      const keys = new Set(component.map((item) => item.caseKey));
      const indegree = new Map([...keys].map((key) => [key, 0]));
      const localEdges = new Map<string, Set<string>>();
      for (const key of keys) {
        for (const target of edges.get(key) ?? []) {
          if (!keys.has(target)) continue;
          const set = localEdges.get(key) ?? new Set<string>();
          set.add(target);
          localEdges.set(key, set);
          indegree.set(target, (indegree.get(target) ?? 0) + 1);
        }
      }
      const ready = [...keys]
        .filter((key) => (indegree.get(key) ?? 0) === 0)
        .sort((a, b) => orderOf(a) - orderOf(b) || a.localeCompare(b));
      const ordered: string[] = [];
      while (ready.length) {
        const key = ready.shift()!;
        ordered.push(key);
        for (const target of localEdges.get(key) ?? []) {
          const next = (indegree.get(target) ?? 1) - 1;
          indegree.set(target, next);
          if (next === 0) {
            ready.push(target);
            ready.sort((a, b) => orderOf(a) - orderOf(b) || a.localeCompare(b));
          }
        }
      }
      // Defensive fallback: a malformed graph still gets a stable order rather
      // than dropping cases.
      for (const key of [...keys].sort((a, b) => orderOf(a) - orderOf(b))) {
        if (!ordered.includes(key)) ordered.push(key);
      }
      const byKeyMap = new Map(component.map((item) => [item.caseKey, item]));
      const cases = ordered
        .map((key) => byKeyMap.get(key))
        .filter((item): item is T => Boolean(item));
      return {
        groupKey: cases[0]?.categorySlug ?? "default",
        cases,
      };
    })
    .sort(
      (a, b) =>
        orderOf(a.cases[0]!.caseKey) - orderOf(b.cases[0]!.caseKey) ||
        a.groupKey.localeCompare(b.groupKey),
    );
}

export interface ExecutionClassMetadata {
  groupKey: string;
  /** How the class touches shared state: read-only, writer, or both. */
  accessMode: "read" | "write" | "mixed";
  /** Resource families this class writes (serialized inside the class). */
  resources: string[];
  /** Explicit case dependencies declared by the plan. */
  dependsOn: string[];
  caseKeys: string[];
  order: number;
}

/**
 * Class-based view used by generation and scheduling:
 *
 * - every returned class is one codegen/scheduling unit ("class-ready queue");
 * - `resources` is what the class writes, so two classes with disjoint
 *   resources may generate and run concurrently;
 * - `dependsOn` is kept for display and cross-checking even though a data
 *   dependency already joins the class component.
 */
export function classifyExecutionClasses<T extends SchedulableCase>(items: T[]): {
  chains: Array<{ groupKey: string; cases: T[] }>;
  classes: ExecutionClassMetadata[];
} {
  const chains = buildExecutionChains(items);
  const orderByKey = new Map(
    items.map((item, index) => [item.caseKey, readMeta(item, index).orderIndex]),
  );
  const classes = chains.map((chain) => {
    const resources = new Set<string>();
    const dependsOn = new Set<string>();
    let writers = 0;
    let readers = 0;
    for (const item of chain.cases) {
      const meta = readMeta(item, items.indexOf(item));
      meta.mutates.forEach((resource) => resources.add(resource));
      meta.dependsOn.forEach((key) => dependsOn.add(key));
      if (meta.mutates.length) writers += 1;
      else readers += 1;
    }
    return {
      groupKey: chain.groupKey,
      accessMode:
        writers && readers ? "mixed" : writers ? "write" : "read",
      resources: [...resources].sort(),
      dependsOn: [...dependsOn].sort(),
      caseKeys: chain.cases.map((item) => item.caseKey),
      order: Math.min(
        ...chain.cases.map((item) => orderByKey.get(item.caseKey) ?? 0),
      ),
    } satisfies ExecutionClassMetadata;
  });
  return { chains, classes };
}
