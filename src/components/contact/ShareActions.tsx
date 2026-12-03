'use client';

import { SocialShare } from '@/components/ui/SocialShare';

interface ShareActionsProps {
  shareId: string;
  repName: string;
  issue: string;
}

export function ShareActions({ shareId, repName, issue }: ShareActionsProps) {
  return (
    <div className="mt-6">
      <SocialShare
        url={`https://www.mydemocracy.app/share/${shareId}`}
        text={`I just wrote to ${repName} about ${issue}. You can write to yours:`}
        title="I wrote to my officials"
        prompt="Spread the word"
      />
    </div>
  );
}
