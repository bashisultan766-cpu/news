import ChatStudio from "@/components/chat/ChatStudio";
import NewsStudio from "@/components/news/NewsStudio";

/** "news" builds open straight into the Newsroom & Revamp workspace. */
const isNewsMode = process.env.NEXT_PUBLIC_APP_MODE === "news";

export default function Home() {
  return isNewsMode ? <NewsStudio /> : <ChatStudio />;
}
