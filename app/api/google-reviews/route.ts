import { NextResponse } from "next/server";
import { getGoogleReviews } from "@/lib/google-reviews";

// Literal required by Next.js segment config. Keep in sync with
// GOOGLE_REVIEWS_REVALIDATE_SECONDS (6 hours) in lib/google-reviews-shared.ts.
export const revalidate = 21600;

export async function GET() {
  const { rating, reviewCount, reviews, source } = await getGoogleReviews();

  return NextResponse.json(
    { rating, reviewCount, reviews, source },
    {
      headers: {
        "Cache-Control": "public, s-maxage=21600, stale-while-revalidate=86400",
      },
    },
  );
}
