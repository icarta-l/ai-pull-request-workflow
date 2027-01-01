// The import rules of .claude/rules/ that can be decided from two file paths.
// TypeScript lets any file import any other, so this is what keeps the layers apart.
// The rules that need judgement stay in .claude/rules/ as rules to keep.

import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

/** Layers allowed to import an npm package or a node: module. */
const layersThatReachOutside = new Set(["feature main", "component API", "infrastructure", "delivery root", "feature entry", "integration tests"]);

/** Says where a file of the project sits: its layer, its component, and the folder other code has to import it through. */
function place(relative) {
  let found;
  const match = (pattern) => (found = relative.match(pattern));

  if (match(/^(src\/components\/([^/]+)\/internal\/domain)\//)) return { layer: "domain", component: found[2], folder: found[1] };
  if (match(/^(src\/components\/([^/]+)\/internal\/builder)\//)) return { layer: "builder", component: found[2], folder: found[1] };
  if (match(/^(src\/components\/([^/]+)\/internal\/[^/]+\/[^/]+UseCase)\//)) return { layer: "use case, private side", component: found[2], folder: found[1] };
  if (match(/^(src\/components\/([^/]+)\/internal\/[^/]+\/main)\//)) return { layer: "feature main", component: found[2], folder: found[1] };
  if (match(/^(src\/components\/([^/]+)\/internal\/[^/]+\/tests)\//)) return { layer: "use case tests", component: found[2], folder: found[1] };
  if (match(/^(src\/components\/([^/]+)\/[^/]+\/[^/]+UseCase)\//)) return { layer: "use case, public side", component: found[2], folder: found[1] };
  if (match(/^src\/components\/([^/]+)\/[^/]+\.ts$/)) return { layer: "component API", component: found[1] };
  if (match(/^(src\/presentation\/[^/]+\/[^/]+\/[^/]+\/tests)\//)) return { layer: "presentation tests", folder: found[1] };
  if (match(/^(src\/presentation\/[^/]+\/[^/]+\/[^/]+)\//)) return { layer: "presentation", folder: found[1] };
  if (match(/^(src\/delivery\/infrastructure)\//)) return { layer: "infrastructure", folder: found[1] };
  if (match(/^src\/delivery\/[^/]+\.ts$/)) return { layer: "delivery root" };
  if (match(/^src\/delivery\//)) return { layer: "feature entry" };
  if (match(/^test\//)) return { layer: "integration tests" };
  return { layer: "other" };
}

/** Resolves a relative import to a path from the root of the project, and says whether it names a folder. */
function resolve(fromFile, specifier) {
  const absolute = path.resolve(path.dirname(fromFile), specifier);
  const isFolder = fs.existsSync(absolute) && fs.statSync(absolute).isDirectory();
  const file = isFolder ? path.join(absolute, "index.ts") : absolute.replace(/\.(ts|js)$/, "") + ".ts";
  return { relative: path.relative(root, file).split(path.sep).join("/"), isFolder };
}

function problemWith(fromFile, specifier) {
  const from = place(path.relative(root, fromFile).split(path.sep).join("/"));

  if (!specifier.startsWith(".")) {
    return layersThatReachOutside.has(from.layer)
      ? null
      : `"${specifier}" is an npm package or a node: module. Only the main layer imports one, not the ${from.layer}.`;
  }

  const target = resolve(fromFile, specifier);
  const to = place(target.relative);
  const sameFolder = from.folder !== undefined && from.folder === to.folder;

  const internal = target.relative.match(/^src\/components\/([^/]+)\/internal\//);
  if (internal && from.component !== internal[1]) {
    return `The internal/ folder of "${internal[1]}" is closed to code outside that component. Its API hands out input ports.`;
  }
  if (from.layer === "domain" && !sameFolder) {
    return "The domain imports nothing outside its own folder.";
  }
  if (from.layer === "use case, public side" && !sameFolder) {
    return "The public side of a use case imports nothing of this project: its types are plain data.";
  }
  if (from.layer === "presentation" && !sameFolder && to.layer !== "use case, public side") {
    return "The presentation imports the public side of the use cases it calls, and nothing else of this project.";
  }
  if (from.layer === "presentation tests" && to.layer !== "presentation" && to.layer !== "use case, public side" && !sameFolder) {
    return "The presentation tests import the interface they test and the public side of its use cases, and nothing else of this project.";
  }
  if (to.layer === "delivery root" && from.layer !== "delivery root") {
    return "Nothing imports a file of the root of delivery.";
  }
  if (to.folder !== undefined && !sameFolder && !target.isFolder) {
    return `Import the folder "${to.folder}", which answers with its index.ts, not a file inside it.`;
  }
  return null;
}

const imports = {
  meta: { type: "problem", schema: [], messages: { refused: "{{problem}}" } },
  create(context) {
    const check = (node, source) => {
      if (!source || typeof source.value !== "string") return;
      const problem = problemWith(context.filename, source.value);
      if (problem) context.report({ node, messageId: "refused", data: { problem } });
    };
    return {
      ImportDeclaration: (node) => check(node, node.source),
      ExportNamedDeclaration: (node) => check(node, node.source),
      ExportAllDeclaration: (node) => check(node, node.source),
      ImportExpression: (node) => check(node, node.source),
      TSImportEqualsDeclaration: (node) => check(node, node.moduleReference?.expression),
      "CallExpression[callee.name='require']": (node) => check(node, node.arguments[0]),
    };
  },
};

export default { rules: { imports } };
