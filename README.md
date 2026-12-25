<p align="left"><img src="public/pwa-512x512.png" width="96" alt="ScriptCraft icon"></p>

# ScriptCraft — Handwriting to Font Studio

Convert your natural handwriting into installable TrueType fonts (.ttf) for personal projects, inspired by r/Handwriting. Built with React, TypeScript and Vite (font generation via opentype.js); installable as a PWA.

## Features

- Real-time glyph drawing studio with tracing/baseline guides, stroke smoothing, slant correction and pressure heatmaps
- Printable grid/template scanning and photo character isolation to capture handwriting from paper
- Kerning and ligature editors, contextual alternates, glyph normalization and auto-spacing
- Font family builder, specimen tester, community presets and an AI penmanship lab
- Worksheet and stationery-letter studios; export modal with offline export support

## Run

Requires Node.js. Copy `.env.example` to `.env` and set `GEMINI_API_KEY` (used for Gemini AI calls).

```sh
npm install
npm run dev     # tsx server.ts
npm run build   # vite build + esbuild server.ts
npm start       # node server.js
```

**Mirrors:** [GitHub](https://github.com/testednation/ScriptCraft) · [GitLab](https://gitlab.com/ibay770/scriptcraft) · [GitFlic](https://gitflic.ru/project/ibay770/scriptcraft)
