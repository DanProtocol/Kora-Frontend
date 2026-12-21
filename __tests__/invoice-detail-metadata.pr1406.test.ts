import { fetchIpfsMetadata, getIpfsGateways } from "@/lib/ipfs";

describe("invoice metadata IPFS multi-gateway fallback", () => {
  const originalFetch = global.fetch;
  const originalGateways = process.env.NEXT_PUBLIC_IPFS_GATEWAYS;

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalGateways === undefined) {
      delete process.env.NEXT_PUBLIC_IPFS_GATEWAYS;
    } else {
      process.env.NEXT_PUBLIC_IPFS_GATEWAYS = originalGateways;
    }
    jest.restoreAllMocks();
  });

  it("uses configured gateways in order", () => {
    process.env.NEXT_PUBLIC_IPFS_GATEWAYS =
      "https://first.example/ipfs, https://second.example/ipfs/";

    expect(getIpfsGateways()).toEqual([
      "https://first.example/ipfs/",
      "https://second.example/ipfs/",
    ]);
  });

  it("falls back to the next gateway when the first fails", async () => {
    process.env.NEXT_PUBLIC_IPFS_GATEWAYS =
      "https://first.example/ipfs,https://second.example/ipfs";
    const metadata = { invoiceId: "inv-1", amount: "100" };
    const fetchMock = jest
      .fn()
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => metadata,
      });
    global.fetch = fetchMock as unknown as typeof fetch;

    await expect(fetchIpfsMetadata("ipfs://QmHash/metadata.json")).resolves.toEqual(
      metadata,
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://first.example/ipfs/QmHash/metadata.json",
      undefined,
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://second.example/ipfs/QmHash/metadata.json",
      undefined,
    );
  });

  it("throws when all gateways fail", async () => {
    process.env.NEXT_PUBLIC_IPFS_GATEWAYS =
      "https://first.example/ipfs,https://second.example/ipfs";
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockRejectedValueOnce(new Error("offline"));
    global.fetch = fetchMock as unknown as typeof fetch;

    await expect(fetchIpfsMetadata("ipfs://QmHash/metadata.json")).rejects.toThrow(
      "offline",
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
