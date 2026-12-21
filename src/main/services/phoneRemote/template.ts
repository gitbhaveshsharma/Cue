import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let cachedTemplate: string | null = null;

export function getPhoneRemoteTemplate(): string {
  if (!cachedTemplate) {
    cachedTemplate = readFileSync(join(__dirname, 'template.html'), 'utf8');
  }
  return cachedTemplate;
}
