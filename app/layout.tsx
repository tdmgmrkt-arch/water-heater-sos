import type { Metadata } from "next";
import Script from "next/script";
import { Suspense } from "react";
import "./globals.css";
import { AttributionCapture } from "@/components/analytics/AttributionCapture";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { FloatingActions } from "@/components/FloatingActions";
import { AccessibilityWidget } from "@/components/AccessibilityWidget";
import { FooterCTAProvider } from "@/contexts/FooterCTAContext";
import { GoogleReviewsProvider } from "@/components/GoogleReviewsProvider";
import { getGoogleReviews } from "@/lib/google-reviews";

export const metadata: Metadata = {
  title: {
    default: "Water Heater, HVAC & Plumbing in the Inland Empire | SOS Plumbing and Air",
    template: "%s | SOS Plumbing and Air",
  },
  description: "The Inland Empire's licensed water heater, HVAC, and plumbing contractor. Water heater installation, AC repair, heating service, and 24/7 emergency plumbing. CA LIC# 1140776. Call (800) 697-4014.",
  keywords: ["HVAC contractor Inland Empire", "AC repair Riverside", "furnace repair", "water heater repair", "water heater installation", "tankless water heater", "plumbing services", "Inland Empire", "Riverside", "San Bernardino", "Lake Elsinore"],
  authors: [{ name: "SOS Plumbing and Air" }],
  creator: "SOS Plumbing and Air",
  publisher: "SOS Plumbing and Air",
  metadataBase: new URL("https://sosplumbingandair.com"),
  alternates: {
    canonical: "/",
    types: {
      "application/json": [
        { url: "/ai-actions.json", title: "SOS Plumbing and Air AI Service Menu" },
      ],
    },
  },
  openGraph: {
    type: "website",
    locale: "en_US",
    url: "https://sosplumbingandair.com",
    siteName: "SOS Plumbing and Air",
    title: "SOS Plumbing and Air — Water Heater, HVAC & Plumbing in the Inland Empire",
    description: "Licensed water heater, HVAC, and plumbing contractor serving Riverside and San Bernardino counties. Same-day service, 24/7 emergencies, upfront pricing.",
    images: [
      {
        url: "https://sosplumbingandair.com/sos-plumbing-and-air-service-van.webp",
        width: 1200,
        height: 630,
        alt: "SOS Plumbing and Air Service Van - Expert Water Heater Services",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "SOS Plumbing and Air",
    description: "Expert water heater services in the Inland Empire",
    images: ["https://sosplumbingandair.com/sos-plumbing-and-air-service-van.webp"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  verification: {
    google: "UcJ9BTMatAVBrk12EfnYd315YJcloEa9CX-kZHsbzsU",
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const googleReviews = await getGoogleReviews();

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "LocalBusiness",
        "@id": "https://sosplumbingandair.com/#organization",
        name: "SOS Plumbing and Air",
        url: "https://sosplumbingandair.com",
        telephone: "(800) 697-4014",
        email: "info@waterheatersos.com",
        address: {
          "@type": "PostalAddress",
          streetAddress: "571 Crane St, Unit H",
          addressLocality: "Lake Elsinore",
          addressRegion: "CA",
          postalCode: "92530",
          addressCountry: "US",
        },
        geo: {
          "@type": "GeoCoordinates",
          latitude: "33.6681",
          longitude: "-117.3273",
        },
        areaServed: [
          {
            "@type": "City",
            name: "Inland Empire",
          },
          {
            "@type": "City",
            name: "Redlands",
          },
          {
            "@type": "City",
            name: "Riverside",
          },
          {
            "@type": "City",
            name: "San Bernardino",
          },
        ],
        priceRange: "$$",
        image: "https://sosplumbingandair.com/sos-logo.webp",
        logo: "https://sosplumbingandair.com/sos-logo.webp",
        openingHours: "Mo-Su 00:00-23:59",
      },
      {
        "@type": "WebSite",
        "@id": "https://sosplumbingandair.com/#website",
        url: "https://sosplumbingandair.com",
        name: "SOS Plumbing and Air",
        publisher: {
          "@id": "https://sosplumbingandair.com/#organization",
        },
        potentialAction: {
          "@type": "SearchAction",
          target: "https://sosplumbingandair.com/?s={search_term_string}",
          "query-input": "required name=search_term_string",
        },
      },
      {
        "@type": "BreadcrumbList",
        "@id": "https://sosplumbingandair.com/#breadcrumb",
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: "Home",
            item: "https://sosplumbingandair.com",
          },
        ],
      },
    ],
  };

  return (
    <html lang="en">
      <head>
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap"
          rel="stylesheet"
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <Script id="google-tag-manager" strategy="afterInteractive">
          {`!function(){"use strict";function l(e){for(var t=e,r=0,n=document.cookie.split(";");r<n.length;r++){var o=n[r].split("=");if(o[0].trim()===t)return o[1]}}function s(e){return localStorage.getItem(e)}function u(e){return window[e]}function A(e,t){e=document.querySelector(e);return t?null==e?void 0:e.getAttribute(t):null==e?void 0:e.textContent}var e=window,t=document,r="script",n="dataLayer",o="https://ss.sosplumbingandair.com",a="",i="6wjvlklbskd",c="b=DQ9OJTgmQSYmOCI4Ll80UBJWQUxdTQgYWRgcERwHGRsGAh0FDQUIFw0ZXQEDBg%3D%3D",g="stapeUserId",v="",E="",d=!1;try{var d=!!g&&(m=navigator.userAgent,!!(m=new RegExp("Version/([0-9._]+)(.*Mobile)?.*Safari.*").exec(m)))&&16.4<=parseFloat(m[1]),f="stapeUserId"===g,I=d&&!f?function(e,t,r){void 0===t&&(t="");var n={cookie:l,localStorage:s,jsVariable:u,cssSelector:A},t=Array.isArray(t)?t:[t];if(e&&n[e])for(var o=n[e],a=0,i=t;a<i.length;a++){var c=i[a],c=r?o(c,r):o(c);if(c)return c}else console.warn("invalid uid source",e)}(g,v,E):void 0;d=d&&(!!I||f)}catch(e){console.error(e)}var m=e,g=(m[n]=m[n]||[],m[n].push({"gtm.start":(new Date).getTime(),event:"gtm.js"}),t.getElementsByTagName(r)[0]),v=I?"&bi="+encodeURIComponent(I):"",E=t.createElement(r),f=(d&&(i=8<i.length?i.replace(/([a-z]{8}$)/,"kp$1"):"kp"+i),!d&&a?a:o);E.async=!0,E.src=f+"/"+i+".js?"+c+v,null!=(e=g.parentNode)&&e.insertBefore(E,g)}();`}
        </Script>
      </head>
      <body className="antialiased">
        <noscript>
          <iframe
            src="https://ss.sosplumbingandair.com/ns.html?id=GTM-PBSQZB4X"
            height="0"
            width="0"
            style={{ display: "none", visibility: "hidden" }}
          />
        </noscript>
        <Suspense fallback={null}>
          <AttributionCapture />
        </Suspense>
        <GoogleReviewsProvider value={googleReviews}>
          <FooterCTAProvider>
            <Header />
            <main>{children}</main>
            <Footer />
            <FloatingActions />
            <AccessibilityWidget />
          </FooterCTAProvider>
        </GoogleReviewsProvider>
      </body>
    </html>
  );
}
