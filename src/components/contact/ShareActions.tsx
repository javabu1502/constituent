'use client';

import { SocialShare } from '@/components/ui/SocialShare';
import { contactSendCopy } from '@/lib/copy/contact-send';

interface ShareActionsProps {
  lang?: 'en' | 'es';
  shareId: string;
  repName: string;
  issue: string;
}

export function ShareActions({ shareId, repName, issue, lang }: ShareActionsProps) {
  const c = contactSendCopy(lang);
  return (
    <div className="mt-6">
      <SocialShare
        url={`https://www.mydemocracy.app/share/${shareId}`}
        text={c.shareText(repName, issue)}
        title={c.shareTitle}
        prompt={c.sharePrompt}
        lang={lang}
      />
    </div>
  );
}
