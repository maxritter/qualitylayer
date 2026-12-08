export const SKILL_NAME = "ql-workflow"
export const ARTIFACT_NAME = "ql-artifact"
export const MANAGE_NAME = "ql-manage"
export const QUALITY_NAME = "ql-quality"
export const CHAT_NAME = "ql-chat"

export const QUALITYLAYER_SKILLS = [
  SKILL_NAME,
  ARTIFACT_NAME,
  MANAGE_NAME,
  QUALITY_NAME,
  CHAT_NAME,
] as const
export type QualityLayerSkill = (typeof QUALITYLAYER_SKILLS)[number]
