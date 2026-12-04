export type ChannelProvider = 'telegram' | 'whatsapp';

export type AiKeyPolicy = 'PLATFORM' | 'USER_BYOK' | 'HYBRID';

export type AiKeyMode = 'PLATFORM' | 'USER_BYOK';

export type ChannelMessageType = 'text' | 'audio' | 'image' | 'pdf' | 'command';

export interface IncomingMedia {
  mimeType: string;
  base64: string;
  fileName?: string;
}

export interface IncomingChannelMessage {
  provider: ChannelProvider;
  externalChatId: string;
  externalUsername?: string;
  text?: string;
  media?: IncomingMedia;
  messageType: ChannelMessageType;
  callbackAction?: string;
}

export interface ReplyActionButton {
  label: string;
  action: string;
}

export interface OutgoingChannelReply {
  text: string;
  buttons?: ReplyActionButton[];
}

export interface PendingTransactionPayload {
  description: string;
  amount: number;
  type: 'INCOME' | 'EXPENSE';
  date: string; // YYYY-MM-DD
  status: 'PAID' | 'PENDING';
  categoryId: string | null;
  categoryName: string;
  accountId: string;
  accountName: string;
  paymentMethodId: string | null;
  paymentMethodName: string | null;
  observation?: string | null;
  sourceMessageType: ChannelMessageType;
}
