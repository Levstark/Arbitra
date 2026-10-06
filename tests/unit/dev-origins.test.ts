import { describe, expect, it } from "vitest";
import { isPrivateIPv4, lanDevOrigins } from "@/lib/security/dev-origins";

/**
 * Mobile LAN sign-in fix: the dev server may be opened from a phone at this Mac's LAN address.
 * Only the machine's own private addresses / .local name (plus DEV_ALLOWED_ORIGINS) are allowed —
 * never wildcards or public addresses.
 */
describe("dev origins for LAN testing", () => {
  it("recognises only RFC 1918 private IPv4 addresses", () => {
    for (const ip of ["10.0.0.5", "172.16.0.1", "172.31.255.254", "192.168.1.20"]) expect(isPrivateIPv4(ip)).toBe(true);
    for (const ip of ["8.8.8.8", "172.15.0.1", "172.32.0.1", "192.169.1.1", "127.0.0.1", "169.254.1.1", "192.168.1", "999.168.1.1", "localhost", ""]) expect(isPrivateIPv4(ip)).toBe(false);
  });

  it("allows this machine's own private LAN addresses and .local name, nothing else", () => {
    const ifaces = {
      lo0: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
      en0: [
        { address: "192.168.1.20", family: "IPv4", internal: false },
        { address: "fe80::1", family: "IPv6", internal: false },
      ],
      utun: [{ address: "81.2.69.160", family: "IPv4", internal: false }], // public: never allowed
      bridge: [{ address: "10.0.0.7", family: 4, internal: false }], // older Node reports a number
    };
    const out = lanDevOrigins(ifaces, "Levinyas-MacBook-Air", undefined);
    expect(out).toEqual(["192.168.1.20", "10.0.0.7", "levinyas-macbook-air.local"]);
    expect(out.some((h) => h.includes("*"))).toBe(false);
    expect(out).not.toContain("81.2.69.160");
    expect(out).not.toContain("127.0.0.1");
  });

  it("keeps an existing .local hostname and adds DEV_ALLOWED_ORIGINS as bare hostnames", () => {
    const out = lanDevOrigins({}, "my-mac.local", " http://phone-test.lan:3000/path , arbitra-lan.test ,, bad host! ");
    expect(out).toEqual(["my-mac.local", "phone-test.lan", "arbitra-lan.test"]);
  });

  it("never adds localhost itself (Next already allows it)", () => {
    expect(lanDevOrigins({}, "localhost", "")).toEqual([]);
  });
});
