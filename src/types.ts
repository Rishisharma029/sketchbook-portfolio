export type ActiveSection =
  | 'terms' | 'privacy' | 'rights'
  | 'collections'
  | 'about'
  | 'cv'
  | 'sketchbooks'
  | 'commissions';

export type PageMode = 'spread' | 'single';

export interface SketchbookPage {
  imageId?: string;
  id: string;
  imageUrl: string;
  imageKey?: string;
  mode: PageMode;
  rotation: number;
  fit?: 'cover' | 'contain'; // 'cover' fills page uniformly edge-to-edge (default)
  scale?: number; // 1.0 – 2.2 fine zoom adjustment
  posX?: number; // 0 – 100 object-position X %
  posY?: number; // 0 – 100 object-position Y %
  caption?: string;
  date?: string;
  createdAt: number;
}

export interface Sketchbook {
  platformId?: string;
  accountId?: string;
  coverImageId?: string;
  id: string;
  slug?: string; // clean URL slug for direct sharing e.g. "usa-istanbul-budapest-vienna"
  title: string;
  subtitle: string;
  year?: string;
  coverUrl: string;
  coverKey?: string;
  artistUsername?: string;
  purchasePrice?: number | null;
  savePrice?: number | null;
  coverColor?: string;
  coverInk?: string;
  coverRotation?: number;
  paperNote?: string;
  pages: SketchbookPage[];
  pageCount?: number; // server-reported count even when locked pages are omitted
  description?: string;
  lockMode?: 'partial' | 'complete'; // 'partial' = public read-only (default), 'complete' = owner only
  locked?: boolean;
  canEdit?: boolean; // Session permission supplied by the Worker
  createdAt: number;
}

export interface Artwork {
  createdAt?: number;
  imageId?: string;
  bookSlug?: string;
  id: string;
  title: string;
  year: string;
  medium: string;
  dimensions: string;
  imageUrl: string;
  collectionId: string;
  status?: 'Available' | 'Sold' | 'Private collection';
  notes?: string;
}

export interface Collection {
  id: string;
  title: string;
  year: string;
  description: string;
  artworks: Artwork[];
}

export interface CVEntry {
  id: string;
  year: string;
  text: string;
  location?: string;
}

export interface CVSection {
  id: string;
  heading: string;
  entries: CVEntry[];
}

export interface SiteProfile {
  artistName: string;
  location: string;
  email: string;
  instagramHandle: string;
  instagramUrl: string;
  aboutHeadline: string;
  aboutParagraphs: string[];
  aboutPhotoUrl: string;
  commissionsStatus: string;
  commissionsIntro: string;
  commissionsNotes: string[];
  newsletterText: string;
}

export interface CommissionInquiry {
  id: string;
  name: string;
  email: string;
  sizeOrType: string;
  message: string;
  createdAt: number;
}

export interface PortfolioData {
  version: number;
  profile: SiteProfile;
  sketchbooks: Sketchbook[];
  collections: Collection[];
  cv: CVSection[];
  newsletterSubscribers: string[];
  inquiries: CommissionInquiry[];
  visitorMode: boolean;
}
