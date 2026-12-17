import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

export function verifyDoctorReport(report) {
  if (report?.schemaVersion !== 3 || report.version !== "0.9.23") {
    throw new Error("React Doctor report version mismatch; expected 0.9.23 and schema 3.");
  }
  if (
    report.ok !== true ||
    report.mode !== "full" ||
    report.reactDetected !== true ||
    report.diff !== null ||
    !Array.isArray(report.projects) ||
    report.projects.length === 0 ||
    (report.skippedProjects?.length ?? 0) > 0 ||
    report.projects.some(
      (project) =>
        project.complete !== true ||
        !(project.analyzedFileCount > 0) ||
        project.analyzedFileCount !== project.scannedFileCount ||
        !Array.isArray(project.skippedChecks) ||
        project.skippedChecks.length > 0,
    )
  ) {
    throw new Error(report?.error?.message ?? "React Doctor did not complete the full scan.");
  }
  if (
    report.summary?.score !== 100 ||
    report.projects.some((project) => project.score?.score !== 100)
  ) {
    throw new Error(
      `React Doctor scored ${report.summary?.score ?? "no score"}/100; exactly 100 is required.`,
    );
  }
  if (
    report.summary.errorCount !== 0 ||
    report.summary.warningCount !== 0 ||
    report.projects.some(
      (project) => !Array.isArray(project.diagnostics) || project.diagnostics.length > 0,
    )
  ) {
    throw new Error("React Doctor reported unresolved diagnostics.");
  }
}

function main() {
  const scanner = fileURLToPath(
    new URL("../node_modules/react-doctor/bin/react-doctor.js", import.meta.url),
  );
  const result = spawnSync(
    process.execPath,
    [
      scanner,
      ".",
      "--scope",
      "full",
      "--no-cache",
      "--yes",
      "--no-parallel",
      "--json",
      "--json-compact",
      "--blocking",
      "none",
    ],
    {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    throw new Error("React Doctor did not return valid JSON.");
  }
  if (result.status !== 0 || report.ok !== true)
    throw new Error(report.error?.message ?? "React Doctor scan failed.");
  for (const project of report.projects ?? [])
    for (const diagnostic of project.diagnostics ?? []) {
      console.log(
        `${diagnostic.filePath}:${diagnostic.line} ${diagnostic.plugin}/${diagnostic.rule}: ${diagnostic.message}`,
      );
    }
  verifyDoctorReport(report);
  console.log(
    `React Doctor 100/100; full scan of ${report.projects.reduce((sum, project) => sum + project.analyzedFileCount, 0)} files, zero diagnostics.`,
  );
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
