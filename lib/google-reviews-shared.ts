/**
 * Shared Google review contract. Safe to import from client components.
 * Live fetching lives in lib/google-reviews.ts and never ships the API key.
 */

export const GOOGLE_REVIEWS_REVALIDATE_SECONDS = 21_600;

export type GoogleReview = {
  authorName: string;
  authorPhotoUrl?: string;
  authorUrl?: string;
  rating: number;
  text: string;
  relativeTime?: string;
  publishTime?: string;
};

export type GoogleReviewsData = {
  rating: number;
  reviewCount: number;
  reviews: GoogleReview[];
  /** "live" after a successful Places response; "fallback" when the key, Place ID, or request fails. */
  source: "live" | "fallback";
};

export type LiveRating = {
  rating: number;
  reviewCount: number;
};

/**
 * Verified against the SOS Plumbing and Air Google Business Profile
 * (4.9 stars, 845 reviews) on 2026-12-17. Used only when the Places API
 * key or Place ID is missing, or when Google does not return a usable value.
 */
export const FALLBACK_GOOGLE_REVIEWS: GoogleReviewsData = {
  rating: 4.9,
  reviewCount: 845,
  reviews: [],
  source: "fallback",
};

type PlacesAuthor = {
  displayName?: string;
  uri?: string;
  photoUri?: string;
};

type PlacesReview = {
  rating?: number;
  relativePublishTimeDescription?: string;
  publishTime?: string;
  text?: { text?: string };
  originalText?: { text?: string };
  authorAttribution?: PlacesAuthor;
};

export function formatGoogleRating(rating: number): string {
  return rating.toFixed(1);
}

export function formatGoogleReviewCount(reviewCount: number): string {
  return reviewCount.toLocaleString("en-US");
}

export function aggregateRatingJsonLd(data: Pick<GoogleReviewsData, "rating" | "reviewCount">) {
  return {
    "@type": "AggregateRating" as const,
    ratingValue: formatGoogleRating(data.rating),
    reviewCount: String(data.reviewCount),
    bestRating: "5",
    worstRating: "1",
  };
}

function pickRating(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 5) {
    return FALLBACK_GOOGLE_REVIEWS.rating;
  }
  return value;
}

function pickCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return FALLBACK_GOOGLE_REVIEWS.reviewCount;
  }
  return Math.round(value);
}

function httpsUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length === 0 || value.length > 2000) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function normalizeReviews(raw: unknown): GoogleReview[] {
  if (!Array.isArray(raw)) return [];

  const reviews: GoogleReview[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const review = item as PlacesReview;
    const text = review.text?.text?.trim() || review.originalText?.text?.trim() || "";
    if (!text) continue;

    const rating =
      typeof review.rating === "number" &&
      Number.isFinite(review.rating) &&
      review.rating >= 1 &&
      review.rating <= 5
        ? review.rating
        : 5;

    const authorName = review.authorAttribution?.displayName?.trim() || "Google reviewer";
    reviews.push({
      authorName,
      authorPhotoUrl: httpsUrl(review.authorAttribution?.photoUri),
      authorUrl: httpsUrl(review.authorAttribution?.uri),
      rating,
      text,
      relativeTime: review.relativePublishTimeDescription?.trim() || undefined,
      publishTime: review.publishTime?.trim() || undefined,
    });

    if (reviews.length >= 5) break;
  }

  return reviews;
}

/** Turn a Places API (New) place resource into the site's review snapshot. */
export function normalizePlacesPayload(payload: unknown): GoogleReviewsData {
  const record =
    payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};

  return {
    rating: pickRating(record.rating),
    reviewCount: pickCount(record.userRatingCount),
    reviews: normalizeReviews(record.reviews),
    source: "live",
  };
}
