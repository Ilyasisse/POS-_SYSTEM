import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { verifyDoctorReport } from "../../scripts/check-react-doctor.mjs";

function completeReport() {
  return {
    schemaVersion: 3,
    version: "0.9.23",
    ok: true,
    mode: "full",
    reactDetected: true,
    diff: null,
    summary: { score: 100, errorCount: 0, warningCount: 0 },
    projects: [
      {
        complete: true,
        analyzedFileCount: 10,
        scannedFileCount: 10,
        skippedChecks: [],
        diagnostics: [],
        score: { score: 100 },
      },
    ],
  };
}

test("Doctor gate requires complete full coverage and a real 100 score", () => {
  assert.doesNotThrow(() => verifyDoctorReport(completeReport()));
  const cases = [
    (r) => {
      r.summary.score = 99;
    },
    (r) => {
      r.summary.score = null;
    },
    (r) => {
      r.mode = "changed";
    },
    (r) => {
      r.projects[0].complete = false;
    },
    (r) => {
      r.projects[0].analyzedFileCount = 9;
    },
    (r) => {
      r.projects[0].skippedChecks = ["lint"];
    },
    (r) => {
      r.projects[0].score.score = 99;
    },
    (r) => {
      r.projects = [];
    },
    (r) => {
      r.skippedProjects = ["app"];
    },
    (r) => {
      r.reactDetected = false;
    },
    (r) => {
      r.schemaVersion = 4;
    },
    (r) => {
      r.ok = false;
    },
    (r) => {
      r.summary.warningCount = 1;
    },
    (r) => {
      r.projects[0].diagnostics = [{ rule: "unresolved" }];
    },
  ];
  for (const mutate of cases) {
    const report = completeReport();
    mutate(report);
    assert.throws(() => verifyDoctorReport(report));
  }
});

test("strict ESLint rejects a warning-only input", () => {
  const cli = fileURLToPath(new URL("../../node_modules/eslint/bin/eslint.js", import.meta.url));
  const result = spawnSync(
    process.execPath,
    [cli, "--stdin", "--stdin-filename", "src/quality-gate-fixture.ts", "--max-warnings", "0"],
    {
      input: "const unusedQualityGateValue = 1;\n",
      encoding: "utf8",
    },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /0 errors, 1 warning/);
  assert.match(result.stderr, /too many warnings/);
});
