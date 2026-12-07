import type { Metadata } from "next";
import NewsStudio from "@/components/news/NewsStudio";

export const metadata: Metadata = {
  title: "MailCall Newspaper — Editorial & Columnist Desk",
  description:
    "U.S. inmate newspaper research across Global, Urban, Spanish, and Sports editions with 8-point suitability verification and columnist revamps.",
};

export default function NewsRevampPage() {
  return <NewsStudio />;
}
