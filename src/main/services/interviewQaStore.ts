import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { InterviewQaInfo, InterviewQaImportResult, InterviewQaMatch } from '../../shared/interviewQa';

type InterviewQaItem = {
  category: string;
  question: string;
  answer: string;
  checkBeforeUse: boolean;
  sourceFile: string;
};

type StoredBank = { version: 1; items: InterviewQaItem[]; sourceFiles: string[]; updatedAt: string };

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_ITEMS = 2000;
const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'but', 'by', 'can', 'could', 'did', 'do', 'does', 'for',
  'from', 'had', 'has', 'have', 'how', 'i', 'if', 'in', 'is', 'it', 'its', 'me', 'my', 'of', 'on', 'or', 'our',
  'should', 'so', 'than', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'to', 'us',
  'was', 'we', 'were', 'what', 'when', 'where', 'which', 'who', 'why', 'will', 'with', 'would', 'you', 'your',
]);

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clean(value: unknown, maxLength: number, preserveFormatting = false): string {
  if (typeof value !== 'string') return '';
  const text = preserveFormatting
    ? value.replace(/\r\n?/gu, '\n').replace(/\u0000/gu, '').trim()
    : value.replace(/\s+/gu, ' ').trim();
  return text.slice(0, maxLength);
}

function normalizedQuestion(value: string): string {
  return value.toLocaleLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function terms(value: string): Set<string> {
  const normalized = value.toLocaleLowerCase().normalize('NFKD').replace(/\p{M}/gu, '');
  const result = new Set<string>();
  for (const raw of normalized.match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (raw.length < 2 || STOP_WORDS.has(raw)) continue;
    let token = raw;
    if (token.length > 5 && token.endsWith('ies')) token = `${token.slice(0, -3)}y`;
    else if (token.length > 5 && token.endsWith('ing')) token = token.slice(0, -3);
    else if (token.length > 4 && token.endsWith('ed')) token = token.slice(0, -2);
    else if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) token = token.slice(0, -1);
    result.add(token);
  }
  return result;
}

function identity(item: Pick<InterviewQaItem, 'category' | 'question'>): string {
  return `${normalizedQuestion(item.category)}\u0000${normalizedQuestion(item.question)}`;
}

export class InterviewQaStore {
  private items: InterviewQaItem[] = [];
  private sourceFiles: string[] = [];
  private updatedAt: string | null = null;

  constructor(private readonly storePath: string) {}

  async load(): Promise<void> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.storePath, 'utf8'));
      if (!record(parsed) || parsed.version !== 1 || !Array.isArray(parsed.items)) return;
      this.items = parsed.items.filter((item): item is InterviewQaItem => record(item)
        && typeof item.category === 'string' && typeof item.question === 'string' && typeof item.answer === 'string'
        && typeof item.checkBeforeUse === 'boolean' && typeof item.sourceFile === 'string').slice(0, MAX_ITEMS);
      this.sourceFiles = Array.isArray(parsed.sourceFiles)
        ? [...new Set(parsed.sourceFiles.filter((file): file is string => typeof file === 'string'))].slice(0, 100)
        : [];
      this.updatedAt = typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null;
    } catch {
      // A missing or malformed cache leaves the bank empty; the next valid import replaces it.
    }
  }

  getInfo(): InterviewQaInfo {
    return {
      count: this.items.length,
      reviewCount: this.items.filter((item) => item.checkBeforeUse).length,
      categories: [...new Set(this.items.map((item) => item.category))].sort((a, b) => a.localeCompare(b)),
      sourceFiles: [...this.sourceFiles],
      updatedAt: this.updatedAt,
    };
  }

  async importJson(fileName: string, jsonText: string): Promise<InterviewQaImportResult> {
    if (Buffer.byteLength(jsonText, 'utf8') > MAX_FILE_BYTES) return { success: false, error: 'JSON file must be 2 MB or smaller.' };
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      return { success: false, error: 'The selected file is not valid JSON.' };
    }
    const rawItems = Array.isArray(parsed) ? parsed : record(parsed) && Array.isArray(parsed.items) ? parsed.items : null;
    if (!rawItems) return { success: false, error: 'Expected a JSON array of question and answer entries.' };
    if (rawItems.length === 0 || rawItems.length > MAX_ITEMS) {
      return { success: false, error: `The JSON must contain between 1 and ${MAX_ITEMS} entries.` };
    }

    const safeFileName = path.basename(fileName).replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(0, 120) || 'interview-qa.json';
    const incoming: InterviewQaItem[] = [];
    const seen = new Set<string>();
    for (let index = 0; index < rawItems.length; index += 1) {
      const value = rawItems[index];
      if (!record(value)) return { success: false, error: `Entry ${index + 1} must be an object.` };
      const question = clean(value.question, 300);
      const answer = clean(value.answer, 4000, true);
      const category = clean(value.category, 120) || 'General';
      if (!question || !answer) return { success: false, error: `Entry ${index + 1} needs a question and an answer.` };
      const item: InterviewQaItem = {
        category,
        question,
        answer,
        checkBeforeUse: value.check_before_use === true || value.checkBeforeUse === true,
        sourceFile: safeFileName,
      };
      const key = identity(item);
      if (seen.has(key)) return { success: false, error: `Duplicate question in the JSON: “${question}”.` };
      seen.add(key);
      incoming.push(item);
    }

    const merged = new Map(this.items.map((item) => [identity(item), item]));
    let added = 0;
    let updated = 0;
    for (const item of incoming) {
      const key = identity(item);
      if (merged.has(key)) updated += 1;
      else added += 1;
      merged.set(key, item);
    }
    if (merged.size > MAX_ITEMS) return { success: false, error: `The stored bank cannot exceed ${MAX_ITEMS} entries.` };

    const next: StoredBank = {
      version: 1,
      items: [...merged.values()],
      sourceFiles: [...new Set([...this.sourceFiles, safeFileName])].slice(-100),
      updatedAt: new Date().toISOString(),
    };
    try {
      await mkdir(path.dirname(this.storePath), { recursive: true });
      const tempPath = `${this.storePath}.tmp`;
      await writeFile(tempPath, JSON.stringify(next, null, 2), 'utf8');
      await rename(tempPath, this.storePath);
      this.items = next.items;
      this.sourceFiles = next.sourceFiles;
      this.updatedAt = next.updatedAt;
      return { success: true, added, updated, total: next.items.length, reviewCount: this.getInfo().reviewCount };
    } catch {
      return { success: false, error: 'Could not save the interview Q&A bank locally.' };
    }
  }

  findMatches(query: string, limit = 3): InterviewQaMatch[] {
    const queryTerms = terms(query);
    if (queryTerms.size === 0 || this.items.length === 0) return [];
    const documents = this.items.map((item) => ({
      item,
      question: terms(item.question),
      category: terms(item.category),
      answer: terms(item.answer),
    }));
    const documentFrequency = new Map<string, number>();
    for (const doc of documents) {
      for (const term of new Set([...doc.question, ...doc.category, ...doc.answer])) {
        documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
      }
    }
    const totalWeight = [...queryTerms].reduce((sum, term) => sum + Math.log(1 + this.items.length / (1 + (documentFrequency.get(term) ?? 0))), 0);
    const scored = documents.map((doc) => {
      let questionWeight = 0;
      let categoryWeight = 0;
      let answerWeight = 0;
      let matchedWeight = 0;
      for (const term of queryTerms) {
        const weight = Math.log(1 + this.items.length / (1 + (documentFrequency.get(term) ?? 0)));
        if (doc.question.has(term)) { questionWeight += weight; matchedWeight += weight; }
        else if (doc.category.has(term)) { categoryWeight += weight; matchedWeight += weight; }
        else if (doc.answer.has(term)) { answerWeight += weight; matchedWeight += weight; }
      }
      const relevance = totalWeight > 0
        ? Math.min(1, (questionWeight + categoryWeight * 0.75 + answerWeight * 0.25) / totalWeight)
        : 0;
      return { doc, relevance, matchedWeight, questionWeight };
    }).filter((candidate) => candidate.matchedWeight > 0 && candidate.relevance >= 0.12)
      .sort((a, b) => b.relevance - a.relevance || b.questionWeight - a.questionWeight);

    return scored.slice(0, Math.max(1, Math.min(limit, 5))).map(({ doc, relevance }) => ({
      category: doc.item.category,
      question: doc.item.question,
      answer: doc.item.answer,
      checkBeforeUse: doc.item.checkBeforeUse,
      relevance: Math.round(relevance * 100) / 100,
    }));
  }
}
