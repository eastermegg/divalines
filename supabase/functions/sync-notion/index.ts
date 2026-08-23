// Supabase Edge Function — mirrors each lead into the Notion database.
// Triggered by the sync_notion_webhook trigger on INSERT of public.leads,
// and re-invoked with the sponsor's row after each referred signup (plus
// the hourly pg_cron refresh) so rank + filleules stay current in Notion.
// A row without notion_page_id gets a new page; a row that already has
// one gets a property update instead (Statut is left alone on updates —
// it's the team's manual pipeline field).
// Always answers 200: Supabase retries transient failures, and the
// pg_cron catch-up job re-syncs anything still marked notion_synced = false.
import { createClient } from "npm:@supabase/supabase-js@2";

const SITE_URL = Deno.env.get("SITE_URL") ?? "https://divalines.vercel.app";

Deno.serve(async (req) => {
  const { record } = await req.json();

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // The payload can be stale: a sponsor re-sync fired in the same instant
  // as her signup sync carries notion_page_id = null and would create a
  // duplicate page. The row in the base is the source of truth.
  if (record.id && !record.notion_page_id) {
    const { data: fresh } = await supabase
      .from("leads")
      .select("notion_page_id")
      .eq("id", record.id)
      .maybeSingle();
    if (fresh?.notion_page_id) record.notion_page_id = fresh.notion_page_id;
  }

  // Live standing — same numbers the public /classement shows (seeds
  // included), recomputed on every sync since every signup moves ranks.
  let rank: number | null = null;
  let referrals: number | null = null;
  if (record.ref_code) {
    const { data: standing } = await supabase.rpc("get_rank", {
      p_code: record.ref_code,
    });
    if (standing) {
      rank = standing.rank ?? null;
      referrals = standing.referrals ?? null;
    }
  }

  // The marraine reads as her public stage name, not the raw code.
  let marraine = record.referred_by ?? "";
  if (record.referred_by) {
    const { data: sponsor } = await supabase
      .from("leads")
      .select("diva_name")
      .eq("ref_code", record.referred_by)
      .maybeSingle();
    if (sponsor?.diva_name) marraine = sponsor.diva_name;
  }

  const text = (s: string) => ({ rich_text: [{ text: { content: s } }] });
  const properties: Record<string, unknown> = {
    "Email":      { title: [{ text: { content: record.email } }] },
    "Inscrit le": { date: { start: record.created_at } },
    "Source":     { select: { name: record.source ?? "landing" } },
    "Langue":     text(record.locale ?? ""),
    "UTM":        text(JSON.stringify(record.utm ?? {})),
    "Diva":       text(record.diva_name ?? ""),
    "Code":       text(record.ref_code ?? ""),
    "Lien":       { url: record.ref_code ? `${SITE_URL}/?ref=${record.ref_code}` : null },
    "Classement": { number: rank },
    "Filleules":  { number: referrals },
    "Marraine":   text(marraine),
    "Insta":      text(record.insta_handle ?? ""),
    "Type":       { select: { name: record.is_seed ? "Fake · seedée" : "Vraie" } },
  };

  const headers = {
    Authorization: `Bearer ${Deno.env.get("NOTION_TOKEN")}`,
    "Notion-Version": "2022-06-28",
    "Content-Type": "application/json",
  };

  const res = record.notion_page_id
    ? await fetch(`https://api.notion.com/v1/pages/${record.notion_page_id}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ properties }),
      })
    : await fetch("https://api.notion.com/v1/pages", {
        method: "POST",
        headers,
        body: JSON.stringify({
          parent: { database_id: Deno.env.get("NOTION_DATABASE_ID") },
          properties: { ...properties, "Statut": { select: { name: "New" } } },
        }),
      });

  if (!res.ok) {
    console.error("[sync-notion] Notion API error:", res.status, await res.text());
  } else {
    // Stamp what Notion now holds — the refresh cron diffs the live
    // ranking against these to re-sync only pages that actually moved.
    const stamp: Record<string, unknown> = {
      notion_rank: rank,
      notion_referrals: referrals,
    };
    if (!record.notion_page_id) {
      const page = await res.json();
      stamp.notion_synced = true;
      stamp.notion_page_id = page.id;
    }
    await supabase.from("leads").update(stamp).eq("id", record.id);
  }

  return new Response("ok");
});
