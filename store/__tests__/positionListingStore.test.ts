import { beforeEach, describe, expect, it } from "vitest";
import {
  usePositionListingStore,
  migratePositionListingState,
  isValidPositionListingMeta,
  MAX_POSITION_LISTINGS,
  type PositionListingMeta,
} from "../positionListingStore";

const STORAGE_KEY = "kora-position-listings";

const makeListing = (overrides: Partial<PositionListingMeta> = {}): PositionListingMeta => ({
  positionId: "pos-1",
  invoiceId: "inv-1",
  seller: "GSELLER",
  price: 100,
  listed: true,
  listedAt: "2024-01-01T00:00:00.000Z",
  invoiceTokenId: "token-1",
  ...overrides,
});

describe("positionListingStore", () => {
  beforeEach(() => {
    localStorage.clear();
    usePositionListingStore.setState({ listings: {} });
  });

  describe("listPosition", () => {
    it("adds a new listing", () => {
      usePositionListingStore.getState().listPosition(makeListing());

      const { listings } = usePositionListingStore.getState();
      expect(Object.keys(listings)).toHaveLength(1);
      expect(listings["pos-1"]).toMatchObject({
        positionId: "pos-1",
        invoiceTokenId: "token-1",
        seller: "GSELLER",
        price: 100,
      });
    });

    it("preserves listedAt when re-listing an existing position", () => {
      usePositionListingStore.getState().listPosition(makeListing({ listedAt: "2024-01-01T00:00:00.000Z" }));
      usePositionListingStore
        .getState()
        .listPosition(makeListing({ price: 250, listedAt: "2099-01-01T00:00:00.000Z" }));

      const listing = usePositionListingStore.getState().listings["pos-1"];
      expect(listing.price).toBe(250);
      expect(listing.listedAt).toBe("2024-01-01T00:00:00.000Z");
    });
  });

  describe("unlistPosition", () => {
    it("removes the matching listing", () => {
      usePositionListingStore.getState().listPosition(makeListing());
      usePositionListingStore.getState().unlistPosition("pos-1");

      expect(usePositionListingStore.getState().listings["pos-1"]).toBeUndefined();
    });

    it("leaves other listings untouched", () => {
      usePositionListingStore.getState().listPosition(makeListing({ positionId: "a" }));
      usePositionListingStore.getState().listPosition(makeListing({ positionId: "b" }));
      usePositionListingStore.getState().unlistPosition("a");

      const { listings } = usePositionListingStore.getState();
      expect(Object.keys(listings)).toEqual(["b"]);
    });
  });

  describe("reconcileListings", () => {
    it("removes listings not owned by the current owner", () => {
      usePositionListingStore.getState().listPosition(makeListing({ positionId: "mine" }));
      usePositionListingStore.getState().listPosition(makeListing({ positionId: "theirs" }));

      const stale = usePositionListingStore.getState().reconcileListings(["mine"]);

      const { listings } = usePositionListingStore.getState();
      expect(Object.keys(listings)).toEqual(["mine"]);
      expect(stale.map((l) => l.positionId)).toEqual(["theirs"]);
    });

    it("keeps all listings when all are owned", () => {
      usePositionListingStore.getState().listPosition(makeListing({ positionId: "a" }));
      usePositionListingStore.getState().listPosition(makeListing({ positionId: "b" }));

      const stale = usePositionListingStore.getState().reconcileListings(["a", "b"]);

      expect(stale).toHaveLength(0);
      expect(Object.keys(usePositionListingStore.getState().listings)).toHaveLength(2);
    });
  });

  describe("removeStale", () => {
    it("removes the named stale listing and returns it", () => {
      const listing = makeListing({ positionId: "old" });
      usePositionListingStore.getState().listPosition(listing);

      const removed = usePositionListingStore.getState().removeStale("old");

      expect(removed?.positionId).toBe("old");
      expect(usePositionListingStore.getState().listings["old"]).toBeUndefined();
    });
  });

  describe("getListingsByInvoiceToken", () => {
    it("returns only listings for the given invoice token", () => {
      usePositionListingStore.getState().listPosition(makeListing({ positionId: "a", invoiceTokenId: "token-1" }));
      usePositionListingStore.getState().listPosition(makeListing({ positionId: "b", invoiceTokenId: "token-2" }));

      const result = usePositionListingStore.getState().getListingsByInvoiceToken("token-1");

      expect(result).toHaveLength(1);
      expect(result[0].positionId).toBe("a");
    });
  });

  describe("persistence migration (#1369)", () => {
    it("validates listing entries", () => {
      expect(isValidPositionListingMeta(makeListing())).toBe(true);
      expect(isValidPositionListingMeta({ ...makeListing(), positionId: "" })).toBe(false);
      expect(isValidPositionListingMeta({ ...makeListing(), price: "100" })).toBe(false);
      expect(isValidPositionListingMeta(null)).toBe(false);
    });

    it("migrates legacy payloads and drops invalid entries", () => {
      const migrated = migratePositionListingState(
        {
          listings: {
            "pos-1": makeListing({ positionId: "pos-1" }),
            bad: { positionId: "", invoiceId: "x", seller: "s", price: 1, listed: true, listedAt: "2024-01-01T00:00:00.000Z" },
            alsoBad: "nope",
          },
        },
        0
      );

      expect(Object.keys(migrated.listings)).toEqual(["pos-1"]);
    });

    it("trims listings over the cap on migrate", () => {
      const listings: Record<string, PositionListingMeta> = {};
      for (let i = 0; i < MAX_POSITION_LISTINGS + 5; i++) {
        listings[`pos-${i}`] = makeListing({ positionId: `pos-${i}`, invoiceId: `inv-${i}` });
      }

      const migrated = migratePositionListingState({ listings }, 0);

      expect(Object.keys(migrated.listings).length).toBe(MAX_POSITION_LISTINGS);
    });

    it("resets on future version", () => {
      const migrated = migratePositionListingState({ listings: { "pos-1": makeListing() } }, 999);
      expect(migrated.listings).toEqual({});
    });

    it("persists versioned state", () => {
      usePositionListingStore.getState().listPosition(makeListing());
      const raw = localStorage.getItem(STORAGE_KEY);
      expect(raw).toBeTruthy();
      const parsed = JSON.parse(raw as string);
      expect(parsed.version).toBe(1);
      expect(parsed.state.listings["pos-1"].positionId).toBe("pos-1");
    });
  });
});
