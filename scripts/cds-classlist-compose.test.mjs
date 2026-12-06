// Pins the teardown of scripts/cds-classlist.mjs: it must never remove an image tag another compose project uses (BACKLOG 2026-12-06:
// `down --rmi local` deleted the main stack's astrolabe-jira-stub / astrolabe-flow-stub tags). No Docker needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { overrideYaml, ownImages, teardownCommands } from "./cds-classlist-compose.mjs";

const project = "astrolabe-cds-train";
const shared = ["astrolabe-app", "astrolabe-jira-stub", "astrolabe-flow-stub"];
const none = { image: null, stubImage: null, flowStubImage: null };
const files = ["/repo/docker-compose.yaml", "/tmp/override.yaml"];

test("the default run builds and owns only project-scoped images", () => {
  assert.deepEqual(ownImages({ project, ...none }), [`${project}-app`, `${project}-jira-stub`, `${project}-flow-stub`]);
});

test("the stubs are tagged under the project, never under the main stack's names", () => {
  const yaml = overrideYaml({ project, base: "http://127.0.0.1:8590", cdsDir: "/tmp/cds", ...none });
  assert.match(yaml, new RegExp(`jira-stub:\\n    image: ${project}-jira-stub\\n`));
  assert.match(yaml, new RegExp(`flow-stub:\\n    image: ${project}-flow-stub\\n`));
  assert.doesNotMatch(yaml, /image: astrolabe-(app|jira-stub|flow-stub)\b/);
});

test("the teardown never passes --rmi and removes only the own images", () => {
  const commands = teardownCommands({ project, files, ...none });
  assert.ok(commands.every((c) => !c.some((a) => a.startsWith("--rmi"))), "no --rmi anywhere");
  assert.deepEqual(commands[0].slice(0, 3), ["compose", "-p", project]);
  assert.deepEqual(commands[0].slice(-3), ["down", "-v", "--remove-orphans"]);
  const removed = commands.slice(1);
  assert.ok(removed.every((c) => c[0] === "image" && c[1] === "rm" && c[2].startsWith(`${project}-`)));
  for (const name of shared) assert.ok(!commands.some((c) => c.includes(name)), `${name} is untouched`);
});

test("an image the caller supplied is neither pinned over a build nor removed", () => {
  const given = { image: "astrolabe-app:mine", stubImage: "astrolabe-jira-stub:latest", flowStubImage: "astrolabe-flow-stub:latest" };
  assert.deepEqual(ownImages({ project, ...given }), []);
  assert.equal(teardownCommands({ project, files, ...given }).length, 1);
  const yaml = overrideYaml({ project, base: "http://127.0.0.1:8590", cdsDir: "/tmp/cds", ...given });
  for (const name of Object.values(given)) assert.match(yaml, new RegExp(`image: ${name}\\n    pull_policy: never`));
});
