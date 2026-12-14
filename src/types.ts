export type AgentTab = 'ads' | 'phones' | 'chat';

export interface DivarListing {
  id: string;
  adCode: string;
  adUrl: string;
  title: string;
  priceToman: number;
  unitLabel: string;
  city: string;
  neighborhood: string;
  postedAt: string;
  sellerName: string;
  phoneNumber: string;
  category: string;
  description: string;
  chatEnabled: boolean;
  verifiedSeller: boolean;
  isLiveUrl?: boolean;
}

export interface DivarAuthState {
  sessionId: string | null;
  authenticated: boolean;
  phoneMasked?: string;
}

export interface ChatSendResultItem {
  adCode: string;
  title: string;
  status: 'sent' | 'failed' | 'auth_expired';
  conversationId?: string;
  error?: string;
}

export interface ParsedIntent {
  action: 'search' | 'extract_phones' | 'analyze' | 'send_chat' | 'reply';
  searchQuery: string;
  city: string;
  requestedCount?: number;
  minPriceToman?: number;
  maxPriceToman?: number;
  wantsPhones: boolean;
  wantsChat: boolean;
  targetIndices?: number[];
  chatMessage?: string;
  replyText?: string;
}

export interface AgentExecutionResult {
  summary: string;
  searchQuery: string;
  targetCity: string;
  requestedActions: string[];
  suggestedChatTemplate: string;
  listings: DivarListing[];
  source?: 'live-divar';
  wantsPhones?: boolean;
  minPriceToman?: number;
  maxPriceToman?: number;
}

export interface BotChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  searchQuery?: string;
  city?: string;
  requestedCount?: number;
  listings?: DivarListing[];
  showPhones?: boolean;
  source?: 'live-divar';
  steps?: string[];
  suggestedChatTemplate?: string;
  analysisText?: string;
  needsDivarAuth?: boolean;
  pendingResumeLabel?: string;
  chatSendResults?: ChatSendResultItem[];
}
