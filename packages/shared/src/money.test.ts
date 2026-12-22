import { describe, expect, it } from "vitest";
import { formatMinor, parseMajorInput, parseMinor, sumMinor } from "./money.js";
import { buildPostings, postingsNetMinor, transferPreservesCapital } from "./journal.js";
import { calculateInsuranceGroups } from "./insurance.js";
import { annualIncomeMinor, weightedRateBps } from "./rates.js";

describe("money", () => {
  it("parses and formats minor units without floating point", () => {
    expect(parseMinor("140000050")).toBe(140000050n);
    expect(formatMinor(140000050n)).toBe("1 400 000,50");
    expect(parseMajorInput("1 400 000,50")).toBe(140000050n);
    expect(sumMinor([1n, 2n, 3n])).toBe(6n);
  });
});

describe("journal postings", () => {
  it("internal transfer nets to zero", () => {
    const postings = buildPostings({
      type: "INTERNAL_TRANSFER",
      sourceAccountId: "a",
      destinationAccountId: "b",
      amountMinor: 100_000_000n,
      currency: "RUB",
    });
    expect(postingsNetMinor(postings)).toBe(0n);
    expect(transferPreservesCapital(postings)).toBe(true);
  });

  it("expected interest is not a posting", () => {
    expect(annualIncomeMinor(100_000_000n, 1200)).toBe(12_000_000n);
  });

  it("weighted rate uses integer balances", () => {
    expect(
      weightedRateBps([
        { balanceMinor: 100n, rateBps: 1000 },
        { balanceMinor: 300n, rateBps: 2000 },
      ]),
    ).toBe(1750);
  });
});

describe("insurance", () => {
  it("groups by owner and legal entity, not by product", () => {
    const groups = calculateInsuranceGroups([
      {
        ownerId: "o1",
        legalEntityId: "bank-a",
        bankId: "b1",
        accountId: "d1",
        currency: "RUB",
        balanceMinor: 100_000_000n,
        accruedInterestMinor: 1_000_000n,
        expectedIncomeMinor: 0n,
        insuranceLimitMinor: 140_000_000n,
        depositInsurance: true,
      },
      {
        ownerId: "o1",
        legalEntityId: "bank-a",
        bankId: "b1",
        accountId: "d2",
        currency: "RUB",
        balanceMinor: 50_000_000n,
        accruedInterestMinor: 0n,
        expectedIncomeMinor: 0n,
        insuranceLimitMinor: 140_000_000n,
        depositInsurance: true,
      },
      {
        ownerId: "o2",
        legalEntityId: "bank-a",
        bankId: "b1",
        accountId: "d3",
        currency: "RUB",
        balanceMinor: 50_000_000n,
        accruedInterestMinor: 0n,
        expectedIncomeMinor: 0n,
        insuranceLimitMinor: 140_000_000n,
        depositInsurance: true,
      },
    ]);
    const owner1 = groups.find((group) => group.ownerId === "o1");
    const owner2 = groups.find((group) => group.ownerId === "o2");
    expect(owner1?.currentBaseMinor).toBe(151_000_000n);
    expect(owner1?.currentExcessMinor).toBe(11_000_000n);
    expect(owner2?.currentExcessMinor).toBe(0n);
  });
});
