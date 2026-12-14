import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Writes a machine-local fontconfig manifest pointing Pango/librsvg at
 * scripts/fonts/ and re-execs the calling script once with FONTCONFIG_FILE
 * set before the native sharp/librsvg library initializes.
 */
export function ensureFontconfig({ siteRoot, fontDir, scriptPath, readyEnvVar }) {
  const cacheDir = path.join(siteRoot, '.fontcache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const confPath = path.join(cacheDir, 'fonts.conf');
  fs.writeFileSync(
    confPath,
    `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <dir>${fontDir.replace(/\\/g, '/')}</dir>
  <cachedir>${path.join(cacheDir, 'cache').replace(/\\/g, '/')}</cachedir>
</fontconfig>
`
  );

  if (!process.env[readyEnvVar]) {
    const result = spawnSync(process.execPath, [scriptPath], {
      stdio: 'inherit',
      env: { ...process.env, FONTCONFIG_FILE: confPath, [readyEnvVar]: '1' },
    });
    process.exit(result.status ?? 1);
  }

  return confPath;
}
