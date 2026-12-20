export interface ContextProvider {
  /**
   * Returns context text to inject into the system prompt, or null if no context should be added.
   * The returned string is inserted as-is into the prompt template.
   */
  getContext(): string | null;

  /**
   * Returns true if this provider has active context to contribute.
   */
  isEnabled(): boolean;

  /**
   * Optional: Returns domain-specific keywords to append to document retrieval queries.
   * Used when context.useInRetrieval is true.
   */
  getRetrievalTerms?(): string[];
}
