export interface AuthObject {
  accessToken: string
  refreshToken: string
  expiresAt: number
  invalidatesAt: number
}

export interface User {
  id: number
  phoneNumber: string
  createdAt: string
  updatedAt: string
  hapticsEnabled: boolean
  soundsEnabled: boolean
  name: string | null
  avatarUrl: string | null
  birthday: string | null
  achievementScore: number | null
  activityScore: number | null
  invited: boolean | null
  streak: number
}

export interface AbodeUser {
  id: number | null
  abodeId: number
  numberHash: string
  role: string
  nickname: string | null
  birthday: string | null
  userId: number | null
  name: string | null
  avatarUrl: string | null
  phoneNumber: string | null
  createdAt: string | null
  updatedAt: string | null
  score: number | null
}

export interface AbodeWithUsers {
  id: number
  name: string
  theme: string
  inviteCode: string | null
  icon: string | null
  widgetCount: number
  timezone: string | null
  createdAt: string
  updatedAt: string
  users: AbodeUser[]
  description: string | null
  score: number | null
  createdBy: number | null
  activityCount: number | null
  rankPercentile: number | null
  rank: number | null
}

export interface ChatMessageReaction {
  userId: number
  reaction: string
  metadata: string | null
}

export interface ChatMessage {
  uuid: string
  abodeId: number
  userId: number
  content: string
  blurhash: string | null
  createdAt: string
  widgetId: number | null
  activityType: string | null
  thumbnail: string | null
  attachment: string | null
  mentionedUserIds: number[]
  iconId: string | null
  type: string
  reactions: ChatMessageReaction[] | null
}

export interface WidgetTemplate {
  id: string
  name: string
  description: string
  subtitle: string
  icon: string | null
  canBeResized: boolean
  canBeRenamed: boolean
  canBeOpened: boolean
  canBeThemed: boolean
  singleActionPerUser: boolean
  isUnique: boolean
  spansBothColumnsDefault: boolean
  titleAlt: string
  howToUse: string
  minUserLimit: number | null
}

export interface Widget {
  id: number
  templateId: string
  abodeId: number
  title: string
  createdBy: number
  createdAt: string
  canBeResized: boolean
  canBeRenamed: boolean
  canBeThemed: boolean
  singleActionPerUser: boolean | null
  isUnique: boolean
  spansBothColumns: boolean
  scores: Array<{ userId: number; score: number; latest: number | null; streak: number }> | null
  stats: Array<{ key: string; value: number; updatedAt: string }> | null
  theme: number | null
}

export interface WidgetDataItem {
  id: number
  uuid: string
  type: string
  widgetId: number
  userId: number
  data: string | null
  updatedAt: string
  associatedContentUuid: string | null
}

export interface WidgetLayoutItem {
  widgetId: number
  offset: number
  column: string
}

export interface ServerErrorResponse {
  error: string
  message: string
  statusCode: number
  code: string | null
}
