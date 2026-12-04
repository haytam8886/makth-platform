import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export const ORIGINAL_APP_COMMIT = "17c47c463babb722047c23d427aa22505a767354";
const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const ORIGINAL_APP_FILES = [
  "app/page.tsx",
  "app/api/[...path]/route.ts",
  "app/demo/route.ts",
  "app/globals.css",
  "app/layout.tsx",
  "public/icon.svg",
  "public/manifest.webmanifest",
  "next.config.mjs",
  "src/modules/maintenance/admin.ts",
  "src/modules/maintenance/api.ts",
  "src/modules/maintenance/logic.ts",
  "src/modules/maintenance/seed.ts",
  "src/modules/maintenance/types.ts",
  "src/platform/pg.ts",
  "src/platform/store.ts",
  "src/platform/outbox.ts",
  "src/platform/i18n/index.ts",
  ...["ar", "bn", "en", "hi", "ne", "tl", "ur"].map(
    (lang) => `src/platform/i18n/${lang}.json`,
  ),
];
const UNCHANGED_FILES = new Set(["app/globals.css", "next.config.mjs"]);
// The owner approved server binding and client storage isolation on 4 December.
// These technical files have explicit integration tests; screen JSX and the
// maintenance workflow remain compared to the supplied original implementation.
const AUTHORIZED_BINDING_FILES = new Set([
  "app/page.tsx",
  "app/api/[...path]/route.ts",
  "src/platform/pg.ts",
  "src/platform/store.ts",
  "src/modules/maintenance/seed.ts",
]);
const lf = (value) => value.replace(/\r\n/g, "\n");
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

/** Display-name replacement only: technical sora_* identifiers are deliberately preserved. */
export function brandNameOnly(source) {
  return source
    .replace(/سُرى|سورا/g, "مكث")
    .replace(/\b(?:Sora|Sura)\b/g, "Makth");
}

export function expectedOriginalFile(path, original) {
  if (UNCHANGED_FILES.has(path)) return lf(original);
  const branded = brandNameOnly(original);
  return lf(
    path === "public/icon.svg"
      ? branded.replace(/>س<\/text>/g, ">م</text>")
      : branded,
  );
}

/** Compare the shipped application to the actual supplied Git baseline, without executing it. */
export function compareOriginalApplication(root = ROOT) {
  try {
    execFileSync("git", ["cat-file", "-e", `${ORIGINAL_APP_COMMIT}^{commit}`], {
      cwd: root,
      stdio: "ignore",
    });
  } catch {
    throw new Error(
      `Original application commit ${ORIGINAL_APP_COMMIT} is unavailable. Fetch repository history before checking application parity.`,
    );
  }
  const files = ORIGINAL_APP_FILES.filter(
    (path) => !AUTHORIZED_BINDING_FILES.has(path),
  ).map((path) => {
    const original = execFileSync(
      "git",
      ["show", `${ORIGINAL_APP_COMMIT}:${path}`],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    const expected = expectedOriginalFile(path, original);
    let actual;
    try {
      actual = lf(readFileSync(resolve(root, path), "utf8"));
    } catch {
      return {
        file: path,
        match: false,
        reason: "missing_file",
        expectedSha256: sha256(expected),
      };
    }
    return {
      file: path,
      match: actual === expected,
      expectedSha256: sha256(expected),
      actualSha256: sha256(actual),
    };
  });
  const parse = (source) =>
    ts.createSourceFile(
      "page.tsx",
      lf(source),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
  const normalize = (text) => text.replace(/\s+/g, " ").trim();
  const originalSource = (path) =>
    expectedOriginalFile(
      path,
      execFileSync("git", ["show", `${ORIGINAL_APP_COMMIT}:${path}`], {
        cwd: root,
        encoding: "utf8",
      }),
    );
  const jsx = (source) => {
    const found = [];
    const visit = (node) => {
      if (
        ts.isJsxElement(node) ||
        ts.isJsxSelfClosingElement(node) ||
        ts.isJsxFragment(node)
      )
        found.push(normalize(node.getText()));
      ts.forEachChild(node, visit);
    };
    visit(parse(source));
    return found;
  };
  const originalJsx = jsx(originalSource("app/page.tsx")),
    actualJsx = jsx(readFileSync(resolve(root, "app/page.tsx"), "utf8"));
  const screen = {
    file: "app/page.tsx",
    match: JSON.stringify(originalJsx) === JSON.stringify(actualJsx),
    jsxNodes: originalJsx.length,
  };
  const functions = (source) =>
    parse(source)
      .statements.filter(ts.isFunctionDeclaration)
      .map((node) => normalize(node.getText()));
  const seed = {
    file: "src/modules/maintenance/seed.ts",
    match:
      JSON.stringify(
        functions(originalSource("src/modules/maintenance/seed.ts")),
      ) ===
      JSON.stringify(
        functions(
          readFileSync(
            resolve(root, "src/modules/maintenance/seed.ts"),
            "utf8",
          ),
        ),
      ),
  };
  const initializers = (source) => {
    const result = {};
    const visit = (node) => {
      if (
        ts.isVariableDeclaration(node) &&
        node.initializer &&
        ["CATS", "DEFAULT_TIMING"].includes(node.name.getText())
      )
        result[node.name.getText()] = normalize(node.initializer.getText());
      ts.forEachChild(node, visit);
    };
    visit(parse(source));
    return result;
  };
  const defaults = {
    file: "src/operations/catalog.ts",
    match:
      JSON.stringify(
        initializers(originalSource("src/modules/maintenance/seed.ts")),
      ) ===
      JSON.stringify(
        initializers(
          readFileSync(resolve(root, "src/operations/catalog.ts"), "utf8"),
        ),
      ),
  };
  return {
    baseline: ORIGINAL_APP_COMMIT,
    files,
    screen,
    seed,
    defaults,
    authorizedFiles: [...AUTHORIZED_BINDING_FILES],
    mismatches: [...files, screen, seed, defaults].filter(
      (file) => !file.match,
    ),
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const result = compareOriginalApplication();
    if (result.mismatches.length) {
      console.error("Application boundary mismatch:");
      for (const file of result.mismatches)
        console.error(
          `- ${file.file}${file.reason ? ` (${file.reason})` : ""}`,
        );
      process.exitCode = 1;
    } else
      console.log(
        `Application boundary verified: ${result.files.length} unchanged original files; ${result.screen.jsxNodes} original screen JSX nodes, maintenance workflow and defaults preserved; ${result.authorizedFiles.length} technical binding files tested separately.`,
      );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
