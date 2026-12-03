import type { Metadata } from "next";
import NewsStudio from "@/components/news/NewsStudio";

export const metadata: Metadata = {
  title: "News Revamp Agent — Brand Forge",
  description:
    "Verified multi-region news research, editorial rewrites and freshly generated cover and inline visuals.",
};

export default function NewsRevampPage() {
  return <NewsStudio />;
}
