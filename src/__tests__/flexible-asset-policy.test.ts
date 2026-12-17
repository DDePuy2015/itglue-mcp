import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMcpServer } from "../mcp-server.js";

const fetchMock = vi.fn<(url: string) => Promise<Response>>();
let resources: { client: Client; server: ReturnType<typeof createMcpServer> } | undefined;

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => Response.json({ data: [] }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("ITGLUE_API_KEY", "fixture-only");
  vi.stubEnv("ITGLUE_JWT", "");
  vi.stubEnv("ITGLUE_BASE_URL", "");
  vi.stubEnv("ITGLUE_REGION", "us");
});

afterEach(async () => {
  await resources?.client.close();
  await resources?.server.close();
  resources = undefined;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function search(flexibleAssetTypeId: unknown, credentialOverride = false) {
  const server = createMcpServer(credentialOverride ? { apiKey: "fixture-only" } : undefined);
  const client = new Client({ name: "asset-policy-test", version: "1.0.0" });
  resources = { client, server };
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client.callTool({
    name: "search_flexible_assets",
    arguments: { flexible_asset_type_id: flexibleAssetTypeId, organization_id: 42 },
  });
}

describe("generic Flexible Asset search policy", () => {
  it.each([false, true])("denies the restricted type before upstream I/O (override=%s)", async (override) => {
    const result = await search(393982, override);
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: "Error: This Flexible Asset type is not available through MCP." }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("denies a decimal string representation of the restricted type", async () => {
    const result = await search("0393982");
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: "Error: This Flexible Asset type is not available through MCP." }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    { input: [123] },
    { input: "1e2" },
    { input: 1.5 },
    { input: Number.MAX_SAFE_INTEGER + 1 },
  ])("rejects a noncanonical asset ID before upstream I/O: $input", async ({ input }) => {
    const result = await search(input);
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: "Error: flexible_asset_type_id must be a positive integer." }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still queries ordinary asset types and redacts Password fields", async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ data: [{
        id: "1",
        type: "flexible-assets",
        attributes: { name: "Fixture asset", traits: { note: "visible fixture", password: "redaction fixture" } },
      }] }))
      .mockResolvedValueOnce(Response.json({ data: [{
        id: "2",
        type: "flexible-asset-fields",
        attributes: { name: "Password field", "name-key": "password", kind: "Password" },
      }] }));
    const result = await search(53878);
    expect(result.isError).not.toBe(true);
    expect(result.content).toEqual([{ type: "text", text: expect.stringContaining("visible fixture") }]);
    expect(JSON.stringify(result.content)).not.toContain("redaction fixture");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [requestUrl] = fetchMock.mock.calls[0];
    const url = new URL(requestUrl);
    expect(url.pathname).toBe("/flexible_assets");
    expect(url.searchParams.get("filter[flexible-asset-type-id]")).toBe("53878");
    expect(url.searchParams.get("filter[organization-id]")).toBe("42");
  });
});
