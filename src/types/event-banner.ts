export type EventBannerStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";

export type EventBannerAudience = "ICS" | "CAMPUS_WIDE";

export type EventBanner = {
  eventId: string;
  orgName: string;
  title: string;
  bannerImageUrl: string;
  startsAt: string;
  endsAt: string;
  venue: string;
  audienceTag: EventBannerAudience;
  status: EventBannerStatus;
  is_public_banner: boolean;
  publishAt?: string;
  expireAt?: string;
  isPinned: boolean;
  sortOrder: number;
  updatedAt?: string;
};

export type PublicEventBanner = Pick<
  EventBanner,
  | "eventId"
  | "orgName"
  | "title"
  | "bannerImageUrl"
  | "startsAt"
  | "endsAt"
  | "venue"
  | "audienceTag"
> & {
  statusBadge: "UPCOMING" | "OPEN";
};
