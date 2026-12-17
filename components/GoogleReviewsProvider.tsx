"use client";

import { createContext, useContext } from "react";
import {
  FALLBACK_GOOGLE_REVIEWS,
  type GoogleReviewsData,
} from "@/lib/google-reviews-shared";

const GoogleReviewsContext = createContext<GoogleReviewsData>(FALLBACK_GOOGLE_REVIEWS);

export function GoogleReviewsProvider({
  value,
  children,
}: {
  value: GoogleReviewsData;
  children: React.ReactNode;
}) {
  return <GoogleReviewsContext.Provider value={value}>{children}</GoogleReviewsContext.Provider>;
}

export function useGoogleReviews(): GoogleReviewsData {
  return useContext(GoogleReviewsContext);
}
