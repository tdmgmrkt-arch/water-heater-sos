import { Hero as HeroMobile } from "@/components/home/Hero";
import { HeroFullBleed } from "@/components/home/HeroFullBleed";
import { ServiceCards } from "@/components/home/ServiceCards";
import { HvacServiceCards } from "@/components/home/HvacServiceCards";
import { PlumbingServiceCards } from "@/components/home/PlumbingServiceCards";
import { WhyChooseUs } from "@/components/home/WhyChooseUs";
import { Reviews } from "@/components/home/Reviews";
import { TrustedBrands } from "@/components/home/TrustedBrands";
import { FAQ } from "@/components/home/FAQ";

export default function HomePage() {
  return (
    <>
      <div className="lg:hidden">
        <HeroMobile />
      </div>
      <div className="hidden lg:block">
        <HeroFullBleed />
      </div>
      <PlumbingServiceCards />
      <HvacServiceCards />
      <ServiceCards />
      <WhyChooseUs />
      <Reviews />
      <TrustedBrands />
      <FAQ />
    </>
  );
}
