export type InterviewQaInfo = {
  count: number;
  reviewCount: number;
  categories: string[];
  sourceFiles: string[];
  updatedAt: string | null;
};

export type InterviewQaImportResult = {
  success: boolean;
  error?: string;
  added?: number;
  updated?: number;
  total?: number;
  reviewCount?: number;
};

export type InterviewQaMatch = {
  category: string;
  question: string;
  answer: string;
  checkBeforeUse: boolean;
  relevance: number;
};
