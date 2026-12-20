/**
 * Counts words in text by splitting on whitespace and counting tokens containing letters or digits.
 * Hyphenated words like "Node.js" or "real-time" count as one word.
 * URLs, numbers, and hyphenated terms are each counted as single words.
 */
export function countWords(text: string): number {
  if (!text || !text.trim()) return 0;
  
  const tokens = text.trim().split(/\s+/);
  let count = 0;
  
  for (const token of tokens) {
    // Count if token contains at least one letter or digit
    if (/[a-zA-Z0-9]/.test(token)) {
      count++;
    }
  }
  
  return count;
}

/**
 * Normalizes whitespace: trims, collapses multiple spaces/newlines, removes control characters.
 */
export function normalizeWhitespace(text: string): string {
  return text
    .replace(/[\x00-\x1F\x7F-\x9F]/g, '') // Remove control characters
    .replace(/\s+/g, ' ') // Collapse whitespace
    .trim();
}

/**
 * Validates context text according to settings constraints.
 * Returns error message if invalid, null if valid.
 */
export function validateContextText(
  text: string,
  minWords: number,
  maxWords: number,
  maxChars: number
): string | null {
  const normalized = normalizeWhitespace(text);
  
  // Empty text is allowed (means no context)
  if (!normalized) return null;
  
  // Check character limit
  if (normalized.length > maxChars) {
    return `Context is ${normalized.length} characters. Maximum is ${maxChars}.`;
  }
  
  // Check word count
  const wordCount = countWords(normalized);
  
  if (wordCount < minWords) {
    const needed = minWords - wordCount;
    return `Context is ${wordCount} ${wordCount === 1 ? 'word' : 'words'}. Add at least ${needed} more.`;
  }
  
  if (wordCount > maxWords) {
    const excess = wordCount - maxWords;
    return `Context is ${wordCount} ${wordCount === 1 ? 'word' : 'words'}. Remove at least ${excess}.`;
  }
  
  return null;
}
