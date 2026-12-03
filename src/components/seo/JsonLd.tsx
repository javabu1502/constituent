import { safeJsonLd } from '@/lib/weigh-in-seo';

/** A JSON-LD script tag with the data escaped so it cannot close the tag. */
export function JsonLd({ data }: { data: unknown }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(data) }} />;
}
