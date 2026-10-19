import { describe, expect, it } from "vitest";
import { DEFAULT_FEES } from "@/lib/domain/settings";
import { assessSource, checkUpdate, nextStates, orderEconomics, planFulfilment, sourceKind, type OrderLine, type SourceOption } from "@/lib/orders/fulfilment";

/** Checkpoint J: order → source → availability → economics → fulfilment, with eBay's dropshipping rule. */

const NOW = new Date("2026-10-19T12:00:00Z");
const at = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const fees = { ...DEFAULT_FEES, postageCostPerOrder: 1.2 };
const order = (over: Partial<OrderLine> = {}): OrderLine => ({ id: "s1", saleDate: at(1), orderRef: "10-11111-22222", itemId: "1234567890", sku: "B0STATUS41", title: "STATUS 4 Way Extension Lead", quantity: 2, unitPrice: 9.99, postageCharged: 0, totalPrice: 19.98, ebayFees: null, adFees: null, currency: "GBP", productId: "p1", dispatchedAt: null, ...over });
const wholesale: SourceOption = { supplier: "UK Electrical Wholesale", title: "STATUS 4 Way Socket Extension Lead 1m White", url: "https://ukelectrical.example/4ws1m20", supplierType: "wholesaler", dropship: false, stock: "in_stock", observedAt: at(1), unitPrice: 2.1, delivery: 0.4, deliveryDaysMax: 3, match: "IDENTICAL" };
const amazon: SourceOption = { supplier: "amazon.co.uk", title: "STATUS 4 Way Socket Extension Lead", url: "https://www.amazon.co.uk/dp/B0STATUS41", supplierType: null, dropship: null, stock: "unknown", observedAt: at(1), unitPrice: 6.5, delivery: null, deliveryDaysMax: null, match: "PRODUCT SOURCE PAGE" };

describe("sources", () => {
  it("wholesale, retail (by type, site or name) and unknown", () => {
    expect(sourceKind(wholesale)).toBe("wholesale");
    expect(sourceKind(amazon)).toBe("retail");
    expect(sourceKind({ supplier: "Argos", url: null, supplierType: null })).toBe("retail");
    expect(sourceKind({ supplier: "Shop", url: null, supplierType: "retailer" })).toBe("retail");
    expect(sourceKind({ supplier: "Acme Trade", url: "https://acme.example", supplierType: null })).toBe("unknown");
  });

  it("retail sources are reference prices only; out-of-stock and non-dropship limits are explicit", () => {
    const r = assessSource(amazon, NOW);
    expect(r.allowed).toBe(false);
    expect(r.notes.join(" ")).toMatch(/doesn't allow fulfilling an order by buying the item from another retailer/);
    const w = assessSource(wholesale, NOW);
    expect(w.allowed).toBe(true);
    expect(w.methods).toEqual(["supplier_to_me"]); // said it doesn't dropship
    expect(assessSource({ ...wholesale, dropship: true }, NOW).methods).toEqual(["supplier_to_buyer", "supplier_to_me"]);
    expect(assessSource({ ...wholesale, stock: "out_of_stock" }, NOW).allowed).toBe(false);
    expect(assessSource({ ...wholesale, observedAt: at(12) }, NOW).notes.join(" ")).toMatch(/12 days ago/);
    expect(assessSource({ ...wholesale, delivery: null }, NOW).notes.join(" ")).toMatch(/isn't assumed free/);
  });
});

describe("order economics", () => {
  it("revenue from the report is ACTUAL; supplier cost is an ESTIMATE until you enter what you paid", () => {
    const e = orderEconomics(order(), { method: "supplier_to_me", source: wholesale, record: null, fees });
    expect(e.revenue).toBe(19.98);
    expect(e.revenueBasis).toMatch(/ACTUAL/);
    expect(e.feesBasis).toMatch(/ESTIMATED/);
    expect(e.supplierCost).toBe(4.6); // 2 × 2.10 + 0.40 delivery
    expect(e.supplierBasis).toMatch(/ESTIMATED/);
    expect(e.postage).toBe(1.2);
    expect(e.profit).not.toBeNull();
    expect(e.actual).toBe(false);
    const real = orderEconomics(order({ ebayFees: 2.6, adFees: 0.4 }), { method: "supplier_to_me", source: wholesale, record: { state: "ordered", method: "supplier_to_me", supplier: "UK Electrical Wholesale", supplierRef: "PO-1", supplierCost: 5, updatedAt: at(0) }, fees });
    expect(real.fees).toBe(3);
    expect(real.supplierCost).toBe(5);
    expect(real.actual).toBe(true);
    expect(real.profit).toBeCloseTo(19.98 - 3 - 5 - 1.2, 2);
  });

  it("missing costs stay missing: no postage setting, no supplier price, own stock without a cost", () => {
    expect(orderEconomics(order(), { method: "supplier_to_me", source: wholesale, record: null, fees: DEFAULT_FEES }).profit).toBeNull();
    expect(orderEconomics(order(), { method: "supplier_to_me", source: { ...wholesale, delivery: null }, record: null, fees }).missing).toContain("supplier delivery charge");
    const own = orderEconomics(order(), { method: "own_stock", source: wholesale, record: null, fees });
    expect(own.profit).toBeNull();
    expect(own.missing).toContain("what your stock cost");
    // the supplier delivering to your buyer replaces your own postage
    expect(orderEconomics(order(), { method: "supplier_to_buyer", source: { ...wholesale, dropship: true }, record: null, fees }).postage).toBe(0);
  });
});

describe("fulfilment plan and progress", () => {
  it("new orders need action; the report's dispatch date counts; old untracked orders are history", () => {
    const p = planFulfilment(order(), { sources: [amazon, wholesale], record: null, fees, now: NOW });
    expect(p.state).toBe("new");
    expect(p.needsAction).toBe(true);
    expect(p.best?.source.supplier).toBe("UK Electrical Wholesale");
    expect(p.sources[0].allowed).toBe(true);
    expect(p.checklist.join(" ")).toMatch(/Arbitra never stores it/);
    expect(planFulfilment(order({ dispatchedAt: at(0) }), { sources: [], record: null, fees, now: NOW })).toEqual(expect.objectContaining({ state: "dispatched", stateFrom: "report", needsAction: false }));
    expect(planFulfilment(order({ saleDate: at(40) }), { sources: [], record: null, fees, now: NOW })).toEqual(expect.objectContaining({ historical: true, needsAction: false }));
    expect(planFulfilment(order(), { sources: [amazon], record: null, fees, now: NOW }).warnings.join(" ")).toMatch(/Only retail sources are held/);
    expect(planFulfilment(order({ productId: null }), { sources: [], record: null, fees, now: NOW }).warnings.join(" ")).toMatch(/custom label/);
  });

  it("transitions are checked; a retailer can't be recorded as the order's supplier", () => {
    expect(checkUpdate("new", "ordered", { method: "supplier_to_buyer", supplier: "Amazon" })).toEqual({ ok: false, reason: expect.stringMatching(/another retailer/) });
    expect(checkUpdate("new", "ordered", { method: "supplier_to_me", supplier: "UK Electrical Wholesale" }).ok).toBe(true);
    expect(checkUpdate("new", "ordered", { method: "supplier_to_me", supplier: "" }).ok).toBe(false);
    expect(checkUpdate("new", "dispatched", { method: "supplier_to_me" }).ok).toBe(false);
    expect(checkUpdate("new", "dispatched", { method: "own_stock" }).ok).toBe(true);
    expect(checkUpdate("delivered", "ordered", {}).ok).toBe(false);
    expect(nextStates("cancelled")).toEqual(["new"]);
  });
});
