import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import https from "node:https";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ObsidianClient, ObsidianError, localVaultUrl, redactVaultText } from "@/lib/obsidian/client";
import { encodeNotePath, notePath, noteUri, ownsNotePath } from "@/lib/obsidian/paths";
import { managedVersion, newNote, personalWriting, syncManaged } from "@/lib/obsidian/managed";
const owner = "11111111-1111-4111-8111-111111111111", other = "22222222-2222-4222-8222-222222222222";
const config = { url: "https://127.0.0.1:27124", key: "test-only-vault-token", vaultName: "Test" };
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });
describe("local vault trust boundary", () => {
  it.each(["https://example.com", "http://127.0.0.1:27123", "https://localhost", "https://127.0.0.1/path", "https://a:b@127.0.0.1", "https://127.0.0.1?redirect=x", "https://127.0.0.1#x"])("rejects unsafe destination %s", url => { expect(() => localVaultUrl(url)).toThrow(ObsidianError); });
  it("accepts only HTTPS literal loopback", () => { expect(localVaultUrl(config.url).hostname).toBe("127.0.0.1"); expect(localVaultUrl("https://[::1]:27124").hostname).toBe("[::1]"); });
  it.each(["../escape.md", "/absolute.md", "A/%2e%2e/b.md", "A\\b.md", "A/.hidden.md", "A//b.md", "A/a?b.md", "A/a#b.md", "A/a\u0000.md", "A/a.txt"])("rejects malformed path %s", path => expect(() => encodeNotePath(path)).toThrow());
  it("encodes path segments once and scopes notes by owner + immutable id", () => {
    const p = notePath(owner, "product", other); expect(encodeNotePath(p)).toContain("01%20-%20Products/"); expect(encodeNotePath("A & B/£ research.md")).toBe("A%20%26%20B/%C2%A3%20research.md"); expect(ownsNotePath(owner, p)).toBe(true); expect(ownsNotePath(other, p)).toBe(false); expect(ownsNotePath(owner, `01 - Products/${owner}/../${other}.md`)).toBe(false);
    expect(noteUri("A & B",p)).toContain("vault=A%20%26%20B&file=");
  });
  it("redacts configured secret strings in returned note content", () => { vi.stubEnv("OBSIDIAN_API_KEY", config.key); expect(redactVaultText(`hello ${config.key}`)).toBe("hello [REDACTED]"); });
});
describe("managed updates protect personal writing", () => {
  it("requires owned marker and separate personal workspace", () => { expect(() => managedVersion("# Existing note\nMy work")).toThrow(); expect(() => managedVersion(newNote("## My Notes\nDo not delete"))).toThrow(); expect(() => managedVersion(newNote("## Questions / Follow-up\nDo not delete"))).toThrow(); expect(() => managedVersion(newNote("Data") + "\n# Arbitra Managed Data\n")).toThrow(); });
  it("uses the full document revision for conflict detection", () => { const n=newNote("Data").replace("## My Notes", "## My Notes\nManual sentence"); expect(managedVersion(n)).toBe(createHash("sha256").update(n).digest("hex").slice(0,6)); expect(personalWriting(n)).toContain("Manual sentence"); });
  it("updates only the managed heading, never PUTs an existing note", async () => { const c=new ObsidianClient(config), n=newNote("Old").replace("## My Notes","## My Notes\nDo not lose me"); vi.spyOn(c,"read").mockResolvedValue(n); const put=vi.spyOn(c,"create"), patch=vi.spyOn(c,"updateManaged").mockResolvedValue(""); expect(await syncManaged(c,"A/a.md","New")).toBe("updated"); expect(put).not.toHaveBeenCalled(); expect(patch).toHaveBeenCalledWith("A/a.md",expect.stringContaining("New"),managedVersion(n)); expect(patch.mock.calls[0][1]).not.toContain("Do not lose me"); });
  it("serialises concurrent creates and refuses unmanaged collisions", async () => {
    const c=new ObsidianClient(config); let note: string|null=null;
    vi.spyOn(c,"read").mockImplementation(async()=>{if(note===null)throw new ObsidianError("NOT_FOUND");return note}); const put=vi.spyOn(c,"create").mockImplementation(async(_,s)=>{note=s;return ""});vi.spyOn(c,"updateManaged").mockResolvedValue("");
    expect(await Promise.all([syncManaged(c,"A/a.md","First"),syncManaged(c,"A/a.md","Second")])).toEqual(["created","updated"]);expect(put).toHaveBeenCalledTimes(1);
    note="# My existing writing";await expect(syncManaged(c,"A/a.md","New")).rejects.toMatchObject({code:"CONFLICT"});expect(put).toHaveBeenCalledTimes(1);
  });
  it("does not overwrite on offline reads or retry a conflicting update",async()=>{const c=new ObsidianClient(config);vi.spyOn(c,"read").mockRejectedValue(new ObsidianError());const put=vi.spyOn(c,"create");await expect(syncManaged(c,"A/a.md","New")).rejects.toMatchObject({code:"PROVIDER_UNAVAILABLE"});expect(put).not.toHaveBeenCalled();});
});
function mockResponse(status:number, body:string, hang=false) {
  const request=vi.spyOn(https,"request").mockImplementation((...args: unknown[])=>{
    const callback=args.at(-1) as (r: unknown)=>void;
    const req=Object.assign(new EventEmitter(),{end:()=>{if(!hang)queueMicrotask(()=>{const res=Object.assign(new EventEmitter(),{statusCode:status,setEncoding:()=>{}});callback(res);res.emit("data",body);res.emit("end");req.emit("close");});},destroy:(err:Error)=>{req.emit("error",err);req.emit("close");}});
    return req as ReturnType<typeof https.request>;
  });return request;
}
describe("REST transport",()=>{
  it("uses strict TLS, bearer auth and encoded paths",async()=>{const req=mockResponse(200,"note");const c=new ObsidianClient(config);expect(await c.read("A & B/n.md")).toBe("note");expect(req.mock.calls[0][1]).toMatchObject({rejectUnauthorized:true,agent:false,path:"/vault/A%20%26%20B/n.md"});});
  it("checks authenticated health rather than unauthenticated HTTP 200",async()=>{mockResponse(200,'{"authenticated":false}');await expect(new ObsidianClient(config).health()).rejects.toMatchObject({code:"PROVIDER_AUTH"});});
  it.each([301,401,500])("does not expose response bodies or follow HTTP %d",async status=>{const req=mockResponse(status,config.key);await expect(new ObsidianClient(config).health()).rejects.toThrow("OFFLINE");expect(req).toHaveBeenCalledTimes(1);});
  it("limits response size",async()=>{mockResponse(200,"a".repeat(1_000_001));await expect(new ObsidianClient(config).read("A/a.md")).rejects.toThrow("OFFLINE");});
  it("has a total deadline even without a response",async()=>{vi.useFakeTimers();mockResponse(200,"",true);const result=expect(new ObsidianClient({...config,timeoutMs:50}).health()).rejects.toThrow("OFFLINE");await vi.advanceTimersByTimeAsync(51);await result;});
  it("rejects malformed search data",async()=>{mockResponse(200,'{"error":"private detail"}');await expect(new ObsidianClient(config).search("research")).rejects.toThrow("OFFLINE");});
});
