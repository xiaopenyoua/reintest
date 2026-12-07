import { buildRepoSnapshot, listRepos } from "./gitea.js";

const repos = await listRepos();
console.log(
  "repos:",
  repos.slice(0, 10).map((repo) => repo.fullName),
);

const first = repos[0];
if (!first) {
  console.log("no repositories available");
  process.exit(0);
}

const snapshot = await buildRepoSnapshot(first.fullName);
console.log("repo:", snapshot.repoFullName, snapshot.defaultBranch, snapshot.commitSha);
console.log("tree entries:", snapshot.tree.length);
console.log("files:", Object.keys(snapshot.files));
console.log("summary:", JSON.stringify(snapshot.summary, null, 2));
