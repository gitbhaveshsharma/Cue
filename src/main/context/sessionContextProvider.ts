import type { ContextProvider } from './contextProvider';
import type { ContextSettings } from '../../shared/settings';

export class SessionContextProvider implements ContextProvider {
  constructor(private readonly settings: () => ContextSettings) {}

  getContext(): string | null {
    const config = this.settings();
    if (!config.enabled || !config.text.trim()) {
      return null;
    }
    
    return config.promptTemplate.replace('{{context}}', config.text.trim());
  }

  isEnabled(): boolean {
    const config = this.settings();
    return config.enabled && config.text.trim().length > 0;
  }

  getRetrievalTerms(): string[] {
    const config = this.settings();
    if (!config.useInRetrieval || !this.isEnabled()) {
      return [];
    }
    
    // Extract domain-specific terms: capitalized words, technical terms with dots/slashes
    // Examples: "PostgreSQL", "Node.js", "Express.js", "MongoDB", "JavaScript/TypeScript"
    const text = config.text;
    const terms: string[] = [];
    
    // Match capitalized words (e.g., PostgreSQL, MongoDB)
    const capitalizedPattern = /\b[A-Z][a-zA-Z0-9]*(?:\.[a-z]+)?\b/g;
    const capitalized = text.match(capitalizedPattern) || [];
    terms.push(...capitalized);
    
    // Match technical terms with slashes (e.g., JavaScript/TypeScript)
    const slashPattern = /\b[A-Za-z]+\/[A-Za-z]+\b/g;
    const slashed = text.match(slashPattern) || [];
    terms.push(...slashed);
    
    // Deduplicate and return
    return [...new Set(terms)];
  }
}
