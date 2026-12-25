import { readFile, writeFile } from 'node:fs/promises';

const profile = new URL('../profile/', import.meta.url);
const languagesPath = new URL('top-langs.svg', profile);
const [stats, languages] = await Promise.all([
  readFile(new URL('stats.svg', profile), 'utf8'),
  readFile(languagesPath, 'utf8'),
]);

const viewport = /(<svg\s+width=")(\d+)("\s+height=")(\d+)("\s+viewBox="0 0 )\2 \4(")/;
const statsSize = stats.match(viewport);
const languagesSize = languages.match(viewport);
if (!statsSize || !languagesSize || statsSize[2] !== languagesSize[2] ||
    Number(languagesSize[4]) > Number(statsSize[4])) {
  throw new Error('The generated language card does not fit the stats card viewport.');
}

// The language card draws a percentage-height background, so extending the
// viewport fills the extra space without stretching its text or progress bar.
const height = statsSize[4];
const resized = languages.replace(viewport, (_match, start, width, heightAttribute, _height, viewBox, end) =>
  `${start}${width}${heightAttribute}${height}${viewBox}${width} ${height}${end}`);

const languageFont = /(\.lang-name\s*\{\s*font:\s*400\s+)\d+px/;
if (!languageFont.test(resized)) {
  throw new Error('The generated language card is missing its label font.');
}
await writeFile(languagesPath, resized.replace(languageFont, (_match, font) => `${font}13px`));
