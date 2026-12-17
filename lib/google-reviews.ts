import "server-only";
import { cache } from "react";
import {
  FALLBACK_GOOGLE_REVIEWS,
  GOOGLE_REVIEWS_REVALIDATE_SECONDS,
  normalizePlacesPayload,
  type GoogleReviewsData,
  type LiveRating,
} from "@/lib/google-reviews-shared";

export type { GoogleReview, GoogleReviewsData, LiveRating } from "@/lib/google-reviews-shared";
export {
  aggregateRatingJsonLd,
  FALLBACK_GOOGLE_REVIEWS,
  formatGoogleRating,
  formatGoogleReviewCount,
} from "@/lib/google-reviews-shared";

const PLACES_FIELD_MASK = "rating,userRatingCount,reviews";

/**
 * SOS Plumbing and Air's Place ID, verified 2026-12-17: the homepage
 * "leave a review" link (https://g.page/r/CUVYr3DJoTqZEBM/review) redirects
 * to placeid=ChIJIZ4geMlV24ARRVivcMmhOpk. Set this as GOOGLE_PLACE_ID.
 * It is not used as a silent default — a missing Place ID falls back so the
 * site never queries an unintended listing.
 */
export const SOS_GOOGLE_PLACE_ID = "ChIJIZ4geMlV24ARRVivcMmhOpk";

function configuredPlaceId(): string | null {
  const raw = process.env.GOOGLE_PLACE_ID?.trim();
  if (!raw) return null;
  const placeId = raw.replace(/^places\//, "");
  return placeId.length > 0 ? placeId : null;
}

async function loadGoogleReviews(): Promise<GoogleReviewsData> {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY?.trim();
  const placeId = configuredPlaceId();
  if (!apiKey || !placeId) return FALLBACK_GOOGLE_REVIEWS;

  try {
    const res = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
      headers: {
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": PLACES_FIELD_MASK,
        Accept: "application/json",
      },
      next: { revalidate: GOOGLE_REVIEWS_REVALIDATE_SECONDS },
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) return FALLBACK_GOOGLE_REVIEWS;
    return normalizePlacesPayload(await res.json());
  } catch {
    return FALLBACK_GOOGLE_REVIEWS;
  }
}

/** One cached read of rating, review count, and up to five latest Google reviews. */
export const getGoogleReviews = cache(loadGoogleReviews);

export async function getLiveRating(): Promise<LiveRating> {
  const { rating, reviewCount } = await getGoogleReviews();
  return { rating, reviewCount };
}
