/**
 * Response values emitted by the feedback surveys.
 *
 * - 'good' / 'fine' / 'bad' map to the positive/neutral/negative answers
 * - 'dismissed' means the survey was closed without a rating
 *
 * SkillImprovementSurvey only emits 'good' (apply) or 'dismissed' (skip);
 * the session survey uses the full scale.
 */
export type FeedbackSurveyResponse = 'dismissed' | 'bad' | 'fine' | 'good'
