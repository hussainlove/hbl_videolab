# HBL VidEdit

**HBL VidEdit** is a multi-track web and Windows desktop video editing studio built with React, TypeScript, Tailwind CSS, Express, Vite, and Electron. It combines timeline editing, real-time compositing, social lower thirds, trending creator packs, direct font installation, procedural audio tools, and hardware-accelerated MP4/WebM export in a single local workspace.

---

## Key Features

### Multi-Track Timeline & Auto Tracks
- **Dedicated Track Types**: Text/Overlay (`T`), Video/Image (`V`), and Audio (`A`) tracks with automatic track creation when adding clips that need a free layer.
- **Track Density & Controls**: Switch timeline track height between `XS`, `S`, `M`, and `L`, with aligned inline Lock, Hide, Mute, Volume, and Duplicate controls.
- **Precision Editing**: Split at playhead, trim handles, multi-select (`Ctrl/Cmd + A`), copy/cut/paste/duplicate, snapping, zoom (`+` / `-`), and full Undo/Redo history.

### Interactive Crop, Transform & Masking
- **Edge & Corner Cropping**: Crop and resize media directly on the preview canvas using corner handles as well as left, right, top, and bottom edge handles.
- **Shapes & Freehand Masks**: Apply geometric masks (circle, oval, squircle, diamond, star, hexagon, heart, and more) or draw custom freehand polygon masks.
- **Keyframes & Motion**: Animate position, scale, rotation, opacity, blur, and fade-in/out over time.

### Titles, Lower Thirds & Direct Fonts Library
- **Lower Third Templates**: Built-in animated banners for **News**, **Gaming**, **Subscribe**, **WhatsApp**, **TikTok**, **YouTube**, **Instagram**, and **Facebook**, plus full RTL Urdu & Arabic script support.
- **Direct Font Download & Import**: Search or paste any Google Font name or font URL (`.ttf`, `.otf`, `.woff`, `.woff2`) to download directly, or drag-and-drop / upload local font files into **My Fonts**.
- **Captions Studio**: Create, style, and synchronize multi-line captions and voiceovers on the timeline.

### Trending Stickers, Effects, Animations & Favorites
- **Trending Creator Packs**: Curated **Trending** stickers (Reels/Shorts hooks, POV, gaming badges, Islamic calligraphy cards, creator callouts), **Trending Visual Effects** (`Viral Vlog Pop`, `Y2K Dream Bloom`, `Velocity Flash`, `RGB Beat Split`, `Dark Luxury LUT`, `Warm Retro 90s`), and **Trending Animations** (`Whip Zoom In/Out`, `Flash Pop In`, `Blur Slide Up`, `Drop Bounce Out`, `Reels Beat Pump`, `Handheld Cam`, `Neon Flicker Loop`).
- **Favorites Across Every Section**: Star (`★`) and filter favorites in every Media Bin tab (**Media**, **Stock**, **Music**, **Titles**, **Stickers**, **SFX**, **Effects**, **Frames**, **Masks**, **Animations**, **Transitions**, **Backdrops**) as well as the **Fonts Library**, saved automatically in browser storage.

### Visual FX, Audio & Export
- **Chroma Key & Background Cutout**: Green/blue screen keying and MediaPipe-powered subject cutout.
- **Audio Engine**: Built-in procedural synth music tracks, sound effects (SFX), per-clip volume/fade curves, and mute controls.
- **Export & Project Saving**: Export projects to MP4 (`H.264` + `AAC`) or WebM across `16:9`, `9:16`, `1:1`, `4:5`, and `21:9` aspect ratios, and save/reopen full project bundles.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons, Vite 8
- **Media & Export**: HTML5 Canvas 2D compositor, WebCodecs (`mp4-muxer`, `webm-muxer`), Web Audio API, `@mediapipe/tasks-vision`
- **Backend / Asset Proxy**: Node.js, Express, Multer (`server.ts`)
- **Desktop Packaging**: Electron + `electron-builder` (Windows NSIS installer & Portable `.exe`)

---

## Getting Started

### Prerequisites
- **Node.js** 18+ or 20+ LTS (`npm` included)

### Install & Run in Development
```bash
npm install
npm run dev
```
The studio server starts on **http://localhost:3000** (`server.ts` serves both the API routes and Vite middleware).

### Type-Check & Production Build
```bash
npm run lint     # TypeScript check (tsc --noEmit)
npm run build    # Production Vite build (dist/)
npm start        # Run Express server
```

---

## Building the Windows Desktop App (`.exe`)

You can package **HBL VidEdit** as a standalone Windows installer and portable `.exe`:

- **Option 1 (Windows Double-Click)**: Run `BUILD_WINDOWS_EXE.bat`
- **Option 2 (CLI)**:
  ```bash
  npm run dist:win
  ```

Generated executables are placed inside `release/` (NSIS installer + portable `.exe`). See `DESKTOP_EXE_BUILD.md` for additional packaging notes.

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Space` / `K` | Play / Pause |
| `J` / `L` | Seek backward / forward 1 second |
| `ArrowLeft` / `ArrowRight` (or `,` / `.`) | Step 1 frame (`Shift` for 1 second) |
| `Alt + Arrows` (or canvas focused Arrows) | Nudge selected canvas object (`Shift` faster, `Alt` fine) |
| `Home` / `End` | Jump to timeline start / end |
| `S` or `Ctrl/Cmd + B` | Split clip at playhead |
| `M` | Toggle mute |
| `Delete` / `Backspace` | Delete selected clips |
| `Ctrl/Cmd + A` | Select all timeline clips |
| `Ctrl/Cmd + C` / `X` / `V` | Copy / Cut / Paste clips |
| `Ctrl/Cmd + D` | Duplicate selected clips |
| `Ctrl/Cmd + Z` / `Ctrl/Cmd + Y` (or `Ctrl/Cmd + Shift + Z`) | Undo / Redo |
| `Ctrl/Cmd + S` | Save project |
| `Ctrl/Cmd + E` | Open Export modal |
| `+` / `-` | Zoom timeline in / out |
| `Esc` | Close active modal or clear selection |

---

## Project Structure

```text
├── electron/               # Electron main & preload scripts for desktop packaging
├── server.ts               # Express backend (media uploads, font proxy, stock search, Vite/static serve)
├── src/
│   ├── App.tsx             # Main studio workspace, timeline state, playback, export & shortcuts
│   ├── components/         # MediaBin, Timeline, CanvasPreview, Inspector, Modals (Fonts, Export, etc.)
│   ├── types/editor.ts     # Core types, tracks, lower thirds, stickers, effects, animations, masks
│   └── utils/              # Canvas compositor, synth audio engine, export muxer, autoFonts, storage
├── BUILD_WINDOWS_EXE.bat   # One-click Windows .exe build script
└── package.json            # Dependencies, scripts, and electron-builder configuration
```
