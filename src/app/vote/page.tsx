import type { Metadata } from 'next';
import VoteClient from '@/components/vote/VoteClient';

export const metadata: Metadata = {
  title: 'Your Voting Guide | Register, Deadlines & Polling Places | My Democracy',
  description:
    'Check your registration, find your polling place, and see election dates and voting rules for your state.',
  alternates: {
    canonical: 'https://www.mydemocracy.app/vote',
  },
  openGraph: {
    title: 'Your Voting Guide | My Democracy',
    description:
      'Check registration, find polling places, view election dates, and understand voting rules for all 50 states.',
    type: 'website',
    images: [{ url: '/og-image.png', width: 1200, height: 630 }],
  },
};

export default function VotePage() {
  return <VoteClient />;
}
