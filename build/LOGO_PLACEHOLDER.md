# OmniDesk Brand Logo Kit (Solar Prism)

The official **Solar Prism** brand identity has been installed across all app surfaces:

1. **In-App React Component**: `src/renderer/components/brand/BrandLogo.tsx`
   - Adapts automatically to Light (`#2563EB` / `#10B981` / `#F59E0B` / `#0F172A`) and Dark (`#3B82F6` / `#34D399` / `#FBBF24` / `#FFFFFF`) themes.
   - Uses widened-channel optical cut at small sizes (`<= 24px`) and exact vector wordmark paths.
2. **Master SVG Sources**: `src/renderer/assets/brand/`
3. **Web / Window Favicon**: `src/renderer/public/favicon.svg` (linked in `src/renderer/index.html`)
4. **Desktop Packaging & Dock Icons**: `build/icon.png` (1024×1024 RGBA, auto-converted to `.icns` by `electron-builder` on macOS) and `build/icon.ico` (Windows).
