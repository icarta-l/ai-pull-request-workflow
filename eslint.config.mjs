import js from "@eslint/js";
import tseslint from "typescript-eslint";
import layers from "./eslint/layers.mjs";

// The layers that only compute: everything except the main layer and the tests.
const innerLayers = [
  "src/components/*/internal/domain/**/*.ts",
  "src/components/*/internal/builder/**/*.ts",
  "src/components/*/internal/*/*UseCase/**/*.ts",
  "src/components/*/*/*UseCase/**/*.ts",
  "src/presentation/**/*.ts",
];

const globalsThatReachOutside = ["process", "console", "fetch", "setTimeout", "setInterval", "setImmediate", "queueMicrotask"].map(
  (name) => ({ name, message: "Only the main layer reaches the outside world. Here it arrives through a gateway or an argument." }),
);

const hiddenDependencies = [
  { selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']", message: "The clock arrives through a gateway." },
  { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: "The clock arrives through a gateway." },
  { selector: "CallExpression[callee.object.name='Math'][callee.property.name='random']", message: "Randomness arrives through a gateway." },
];

export default tseslint.config(
  { ignores: ["dist/", "coverage/", "node_modules/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.ts", "test/**/*.ts"],
    plugins: { layers },
    rules: { "layers/imports": "error" },
  },
  {
    files: innerLayers,
    ignores: ["src/**/tests/**"],
    rules: {
      "no-restricted-globals": ["error", ...globalsThatReachOutside],
      "no-restricted-syntax": ["error", ...hiddenDependencies],
    },
  },
);
