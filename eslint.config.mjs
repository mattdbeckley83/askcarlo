import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  // Flat config only matches .js/.mjs/.cjs by default and the Next preset
  // (via FlatCompat) adds no `files` pattern, so every .jsx file, i.e. all
  // pages and components, including route groups like (protected-pages),
  // was silently skipped. Opt them in explicitly.
  { files: ["**/*.{js,jsx,mjs,cjs}"] },
  ...compat.extends("next/core-web-vitals"),
];

export default eslintConfig;
