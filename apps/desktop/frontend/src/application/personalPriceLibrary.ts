export interface CopyFilter {
  city?: string | null;
  userCategory?: string | null;
  userType?: string | null;
  voltageLevel?: string | null;
  billingMode?: string | null;
  taxIncluded?: boolean | null;
}

export interface SelectedFormalRecord {
  catalogType: "tou-plans" | "proxy-tariffs";
  releaseId: string;
  month: string;
}

export interface CopyPriceLibraryRequest {
  sourcePackageId: string;
  regionObjectId: string;
  priceAreaObjectId: string;
  year: number;
  month: string | null;
  displayName: string;
  filter: CopyFilter;
  selected: SelectedFormalRecord[];
}

export interface PersonalPriceRecord {
  catalogType: SelectedFormalRecord["catalogType"];
  month: string;
  sourceRelease: Record<string, any>;
  data: Record<string, any>;
}

export interface PersonalPriceCopy {
  copyId: string;
  revision: number;
  displayName: string;
  sourcePackageId: string;
  regionObjectId: string;
  priceAreaObjectId: string;
  filter: CopyPriceLibraryRequest;
  records: PersonalPriceRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface PersonalPriceLibraryPort {
  copy(request: CopyPriceLibraryRequest): Promise<PersonalPriceCopy>;
  list(): Promise<PersonalPriceCopy[]>;
  read(copyId: string): Promise<PersonalPriceCopy | null>;
  save(copyId: string, expectedRevision: number, displayName: string, records: PersonalPriceRecord[]): Promise<PersonalPriceCopy>;
  delete(copyId: string, expectedRevision: number): Promise<void>;
}
