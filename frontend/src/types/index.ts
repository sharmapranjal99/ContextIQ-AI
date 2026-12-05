export type Role = 'user' | 'admin'

export interface User {
  id: string
  full_name: string
  email: string
  role: Role
  is_active: boolean
  has_avatar: boolean
  created_at: string
  last_login_at?: string | null
}

export interface TokenResponse {
  access_token: string
  token_type: string
  expires_in: number
  csrf_token: string
  user: User
}

export interface Page<T> {
  items: T[]
  total: number
  page: number
  page_size: number
  pages: number
}

export type KBStatus = 'empty' | 'indexing' | 'indexed' | 'attention'

export interface KnowledgeBase {
  id: string
  name: string
  description: string
  color: string
  created_at: string
  updated_at: string
  index_version: number
  document_count: number
  indexed_count: number
  failed_count: number
  processing_count: number
  chunk_count: number
  total_size: number
  last_upload_at?: string | null
  indexing_status: KBStatus
  format_distribution?: { type: string; count: number }[]
  query_count?: number
  conversation_count?: number
}

export type DocStatus = 'uploaded' | 'processing' | 'chunking' | 'embedding' | 'indexed' | 'failed'

export interface IndexingJob {
  id: string
  type: string
  status: 'queued' | 'running' | 'completed' | 'failed'
  stage: string
  progress: number
  error?: string | null
  created_at: string
  started_at?: string | null
  finished_at?: string | null
  stage_timings_ms?: Record<string, number>
  document_id?: string | null
  file_name?: string | null
  attempts?: number
}

export interface DocumentItem {
  id: string
  knowledge_base_id: string
  knowledge_base_name?: string
  file_name: string
  file_type: string
  file_size: number
  file_hash: string
  status: DocStatus
  failure_reason?: string | null
  chunk_count: number
  chunk_size?: number
  chunk_overlap?: number
  embedding_model?: string
  embedding_dimension?: number
  char_count?: number
  created_at: string
  updated_at: string
  indexed_at?: string | null
  text_preview?: string
  text_truncated?: boolean
  extraction_metadata?: Record<string, unknown>
  processing_timings_ms?: Record<string, number>
  latest_job?: IndexingJob | null
}

export interface ChunkItem {
  id: string
  chunk_id: string
  knowledge_base_id: string
  document_id: string
  file_name: string
  chunk_index: number
  text: string
  page_number?: number | null
  char_count: number
  token_estimate: number
  start_offset?: number
  embedding_model: string
  embedding_dimension: number
  chunk_size: number
  chunk_overlap: number
  created_at: string
  embedding?: number[]
  embedding_norm?: number
  embedding_stats?: { min: number; max: number; mean: number }
}

export type RetrievalMode = 'semantic' | 'keyword' | 'hybrid'

export interface RetrievedChunk {
  chunk_id: string
  text: string
  document_id: string
  file_name: string
  page_number?: number | null
  chunk_index: number
  similarity?: number | null
  bm25_score?: number | null
  rrf_score?: number | null
  rerank_score?: number | null
  semantic_rank?: number | null
  keyword_rank?: number | null
  rank: number
}

export interface Source extends RetrievedChunk {
  label: string
  cited: boolean
  excerpt: string
  tokens_estimate: number
  truncated: boolean
  document_exists?: boolean
}

export interface TraceStage {
  key: string
  label: string
  status: 'completed' | 'skipped' | 'failed' | 'stopped'
  duration_ms: number | null
  input?: unknown
  output?: unknown
  error?: string | null
}

export interface RAGResult {
  answer: string
  grounded: boolean
  insufficient_context: boolean
  llm_called: boolean
  model: string | null
  fallback_used: boolean
  sources: Source[]
  citations: { cited: string[]; invalid_removed: string[]; validity: number | null }
  original_query: string
  rewritten_query: string | null
  retrieval: {
    mode: RetrievalMode
    chunk_count: number
    candidates_considered: number
    filtered_by_threshold: number
    avg_similarity: number | null
    top_similarity: number | null
    timings_ms: Record<string, number>
  }
  context: { text: string; tokens_estimate: number }
  timings_ms: { retrieval: number; preparation: number; generation: number; total: number }
  usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
  trace: TraceStage[]
  cached?: boolean
  stopped?: boolean
}

export interface Message {
  id: string
  conversation_id: string
  role: 'user' | 'assistant'
  content: string
  created_at: string
  sources?: Source[]
  citations?: RAGResult['citations']
  retrieval?: RAGResult['retrieval']
  timings_ms?: RAGResult['timings_ms']
  usage?: RAGResult['usage']
  model?: string | null
  grounded?: boolean
  insufficient_context?: boolean
  llm_called?: boolean
  rewritten_query?: string | null
  stopped?: boolean
  feedback?: 'up' | 'down' | null
  bookmark_id?: string | null
}

export interface Conversation {
  id: string
  title: string
  knowledge_base_id: string
  knowledge_base_name?: string | null
  knowledge_base_exists?: boolean
  model?: string | null
  message_count: number
  created_at: string
  updated_at: string
  messages?: Message[]
}

export interface ModelInfo {
  id: string
  available: boolean
  verified: boolean
  default: boolean
  context_window?: number | null
}

export interface Notification {
  id: string
  type: string
  title: string
  message: string
  link?: string | null
  read: boolean
  created_at: string
}

export interface Bookmark {
  id: string
  message_id: string
  conversation_id: string
  conversation_title?: string | null
  question?: string | null
  content: string
  sources: Source[]
  model?: string | null
  note: string
  created_at: string
}

export interface UserSettings {
  theme: 'dark' | 'light' | 'system'
  default_model: string | null
  default_retrieval_mode: RetrievalMode
  default_top_k: number
  default_threshold: number
  default_temperature: number
  default_knowledge_base_id: string | null
  chat: { show_sources_panel: boolean; rewrite_follow_ups: boolean; send_with_enter: boolean }
  notifications: { indexing: boolean; evaluation: boolean; account: boolean }
  privacy: { store_query_text_in_analytics: boolean }
}

export interface RagConfig {
  defaults: {
    top_k: number
    threshold: number
    chunk_size: number
    chunk_overlap: number
    max_context_tokens: number
    max_output_tokens: number
    mode: RetrievalMode
    temperature: number
  }
  embedding_model: string
  embedding_dimension: number | null
  similarity_metric: string
  reranker_model: string
  default_system_prompt: string
  guardrails: string
  groq_configured: boolean
  privacy_notice: string
  limits: { max_upload_mb: number; max_files_per_upload: number }
}
