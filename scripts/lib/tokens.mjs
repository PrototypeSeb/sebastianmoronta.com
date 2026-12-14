import fs from 'node:fs';
import path from 'node:path';

/**
 * Reads a CSS custom property value from src/styles/tokens.css so Node asset
 * generators stay locked to the same design system as the site stylesheet.
 */
export function createTokenReader(siteRoot) {
  const tokensPath = path.join(siteRoot, 'src', 'styles', 'tokens.css');
  const tokensCss = fs.readFileSync(tokensPath, 'utf8');

  return function readToken(name) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = tokensCss.match(new RegExp(`--${escaped}:\\s*([^;]+);`));
    if (!m) {
      throw new Error(`Token --${name} not found in src/styles/tokens.css`);
    }
    return m[1].trim();
  };
}
