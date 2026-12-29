/** @type {import('postcss-load-config').Config} */
const config = {
  plugins: {
    tailwindcss: {},
    // Text sizes written in px follow the officer's text size too (lib/text-size.ts).
    "./scripts/postcss/scalable-text.cjs": {},
    autoprefixer: {},
  },
};

export default config;
