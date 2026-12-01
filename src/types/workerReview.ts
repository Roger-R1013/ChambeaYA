export interface WorkerReputation {
  completedServices: number
  ratingCount: number
  averageRating: number | null
  positivePercent: number | null
}

export interface PublicWorkerReview {
  id: string
  rating: number
  comment: string | null
  author_initial: string | null
  created_at: string
}

export type WorkerReviewCursor = Pick<PublicWorkerReview, 'id' | 'created_at'>
