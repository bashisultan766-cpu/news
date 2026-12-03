/**
 * Story resolution for revamps.
 *
 * The newsroom renders every research message, so a card can stay on screen
 * long after `latestStories` has moved to a newer run. Resolve the requested
 * story from the whole persisted session — latest stories, every research run
 * and every research message — before rejecting the request.
 */

import type { NewsChatSession, NewsStory } from "@/lib/news/types";

export type StorySelector = {
  storyId?: string;
  rank?: number;
};

function match(stories: readonly NewsStory[], selector: StorySelector): NewsStory | undefined {
  if (selector.storyId) return stories.find((story) => story.id === selector.storyId);
  if (selector.rank !== undefined) return stories.find((story) => story.rank === selector.rank);
  return undefined;
}

export function findChatStory(chat: NewsChatSession, selector: StorySelector): NewsStory | undefined {
  const buckets: readonly NewsStory[][] = [
    chat.latestStories,
    ...chat.runs.map((run) => run.stories),
    ...chat.messages
      .slice()
      .reverse()
      .map((message) => message.stories ?? []),
  ];
  for (const stories of buckets) {
    const found = match(stories, selector);
    if (found) return found;
  }
  return undefined;
}
