// Disom Baha "shop" server function (Supabase Edge Function).
//
// Routes (all POST):
//   /shop/create-payment    start a Razorpay payment for a new order
//   /shop/verify-payment    confirm a payment the customer's browser reports
//   /shop/razorpay-webhook  Razorpay's own confirmation (payment, failure, refund)
//   /shop/contact           save a contact-form message and email the owner
//   /shop/chat-send         a signed-in customer sends a chat message
//   /shop/chat-reply        an admin replies to a chat (emails the customer)
//   /shop/admin-health      (admin) which services are set up: payments, email, AI
//   /shop/send-campaign     (admin) send a newsletter campaign in batches
//   /shop/abandoned-email   (admin) email a reminder about an unfinished order
//   /shop/ai-image          (admin) create a plant image with AI (OPENAI_API_KEY)
//   /shop/notify            send queued order-status emails, the 7-day
//                           "How is your plant?" email and back-in-stock
//                           emails, and the owner's morning summary (called by a
//                           database cron job every 2 minutes; safe to call
//                           any time, it only sends what is waiting)
//
// Secrets (Supabase → Edge Functions → Secrets; never commit them):
//   RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET,
//   GMAIL_USER, GMAIL_APP_PASSWORD, OWNER_EMAIL (optional), SITE_URL (optional),
//   OPENAI_API_KEY (optional, AI images), AI_DAILY_LIMIT (optional, default 30)

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.119.0";

const env = (name: string) => (Deno.env.get(name) ?? "").trim();
const siteUrl = () => (env("SITE_URL") || "https://disombaha.com/").replace(/\/?$/, "/");
const ownerEmail = () => env("OWNER_EMAIL") || env("GMAIL_USER");
const paymentsReady = () => Boolean(env("RAZORPAY_KEY_ID") && env("RAZORPAY_KEY_SECRET"));
const REFERENCE = /^DBH-\d{8}-[A-Z0-9]{1,8}$/;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}
const fail = (message: string, status = 400) => json({ error: message }, status);

function db(): SupabaseClient {
  return createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// Acts as the person who is signed in, so the database's own rules decide
// what they may do (a customer's own chat; admin-only replies).
function asUser(req: Request): SupabaseClient | null {
  const authorization = req.headers.get("authorization") ?? "";
  if (!/^Bearer\s+\S+\.\S+\.\S+$/.test(authorization)) return null;
  const publicKey = env("SUPABASE_ANON_KEY") || env("SUPABASE_PUBLISHABLE_KEY");
  return createClient(env("SUPABASE_URL"), publicKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  });
}

// Runs work after the response is sent when the runtime supports it.
function later(task: Promise<unknown>) {
  const safe = task.catch((error) => console.error("background task failed", error));
  // deno-lint-ignore no-explicit-any
  const runtime = (globalThis as any).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(safe);
  return safe;
}

// ─── Crypto ────────────────────────────────────────────────────────────────

const encoder = new TextEncoder();

export async function hmacHex(secret: string, message: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ─── Razorpay ──────────────────────────────────────────────────────────────

async function razorpay(path: string, init: RequestInit = {}) {
  const auth = btoa(`${env("RAZORPAY_KEY_ID")}:${env("RAZORPAY_KEY_SECRET")}`);
  const response = await fetch(`https://api.razorpay.com/v1/${path}`, {
    ...init,
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error?.description || `Razorpay returned ${response.status}`);
  return data;
}

// ─── Email (Gmail, port 465) ───────────────────────────────────────────────

const rupees = (amount: number) => `₹${new Intl.NumberFormat("en-IN").format(amount)}`;

export async function sendMail(to: string, subject: string, text: string) {
  const user = env("GMAIL_USER");
  const password = env("GMAIL_APP_PASSWORD").replace(/\s+/g, "");
  if (!user || !password || !to) return false;
  const { SMTPClient } = await import("https://deno.land/x/denomailer@1.6.0/mod.ts");
  const client = new SMTPClient({
    connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: user, password } },
  });
  try {
    await client.send({ from: `Disom Baha <${user}>`, to, subject: subject.replace(/[\r\n]+/g, " ").slice(0, 200), content: text });
  } finally {
    await client.close();
  }
  return true;
}

type OrderLine = { name: string; size: string; color: string; quantity: number; line_total: number };

function itemLines(items: OrderLine[]) {
  return items.map((l) => `- ${l.quantity} x ${l.name}${l.size ? ` (${l.size}${l.color ? `, ${l.color}` : ""})` : ""}: ${rupees(l.line_total)}`).join("\n");
}

// Delivery and any coupon or gift card, for receipts.
export function priceLines(order: { shipping_fee?: number | null; discount?: number | null; coupon_code?: string | null }) {
  const out = [`Delivery: ${order.shipping_fee ? rupees(order.shipping_fee) : "Free"}`];
  if (order.discount) out.push(`Discount${order.coupon_code ? ` (${order.coupon_code})` : ""}: -${rupees(order.discount)}`);
  return out;
}

async function emailPaidOrder(client: SupabaseClient, reference: string, stockOk: boolean) {
  const { data: order, error } = await client.from("orders")
    .select("reference, customer_name, phone, email, address, city, state, pincode, items, subtotal, shipping_fee, discount, coupon_code")
    .eq("reference", reference).single();
  if (error || !order) throw new Error(error?.message || "order not found for email");
  const lines = itemLines(order.items);
  const address = `${order.address}, ${order.city}, ${order.state} ${order.pincode}`;

  await sendMail(ownerEmail(), `New paid order ${order.reference} (${rupees(order.subtotal)})`, [
    `A new order has been paid online.`, "",
    `Order: ${order.reference}`, lines, `Total: ${rupees(order.subtotal)} (paid)`, "",
    `Customer: ${order.customer_name}`, `Phone: ${order.phone}`, `Email: ${order.email || "-"}`, `Deliver to: ${address}`, "",
    stockOk ? "Stock has been updated." : "WARNING: stock was short for this order. Restock or refund it.",
    "", `Open the admin panel: ${siteUrl()}admin/#orders`,
  ].join("\n"));

  if (order.email) {
    await sendMail(order.email, `Your Disom Baha order ${order.reference} is confirmed`, [
      `Hi ${order.customer_name},`, "",
      `Thank you for your order! We've received your payment of ${rupees(order.subtotal)}.`, "",
      `Order: ${order.reference}`, lines, ...priceLines(order), `Total paid: ${rupees(order.subtotal)}`, "",
      `We'll deliver to: ${address}`, "",
      `Track your order any time: ${siteUrl()}track.html?ref=${encodeURIComponent(order.reference)}`,
      "(You'll need this order number and your phone number.)", "",
      "If anything isn't right, just reply to this email.", "", "Disom Baha",
    ].join("\n"));
  }
}

// Marks a Razorpay order paid and, the first time only, sends the emails.
async function recordPaid(client: SupabaseClient, razorpayOrderId: string, paymentId: string, amount: number) {
  const { data, error } = await client.rpc("mark_order_paid", {
    p_razorpay_order_id: razorpayOrderId, p_payment_id: paymentId, p_amount_paise: amount,
  });
  if (error) throw new Error(error.message);
  if (data?.newly_paid) later(emailPaidOrder(client, data.reference, data.stock_ok !== false));
  return data as { reference: string; newly_paid: boolean };
}

// ─── Routes ────────────────────────────────────────────────────────────────

async function createPayment(req: Request) {
  if (!paymentsReady()) return fail("Online payment isn't set up yet. Please message us on WhatsApp.", 503);
  const body = await req.json().catch(() => null);
  const reference = String(body?.reference ?? "");
  if (!REFERENCE.test(reference)) return fail("Invalid order reference");
  const client = db();

  // A retry of the same checkout reuses its Razorpay order.
  const existing = await client.from("orders").select("subtotal, payment_status, razorpay_order_id").eq("reference", reference).maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  if (existing.data) {
    if (existing.data.payment_status === "pending" && existing.data.razorpay_order_id) {
      return json({ key: env("RAZORPAY_KEY_ID"), order_id: existing.data.razorpay_order_id, amount: existing.data.subtotal * 100, currency: "INR", reference });
    }
    return fail("This order was already placed. Please refresh the page to start a new checkout.", 409);
  }

  const customer = body?.customer ?? {};
  if (!String(customer.email ?? "").trim()) return fail("Please add your email address so we can send your receipt.");
  const placed = await client.rpc("place_order", {
    p_reference: reference,
    p_customer: { ...customer, payment: "Online (Razorpay)" },
    p_items: Array.isArray(body?.items) ? body.items : [],
  });
  if (placed.error) return fail(placed.error.message);

  const { data: order, error } = await client.from("orders").select("id, subtotal").eq("reference", reference).single();
  if (error || !order) throw new Error(error?.message || "order missing after insert");
  // A gift card that covers everything leaves nothing to pay online.
  if (order.subtotal === 0) {
    const giftId = `gift_${reference}`;
    const marked = await client.from("orders").update({ razorpay_order_id: giftId, payment_status: "pending" }).eq("id", order.id);
    if (marked.error) throw new Error(marked.error.message);
    await recordPaid(client, giftId, "gift-card", 0);
    return json({ paid: true, reference });
  }
  try {
    const rzp = await razorpay("orders", {
      method: "POST",
      body: JSON.stringify({ amount: order.subtotal * 100, currency: "INR", receipt: reference, notes: { reference } }),
    });
    const saved = await client.from("orders").update({ razorpay_order_id: rzp.id, payment_status: "pending" }).eq("id", order.id);
    if (saved.error) throw new Error(saved.error.message);
    return json({ key: env("RAZORPAY_KEY_ID"), order_id: rzp.id, amount: rzp.amount, currency: rzp.currency, reference });
  } catch (rzpError) {
    console.error("create-payment", rzpError);
    await client.from("orders").update({ payment_status: "failed", admin_note: `Payment could not start: ${(rzpError as Error).message}` }).eq("id", order.id);
    return fail("We couldn't start the payment. Please try again in a minute.", 502);
  }
}

async function verifyPayment(req: Request) {
  if (!paymentsReady()) return fail("Online payment isn't set up yet.", 503);
  const body = await req.json().catch(() => null);
  const orderId = String(body?.razorpay_order_id ?? "");
  const paymentId = String(body?.razorpay_payment_id ?? "");
  const signature = String(body?.razorpay_signature ?? "");
  if (!orderId || !paymentId || !signature) return fail("Missing payment details");

  const expected = await hmacHex(env("RAZORPAY_KEY_SECRET"), `${orderId}|${paymentId}`);
  if (!safeEqual(expected, signature)) return fail("This payment could not be verified.", 400);

  let payment = await razorpay(`payments/${encodeURIComponent(paymentId)}`);
  if (payment.order_id !== orderId) return fail("This payment does not belong to this order.", 400);
  if (payment.status === "authorized") {
    payment = await razorpay(`payments/${encodeURIComponent(paymentId)}/capture`, {
      method: "POST", body: JSON.stringify({ amount: payment.amount, currency: payment.currency }),
    });
  }
  if (payment.status !== "captured") return fail("The payment hasn't completed yet.", 409);

  const result = await recordPaid(db(), orderId, paymentId, payment.amount);
  return json({ reference: result.reference, paid: true });
}

async function razorpayWebhook(req: Request) {
  const secret = env("RAZORPAY_WEBHOOK_SECRET");
  if (!secret) return fail("Webhook not configured", 503);
  const raw = await req.text();
  const expected = await hmacHex(secret, raw);
  if (!safeEqual(expected, req.headers.get("x-razorpay-signature") ?? "")) return fail("Invalid signature", 401);

  const event = JSON.parse(raw);
  const payment = event?.payload?.payment?.entity;
  const client = db();
  try {
    if ((event.event === "payment.captured" || event.event === "order.paid") && payment?.order_id && payment.status === "captured") {
      await recordPaid(client, payment.order_id, payment.id, payment.amount);
    } else if (event.event === "payment.failed" && payment?.order_id) {
      const { error } = await client.rpc("set_order_payment_state", { p_razorpay_order_id: payment.order_id, p_payment_status: "failed" });
      if (error) throw new Error(error.message);
    } else if (event.event === "refund.processed" && payment?.order_id && payment.amount_refunded >= payment.amount) {
      const { error } = await client.rpc("set_order_payment_state", { p_razorpay_order_id: payment.order_id, p_payment_status: "refunded" });
      if (error) throw new Error(error.message);
    }
  } catch (error) {
    // Payments that aren't for a website order (or don't match it) are logged, not retried.
    console.error("webhook", event?.event, (error as Error).message);
  }
  return json({ ok: true });
}

async function contact(req: Request) {
  const body = await req.json().catch(() => null);
  const name = String(body?.name ?? "").trim();
  const from = String(body?.contact ?? "").trim();
  const message = String(body?.message ?? "").trim();
  const { error } = await db().rpc("submit_contact_message", { p_name: name, p_contact: from, p_message: message });
  if (error) return fail(error.message);
  later(sendMail(ownerEmail(), `New message from ${name.slice(0, 60)}`, [
    `From: ${name}`, `Phone or email: ${from}`, "", message, "", `Reply from the admin panel: ${siteUrl()}admin/#messages`,
  ].join("\n")));
  return json({ ok: true });
}

async function chatSend(req: Request) {
  const client = asUser(req);
  if (!client) return fail("Please sign in to chat.", 401);
  const body = await req.json().catch(() => null);
  const { data, error } = await client.rpc("chat_send", { p_body: String(body?.body ?? "") });
  if (error) return fail(error.message, /sign in|JWT|key|token|expired/i.test(error.message) ? 401 : 400);
  if (data?.notify_owner) {
    const who = [data.customer_name, data.customer_email && `<${data.customer_email}>`].filter(Boolean).join(" ") || "a customer";
    later(sendMail(ownerEmail(), `New chat message from ${String(data.customer_name || data.customer_email || "a customer").slice(0, 60)}`, [
      `New chat message from ${who}:`, "", data.message.body, "", `Reply in the admin panel: ${siteUrl()}admin/#chat`,
      "", "(You get one email per conversation until you reply.)",
    ].join("\n")));
  }
  return json({ message: data.message });
}

async function chatReply(req: Request) {
  const client = asUser(req);
  if (!client) return fail("Please sign in.", 401);
  const body = await req.json().catch(() => null);
  const { data, error } = await client.rpc("admin_chat_reply", { p_thread_id: String(body?.thread_id ?? ""), p_body: String(body?.body ?? "") });
  if (error) return fail(error.message, /JWT|key|token|expired/i.test(error.message) ? 401 : /authori[sz]ed/i.test(error.message) ? 403 : 400);
  let emailed = false;
  if (data?.notify_customer && data.customer_email) {
    emailed = true;
    later(sendMail(data.customer_email, "You have a new reply from Disom Baha", [
      `Hi${data.customer_name ? ` ${data.customer_name}` : ""},`, "",
      "We've replied to your message:", "", data.message.body, "",
      `Continue the conversation: ${siteUrl()}?chat=open`, "", "Disom Baha",
    ].join("\n")));
  }
  return json({ message: data.message, emailed });
}

// ─── Admin-only routes ─────────────────────────────────────────────────────

// The signed-in person must be an admin (checked by the database).
async function adminClient(req: Request): Promise<SupabaseClient | Response> {
  const client = asUser(req);
  if (!client) return fail("Please sign in.", 401);
  const { data, error } = await client.rpc("is_admin");
  if (error || data !== true) return fail("Not authorised", 403);
  return client;
}

async function adminHealth(req: Request) {
  const who = await adminClient(req);
  if (who instanceof Response) return who;
  const keyId = env("RAZORPAY_KEY_ID");
  return json({
    razorpay: paymentsReady(), razorpay_mode: keyId.startsWith("rzp_live_") ? "live" : keyId ? "test" : "",
    razorpay_webhook: Boolean(env("RAZORPAY_WEBHOOK_SECRET")),
    email: Boolean(env("GMAIL_USER") && env("GMAIL_APP_PASSWORD")), email_from: env("GMAIL_USER"),
    ai_images: Boolean(env("OPENAI_API_KEY")),
  });
}

// Gmail allows about 500 emails a day; campaigns stop at 450 to leave room
// for order emails. Each call sends one small batch; the admin page calls
// again until everyone has it.
export const DAILY_CAMPAIGN_LIMIT = 450;
export function campaignFooter(token: string) {
  return `\n\n--\nYou're receiving this because you signed up for plant news at disombaha.com.\nUnsubscribe: ${siteUrl()}unsubscribe.html?t=${encodeURIComponent(token)}`;
}

async function sendCampaign(req: Request) {
  const who = await adminClient(req);
  if (who instanceof Response) return who;
  const body = await req.json().catch(() => null);
  const client = db();
  const { data: campaign, error } = await client.from("email_campaigns").select("*").eq("id", String(body?.campaign_id ?? "")).maybeSingle();
  if (error || !campaign) return fail("Campaign not found", 404);
  if (!env("GMAIL_USER") || !env("GMAIL_APP_PASSWORD")) return fail("Email isn't set up yet (Gmail).", 503);
  if (body?.test) {
    await sendMail(ownerEmail(), `[Test] ${campaign.subject}`, campaign.body + campaignFooter("test"));
    return json({ test: true, to: ownerEmail() });
  }
  const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  const { count: sentToday } = await client.from("email_sends").select("campaign_id", { count: "exact", head: true }).gte("sent_at", `${today}T00:00:00+05:30`);
  const dailyLeft = Math.max(0, DAILY_CAMPAIGN_LIMIT - (sentToday ?? 0));
  const { data: done } = await client.from("email_sends").select("subscriber_id").eq("campaign_id", campaign.id);
  const already = new Set((done ?? []).map((r: { subscriber_id: string }) => r.subscriber_id));
  const { data: subs } = await client.from("newsletter_subscribers").select("id, email, unsubscribe_token").eq("status", "subscribed").limit(5000);
  const waiting = (subs ?? []).filter((s: { id: string }) => !already.has(s.id));
  const batch = waiting.slice(0, Math.min(20, dailyLeft));
  if (batch.length && campaign.status === "draft") await client.from("email_campaigns").update({ status: "sending" }).eq("id", campaign.id);
  let sent = 0;
  for (const s of batch as { id: string; email: string; unsubscribe_token: string }[]) {
    try {
      if (await sendMail(s.email, campaign.subject, campaign.body + campaignFooter(s.unsubscribe_token))) {
        await client.from("email_sends").insert({ campaign_id: campaign.id, subscriber_id: s.id });
        sent += 1;
      }
    } catch (mailError) {
      console.error("campaign", campaign.id, (mailError as Error).message);
    }
  }
  const remaining = waiting.length - sent;
  await client.from("email_campaigns").update({ sent: (campaign.sent || 0) + sent, ...(remaining === 0 ? { status: "sent", sent_at: new Date().toISOString() } : {}) }).eq("id", campaign.id);
  return json({ sent, remaining, daily_left: dailyLeft - sent });
}

async function abandonedEmail(req: Request) {
  const who = await adminClient(req);
  if (who instanceof Response) return who;
  const body = await req.json().catch(() => null);
  const client = db();
  const { data: order } = await client.from("orders").select("id, reference, customer_name, email, items, subtotal, admin_note, payment_status, status").eq("id", String(body?.order_id ?? "")).maybeSingle();
  if (!order) return fail("Order not found", 404);
  if (!order.email) return fail("This order has no email address. Use WhatsApp instead.");
  if (!(["pending", "failed"].includes(order.payment_status) || (order.payment_status === "unpaid" && order.status === "new"))) return fail("This order was completed.");
  const first = String(order.customer_name || "").trim().split(/\s+/)[0];
  await sendMail(order.email, `Your plants are waiting (${order.reference})`, [
    `Hi${first ? ` ${first}` : ""},`, "", "You started an order with us but it wasn't completed:", "", itemLines(order.items || []), "",
    `Total: ${rupees(order.subtotal)}`, "", `You can order again any time: ${siteUrl()}shop.html`,
    "Or just reply to this email and we'll help you finish it.", "", "Disom Baha",
  ].join("\n"));
  const note = `Reminder emailed ${new Date().toISOString().slice(0, 10)}`;
  await client.from("orders").update({ admin_note: order.admin_note ? `${order.admin_note}\n${note}` : note }).eq("id", order.id);
  return json({ ok: true });
}

// AI plant images. The admin page saves the result to the media library
// (resized to WebP there). A daily limit keeps the cost predictable.
export function aiPrompt(text: string, shape: string) {
  const subject = String(text || "").replace(/\s+/g, " ").trim().slice(0, 500);
  const frame = shape === "wide" ? "wide banner composition with space for a headline on one side" : "square product photo, plant centred";
  return `Realistic, natural-light photograph for an Indian plant shop: ${subject}. ${frame}. Warm ivory and forest-green tones, soft shadows, no text, no logos, no people's faces.`;
}

async function aiImage(req: Request) {
  const who = await adminClient(req);
  if (who instanceof Response) return who;
  const key = env("OPENAI_API_KEY");
  if (!key) return fail("AI images aren't set up yet: add OPENAI_API_KEY in Supabase → Edge Functions → Secrets.", 503);
  const body = await req.json().catch(() => null);
  const text = String(body?.prompt ?? "").trim();
  if (text.length < 3) return fail("Describe the image you want.");
  const shape = body?.shape === "wide" ? "wide" : "square";
  const client = db();
  const limit = Math.max(1, Number(env("AI_DAILY_LIMIT")) || 30);
  const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  const { count } = await client.from("cms_audit_log").select("id", { count: "exact", head: true }).eq("action", "ai_image").gte("at", `${today}T00:00:00+05:30`);
  if ((count ?? 0) >= limit) return fail(`Today's limit of ${limit} AI images is reached. Try again tomorrow.`, 429);
  const response = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "gpt-image-1", prompt: aiPrompt(text, shape), size: shape === "wide" ? "1536x1024" : "1024x1024", quality: "medium", n: 1 }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data?.data?.[0]?.b64_json) {
    console.error("ai-image", response.status, data?.error?.message);
    return fail(response.status === 400 ? "The AI service couldn't make that image. Try describing it differently." : "The AI service is busy. Try again in a minute.", 502);
  }
  await client.from("cms_audit_log").insert({ action: "ai_image", entity: "cms_media", entity_id: "", detail: { prompt: text.slice(0, 200), shape } });
  return json({ image: data.data[0].b64_json, mime: "image/png", left_today: limit - (count ?? 0) - 1 });
}

// ─── Order status emails ───────────────────────────────────────────────────

type StatusEmail = {
  status: string; reference: string; customer_name: string; email: string;
  tracking: string; items: OrderLine[]; subtotal: number; payment_status: string;
};

export function statusEmail(e: StatusEmail): { subject: string; text: string } | null {
  const first = String(e.customer_name || "").trim().split(/\s+/)[0];
  const hello = `Hi${first ? ` ${first}` : ""},`;
  const track = `${siteUrl()}track.html?ref=${encodeURIComponent(e.reference)}`;
  const lines = itemLines(e.items || []);
  const sign = ["", "If anything isn't right, just reply to this email.", "", "Disom Baha"];
  switch (e.status) {
    case "confirmed":
      return { subject: `Your Disom Baha order ${e.reference} is confirmed`, text: [
        hello, "", "Good news: we've confirmed your order and are getting your plants ready.", "",
        `Order: ${e.reference}`, lines, `Total: ${rupees(e.subtotal)}`, "", `Track it any time: ${track}`, ...sign,
      ].join("\n") };
    case "shipped":
      return { subject: `Your plants are on their way (${e.reference})`, text: [
        hello, "", "Your plants have left our nursery and are on their way to you.", "",
        e.tracking ? `Courier / tracking: ${e.tracking}` : "We'll share courier details on WhatsApp if you need them.", "",
        `Order: ${e.reference}`, lines, "", `Track it any time: ${track}`,
        "", "When they arrive, unbox them gently, give them bright indirect light and let them settle for a few days before repotting.", ...sign,
      ].join("\n") };
    case "delivered":
      return { subject: `Delivered: how are your plants settling in? (${e.reference})`, text: [
        hello, "", "Your order has been delivered. We hope your new plants love their spot.", "",
        "If you have a minute, we'd love a short review. It helps other plant lovers choose:",
        `${track}#review`, "(You'll need this order number and your phone number.)", "",
        "Our 7-day plant replacement promise starts today. If a plant arrives unwell, send us a photo on WhatsApp.", ...sign,
      ].join("\n") };
    case "cancelled":
      return { subject: `Your Disom Baha order ${e.reference} was cancelled`, text: [
        hello, "", `Your order ${e.reference} has been cancelled.`,
        e.payment_status === "refunded" || e.payment_status === "paid"
          ? `Your payment of ${rupees(e.subtotal)} is being refunded to the original payment method. Banks usually take 5–7 working days.`
          : "No payment was taken.", "",
        lines, ...sign,
      ].join("\n") };
    default:
      return null;
  }
}

async function notify() {
  const client = db();
  const { data, error } = await client.rpc("claim_order_notifications", { p_limit: 20 });
  if (error) throw new Error(error.message);
  let sent = 0;
  let failed = 0;
  for (const event of (data ?? []) as (StatusEmail & { event_id: number })[]) {
    let ok = false;
    try {
      const message = statusEmail(event);
      // Nothing to say for this status: mark it done rather than retrying.
      ok = message ? await sendMail(event.email, message.subject, message.text) : true;
    } catch (mailError) {
      console.error("notify", event.reference, (mailError as Error).message);
    }
    const done = await client.rpc("finish_order_notification", { p_event_id: event.event_id, p_sent: ok });
    if (done.error) console.error("notify finish", done.error.message);
    if (ok) sent += 1; else failed += 1;
  }
  // 7 days after delivery: "How is your plant?" with the review link.
  const asks = await client.rpc("claim_review_requests", { p_limit: 10 });
  if (asks.error) console.error("review requests", asks.error.message);
  for (const order of (asks.data ?? []) as ReviewAsk[]) {
    let ok = false;
    try { const m = reviewRequestEmail(order); ok = await sendMail(order.email, m.subject, m.text); } catch (e) { console.error("review request", order.reference, (e as Error).message); }
    await client.rpc("finish_review_request", { p_order_id: order.id, p_sent: ok });
    if (ok) sent += 1; else failed += 1;
  }
  // Back in stock: email the people who asked (WhatsApp requests are in the admin).
  const alerts = await client.rpc("claim_stock_alerts", { p_limit: 20 });
  if (alerts.error) console.error("stock alerts", alerts.error.message);
  for (const alert of (alerts.data ?? []) as StockAlert[]) {
    let ok = false;
    try { const m = backInStockEmail(alert); ok = await sendMail(alert.email, m.subject, m.text); } catch (e) { console.error("stock alert", (e as Error).message); }
    await client.rpc("finish_stock_alert", { p_id: alert.id, p_sent: ok });
    if (ok) sent += 1; else failed += 1;
  }
  try { if (await dailySummary(client)) sent += 1; } catch (e) { console.error("daily summary", (e as Error).message); }
  return json({ sent, failed });
}

// ─── Morning summary for the owner (Admin → Content → Daily summary) ────────
export type Summary = { day: string; orders: number; sales: number; toPack: number; low: { name: string; stock: number }[]; messages: number; chats: number; reviews: number; waiting: number };

export function summaryEmail(s: Summary): { subject: string; text: string } {
  const lines = [
    `Good morning! Here is Disom Baha for ${s.day}.`, "",
    `Orders yesterday: ${s.orders}${s.orders ? ` (${rupees(s.sales)})` : ""}`,
    `Orders to pack now: ${s.toPack}`, "",
    s.low.length ? `Plants running low:\n${s.low.map((p) => `- ${p.name}: ${p.stock} left`).join("\n")}` : "No plants running low.", "",
    `Unanswered messages: ${s.messages}`, `Unread chats: ${s.chats}`, `Reviews waiting for approval: ${s.reviews}`, `Customers waiting for a plant: ${s.waiting}`, "",
    `Open the admin panel: ${siteUrl()}admin/`, "", "(Turn this email off in Admin → Content → Daily summary email.)",
  ];
  return { subject: `Disom Baha daily summary: ${s.orders} order${s.orders === 1 ? "" : "s"} yesterday`, text: lines.join("\n") };
}

async function dailySummary(client: SupabaseClient) {
  const ist = new Date(Date.now() + 5.5 * 3600000);
  if (ist.getUTCHours() < 8 || !env("GMAIL_USER") || !env("GMAIL_APP_PASSWORD")) return false;
  const today = ist.toISOString().slice(0, 10);
  const { data: rows } = await client.from("site_settings").select("key, value").in("key", ["daily_summary", "daily_summary_sent", "low_stock_threshold"]);
  const set = Object.fromEntries((rows ?? []).map((r: { key: string; value: string }) => [r.key, r.value]));
  if (set.daily_summary === "off" || set.daily_summary_sent === today) return false;
  await client.from("site_settings").upsert({ key: "daily_summary_sent", value: today });
  const yesterday = new Date(ist.getTime() - 86400000).toISOString().slice(0, 10);
  const count = async (q: PromiseLike<{ count: number | null }>) => (await q).count ?? 0;
  const [{ data: orders }, toPack, { data: low }, messages, chats, reviews, waiting] = await Promise.all([
    client.from("orders").select("subtotal, status, payment_status").gte("created_at", `${yesterday}T00:00:00+05:30`).lt("created_at", `${today}T00:00:00+05:30`),
    count(client.from("orders").select("id", { count: "exact", head: true }).in("status", ["confirmed", "paid"])),
    client.from("products").select("name, stock").eq("is_active", true).not("stock", "is", null).lte("stock", Number(set.low_stock_threshold) || 5).order("stock").limit(15),
    count(client.from("contact_messages").select("id", { count: "exact", head: true }).eq("status", "new")),
    count(client.from("chat_threads").select("id", { count: "exact", head: true }).eq("admin_unread", true)),
    count(client.from("reviews").select("id", { count: "exact", head: true }).eq("status", "pending")),
    count(client.from("stock_alerts").select("id", { count: "exact", head: true }).is("notified_at", null)),
  ]);
  const real = (orders ?? []).filter((o: { payment_status: string; status: string }) => !["pending", "failed"].includes(o.payment_status) && o.status !== "cancelled");
  const message = summaryEmail({ day: yesterday, orders: real.length, sales: real.reduce((n: number, o: { subtotal: number }) => n + Number(o.subtotal || 0), 0), toPack, low: (low ?? []) as { name: string; stock: number }[], messages, chats, reviews, waiting });
  return await sendMail(ownerEmail(), message.subject, message.text);
}

type ReviewAsk = { id: string; reference: string; customer_name: string; email: string; items: OrderLine[] };
type StockAlert = { id: string; product_id: string; email: string; name: string };

export function reviewRequestEmail(o: ReviewAsk): { subject: string; text: string } {
  const first = String(o.customer_name || "").trim().split(/\s+/)[0];
  const plants = [...new Set((o.items || []).map((l) => l.name).filter(Boolean))].join(", ");
  return { subject: `How is your plant settling in? (${o.reference})`, text: [
    `Hi${first ? ` ${first}` : ""},`, "",
    `It's been a week since your ${plants || "plants"} arrived. We hope ${plants.includes(",") ? "they're" : "it's"} happy in the new spot!`, "",
    "Would you share a short review, with a photo if you like? It takes a minute and helps other plant lovers choose:",
    `${siteUrl()}track.html?ref=${encodeURIComponent(o.reference)}#review`, "(You'll need this order number and your phone number.)", "",
    "Any yellow leaves or questions about care? Just reply to this email or message us on WhatsApp.", "", "Disom Baha",
  ].join("\n") };
}

export function backInStockEmail(a: StockAlert): { subject: string; text: string } {
  return { subject: `${a.name} is back in stock at Disom Baha`, text: [
    "Hi,", "", `Good news: ${a.name} is back in stock. You asked us to tell you.`, "",
    `Order it here: ${siteUrl()}product.html?product=${encodeURIComponent(a.product_id)}`, "",
    "Stock is limited, so it may sell out again. You won't get more emails about this plant.", "", "Disom Baha",
  ].join("\n") };
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return fail("Not found", 404);
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    switch (route) {
      case "create-payment": return await createPayment(req);
      case "verify-payment": return await verifyPayment(req);
      case "razorpay-webhook": return await razorpayWebhook(req);
      case "contact": return await contact(req);
      case "chat-send": return await chatSend(req);
      case "chat-reply": return await chatReply(req);
      case "admin-health": return await adminHealth(req);
      case "send-campaign": return await sendCampaign(req);
      case "abandoned-email": return await abandonedEmail(req);
      case "ai-image": return await aiImage(req);
      case "notify": return await notify();
      default: return fail("Not found", 404);
    }
  } catch (error) {
    console.error(route, error);
    return fail("Something went wrong. Please try again.", 500);
  }
}
