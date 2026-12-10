/**
 * Core TypeScript interfaces for Constituent
 */

// Address types
export interface Address {
  street: string;
  city: string;
  state: string;
  zip: string;
}

// Geocoded address with district info
export interface GeocodedAddress extends Address {
  stateCode: string;
  congressionalDistrict: string;
  stateUpperDistrict?: string;
  stateLowerDistrict?: string;
}

// Official - supports federal, state, and local legislators
export interface Official {
  id: string;
  name: string;
  lastName?: string;
  stafferFirstName?: string;
  stafferLastName?: string;
  title: string;
  level: 'federal' | 'state' | 'local';
  chamber?: 'senate' | 'house' | 'upper' | 'lower';
  party: string;
  state: string;
  district?: string;
  phone?: string;
  email?: string;
  website?: string;
  contactForm?: string;
  /** Said plainly when the form is not that official's own. */
  contactFormNote?: string;
  photoUrl?: string;
  office?: string;
  senateClass?: number;  // Senate class (1, 2, or 3)
  termEnd?: string;      // Term end date (e.g., "2027-01-03")
  socialMedia?: {
    twitter?: string;
    facebook?: string;
    instagram?: string;
  };
}

// Local official from Google Civic Information API
export type JurisdictionLevel = 'county' | 'city' | 'school_district' | 'special_district' | 'other';

export interface LocalOfficial extends Official {
  officeName: string;
  divisionId: string;
  jurisdiction: string;
  jurisdictionLevel: JurisdictionLevel;
}

// Lookup result with officials
export interface LookupResult {
  officials: Official[];
  address: GeocodedAddress;
  /** The street could not be placed at all, so only senators are listed and
   *  congressional delivery is withheld. */
  warning?: string;
  /** The district resolved but no House member is on file for it. Senators
   *  are unaffected and congressional delivery stays open for them. */
  houseWarning?: string;
}

// Topic types (for predefined topic grid - kept for backwards compatibility)
export interface Topic {
  id: string;
  label: string;
  description: string;
  icon?: string;
}

// Message generation types
export interface GenerateMessageRequest {
  official: {
    name: string;
    lastName?: string;
    title: string;
    party: string;
    state: string;
    district?: string | null;
    stafferFirstName?: string;
    stafferLastName?: string;
  };
  userName: string;
  issue: string;
  ask: string;
  personalWhy?: string;
}

export interface GeneratedMessage {
  subject: string;
  body: string;
}

export interface GenerateMessageResponse {
  message: GeneratedMessage;
}

// API response types
export interface RepresentativesResponse {
  officials: Official[];
  address: GeocodedAddress;
  warning?: string;
}

export interface ApiError {
  error: string;
  code?: string;
}

// Contact flow types
export type ContactStep =
  | 'address'
  | 'representative'
  | 'topic'
  | 'message'
  | 'send';

export interface ContactFlowState {
  step: ContactStep;
  address?: Address;
  officials?: Official[];
  selectedReps?: Official[];
  userName?: string;
  issue?: string;
  ask?: string;
  personalWhy?: string;
  messages?: Record<string, GeneratedMessage>;
}

// User profile with saved address and cached representatives
export interface Profile {
  id: string;
  user_id: string;
  name: string | null;
  street: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  representatives: Official[] | null;
  local_officials: LocalOfficial[] | null;
  created_at: string;
  updated_at: string;
}

// Bill action timeline
export interface BillAction {
  description: string;
  date: string;
  classification: string[];
}

// Feed types
export interface FeedArticle {
  title: string;
  link: string;
  source: string;
  pubDate: string;
  subtopic: string;
}

export interface FeedBill {
  type: 'bill';
  bill_number: string;
  title: string;
  description: string;
  sponsor_name: string;
  sponsors: string[];
  date: string;
  status: string;
  last_action: string;
  last_action_date: string;
  policy_area: string;
  committee: string;
  bill_url: string;
  rep_id: string;
  level: 'federal' | 'state';
  sponsorship_type?: 'sponsored' | 'cosponsored';
  actions?: BillAction[];
}

export interface RepNewsArticle {
  type: 'news';
  title: string;
  link: string;
  source: string;
  pubDate: string;
  rep_name: string;
  rep_id: string;
  level: 'federal' | 'state' | 'local';
}

export interface RepVote {
  type: 'vote';
  roll_number: string;
  question: string;
  description: string;
  result: string;
  date: string;
  rep_position: 'Yea' | 'Nay' | 'Not Voting' | 'Present' | string;
  bill_number?: string;
  bill_title?: string;
  congress: number;
  chamber: 'Senate' | 'House';
  vote_url: string;
  rep_id: string;
  rep_name: string;
  level: 'federal' | 'state';
  // Vote count fields (when available from detail endpoints)
  yea_count?: number;
  nay_count?: number;
  not_voting_count?: number;
  present_count?: number;
}

export type RepFeedItem = FeedBill | RepNewsArticle | RepVote;

export interface RepFeedResponse {
  items: RepFeedItem[];
  votes: RepVote[];
  reps: { id: string; name: string; level: 'federal' | 'state' | 'local'; party: string; title: string; state?: string }[];
  userIssues: string[];
}

export interface IssueFeedItem {
  type: 'issue-news' | 'issue-bill';
  title: string;
  link: string;
  source?: string;
  pubDate?: string;
  date?: string;
  bill_number?: string;
  status?: string;
  policy_area: string;
  level: 'federal' | 'state';
  related_rep_names?: string[];
}

export interface IssueFeedResponse {
  issues: Record<string, IssueFeedItem[]>;
  userIssues: string[];
}

// FEC campaign finance types
export interface FecContributor {
  name: string;
  total: number;
  count: number;
}

export interface RepFinance {
  candidate_id: string;
  candidate_name: string;
  cycle: number;
  total_raised: number;
  individual_contributions: number;
  pac_contributions: number;
  total_disbursements: number;
  cash_on_hand: number;
  debt: number;
  top_contributors: FecContributor[];
  rep_id: string;
  rep_name: string;
  fec_url: string;
}

export interface RepFinanceResponse {
  finance: Record<string, RepFinance>; // keyed by rep_id
}

// Voting record types
export interface VotingSummary {
  total_votes: number;
  yea_votes: number;
  nay_votes: number;
  not_voting: number;
  present_votes: number;
  participation_rate: number;
}

export interface VotingRecordResponse {
  votes: RepVote[];
  summary: VotingSummary;
  total_available: number;
  data_source?: 'congress.gov' | 'openstates' | 'legiscan';
}

// Campaign types
export interface Campaign {
  id: string;
  creator_id: string;
  /** The organization that owns this campaign; creator_id stays the author. */
  org_user_id?: string | null;
  slug: string;
  headline: string;
  description: string;
  issue_area: string;
  issue_subtopic: string | null;
  /** 'local' means a city or county body: a council, a planning commission. */
  target_level: 'federal' | 'state' | 'both' | 'local';
  /** User/advocacy campaigns are directional (one way); null for neutral official weigh-ins + storytelling. */
  direction?: 'support' | 'oppose' | null;
  message_template: string | null;
  talking_points_coverage?: 'all' | 'fit' | null;
  /** Supporters can draft a post or video script after they act. Off by default. */
  social_toolkit?: boolean | null;
  /** One hashtag or handle the organization wants on every post. */
  social_tag?: string | null;
  social_draft_count?: number | null;
  social_share_count?: number | null;
  status: 'active' | 'paused' | 'archived';
  action_count: number;
  created_at: string;
  updated_at: string;
  // Optional related bill (federal or state)
  bill_level: 'federal' | 'state' | null;
  bill_state: string | null;
  bill_ref: string | null;
  bill_title: string | null;
  bill_url: string | null;
  // Campaign type + moderation/visibility (storytelling vs advocacy)
  /** 'signon' is a letter many people put their name to; see src/lib/signon.ts. */
  /** 'topic' is a campaign that only holds actions; every action is a child row. */
  campaign_type: 'advocacy' | 'storytelling' | 'signon' | 'topic';
  /** Sign-on letters only: the single letter signatories put their name to. */
  letter_body?: string | null;
  /** Language the participant-facing flows speak. Default 'en'. */
  language?: 'en' | 'es';
  visibility: 'public' | 'unlisted';
  approval_status: 'pending' | 'approved' | 'rejected';
  reviewed_by: string | null;
  approved_at: string | null;
  review_note: string | null;
  story_count: number;
  // Storytelling-only fields (null for advocacy)
  story_prompt: string | null;
  usage_statement: string | null;
  usage_tags: string[] | null;
  attribution_options: AttributionLevel[] | null;
  edit_revoke_policy: string | null;
  recipient_email: string | null;
  // Neutral framing: fair case for/against the campaign question
  case_for?: string | null;
  case_against?: string | null;
  // One credible source per side, labeled by lean/stance
  source_for_label?: string | null;
  source_for_url?: string | null;
  source_against_label?: string | null;
  source_against_url?: string | null;
  // Bill-specific campaigns: bill appears ONLY when is_bill_specific is true;
  // identifiers are stored dormant otherwise.
  // Curated My Democracy weigh-in (public/promoted) vs user-created (unlisted)
  is_official?: boolean;
  // Reader-poll aggregates (public; individual stances are never exposed)
  support_count?: number;
  oppose_count?: number;
  undecided_count?: number;
  is_bill_specific?: boolean;
  bill_congress?: number | null;
  bill_type?: string | null;
  bill_number?: string | null;
  // White-label branding (unlisted campaigns only)
  org_name?: string | null;
  org_url?: string | null;
  org_logo_url?: string | null;
  brand_color?: string | null;
  custom_domain?: string | null;
  /** https page on the org's own domain to send a supporter to after they act. */
  redirect_url?: string | null;
  /** One sentence saying what the official should do; null falls back to stage_goal. */
  ask?: string | null;
  /** Up to 3 optional, skippable questions asked after a story is written. */
  story_questions?: { id: string; text: string }[] | null;
  // Stage campaigns: one step of a parent initiative's legislative journey.
  parent_campaign_id?: string | null;
  stage_goal?: 'cosponsor' | 'committee' | 'floor_house' | 'floor_senate' | 'thank_you' | 'custom' | null;
  /** Targeting rule limiting which officials this campaign/action contacts.
   *  type 'committee' -> committee_id (+state for state committees);
   *  type 'officials' -> hand-picked list (ids matched against the
   *  participant's resolved reps); type 'party' -> party/chamber/level slice. */
  target_filter?: {
    type?: string;
    committee_id?: string;
    state?: string;
    officials?: { id: string; name: string; level: 'federal' | 'state'; state: string }[];
    party?: 'D' | 'R' | 'I';
    chamber?: 'house' | 'senate' | 'both';
    level?: 'federal' | 'state';
    /** Local campaigns: the body this is about, matched against Official.office.
     *  "Local" otherwise means the city, the county and the school board. */
    body?: string;
    /** Local campaigns: how the address in recipient_email is labelled. */
    contact_name?: string;
    contact_title?: string;
    /**
     * Published addresses for a body that is not in the officials roster,
     * e.g. a planning commission addressed by seat. Role addresses rather
     * than people, so they survive a change of commissioner.
     */
    recipients?: { name: string; title?: string; email: string }[];
    /** Write only to recipients + recipient_email, not to address-matched officials. */
    recipients_only?: boolean;
    /** Committee actions: 'always' (default) sends to the added addresses as well as to members; 'when_no_member' sends there only when none of the supporter's officials sit on the committee. */
    recipients_mode?: 'always' | 'when_no_member';
  } | null;
}

export type AttributionLevel = 'named' | 'first_name_only' | 'anonymous';

export interface Story {
  id: string;
  campaign_id: string;
  user_id: string;
  title: string | null;
  body: string;
  attribution_level: AttributionLevel;
  consent_at: string;
  consent_usage_snapshot: { usage_statement: string | null; granted_uses: string[] };
  status: 'active' | 'revoked';
  revoked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CampaignAction {
  id: string;
  campaign_id: string;
  participant_name: string;
  participant_state: string;
  participant_city: string;
  messages_sent: number;
  created_at: string;
}

// AI-generated bill summary
export interface BillSummary {
  summary: string;
  arguments_for: string;
  arguments_against: string;
  personal_relevance?: string;
  bill_number: string;
  generated_at: string;
}

// Lobbying data types (Senate LDA API)
export interface LobbyingIssueArea {
  issue_code: string;
  issue_name: string;
  total_income: number;
  filing_count: number;
}

export interface LobbyingClient {
  name: string;
  total_income: number;
  issue_areas: string[];
  filing_count: number;
}

export interface LobbyingFirm {
  name: string;
  filing_count: number;
  top_clients: string[];
  total_income: number;
}

export interface LobbyingFiling {
  client_name: string;
  registrant_name: string;
  issue_area: string;
  issue_code: string;
  income: number;
  description: string;
  filing_year: number;
  filing_period: string;
  filing_url: string;
}

export interface LobbyingConnection {
  organization: string;
  donated: number;
  lobbied_issues: string[];
  lobbying_income: number;
}

export interface LobbyingResponse {
  rep_id: string;
  rep_name: string;
  committees: string[];
  issue_areas: LobbyingIssueArea[];
  top_clients: LobbyingClient[];
  top_firms: LobbyingFirm[];
  recent_filings: LobbyingFiling[];
  lobbying_connections: LobbyingConnection[];
  quarters_covered: string[];
}

// District demographics (Census ACS data)
export interface DistrictDemographics {
  totalPopulation: number;
  medianIncome: number;
  medianAge: number;
  bachelorsPlusPercent: number;
  povertyRate: number;
  district: string;
  state: string;
  source: string;
  year: number;
}

// Track send event
export interface TrackSendRequest {
  recipientName: string;
  recipientOffice: string;
  topic: string;
  method: 'email' | 'phone' | 'web_form';
}

export interface TrackSendResponse {
  success: boolean;
  eventId: string;
}
