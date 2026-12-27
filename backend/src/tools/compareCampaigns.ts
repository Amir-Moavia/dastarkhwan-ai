import type { DatasetBundle } from "../types/data.js";
import type {
  CampaignSimulationResult,
  CompareCampaignsInput,
  CompareCampaignsOutput,
  EligibleCustomerCountSource,
} from "../types/agent.js";
import {
  calculateCampaignFinancials,
  validateAssumptionsStructure,
} from "./finance.js";
import { segmentCustomers } from "./segmentCustomers.js";

export function compareCampaigns(
  bundle: DatasetBundle,
  input: CompareCampaignsInput
): CompareCampaignsOutput {
  if (!input || !Array.isArray(input.candidates) || input.candidates.length < 2) {
    throw new Error("candidates must contain at least 2 campaign candidates for comparison");
  }

  const menuMap = new Map(bundle.menu.map((m) => [m.item_id, m]));
  const allItemIds = new Set<string>();
  const simulations: CampaignSimulationResult[] = [];

  for (const candidate of input.candidates) {
    if (!candidate.campaignId || !candidate.name) {
      throw new Error("Each campaign candidate must have campaignId and name");
    }

    const assumptionErrors = validateAssumptionsStructure(candidate.assumptions, menuMap);
    if (assumptionErrors.length > 0) {
      throw new Error(
        `Invalid assumptions for campaign ${candidate.campaignId}: ${assumptionErrors.join("; ")}`
      );
    }

    let eligibleCustomerCountSource: EligibleCustomerCountSource = "explicit_assumption";
    if (candidate.targetSegment) {
      const segResult = segmentCustomers(bundle, {
        referenceDate: candidate.assumptions.referenceDate,
      });
      const target = segResult.segments.find((s) => s.segment === candidate.targetSegment);
      if (!target) {
        throw new Error(`Unknown targetSegment: "${candidate.targetSegment}"`);
      }
      if (candidate.assumptions.eligibleCustomerCount !== target.customerCount) {
        throw new Error(
          `eligibleCustomerCount (${candidate.assumptions.eligibleCustomerCount}) does not match actual ${candidate.targetSegment} segment count (${target.customerCount}) for campaign ${candidate.campaignId}`
        );
      }
      eligibleCustomerCountSource = "verified_segment";
    }

    const { financials, menuItemsUsed, itemIds } = calculateCampaignFinancials(
      candidate.assumptions,
      menuMap
    );

    for (const id of itemIds) allItemIds.add(id);

    simulations.push({
      campaignId: candidate.campaignId,
      name: candidate.name,
      targetSegment: candidate.targetSegment,
      eligibleCustomerCountSource,
      assumptions: candidate.assumptions,
      pricingReference: {
        referenceDate: candidate.assumptions.referenceDate,
        menuItemsUsed,
      },
      projectedFinancials: financials,
      evidence: {
        itemIds,
        dateRanges: candidate.assumptions.simulationPeriod
          ? [candidate.assumptions.simulationPeriod]
          : undefined,
      },
    });
  }

  return {
    simulations,
    evidence: {
      itemIds: [...allItemIds],
    },
  };
}
