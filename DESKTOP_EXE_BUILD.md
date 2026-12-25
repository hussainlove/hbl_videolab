# HBL VidEdit — Windows `.exe` Installer Banane Ka Tariqa

Aap is app ko apnay Windows PC par install karne ke liye **`.exe` Setup Installer** aur **Portable `.exe`** bana sakte hain. Project mein Electron desktop wrapper (`electron/main.cjs`, `electron/preload.cjs`) aur installer config (`electron-builder.yml`) pehle se add kar diya gaya hai.

## Steps (Windows PC par)

1. Project folder ko download / extract karein aur us folder mein **Terminal / PowerShell** kholein.
2. Packages aur Electron builder install karein:
   ```bash
   npm install
   npm install -D electron electron-builder
   ```
3. Windows `.exe` installer build karein:
   ```bash
   npm run dist:win
   ```

## Output Files
Build mukammal hone ke baad `release/` folder mein aapko 2 files milengi:
- **`HBL VidEdit-Setup-0.0.0.exe`** — Full installable Windows Setup (Desktop & Start Menu shortcut ke saath)
- **`HBL VidEdit-0.0.0-x64.exe`** — Direct portable `.exe` (bina install kiye chalane ke liye)

## Note (Fast Video Export)
Direct MP4 fast export ke liye PC par **FFmpeg** installed hona zaroori hai (`winget install Gyan.FFmpeg`).
