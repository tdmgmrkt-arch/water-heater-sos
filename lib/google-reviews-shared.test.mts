import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FALLBACK_GOOGLE_REVIEWS,
  aggregateRatingJsonLd,
  formatGoogleReviewCount,
  normalizePlacesPayload,
} from "./google-reviews-shared.ts";

test("fallback matches the current Google Business Profile", () => {
  assert.equal(FALLBACK_GOOGLE_REVIEWS.rating, 4.9);
  assert.equal(FALLBACK_GOOGLE_REVIEWS.reviewCount, 845);
  assert.equal(FALLBACK_GOOGLE_REVIEWS.source, "fallback");
  assert.deepEqual(FALLBACK_GOOGLE_REVIEWS.reviews, []);
  assert.notEqual(FALLBACK_GOOGLE_REVIEWS.reviewCount, 542);
});

test("normalizePlacesPayload keeps a valid Places response", () => {
  const data = normalizePlacesPayload({
    rating: 4.9,
    userRatingCount: 845,
    reviews: [
      {
        rating: 5,
        relativePublishTimeDescription: "a week ago",
        publishTime: "2026-12-10T00:00:00Z",
        text: { text: "  Same-day water heater replacement.  " },
        authorAttribution: {
          displayName: "Alex R.",
          uri: "https://maps.google.com/maps/contrib/1",
          photoUri: "https://lh3.googleusercontent.com/a/example",
        },
      },
      {
        text: { text: "" },
        originalText: { text: "Skipped because the visible text is empty and this is only original... wait it has original" },
      },
    ],
  });

  assert.equal(data.source, "live");
  assert.equal(data.rating, 4.9);
  assert.equal(data.reviewCount, 845);
  assert.equal(data.reviews.length, 2);
  assert.equal(data.reviews[0]?.authorName, "Alex R.");
  assert.equal(data.reviews[0]?.text, "Same-day water heater replacement.");
  assert.equal(data.reviews[0]?.authorPhotoUrl, "https://lh3.googleusercontent.com/a/example");
  assert.equal(data.reviews[1]?.authorName, "Google reviewer");
});

test("normalizePlacesPayload falls back field-by-field and drops unsafe reviews", () => {
  const data = normalizePlacesPayload({
    rating: 9,
    userRatingCount: 0,
    reviews: [
      { text: { text: "No photo scheme" }, authorAttribution: { photoUri: "http://insecure.example/a.jpg", uri: "javascript:alert(1)" } },
      { rating: 4, text: { text: "Kept" } },
      "not-a-review",
      { text: { text: "   " } },
    ],
  });

  assert.equal(data.rating, FALLBACK_GOOGLE_REVIEWS.rating);
  assert.equal(data.reviewCount, FALLBACK_GOOGLE_REVIEWS.reviewCount);
  assert.equal(data.reviews.length, 2);
  assert.equal(data.reviews[0]?.authorPhotoUrl, undefined);
  assert.equal(data.reviews[0]?.authorUrl, undefined);
  assert.equal(data.reviews[1]?.rating, 4);
});

test("normalizePlacesPayload caps the review list at five", () => {
  const reviews = Array.from({ length: 8 }, (_, index) => ({
    rating: 5,
    text: { text: `Review ${index + 1}` },
    authorAttribution: { displayName: `Person ${index + 1}` },
  }));

  const data = normalizePlacesPayload({ rating: 4.8, userRatingCount: 900.2, reviews });
  assert.equal(data.reviews.length, 5);
  assert.equal(data.reviewCount, 900);
  assert.equal(data.reviews[4]?.text, "Review 5");
});

test("aggregate rating schema uses the live numbers", () => {
  assert.deepEqual(aggregateRatingJsonLd({ rating: 4.9, reviewCount: 845 }), {
    "@type": "AggregateRating",
    ratingValue: "4.9",
    reviewCount: "845",
    bestRating: "5",
    worstRating: "1",
  });
  assert.equal(formatGoogleReviewCount(1845), "1,845");
});
