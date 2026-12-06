import { NextResponse } from "next/server";
import dns from "node:dns/promises";
import net from "node:net";
import { createClient } from "@supabase/supabase-js";
import { extractYouTubeInfo, parseAndValidateHttpUrl } from "@artha/shared";

const MAX_BYTES = 65536;
const TIMEOUT_MS = 4000;

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase().replace(/^::ffff:/, "");
  if (net.isIPv4(normalized)) {
    const parts = normalized.split(".").map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === "::" || lower === "::1") return true;
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
    if (lower.startsWith("fe8") || lower.startsWith("fe9") || lower.startsWith("fea") || lower.startsWith("feb")) {
      return true;
    }
    return false;
  }
  return true;
}

async function assertPublicDestination(rawUrl: string): Promise<URL> {
  const valid = parseAndValidateHttpUrl(rawUrl);
  if (!valid || valid.length > 2048) {
    throw new Error("Invalid URL");
  }
  const url = new URL(valid);
  const host = url.hostname.toLowerCase();

  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost")
  ) {
    throw new Error("Blocked destination host");
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error("Blocked private IP destination");
    }
    return url;
  }

  const records = await dns.lookup(host, { all: true });
  if (!records.length || records.some((r) => isPrivateOrReservedIp(r.address))) {
    throw new Error("Destination resolves to non-public address");
  }

  return url;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function extractHtmlMeta(html: string): { title?: string; description?: string } {
  const ogTitle =
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']{1,300})["']/i)?.[1] ??
    html.match(/<meta[^>]+content=["']([^"']{1,300})["'][^>]+property=["']og:title["']/i)?.[1];
  const titleTag = html.match(/<title[^>]*>([^<]{1,300})<\/title>/i)?.[1];
  const ogDesc =
    html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']{1,500})["']/i)?.[1] ??
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{1,500})["']/i)?.[1];

  const rawTitle = ogTitle ?? titleTag;
  return {
    title: rawTitle ? decodeHtmlEntities(rawTitle) : undefined,
    description: ogDesc ? decodeHtmlEntities(ogDesc) : undefined,
  };
}

export async function POST(req: Request) {
  try {
    const authHeader = req.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (!token || !supabaseUrl || !supabaseKey) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const authClient = createClient(supabaseUrl, supabaseKey);
    const { data: userData, error: authErr } = await authClient.auth.getUser(token);
    if (authErr || !userData.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json()) as { url?: unknown };
    if (typeof body?.url !== "string") {
      return NextResponse.json({ error: "URL is required" }, { status: 400 });
    }

    const yt = extractYouTubeInfo(body.url);
    if (yt) {
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
        yt.normalizedUrl
      )}&format=json`;
      const res = await fetch(oembedUrl, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: "error",
      });
      if (!res.ok) {
        return NextResponse.json({
          kind: "youtube",
          thumbnailUrl: yt.thumbnailUrl,
        });
      }
      const json = (await res.json()) as {
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      };
      return NextResponse.json({
        kind: "youtube",
        title: json.title,
        channelName: json.author_name,
        thumbnailUrl: json.thumbnail_url || yt.thumbnailUrl,
      });
    }

    let targetUrl = await assertPublicDestination(body.url);
    let response = await fetch(targetUrl.toString(), {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "User-Agent": "ArthaMetadataBot/1.0" },
    });

    // Follow at most one validated public redirect
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        return NextResponse.json({ kind: "bookmark" });
      }
      const nextRaw = new URL(location, targetUrl).toString();
      targetUrl = await assertPublicDestination(nextRaw);
      response = await fetch(targetUrl.toString(), {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { "User-Agent": "ArthaMetadataBot/1.0" },
      });
    }

    const contentType = response.headers.get("content-type") || "";
    if (!response.ok || !contentType.toLowerCase().includes("text/html")) {
      return NextResponse.json({ kind: "bookmark" });
    }

    const reader = response.body?.getReader();
    let html = "";
    if (reader) {
      const decoder = new TextDecoder();
      let received = 0;
      while (received < MAX_BYTES) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          received += value.byteLength;
          html += decoder.decode(value, { stream: true });
        }
      }
      reader.cancel().catch(() => {});
    }

    const meta = extractHtmlMeta(html);
    return NextResponse.json({
      kind: "bookmark",
      title: meta.title,
      description: meta.description,
    });
  } catch {
    return NextResponse.json(
      { error: "Metadata lookup unavailable; you can still save manually." },
      { status: 422 }
    );
  }
}
