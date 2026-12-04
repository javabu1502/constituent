import { detectBillReferences } from '@/lib/bills';
import { fetchFederalBillDetails } from '@/lib/bill-detection';
import { assessFederalJurisdiction } from '@/lib/compliance/jurisdiction';

/**
 * The delivery-side federal-matter gate.
 *
 * The Senate told us it cannot receive mail that does not relate to it, and
 * losing delivery access over off-topic mail would cost every constituent
 * more than one undelivered letter. So a letter may be queued for platform
 * delivery to Congress (CWC or an office's web form, either chamber) only when
 * something marks it as a federal matter on POSITIVE evidence:
 *
 *  - campaign: an organization chose Congress for a federal bill or issue.
 *    The campaign row is read on the server; the client cannot assert this.
 *    A campaign that targets Congress with a STATE bill is blocked.
 *  - router: the /contact routing decision (src/lib/routing, `isFederalMatter`)
 *    says federal on positive evidence. The request may carry its `federal_basis`
 *    (`decision.basis`); otherwise the server asks the router itself.
 *
 * A missing, malformed or non-federal basis is NOT deliverable, and so is an
 * error while deciding. Nothing here ever throws.
 */
export interface FederalBasis {
  source: 'campaign' | 'router';
  /** Short machine-readable reason, e.g. `campaign:federal` or `jurisdiction:bill`. No personal data. */
  evidence: string;
}

export type FederalBlockCode =
  | 'bill_unconfirmed' | 'no_basis' | 'campaign_not_federal' | 'state_bill_campaign' | 'outside_federal' | 'error';

export type FederalGateResult =
  | { ok: true; basis: FederalBasis }
  | { ok: false; code: FederalBlockCode; detail: string };

export function isValidFederalBasis(b: unknown): b is FederalBasis {
  const x = b as Partial<FederalBasis> | null | undefined;
  return !!x && (x.source === 'campaign' || x.source === 'router')
    && typeof x.evidence === 'string' && x.evidence.trim().length > 0 && x.evidence.length <= 100;
}

/** Router bases that count as positive evidence. `none`, `model` alone and `demoted:not_federal` do not. */
export function isFederalRouterEvidence(evidence: string): boolean {
  return /^rule:.+/.test(evidence) || evidence === 'rule+double_check' || evidence === 'model+double_check';
}

export interface FederalGateInput {
  /** The campaign row, when the letter belongs to a campaign. */
  campaign: { target_level?: string | null; bill_level?: string | null } | null;
  /** True when the request named a campaign, so a missing row is not mistaken for /contact. */
  hasCampaignId: boolean;
  /** federal_basis from the request (the router), if any. Untrusted shape. */
  clientBasis?: unknown;
  /** The server's own router decision (router-basis.ts), computed by the caller when the client sent no usable basis. */
  routerBasis?: FederalBasis | null;
  issueText: string;
  subject?: string;
  message: string;
}

export function decideFederalMatter(input: FederalGateInput): FederalGateResult {
  try {
    if (input.hasCampaignId) {
      const c = input.campaign;
      if (!c) return { ok: false, code: 'error', detail: 'campaign row not found' };
      if (c.bill_level === 'state') return { ok: false, code: 'state_bill_campaign', detail: 'campaign targets Congress with a state bill' };
      if (c.target_level !== 'federal' && c.target_level !== 'both') {
        return { ok: false, code: 'campaign_not_federal', detail: `campaign target level is ${c.target_level ?? 'unset'}` };
      }
      return { ok: true, basis: { source: 'campaign', evidence: `campaign:${c.target_level}` } };
    }
    const client = isValidFederalBasis(input.clientBasis) && input.clientBasis.source === 'router' && isFederalRouterEvidence(input.clientBasis.evidence)
      ? input.clientBasis
      : null;
    const basis = client ?? (input.routerBasis && isValidFederalBasis(input.routerBasis) && isFederalRouterEvidence(input.routerBasis.evidence) ? input.routerBasis : null);
    if (!basis) return { ok: false, code: 'no_basis', detail: 'no positive evidence the matter is federal' };
    // An independent second look at the letter itself.
    if (assessFederalJurisdiction({ message: input.message, subject: input.subject }).outsideFederal) {
      return { ok: false, code: 'outside_federal', detail: 'the letter reads as a state or local matter' };
    }
    return { ok: true, basis };
  } catch (e) {
    return { ok: false, code: 'error', detail: (e as Error).message.slice(0, 100) };
  }
}

/** One structured line per block. No names, emails, addresses or letter text. */
export function logFederalBlock(code: FederalBlockCode, ctx: { channel: 'cwc' | 'webform'; campaign: boolean; office?: string | null }): void {
  console.warn('[cwc/federal-gate] blocked', JSON.stringify({ event: 'federal_gate_block', code, channel: ctx.channel, campaign: ctx.campaign, office: ctx.office ?? null }));
}

/**
 * A bill reference in the letter is confirmed federal by the bill lookup
 * (cached, else one Congress.gov call), never by its pattern. "S. 2619" reads
 * the same whether it is a Senate bill or a state senate bill, so a reference
 * that cannot be found in Congress.gov fails closed.
 *
 * Residual risk the lookup cannot remove: a state bill whose number also
 * exists in the current Congress ("S. 2619" in Massachusetts and in the
 * Senate) is found, so it is "confirmed". Only the router's context can tell
 * those apart.
 */
export async function confirmBillRefs(
  message: string,
  lookup: (type: string, number: string) => Promise<unknown | null> = fetchFederalBillDetails,
): Promise<FederalGateResult | null> {
  try {
    const refs = detectBillReferences(message).filter((r) => r.level === 'federal').slice(0, 3);
    for (const r of refs) {
      if (!(await lookup(r.type, r.number))) {
        return { ok: false, code: 'bill_unconfirmed', detail: `${r.type} ${r.number} was not found in Congress.gov` };
      }
    }
    return null;
  } catch (e) {
    return { ok: false, code: 'error', detail: (e as Error).message.slice(0, 100) };
  }
}

/** decideFederalMatter, then the bill confirmation for a /contact letter that cites a bill. */
export async function decideFederalMatterConfirmed(
  input: FederalGateInput,
  lookup?: Parameters<typeof confirmBillRefs>[1],
): Promise<FederalGateResult> {
  const r = decideFederalMatter(input);
  if (!r.ok || r.basis.source === 'campaign') return r;
  return (await confirmBillRefs(input.message, lookup)) ?? r;
}
