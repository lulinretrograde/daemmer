import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join, extname} from 'node:path';

const TEXT = ['.html', '.md', '.json', '.ts'];
const RULES = [
  ['Dash', /\s[–—]\s|\w—\w/, TEXT],
  ['Emoji', /\p{Extended_Pictographic}/u, TEXT],
  ['Contrast phrase', /not (just|only)\b|more than (just )?an?\b|nicht nur\b.*\bsondern|mehr als (nur )?ein/i, TEXT],
  ['Marketing word', /seamless|effortless|revolution|next level|nahtlos|mühelos/i, TEXT],
  ['Gradient or glass', /(linear|radial)-gradient|backdrop-filter/, ['.css', '.html']],
  ['Default font', /font-family:\s*["']?(Inter|Roboto)\b/, ['.css', '.html']],
  ['Empty catch', /catch\s*(\([^)]*\))?\s*\{\s*\}/, ['.ts']],
];

const filesIn = (path) => statSync(path).isDirectory()
  ? readdirSync(path).filter((n) => n !== 'node_modules').flatMap((n) => filesIn(join(path, n)))
  : [path];

let hits = 0;
for (const file of process.argv.slice(2).flatMap(filesIn)) {
  const rules = RULES.filter(([, , extensions]) => extensions.includes(extname(file)));
  if (rules.length === 0) continue;
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    for (const [name, pattern] of rules) {
      if (!pattern.test(line)) continue;
      hits++;
      console.log(`${file}:${i + 1}  ${name}: ${line.trim().slice(0, 80)}`);
    }
  });
}
process.exitCode = hits > 0 ? 1 : 0;
