import type { ProductAccountStatus } from "../../application/productAccount";
import { invokeDesktopCommand } from "../../infrastructure/desktopBridge";
import type { ProposalCompany } from "./proposalModels";

export type PersonalCompanyDraft = Omit<ProposalCompany, "id" | "version">;
export interface PersonalCompany extends ProposalCompany { revision: number }

export const getAccountState = () => invokeDesktopCommand<ProductAccountStatus>("product_account_status");

export const personalCompanyPort = {
  list: (countryCode: string, accountEpoch: number) =>
    invokeDesktopCommand<PersonalCompany[]>("list_personal_proposal_companies", { countryCode, accountEpoch }),
  save: (
    countryCode: string, accountEpoch: number, companyId: string | null,
    expectedRevision: number | null, content: PersonalCompanyDraft,
  ) => invokeDesktopCommand<PersonalCompany>("save_personal_proposal_company",
    { countryCode, accountEpoch, companyId, expectedRevision, content }),
  remove: (countryCode: string, accountEpoch: number, companyId: string, expectedRevision: number) =>
    invokeDesktopCommand<void>("delete_personal_proposal_company", { countryCode, accountEpoch, companyId, expectedRevision }),
};
