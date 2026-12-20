/**
 * End-to-end API test: the real Express app, routes, sessions and SQL, run
 * against an in-memory Postgres (PGlite) so it never touches a real database.
 * The AI and moderation providers are replaced with fakes; everything between
 * the HTTP request and the database is the production code path.
 *
 * Covers: sign-in gate; the Day 1 preview (text + image), "try again", a
 * preview whose image or text fails; accepting the preview and generating the
 * rest on the server (including a failed day and the retry); conflicts while
 * a run is busy or past the preview; moderation blocks; publishing; the
 * public share link and images (locked days never leak); immutability after
 * publish; owner isolation; deleting mid-run; 12- and 24-day calendars
 * (including rows from before the length choice); and all seven calendar
 * types' content, including a picture for every Art/Build day (retries,
 * restarts, rewrites, publish completeness and share privacy); and the free
 * allowance of one calendar every 25 days (first and second calendars, both
 * lengths, the exact boundary, previews that fail or are abandoned, retries,
 * deletes, concurrent requests and account isolation).
 */
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const BLOCKED_TOPIC = "forbidden-test-topic";

type Json = Record<string, any>;

let pglite: PGlite;
let socketServer: PGLiteSocketServer;
let httpServer: Server;
let baseUrl: string;
let closePool: () => Promise<void>;
let setGenerationClient: (client: any) => void;
let waitForGeneration: (calendarId: string) => Promise<void>;
const aiPrompts: string[] = [];
const imagePrompts: string[] = [];
const FAKE_PNG = Buffer.from("fake-png-bytes-for-tests");

/** Content of the right shape for each calendar type, tagged with the day. */
function fakeContentFor(type: string, day: number): Json {
  switch (type) {
    case "recipe":
      return { prepTime: "10 min", ingredients: [`Ingredient for day ${day}`], steps: [`Cook day ${day}`] };
    case "quiz":
      return { question: `Question for day ${day}?`, options: ["A", "B"], answer: "A", explanation: `Because of day ${day}` };
    case "mini_lesson":
      return { example: `Example for day ${day}`, takeaway: `Takeaway for day ${day}` };
    case "prompt":
      return { reflectionCue: `Reflect on day ${day}` };
    case "art":
      return { artPrompt: `Art scene for day ${day}`, styleNote: "Soft lines" };
    case "build":
      return { referenceDescription: `Build object for day ${day}`, dimensionsHint: "10 cm" };
    default:
      return { steps: [`Step one for day ${day}`, "Step two"], completionCue: `Done with day ${day}` };
  }
}

/** Fake of Replit's OpenAI integration: answers in the generator's JSON shape. */
const fakeAi = {
  images: {
    async generate(params: { prompt: string }) {
      imagePrompts.push(params.prompt);
      return { data: [{ b64_json: FAKE_PNG.toString("base64") }] };
    },
  },
  chat: {
    completions: {
      async create(params: { messages: { role: string; content: string }[] }) {
        const prompt = params.messages.map((m) => m.content).join("\n");
        aiPrompts.push(prompt);
        const day = Number(/Day to generate: Day (\d+)/.exec(prompt)?.[1]);
        const type = /Calendar type: (\w+)/.exec(prompt)?.[1] ?? "challenge";
        return {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: `Generated title for day ${day}`,
                  body: `Generated body for day ${day}.`,
                  content: fakeContentFor(type, day),
                }),
              },
            },
          ],
        };
      },
    },
  },
};

/** Like fakeAi, but always fails one day, as a provider outage would. */
function failingDayAi(failDay: number) {
  return {
    images: fakeAi.images,
    chat: {
      completions: {
        async create(params: { messages: { role: string; content: string }[] }) {
          const prompt = params.messages.map((m) => m.content).join("\n");
          if (prompt.includes(`Day to generate: Day ${failDay} of`)) {
            throw new Error("simulated AI outage");
          }
          return fakeAi.chat.completions.create(params);
        },
      },
    },
  };
}

/** Like fakeAi, but image generation fails. */
const noImageAi = {
  chat: fakeAi.chat,
  images: {
    async generate(): Promise<never> {
      throw new Error("simulated image outage");
    },
  },
};

/** Like fakeAi, but every call waits until `release` is called. */
function gatedAi() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const client = {
    images: {
      async generate(params: { prompt: string }) {
        await gate;
        return fakeAi.images.generate(params);
      },
    },
    chat: {
      completions: {
        async create(params: { messages: { role: string; content: string }[] }) {
          await gate;
          return fakeAi.chat.completions.create(params);
        },
      },
    },
  };
  return { client, release };
}

async function fetchImage(path: string, cookie?: string) {
  const res = await fetch(`${baseUrl}/api${path}`, {
    headers: cookie ? { "x-test-user-id": cookie } : {},
  });
  return {
    status: res.status,
    type: res.headers.get("content-type"),
    bytes: Buffer.from(await res.arrayBuffer()),
  };
}

async function applySchema(db: PGlite) {
  const { generateDrizzleJson, generateMigration } = await import(
    "drizzle-kit/api"
  );
  const schema = await import("@workspace/db/schema");
  const statements = await generateMigration(
    generateDrizzleJson({}),
    generateDrizzleJson(schema as Record<string, unknown>),
  );
  for (const statement of statements) await db.exec(statement);
}

/** Return the stable local identity expected by this request's test header. */
async function signIn(userId: string): Promise<string> {
  return userId;
}

async function api(
  method: string,
  path: string,
  options: { cookie?: string; body?: unknown } = {},
): Promise<{ status: number; body: Json; text: string }> {
  const res = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: {
      ...(options.cookie ? { "x-test-user-id": options.cookie } : {}),
      ...(options.body !== undefined
        ? { "content-type": "application/json" }
        : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : {}, text };
}

/**
 * End the account's free month now, as if its reset date had passed (and
 * any unfinished free calendar had finished). For suites that make many
 * calendars with one account and aren't about the allowance.
 */
async function letAllowanceInterval(userId: string | undefined) {
  if (!userId) return;
  await pglite.query(
    `update free_calendar_usages
       set reset_at = now() - interval '1 second',
           finalized_at = coalesce(finalized_at, now()),
           finalized_by = coalesce(finalized_by, 'completed')
     where user_id = $1`,
    [userId],
  );
}

/** A preview or a calendar, whichever `id` is now (owner view). */
async function getAny(id: string, cookie: string) {
  const calendar = await api("GET", `/calendars/${id}`, { cookie });
  if (calendar.status !== 404) return calendar;
  return api("GET", `/previews/${id}`, { cookie });
}

/** Approval (201) or a finishing run (202) started. */
function assertStarted(res: { status: number; text: string }) {
  assert.ok([201, 202].includes(res.status), `${res.status}: ${res.text}`);
}

/** Approve a preview's Day 1, as the owner last saw it. */
async function approve(id: string, cookie: string) {
  const preview = await api("GET", `/previews/${id}`, { cookie });
  return api("POST", `/previews/${id}/approve`, {
    cookie,
    body: { previewVersion: preview.body.updatedAt ?? new Date(0).toISOString() },
  });
}

/** Approve a preview, or finish an approved calendar's missing days. */
async function keep(id: string, cookie: string) {
  const preview = await api("GET", `/previews/${id}`, { cookie });
  if (preview.status === 200) return approve(id, cookie);
  return api("POST", `/calendars/${id}/generate`, { cookie });
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

const newCalendar = {
  title: "Sketching every day",
  goal: "Get comfortable drawing with a pencil",
  type: "challenge",
  typeDetail: "Pencil and paper only",
  dailyMinutes: 10,
  progressiveDifficulty: true,
  theme: { name: "Pine & paper" },
};

before(async () => {
  pglite = await PGlite.create();
  await applySchema(pglite);
  socketServer = new PGLiteSocketServer({
    db: pglite,
    host: "127.0.0.1",
    port: 0,
    maxConnections: 10,
  });
  await socketServer.start();

  process.env["DATABASE_URL"] =
    `postgresql://postgres:postgres@${socketServer.getServerConn()}/postgres?sslmode=disable`;
  process.env["NODE_ENV"] = "test";
  process.env["LOG_LEVEL"] = "silent";
  // PGlite has one session; concurrent pooled connections would interleave.
  process.env["DATABASE_POOL_MAX"] = "1";
  delete process.env["AI_INTEGRATIONS_OPENAI_BASE_URL"];
  delete process.env["AI_INTEGRATIONS_OPENAI_API_KEY"];

  // Import only after the test database and test auth mode are configured.
  const { default: app } = await import("./app.ts");
  const { pool } = await import("@workspace/db");
  const generator = await import("./lib/generator.ts");
  const moderation = await import("./lib/moderation.ts");
  const calendarGeneration = await import("./lib/calendarGeneration.ts");

  closePool = () => pool.end();
  setGenerationClient = generator.setGenerationClientForTests;
  setGenerationClient(fakeAi);
  waitForGeneration = calendarGeneration.waitForCalendarGeneration;
  calendarGeneration.setGenerationRetryDelayForTests(0);
  moderation.setModerationEvaluatorForTests(async (text) => ({
    nsfw: 0,
    inappropriateLanguage: 0,
    dangerous: text.includes(BLOCKED_TOPIC) ? 0.99 : 0,
  }));

  httpServer = await new Promise<Server>((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((resolve) => httpServer?.close(resolve));
  await closePool?.();
  await socketServer?.stop();
  await pglite?.close();
});

describe("end to end: preview, generate with AI, publish, share", () => {
  let owner: string;
  // Not about the free allowance: each test may make another calendar.
  beforeEach(() => letAllowanceInterval(owner));
  let other: string;
  let calendarId: string;
  let shareToken: string;

  const getCalendar = async (id = calendarId) =>
    (await getAny(id, owner)).body;
  const day = (detail: Json, n: number) =>
    detail.days.find((d: Json) => d.dayNumber === n);
  const promptsForDay = (n: number) =>
    aiPrompts.filter((p) => p.includes(`Day to generate: Day ${n} of`)).length;
  const countRows = async (sql: string, id: string) =>
    (await pglite.query<{ n: number }>(sql, [id])).rows[0].n;

  it("requires sign-in for account routes", async () => {
    assert.equal((await api("GET", "/healthz")).status, 200);
    assert.equal((await api("GET", "/me")).status, 401);
    assert.equal((await api("GET", "/calendars")).status, 401);
    assert.equal(
      (await api("POST", "/previews", { body: newCalendar })).status,
      401,
    );
  });

  it("creates a calendar and writes only a Day 1 preview, with an image", async () => {
    owner = await signIn("e2e-owner");
    const me = await api("GET", "/me", { cookie: owner });
    assert.equal(me.status, 200);
    assert.equal(me.body.canCreateCalendar, true);

    const res = await api("POST", "/previews", {
      cookie: owner,
      body: newCalendar,
    });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body.status, "draft");
    assert.equal(res.body.generationStatus, "previewing");
    assert.equal(res.body.dayCount, 24, "24 days when no length is chosen");
    assert.equal(res.body.days.length, 24);
    assert.equal(res.body.shareToken, null);
    calendarId = res.body.id;
    await waitForGeneration(calendarId);

    const detail = await getCalendar();
    assert.equal(detail.generationStatus, "preview_ready");
    assert.equal(detail.generationError, null);
    assert.equal(day(detail, 1).title, "Generated title for day 1");
    assert.ok(day(detail, 1).imageKey);
    for (let n = 2; n <= 24; n++) assert.equal(day(detail, n).title, null);
    assert.equal(aiPrompts.length, 1, "only Day 1 is written for the preview");
    assert.equal(promptsForDay(1), 1);
    assert.equal(imagePrompts.length, 1);
    assert.match(imagePrompts[0], /Generated title for day 1/);
    assert.match(imagePrompts[0], /No text, letters, numbers/);

    // A preview alone doesn't use the free allowance (see lib/allowance.ts).
    const after = await api("GET", "/me", { cookie: owner });
    assert.equal(after.body.canCreateCalendar, true);
    assert.equal(after.body.createBlockedReason, null);
  });

  it("serves the preview image to the owner only", async () => {
    const image = await fetchImage(`/calendars/${calendarId}/days/1/image`, owner);
    assert.equal(image.status, 200);
    assert.equal(image.type, "image/png");
    assert.deepEqual(image.bytes, FAKE_PNG);
    assert.equal(
      (await fetchImage(`/calendars/${calendarId}/days/2/image`, owner)).status,
      404,
    );
    other = await signIn("e2e-other");
    assert.equal(
      (await fetchImage(`/calendars/${calendarId}/days/1/image`, other)).status,
      404,
    );
    assert.equal(
      (await fetchImage(`/calendars/${calendarId}/days/1/image`)).status,
      401,
    );
  });

  it("writes a new Day 1 preview on try again", async () => {
    const oldKey = day(await getCalendar(), 1).imageKey;
    const res = await api("POST", `/previews/${calendarId}/retry`, { cookie: owner });
    assertStarted(res);
    assert.equal(res.body.generationStatus, "previewing");
    assert.equal(day(res.body, 1).title, null, "the old preview is cleared");
    assert.equal(day(res.body, 1).imageKey, null);
    await waitForGeneration(calendarId);

    const detail = await getCalendar();
    assert.equal(detail.generationStatus, "preview_ready");
    assert.equal(day(detail, 1).title, "Generated title for day 1");
    assert.ok(day(detail, 1).imageKey);
    assert.notEqual(day(detail, 1).imageKey, oldKey);
    assert.equal(promptsForDay(1), 2);
    assert.equal(imagePrompts.length, 2);
  });

  it("refuses to accept or retry while a preview is being written", async () => {
    const { client, release } = gatedAi();
    setGenerationClient(client);
    try {
      const res = await api("POST", `/previews/${calendarId}/retry`, { cookie: owner });
      assertStarted(res);
      for (const busy of [
        await approve(calendarId, owner),
        await api("POST", `/previews/${calendarId}/retry`, { cookie: owner }),
      ]) {
        assert.equal(busy.status, 409, busy.text);
        assert.equal(busy.body.error, "generation_in_progress");
      }
    } finally {
      release();
      await waitForGeneration(calendarId);
      setGenerationClient(fakeAi);
    }
    assert.equal((await getCalendar()).generationStatus, "preview_ready");
  });

  it("keeps a preview without a picture when the image fails", async () => {
    setGenerationClient(noImageAi);
    try {
      const res = await api("POST", `/previews/${calendarId}/retry`, { cookie: owner });
      assertStarted(res);
      await waitForGeneration(calendarId);
    } finally {
      setGenerationClient(fakeAi);
    }
    const detail = await getCalendar();
    assert.equal(detail.generationStatus, "preview_ready");
    assert.match(detail.generationError, /preview image could not be made/);
    assert.equal(day(detail, 1).title, "Generated title for day 1");
    assert.equal(day(detail, 1).imageKey, null);
    assert.equal(
      (await fetchImage(`/calendars/${calendarId}/days/1/image`, owner)).status,
      404,
      "the previous preview's image is not served",
    );
  });

  it("reports a failed preview and lets you try again", async () => {
    setGenerationClient(failingDayAi(1));
    try {
      await api("POST", `/previews/${calendarId}/retry`, { cookie: owner });
      await waitForGeneration(calendarId);
    } finally {
      setGenerationClient(fakeAi);
    }
    const failed = await getCalendar();
    // A failed preview is still a preview: no Day 1, an error, never a calendar.
    assert.equal(failed.generationStatus, "preview_ready");
    assert.match(failed.generationError, /Try a different Day 1/);
    assert.equal(day(failed, 1).title, null);

    const res = await api("POST", `/previews/${calendarId}/retry`, { cookie: owner });
    assertStarted(res);
    await waitForGeneration(calendarId);
    const detail = await getCalendar();
    assert.equal(detail.generationStatus, "preview_ready");
    assert.equal(detail.generationError, null);
    assert.ok(day(detail, 1).imageKey);
  });

  it("can't publish a preview: it isn't a calendar until Day 1 is approved", async () => {
    const res = await api("POST", `/calendars/${calendarId}/publish`, {
      cookie: owner,
      body: { startDate: todayUtc(), timeZone: "UTC" },
    });
    assert.equal(res.status, 404);
  });

  it("keeps the accepted preview as Day 1 and writes the rest on the server", async () => {
    const preview = day(await getCalendar(), 1);
    const day1Prompts = promptsForDay(1);
    // Day 7 fails on every try, so this run ends with one empty day.
    setGenerationClient(failingDayAi(7));
    try {
      const res = await keep(calendarId, owner);
      assertStarted(res);
      assert.equal(res.body.generationStatus, "generating");
      await waitForGeneration(calendarId);
    } finally {
      setGenerationClient(fakeAi);
    }

    const detail = await getCalendar();
    assert.equal(detail.generationStatus, "failed");
    assert.match(detail.generationError, /Days not written: 7\./);
    assert.deepEqual(day(detail, 1), preview, "the accepted preview is Day 1");
    assert.equal(promptsForDay(1), day1Prompts, "Day 1 is not rewritten");
    for (const d of detail.days) {
      if (d.dayNumber === 7) assert.equal(d.title, null);
      else assert.equal(d.title, `Generated title for day ${d.dayNumber}`);
    }
  });

  it("offers no new preview once the calendar is past the preview", async () => {
    const res = await api("POST", `/previews/${calendarId}/retry`, { cookie: owner });
    assert.equal(res.status, 409);
    assert.equal(res.body.error, "preview_approved");
  });

  it("never offers a different Day 1 once Day 1 is kept, even if the rest failed", async () => {
    const res = await api("POST", "/previews", {
      cookie: owner,
      body: { ...newCalendar, title: "Kept, then failed", dayCount: 12 },
    });
    const id = res.body.id;
    await waitForGeneration(id);
    const kept = day(await getCalendar(id), 1);
    // Every day after Day 1 fails: no other day gets content.
    setGenerationClient({
      images: fakeAi.images,
      chat: {
        completions: {
          async create(params: { messages: { role: string; content: string }[] }) {
            const prompt = params.messages.map((m) => m.content).join("\n");
            if (!prompt.includes("Day to generate: Day 1 of")) throw new Error("outage");
            return fakeAi.chat.completions.create(params);
          },
        },
      },
    });
    try {
      await keep(id, owner);
      await waitForGeneration(id);
    } finally {
      setGenerationClient(fakeAi);
    }
    const failed = await getCalendar(id);
    assert.equal(failed.generationStatus, "failed");
    assert.deepEqual(day(failed, 1), kept);
    const retry = await api("POST", `/previews/${id}/retry`, { cookie: owner });
    assert.equal(retry.status, 409, retry.text);
    assert.equal(retry.body.error, "preview_approved");
    assert.deepEqual(day(await getCalendar(id), 1), kept, "Day 1 stays as kept");
    assert.equal((await api("DELETE", `/calendars/${id}`, { cookie: owner })).status, 204);
  });

  it("blocks unsafe calendar inputs before calling the AI", async () => {
    const before = aiPrompts.length;
    const res = await api("POST", "/previews", {
      cookie: owner,
      body: { ...newCalendar, goal: `Teach ${BLOCKED_TOPIC}` },
    });
    assert.equal(res.status, 422);
    assert.equal(res.body.error, "content_blocked");
    assert.equal(aiPrompts.length, before);
  });

  it("explains when Replit's AI integration is not set up", async () => {
    setGenerationClient(null);
    let id: string;
    try {
      const res = await api("POST", "/previews", {
        cookie: owner,
        body: { ...newCalendar, title: "No AI configured" },
      });
      id = res.body.id;
      await waitForGeneration(id);
    } finally {
      setGenerationClient(fakeAi);
    }
    const detail = await getCalendar(id);
    assert.equal(detail.generationStatus, "preview_ready");
    assert.match(detail.generationError, /Replit's OpenAI AI Integration/);
    assert.equal((await api("DELETE", `/previews/${id}`, { cookie: owner })).status, 204);
  });

  it("finishes the remaining days on the server when asked", async () => {
    const res = await keep(calendarId, owner);
    assertStarted(res);
    assert.equal(res.body.generationStatus, "generating");
    assert.equal(res.body.generationError, null);
    await waitForGeneration(calendarId);

    const detail = await getCalendar();
    assert.equal(detail.generationStatus, "complete");
    assert.equal(detail.generationError, null);
    assert.ok(day(detail, 1).imageKey, "Day 1 keeps its picture");
    for (const d of detail.days) {
      assert.equal(d.title, `Generated title for day ${d.dayNumber}`);
      assert.deepEqual(d.content.steps, [
        `Step one for day ${d.dayNumber}`,
        "Step two",
      ]);
    }

    // The prompt carries the creator's choices and the other days.
    const day7 = [...aiPrompts]
      .reverse()
      .find((p) => p.includes("Day to generate: Day 7 of"))!;
    assert.match(day7, /Goal: Get comfortable drawing with a pencil/);
    assert.match(day7, /Calendar type: challenge/);
    assert.match(day7, /Target time: 10 minutes/);
    assert.match(day7, /Day 6: Generated title for day 6/);
    const day24 = aiPrompts.find((p) => p.includes("Day to generate: Day 24 of"))!;
    assert.match(day24, /more involved, rewarding advanced step/);
  });

  it("has no way to rewrite a saved day", async () => {
    const before = await getCalendar();
    const route = await api("POST", `/calendars/${calendarId}/days/5/generate`, {
      cookie: owner,
      body: { instructions: "Use only circles" },
    });
    assert.equal(route.status, 404, "the single-day rewrite route is gone");
    const patch = await api("PATCH", `/calendars/${calendarId}`, {
      cookie: owner,
      body: { days: [{ dayNumber: 5, title: "Overwritten" }] },
    });
    assert.equal(patch.status, 409, patch.text);
    assert.equal(patch.body.error, "day_already_written");
    assert.match(patch.body.message, /Already written: 5\./);
    assert.deepEqual(await getCalendar(), before, "nothing changed");
    assert.ok(!aiPrompts.some((p) => p.includes("Extra guidance")));
  });

  it("publishes and issues a share link", async () => {
    const res = await api("POST", `/calendars/${calendarId}/publish`, {
      cookie: owner,
      body: { startDate: todayUtc(), timeZone: "UTC" },
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.status, "published");
    assert.equal(res.body.unlockedDays, 1);
    assert.match(res.body.shareToken, /^[A-Za-z0-9_-]{32}$/);
    shareToken = res.body.shareToken;
  });

  it("shows the shared calendar to anyone, without leaking locked days", async () => {
    const res = await api("GET", `/shared/${shareToken}`);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.title, "Sketching every day");
    assert.equal(res.body.unlockedDays, 1);
    assert.equal(res.body.days.length, 24);

    const [day1, day2] = res.body.days;
    assert.equal(day1.state, "open");
    assert.equal(day1.title, "Generated title for day 1");
    assert.equal(day1.content.completionCue, "Done with day 1");
    assert.ok(day1.imageKey);
    assert.equal(day2.state, "locked");
    assert.equal(day2.title, null);
    assert.equal(day2.content, null);
    for (let n = 2; n <= 24; n++) {
      assert.ok(!res.text.includes(`for day ${n}`), `day ${n} leaked`);
    }
    // No owner-only fields on the public view.
    assert.equal(res.body.id, undefined);
    assert.equal(res.body.shareToken, undefined);
  });

  it("serves open days' images on the share link, never locked ones", async () => {
    const open = await fetchImage(`/shared/${shareToken}/days/1/image`);
    assert.equal(open.status, 200);
    assert.deepEqual(open.bytes, FAKE_PNG);
    assert.equal(
      (await fetchImage(`/shared/${shareToken}/days/2/image`)).status,
      404,
    );
    assert.equal(
      (await fetchImage("/shared/not-a-real-token/days/1/image")).status,
      404,
    );
  });

  it("has no sponsor message unless the slot is turned on", async () => {
    const sponsorOf = async () => (await api("GET", `/shared/${shareToken}`)).body.sponsor;
    const saved = { ...process.env };
    try {
      delete process.env["SPONSOR_SLOT"];
      assert.equal(await sponsorOf(), null, "off by default");

      process.env["SPONSOR_SLOT"] = "preview";
      const preview = await sponsorOf();
      assert.equal(preview.preview, true);
      assert.equal(preview.url, null);
      assert.match(preview.label, /preview/i);

      process.env["SPONSOR_SLOT"] = "on";
      process.env["SPONSOR_TEXT"] = "Winter books at the corner shop";
      process.env["SPONSOR_URL"] = "https://shop.example/winter";
      assert.deepEqual(await sponsorOf(), {
        label: "Sponsored",
        text: "Winter books at the corner shop",
        url: "https://shop.example/winter",
        preview: false,
      });

      process.env["SPONSOR_URL"] = "http://shop.example";
      assert.equal((await sponsorOf()).url, null, "only https links");
    } finally {
      for (const key of ["SPONSOR_SLOT", "SPONSOR_TEXT", "SPONSOR_URL"]) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    }
    assert.equal(await sponsorOf(), null);
  });

  it("shows the same shared calendar to another signed-in user", async () => {
    const shared = await api("GET", `/shared/${shareToken}`, { cookie: other });
    assert.equal(shared.status, 200);
    assert.equal(shared.body.days[0].title, "Generated title for day 1");
    // ...but they cannot open or change it as an owner.
    const owned = await getAny(calendarId, other);
    assert.equal(owned.status, 404);
    const del = await api("DELETE", `/calendars/${calendarId}`, {
      cookie: other,
    });
    assert.equal(del.status, 404);
  });

  it("keeps a published calendar immutable", async () => {
    const patch = await api("PATCH", `/calendars/${calendarId}`, {
      cookie: owner,
      body: { title: "Changed" },
    });
    assert.equal(patch.status, 409);
    for (const path of ["generate", "publish"]) {
      const res = await api("POST", `/calendars/${calendarId}/${path}`, {
        cookie: owner,
        body:
          path === "publish" ? { startDate: todayUtc(), timeZone: "UTC" } : {},
      });
      assert.equal(res.status, 409, `${path}: ${res.text}`);
    }
    const retry = await api("POST", `/previews/${calendarId}/retry`, { cookie: owner });
    assert.equal(retry.status, 409, retry.text);
    assert.equal(retry.body.error, "preview_approved");
  });

  it("revokes the share link when the calendar is deleted", async () => {
    const del = await api("DELETE", `/calendars/${calendarId}`, {
      cookie: owner,
    });
    assert.equal(del.status, 204);
    assert.equal((await api("GET", `/shared/${shareToken}`)).status, 404);
    assert.equal(
      (await fetchImage(`/shared/${shareToken}/days/1/image`)).status,
      404,
    );
    assert.equal(
      (await getAny(calendarId, owner)).status,
      404,
    );
  });

  it("deletes a calendar while its preview is being written", async () => {
    const { client, release } = gatedAi();
    setGenerationClient(client);
    try {
      const res = await api("POST", "/previews", {
        cookie: owner,
        body: { ...newCalendar, title: "Deleted mid-preview" },
      });
      assert.equal(res.status, 201, res.text);
      assert.equal(res.body.generationStatus, "previewing");
      const id = res.body.id;

      // A preview is discarded, not deleted as a calendar.
      assert.equal((await api("DELETE", `/calendars/${id}`, { cookie: owner })).status, 404);
      const del = await api("DELETE", `/previews/${id}`, { cookie: owner });
      assert.equal(del.status, 204);
      release();
      await waitForGeneration(id);

      assert.equal(
        (await getAny(id, owner)).status,
        404,
      );
      assert.equal(
        await countRows(
          "select count(*)::int as n from calendar_days where calendar_id = $1 and title is not null",
          id,
        ),
        0,
      );
      assert.equal(
        await countRows(
          "select count(*)::int as n from day_images where calendar_id = $1",
          id,
        ),
        0,
      );
    } finally {
      release();
      setGenerationClient(fakeAi);
    }
  });

  it("deletes a calendar while the rest of its days are being written", async () => {
    const res = await api("POST", "/previews", {
      cookie: owner,
      body: { ...newCalendar, title: "Deleted mid-generation" },
    });
    const id = res.body.id;
    await waitForGeneration(id);
    const { client, release } = gatedAi();
    setGenerationClient(client);
    try {
      const gen = await keep(id, owner);
      assertStarted(gen);
      const del = await api("DELETE", `/calendars/${id}`, { cookie: owner });
      assert.equal(del.status, 204);
      release();
      await waitForGeneration(id);
      assert.equal(
        await countRows(
          "select count(*)::int as n from calendar_days where calendar_id = $1 and title is not null",
          id,
        ),
        1,
        "only the Day 1 preview was ever written",
      );
    } finally {
      release();
      setGenerationClient(fakeAi);
    }
  });

  it("fills empty days by hand but never overwrites a written one", async () => {
    const res = await api("POST", "/previews", {
      cookie: owner,
      body: { ...newCalendar, title: "Hand fill" },
    });
    const id = res.body.id;
    await waitForGeneration(id);
    const preview = day(await getCalendar(id), 1);
    // Approve; Day 2 fails, so it is left empty to fill by hand.
    setGenerationClient(failingDayAi(2));
    try {
      assertStarted(await approve(id, owner));
      await waitForGeneration(id);
    } finally {
      setGenerationClient(fakeAi);
    }

    // Day 1 is written: the whole request is refused, nothing is saved.
    const mixed = await api("PATCH", `/calendars/${id}`, {
      cookie: owner,
      body: { days: [{ dayNumber: 2, title: "By hand" }, { dayNumber: 1, title: "Replaced" }] },
    });
    assert.equal(mixed.status, 409, mixed.text);
    assert.equal(mixed.body.error, "day_already_written");
    let detail = await getCalendar(id);
    assert.deepEqual(day(detail, 1), preview);
    assert.equal(day(detail, 2).title, null);

    const fill = await api("PATCH", `/calendars/${id}`, {
      cookie: owner,
      body: { days: [{ dayNumber: 2, title: "By hand", body: "Written by hand." }] },
    });
    assert.equal(fill.status, 200, fill.text);
    detail = await getCalendar(id);
    assert.equal(day(detail, 2).title, "By hand");
    assert.deepEqual(day(detail, 1), preview);
    assert.equal((await api("DELETE", `/calendars/${id}`, { cookie: owner })).status, 204);
  });

  it("opens every day once the start date is 24+ days ago", async () => {
    const res = await api("POST", "/previews", {
      cookie: owner,
      body: { ...newCalendar, title: "Started long ago" },
    });
    assert.equal(res.status, 201, res.text);
    const id = res.body.id;
    await waitForGeneration(id);
    assertStarted(await approve(id, owner));
    await waitForGeneration(id);
    const longAgo = new Date(Date.now() - 40 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const published = await api("POST", `/calendars/${id}/publish`, {
      cookie: owner,
      body: { startDate: longAgo, timeZone: "America/New_York" },
    });
    assert.equal(published.status, 200, published.text);

    const shared = await api("GET", `/shared/${published.body.shareToken}`);
    assert.equal(shared.body.unlockedDays, 24);
    assert.ok(shared.body.days.every((d: Json) => d.state === "open"));
    assert.equal(shared.body.days[23].title, "Generated title for day 24");
  });

  it("returns 404 for an unknown share link", async () => {
    assert.equal((await api("GET", "/shared/not-a-real-token")).status, 404);
  });
});

describe("calendar length: 12 or 24 days", () => {
  let owner: string;
  // Not about the free allowance: each test may make another calendar.
  beforeEach(() => letAllowanceInterval(owner));
  let twelveId: string;
  const day = (detail: Json, n: number) =>
    detail.days.find((d: Json) => d.dayNumber === n);
  const getCalendar = async (id: string) =>
    (await getAny(id, owner)).body;

  before(async () => {
    owner = await signIn("e2e-length-owner");
  });

  it("accepts only 12 or 24", async () => {
    for (const dayCount of [0, 10, 13, 23, 25, 30, "12", null]) {
      const res = await api("POST", "/previews", {
        cookie: owner,
        body: { ...newCalendar, dayCount },
      });
      assert.equal(res.status, 400, `${JSON.stringify(dayCount)}: ${res.text}`);
      assert.equal(res.body.error, "validation_error");
    }
  });

  it("makes a 12-day calendar whose Day 1 preview says 12", async () => {
    const before = aiPrompts.length;
    const res = await api("POST", "/previews", {
      cookie: owner,
      body: { ...newCalendar, title: "Twelve days", dayCount: 12 },
    });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body.dayCount, 12);
    assert.equal(res.body.days.length, 12);
    twelveId = res.body.id;
    await waitForGeneration(twelveId);

    const detail = await getCalendar(twelveId);
    assert.equal(detail.generationStatus, "preview_ready");
    assert.equal(detail.days.length, 12);
    assert.equal(aiPrompts.length, before + 1);
    assert.match(aiPrompts[aiPrompts.length - 1], /Day to generate: Day 1 of 12/);
    assert.match(aiPrompts[aiPrompts.length - 1], /12-day learning advent calendar/);
    assert.match(imagePrompts[imagePrompts.length - 1], /12-day advent calendar/);

    // A preview isn't listed; it is once Day 1 is approved (next test).
    const list = await api("GET", "/calendars", { cookie: owner });
    assert.equal(list.body.find((c: Json) => c.id === twelveId), undefined);
  });

  it("keeps the same Day 1 and writes exactly 12 days when accepted", async () => {
    const preview = day(await getCalendar(twelveId), 1);
    const before = aiPrompts.length;
    const res = await keep(twelveId, owner);
    assertStarted(res);
    await waitForGeneration(twelveId);

    const detail = await getCalendar(twelveId);
    assert.equal(detail.generationStatus, "complete");
    assert.deepEqual(day(detail, 1), preview, "the accepted Day 1 is kept");
    assert.equal(detail.days.length, 12);
    for (const d of detail.days) {
      assert.equal(d.title, `Generated title for day ${d.dayNumber}`);
    }
    const written = aiPrompts.slice(before);
    assert.equal(written.length, 11, "days 2-12 only");
    assert.ok(written.every((p) => / of 12\b/.test(p)));
    assert.ok(!written.some((p) => /Day to generate: Day (1[3-9]|2\d) /.test(p)));
    // Progressive difficulty scales to 12 days.
    const day9 = written.find((p) => p.includes("Day to generate: Day 9 of 12"))!;
    assert.match(day9, /advanced step/);
    const day4 = written.find((p) => p.includes("Day to generate: Day 4 of 12"))!;
    assert.match(day4, /intermediate step/);
  });

  it("has no days past 12 to edit or show", async () => {
    const patch = await api("PATCH", `/calendars/${twelveId}`, {
      cookie: owner,
      body: { days: [{ dayNumber: 13, title: "Extra" }] },
    });
    assert.equal(patch.status, 400, patch.text);
    assert.match(patch.body.message, /has 12 days/);
    const image = await fetch(`${baseUrl}/api/calendars/${twelveId}/days/13/image`, {
      headers: { "x-test-user-id": owner },
    });
    assert.equal(image.status, 404);
  });

  it("publishes once all 12 days are written and shares exactly 12", async () => {
    const longAgo = new Date(Date.now() - 40 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const published = await api("POST", `/calendars/${twelveId}/publish`, {
      cookie: owner,
      body: { startDate: longAgo, timeZone: "Asia/Tokyo" },
    });
    assert.equal(published.status, 200, published.text);
    assert.equal(published.body.unlockedDays, 12, "never more than 12 open");
    assert.equal(published.body.timeZone, "Asia/Tokyo");

    const shared = await api("GET", `/shared/${published.body.shareToken}`);
    assert.equal(shared.status, 200);
    assert.equal(shared.body.dayCount, 12);
    assert.equal(shared.body.days.length, 12);
    assert.equal(shared.body.unlockedDays, 12);
    assert.equal(shared.body.timeZone, "Asia/Tokyo");
    assert.ok(shared.body.days.every((d: Json) => d.state === "open"));
    const day13 = await fetch(
      `${baseUrl}/api/shared/${published.body.shareToken}/days/13/image`,
    );
    assert.equal(day13.status, 404);
  });

  it("opens a 12-day calendar one day at a time in its time zone", async () => {
    const res = await api("POST", "/previews", {
      cookie: owner,
      body: { ...newCalendar, title: "Twelve, starting today", dayCount: 12 },
    });
    const id = res.body.id;
    await waitForGeneration(id);
    await keep(id, owner);
    await waitForGeneration(id);
    const published = await api("POST", `/calendars/${id}/publish`, {
      cookie: owner,
      body: { startDate: todayUtc(), timeZone: "UTC" },
    });
    assert.equal(published.status, 200, published.text);
    const shared = await api("GET", `/shared/${published.body.shareToken}`);
    assert.equal(shared.body.unlockedDays, 1);
    assert.equal(shared.body.days.filter((d: Json) => d.state === "open").length, 1);
    assert.equal(shared.body.days.length, 12);
  });

  it("keeps calendars made before the length choice at 24 days", async () => {
    // A row written the old way: no day_count column value.
    const { rows } = await pglite.query<{ id: string }>(
      `insert into calendars (owner_id, title, goal, type, theme)
       values ($1, 'Legacy calendar', 'From before lengths', 'challenge', '{"name":"Pine & paper"}')
       returning id`,
      ["e2e-length-owner"],
    );
    const legacyId = rows[0].id;
    for (let n = 1; n <= 24; n++) {
      await pglite.query(
        "insert into calendar_days (calendar_id, day_number) values ($1, $2)",
        [legacyId, n],
      );
    }

    const detail = await getCalendar(legacyId);
    assert.equal(detail.dayCount, 24);
    assert.equal(detail.days.length, 24);
    assert.equal(detail.generationStatus, "complete", "old rows default to complete");

    const publish = await api("POST", `/calendars/${legacyId}/publish`, {
      cookie: owner,
      body: { startDate: todayUtc(), timeZone: "UTC" },
    });
    assert.equal(publish.status, 400);
    assert.match(publish.body.message, /Empty days: 1, 2, .* 24\./);

    const gen = await keep(legacyId, owner);
    assertStarted(gen);
    await waitForGeneration(legacyId);
    const done = await getCalendar(legacyId);
    assert.equal(done.generationStatus, "complete");
    assert.ok(done.days.every((d: Json) => d.title));
    assert.equal(done.days.length, 24);
  });

  it("refuses a length outside 12 or 24 in the database too", async () => {
    await assert.rejects(
      pglite.query(
        `insert into calendars (owner_id, title, goal, type, theme, day_count)
         values ($1, 'Bad', 'Bad', 'challenge', '{"name":"x"}', 30)`,
        ["e2e-length-owner"],
      ),
      /calendars_day_count_allowed/,
    );
  });
});

describe("all seven calendar types", () => {
  let owner: string;
  // Not about the free allowance: each test may make another calendar.
  beforeEach(() => letAllowanceInterval(owner));

  /** Fields each type's days must carry (see lib/dayContent.ts). */
  const expected: Record<string, string[]> = {
    art: ["artPrompt"],
    build: ["referenceDescription"],
    prompt: ["reflectionCue"],
    recipe: ["ingredients", "steps"],
    quiz: ["question", "answer"],
    challenge: ["steps", "completionCue"],
    mini_lesson: ["example"],
  };

  before(async () => {
    owner = await signIn("e2e-types-owner");
  });

  for (const [type, fields] of Object.entries(expected)) {
    it(`writes ${type} days with ${type} content, Day 1 first with an image`, async () => {
      const imagesBefore = imagePrompts.length;
      const res = await api("POST", "/previews", {
        cookie: owner,
        body: {
          ...newCalendar,
          title: `A ${type} calendar`,
          type,
          ...(type === "art" ? { artMode: "coloring" } : {}),
          dayCount: 12,
        },
      });
      assert.equal(res.status, 201, res.text);
      const id = res.body.id;
      await waitForGeneration(id);

      const preview = (await getAny(id, owner)).body;
      assert.equal(preview.generationStatus, "preview_ready", type);
      const day1 = preview.days[0];
      for (const field of fields) {
        assert.ok(day1.content[field], `${type} Day 1 has ${field}`);
      }
      assert.ok(day1.imageKey, `${type} Day 1 preview has an image`);
      assert.equal(imagePrompts.length, imagesBefore + 1);
      const imagePrompt = imagePrompts[imagePrompts.length - 1];
      if (type === "art") {
        assert.match(imagePrompt, /Subject: Art scene for day 1/);
        assert.match(imagePrompt, /coloring page/);
      }
      if (type === "build") {
        assert.match(imagePrompt, /Subject: Build object for day 1/);
        assert.match(imagePrompt, /reference picture/);
      }

      await keep(id, owner);
      await waitForGeneration(id);
      const done = (await getAny(id, owner)).body;
      assert.equal(done.generationStatus, "complete", type);
      assert.equal(done.days.length, 12);
      for (const d of done.days) {
        for (const field of fields) {
          assert.ok(d.content[field], `${type} Day ${d.dayNumber} has ${field}`);
        }
      }
      if (type === "art" || type === "build") {
        // Image-first: every day has its own picture; Day 1 keeps the preview's.
        assert.equal(done.days[0].imageKey, day1.imageKey, "Day 1 keeps its preview picture");
        assert.ok(done.days.every((d: Json) => d.imageKey), `${type}: every day has a picture`);
        assert.equal(imagePrompts.length, imagesBefore + 12, "one picture per day");
        const subject = type === "art" ? "Art scene" : "Build object";
        for (let n = 2; n <= 12; n++) {
          const prompt = imagePrompts.find((p, i) => i > imagesBefore && p.includes(`Day ${n} of a 12-day`));
          assert.ok(prompt, `${type} Day ${n} picture was asked for`);
          assert.match(prompt!, new RegExp(`Subject: ${subject} for day ${n}\\b`));
        }
      } else {
        // Text-first: no pictures beyond the Day 1 preview.
        assert.equal(imagePrompts.length, imagesBefore + 1, `${type}: preview picture only`);
        assert.ok(done.days.slice(1).every((d: Json) => !d.imageKey));
      }
    });
  }

  it("never asks the AI for a day outside the calendar", () => {
    // Regression: a worker once shifted an empty queue and asked for "Day undefined".
    assert.ok(aiPrompts.length > 0);
    assert.ok(!aiPrompts.some((p) => /Day undefined|Day NaN/.test(p)));
  });

  it("retries, then fails clearly, when the AI leaves out what the type needs", async () => {
    // A recipe with no ingredients, every time.
    setGenerationClient({
      images: fakeAi.images,
      chat: {
        completions: {
          async create() {
            return {
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      title: "Oat bowl",
                      body: "Warm oats.",
                      content: { steps: ["Cook"] },
                    }),
                  },
                },
              ],
            };
          },
        },
      },
    });
    try {
      const res = await api("POST", "/previews", {
        cookie: owner,
        body: { ...newCalendar, title: "Incomplete recipes", type: "recipe", dayCount: 12 },
      });
      const id = res.body.id;
      await waitForGeneration(id);
      const detail = (await getAny(id, owner)).body;
      assert.equal(detail.generationStatus, "preview_ready", "a failed preview stays a preview");
      assert.match(detail.generationError, /left out ingredients for Day 1/);
      assert.equal(detail.days[0].title, null, "nothing half-made is saved");
    } finally {
      setGenerationClient(fakeAi);
    }
  });
});

describe("Art and Build pictures for every day", () => {
  let owner: string;
  // Not about the free allowance: each test may make another calendar.
  beforeEach(() => letAllowanceInterval(owner));
  const get = async (id: string) =>
    (await getAny(id, owner)).body;
  const day = (detail: Json, n: number) =>
    detail.days.find((d: Json) => d.dayNumber === n);
  const imagesFor = (from: number, n: number, count: number) =>
    imagePrompts.slice(from).filter((p) => p.includes(`Day ${n} of a ${count}-day`)).length;

  /** Like fakeAi, but image generation fails for some days. */
  function failingImagesAi(days: number[]) {
    return {
      chat: fakeAi.chat,
      images: {
        async generate(params: { prompt: string }) {
          const n = Number(/Day (\d+) of a/.exec(params.prompt)?.[1]);
          if (days.includes(n)) throw new Error("simulated image outage");
          return fakeAi.images.generate(params);
        },
      },
    };
  }

  /** Create a calendar and wait for its Day 1 preview. */
  async function previewed(body: Json) {
    const res = await api("POST", "/previews", {
      cookie: owner,
      body: { ...newCalendar, ...body },
    });
    assert.equal(res.status, 201, res.text);
    await waitForGeneration(res.body.id);
    return res.body.id as string;
  }

  /** Accept the preview and wait for the rest. */
  async function accepted(id: string) {
    const res = await keep(id, owner);
    assertStarted(res);
    await waitForGeneration(id);
    return get(id);
  }

  before(async () => {
    owner = await signIn("e2e-images-owner");
  });

  it("makes a reference picture for all 24 Build days, keeping Day 1's, at most two at a time", async () => {
    const id = await previewed({ title: "Build 24", type: "build", dayCount: 24 });
    const preview = day(await get(id), 1);
    assert.ok(preview.imageKey);

    // Count concurrent image calls.
    let inFlight = 0;
    let maxInFlight = 0;
    setGenerationClient({
      chat: fakeAi.chat,
      images: {
        async generate(params: { prompt: string }) {
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 5));
          inFlight--;
          return fakeAi.images.generate(params);
        },
      },
    });
    const from = imagePrompts.length;
    let done: Json;
    try {
      done = await accepted(id);
    } finally {
      setGenerationClient(fakeAi);
    }
    assert.equal(done.generationStatus, "complete");
    assert.equal(done.days.length, 24);
    assert.ok(done.days.every((d: Json) => d.imageKey), "every day has a picture");
    assert.equal(day(done, 1).imageKey, preview.imageKey, "Day 1 is the approved preview");
    assert.equal(imagesFor(from, 1, 24), 0, "Day 1's picture is not remade");
    assert.equal(imagePrompts.length - from, 23, "one picture per remaining day");
    assert.equal(imagesFor(from, 24, 24), 1, "the final day gets its picture");
    assert.match(
      imagePrompts.slice(from).find((p) => p.includes("Day 24 of a 24-day"))!,
      /Subject: Build object for day 24/,
    );
    assert.ok(maxInFlight >= 1 && maxInFlight <= 2, `at most 2 at once (saw ${maxInFlight})`);

    // Pictures only open with their day on the share link.
    const published = await api("POST", `/calendars/${id}/publish`, {
      cookie: owner,
      body: { startDate: todayUtc(), timeZone: "UTC" },
    });
    assert.equal(published.status, 200, published.text);
    const token = published.body.shareToken;
    assert.equal((await fetch(`${baseUrl}/api/shared/${token}/days/1/image`)).status, 200);
    for (const n of [2, 24]) {
      assert.equal((await fetch(`${baseUrl}/api/shared/${token}/days/${n}/image`)).status, 404);
    }
    const shared = await api("GET", `/shared/${token}`);
    assert.equal(shared.body.days[1].imageKey, null, "locked days carry no image key");
  });

  it("makes a coloring page for every day of a 12-day Art calendar, final day included", async () => {
    const id = await previewed({ title: "Art 12", type: "art", artMode: "coloring", dayCount: 12 });
    const preview = day(await get(id), 1);
    const from = imagePrompts.length;
    const done = await accepted(id);
    assert.equal(done.generationStatus, "complete");
    assert.ok(done.days.every((d: Json) => d.imageKey));
    assert.equal(day(done, 1).imageKey, preview.imageKey);
    assert.equal(imagePrompts.length - from, 11);
    const final = imagePrompts.slice(from).find((p) => p.includes("Day 12 of a 12-day"))!;
    assert.match(final, /Subject: Art scene for day 12/);
    assert.match(final, /coloring page/);
    const image = await fetch(`${baseUrl}/api/calendars/${id}/days/12/image`, {
      headers: { "x-test-user-id": owner },
    });
    assert.equal(image.status, 200);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), FAKE_PNG);
  });

  it("reports pictures that failed, blocks publishing, and retries only those", async () => {
    const id = await previewed({ title: "Art with gaps", type: "art", dayCount: 12 });
    setGenerationClient(failingImagesAi([5, 12]));
    let failed: Json;
    try {
      failed = await accepted(id);
    } finally {
      setGenerationClient(fakeAi);
    }
    assert.equal(failed.generationStatus, "failed");
    assert.match(failed.generationError, /Pictures not made: 5, 12\./);
    assert.doesNotMatch(failed.generationError, /Days not written/);
    assert.ok(failed.days.every((d: Json) => d.title), "all text was saved");
    assert.equal(day(failed, 5).imageKey, null);
    assert.equal(day(failed, 12).imageKey, null);
    const kept = failed.days.map((d: Json) => d.imageKey);

    const publish = await api("POST", `/calendars/${id}/publish`, {
      cookie: owner,
      body: { startDate: todayUtc(), timeZone: "UTC" },
    });
    assert.equal(publish.status, 400);
    assert.equal(publish.body.error, "missing_images");
    assert.match(publish.body.message, /Missing pictures: 5, 12\./);

    const textBefore = aiPrompts.length;
    const from = imagePrompts.length;
    const done = await accepted(id);
    assert.equal(done.generationStatus, "complete");
    assert.equal(aiPrompts.length, textBefore, "no saved day is rewritten");
    assert.equal(imagePrompts.length - from, 2, "only the two missing pictures");
    assert.equal(imagesFor(from, 5, 12) + imagesFor(from, 12, 12), 2);
    done.days.forEach((d: Json, i: number) => {
      if (kept[i]) assert.equal(d.imageKey, kept[i], `Day ${d.dayNumber} picture kept`);
      else assert.ok(d.imageKey);
    });
    const ok = await api("POST", `/calendars/${id}/publish`, {
      cookie: owner,
      body: { startDate: todayUtc(), timeZone: "UTC" },
    });
    assert.equal(ok.status, 200, ok.text);
  });

  it("resumes an interrupted run and makes only the missing pictures", async () => {
    const id = await previewed({ title: "Interrupted", type: "build", dayCount: 12 });
    await accepted(id);
    // Simulate a restart mid-run: two pictures missing, run marked running
    // with a stale heartbeat.
    await pglite.query(
      "update calendar_days set image_key = null where calendar_id = $1 and day_number in (3, 12)",
      [id],
    );
    await pglite.query(
      "delete from day_images where calendar_id = $1 and day_number in (3, 12)",
      [id],
    );
    await pglite.query(
      "update calendars set generation_status = 'generating', generation_heartbeat_at = null where id = $1",
      [id],
    );
    const textBefore = aiPrompts.length;
    const from = imagePrompts.length;
    await get(id); // loading the calendar resumes a stalled run
    await waitForGeneration(id);
    const done = await get(id);
    assert.equal(done.generationStatus, "complete");
    assert.ok(done.days.every((d: Json) => d.imageKey));
    assert.equal(aiPrompts.length, textBefore);
    assert.equal(imagePrompts.length - from, 2);
    const rows = await pglite.query<{ n: number }>(
      "select count(*)::int as n from day_images where calendar_id = $1",
      [id],
    );
    assert.equal(rows.rows[0].n, 12, "one image row per day, no duplicates");
  });

  it("makes Day 1's picture with the rest when the preview picture failed", async () => {
    setGenerationClient(failingImagesAi([1]));
    let id: string;
    try {
      id = await previewed({ title: "Preview without picture", type: "art", dayCount: 12 });
    } finally {
      setGenerationClient(fakeAi);
    }
    const preview = await get(id);
    assert.equal(preview.generationStatus, "preview_ready");
    assert.equal(day(preview, 1).imageKey, null);
    assert.match(preview.generationError, /keep it and we’ll make the picture/);
    const day1Title = day(preview, 1).title;
    const from = imagePrompts.length;
    const done = await accepted(id);
    assert.equal(done.generationStatus, "complete");
    assert.equal(day(done, 1).title, day1Title, "the accepted Day 1 text is kept");
    assert.ok(done.days.every((d: Json) => d.imageKey));
    assert.equal(imagesFor(from, 1, 12), 1);
  });

  it("leaves older Art drafts alone until asked, then makes only their pictures", async () => {
    // An Art draft written before every day had a picture: text, no images.
    const { rows } = await pglite.query<{ id: string }>(
      `insert into calendars (owner_id, title, goal, type, art_mode, theme, day_count)
       values ('e2e-images-owner', 'Older art draft', 'Draw', 'art', 'coloring', '{"name":"x"}', 12)
       returning id`,
    );
    const id = rows[0].id;
    for (let n = 1; n <= 12; n++) {
      await pglite.query(
        `insert into calendar_days (calendar_id, day_number, title, body, content)
         values ($1, $2, $3, 'Old text.', $4)`,
        [id, n, `Old day ${n}`, JSON.stringify({ artPrompt: `Old scene ${n}` })],
      );
    }
    const from = imagePrompts.length;
    const legacy = await get(id);
    await waitForGeneration(id);
    assert.equal(legacy.generationStatus, "complete");
    assert.equal(imagePrompts.length, from, "no automatic backfill");

    const publish = await api("POST", `/calendars/${id}/publish`, {
      cookie: owner,
      body: { startDate: todayUtc(), timeZone: "UTC" },
    });
    assert.equal(publish.status, 400);
    assert.equal(publish.body.error, "missing_images");
    assert.match(publish.body.message, /Missing pictures: 1, 2, .*12\./);

    const textBefore = aiPrompts.length;
    const done = await accepted(id);
    assert.equal(done.generationStatus, "complete");
    assert.equal(aiPrompts.length, textBefore, "old text is kept");
    assert.equal(imagePrompts.length - from, 12);
    assert.match(
      imagePrompts.slice(from).find((p) => p.includes("Day 5 of a 12-day"))!,
      /Subject: Old scene 5/,
    );
    assert.ok(done.days.every((d: Json) => d.imageKey && d.title === `Old day ${d.dayNumber}`));
  });

});

describe("no drafts: approving Day 1 makes the calendar, one free per month", () => {
  const RULE =
    "One free calendar per month. Your next calendar unlocks one month after you approve Day 1.";
  const me = async (user: string) => (await api("GET", "/me", { cookie: user })).body;
  const usages = async (user: string) =>
    (
      await pglite.query<{ calendar_id: string; approved_at: Date; reset_at: Date | null; finalized_by: string | null; finalized_at: Date | null }>(
        "select calendar_id, approved_at, reset_at, finalized_by, finalized_at from free_calendar_usages where user_id = $1 order by approved_at",
        [user],
      )
    ).rows;
  const start = (user: string, dayCount: 12 | 24, title = `A ${dayCount}-day calendar`) =>
    api("POST", "/previews", { cookie: user, body: { ...newCalendar, title, dayCount } });
  /** Start a preview and wait for Day 1. */
  const previewed = async (user: string, dayCount: 12 | 24) => {
    const res = await start(user, dayCount);
    assert.equal(res.status, 201, res.text);
    await waitForGeneration(res.body.id);
    return res.body.id as string;
  };
  /** Approve and wait for the whole calendar. */
  const approved = async (user: string, id: string) => {
    const res = await approve(id, user);
    assert.equal(res.status, 201, res.text);
    await waitForGeneration(id);
    return res;
  };
  const assertBlocked = (res: { status: number; body: Json; text: string }, next?: Date) => {
    assert.equal(res.status, 403, res.text);
    assert.equal(res.body.error, "generation_interval");
    assert.ok(res.body.message.startsWith(RULE), res.body.message);
    assert.match(res.body.message, /existing calendars are still available/);
    if (next) assert.equal(res.body.nextEligibleAt, next.toISOString());
  };
  const assertPending = (res: { status: number; body: Json; text: string }) => {
    assert.equal(res.status, 403, res.text);
    assert.equal(res.body.error, "free_calendar_pending");
    assert.ok(res.body.message.startsWith(RULE), res.body.message);
  };
  const resetFor = (approvedAt: Date) => {
    // Independent of the server code: same UTC day next month, else the 1st after.
    const d = approvedAt;
    const y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
    const ny = m === 11 ? y + 1 : y, nm = (m + 1) % 12;
    const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
    const t = [d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()] as const;
    return day <= last ? new Date(Date.UTC(ny, nm, day, ...t)) : new Date(Date.UTC(ny, nm + 1, 1, ...t));
  };

  it("keeps a Day 1 preview out of the account: never listed, never a calendar, never charged", async () => {
    const user = await signIn("nodraft-preview");
    const id = await previewed(user, 24);
    assert.equal((await api("GET", "/calendars", { cookie: user })).body.length, 0);
    assert.equal((await api("GET", `/calendars/${id}`, { cookie: user })).status, 404);
    for (const path of ["generate", "publish"]) {
      const res = await api("POST", `/calendars/${id}/${path}`, { cookie: user, body: { startDate: todayUtc(), timeZone: "UTC" } });
      assert.equal(res.status, 404, `${path}: ${res.text}`);
    }
    assert.equal((await api("PATCH", `/calendars/${id}`, { cookie: user, body: { title: "x" } })).status, 404);
    assert.equal((await api("DELETE", `/calendars/${id}`, { cookie: user })).status, 404);
    // A refresh of the create page finds the same preview, picture included.
    const again = await api("GET", `/previews/${id}`, { cookie: user });
    assert.equal(again.status, 200);
    assert.equal(again.body.generationStatus, "preview_ready");
    assert.equal(again.body.approvedAt, null);
    assert.equal((await fetchImage(`/calendars/${id}/days/1/image`, user)).status, 200);
    assert.deepEqual(await usages(user), []);
    assert.equal((await me(user)).canCreateCalendar, true);
  });

  it("removes the old draft routes", async () => {
    const user = await signIn("nodraft-routes");
    const id = await previewed(user, 12);
    assert.equal((await api("POST", "/calendars", { cookie: user, body: newCalendar })).status, 404);
    assert.equal((await api("POST", `/calendars/${id}/preview`, { cookie: user })).status, 404);
  });

  it("charges nothing for an abandoned or discarded preview", async () => {
    const user = await signIn("nodraft-abandon");
    const abandoned = await previewed(user, 24);
    const discarded = await previewed(user, 12);
    assert.equal((await api("DELETE", `/previews/${discarded}`, { cookie: user })).status, 204);
    assert.equal((await api("GET", `/previews/${discarded}`, { cookie: user })).status, 404);
    assert.equal((await approve(discarded, user)).status, 404);
    // An abandoned preview expires 24 hours after its last change.
    await pglite.query("update calendars set updated_at = now() - interval '25 hours' where id = $1", [abandoned]);
    assert.equal((await api("GET", `/previews/${abandoned}`, { cookie: user })).status, 404);
    const late = await api("POST", `/previews/${abandoned}/approve`, {
      cookie: user,
      body: { previewVersion: new Date().toISOString() },
    });
    assert.equal(late.status, 410, late.text);
    assert.equal(late.body.error, "preview_expired");
    assert.deepEqual(await usages(user), []);
    assert.equal((await me(user)).canCreateCalendar, true);
    // Nothing was deleted from the database.
    const { rows } = await pglite.query<{ n: number }>("select count(*)::int as n from calendars where id in ($1, $2)", [abandoned, discarded]);
    assert.equal(rows[0].n, 2);
  });

  it("approves only the Day 1 the owner saw", async () => {
    const user = await signIn("nodraft-version");
    const id = await previewed(user, 12);
    const seen = (await api("GET", `/previews/${id}`, { cookie: user })).body;
    assert.equal((await api("POST", `/previews/${id}/retry`, { cookie: user })).status, 202);
    await waitForGeneration(id);
    const stale = await api("POST", `/previews/${id}/approve`, { cookie: user, body: { previewVersion: seen.updatedAt } });
    assert.equal(stale.status, 409, stale.text);
    assert.equal(stale.body.error, "preview_changed");
    assert.deepEqual(await usages(user), []);
  });

  it("at approval charges once, keeps that exact Day 1, and queues the rest", async () => {
    const user = await signIn("nodraft-approve");
    const id = await previewed(user, 24);
    const preview = (await api("GET", `/previews/${id}`, { cookie: user })).body;
    const { client, release } = gatedAi();
    setGenerationClient(client);
    try {
      const res = await api("POST", `/previews/${id}/approve`, { cookie: user, body: { previewVersion: preview.updatedAt } });
      assert.equal(res.status, 201, res.text);
      assert.equal(res.body.id, id, "the calendar keeps the preview's id");
      assert.equal(res.body.generationStatus, "generating");
      assert.ok(res.body.approvedAt);
      assert.deepEqual(res.body.days[0], preview.days[0], "that exact Day 1");

      // Pending: the free calendar is reserved, its reset date not yet set.
      const [usage] = await usages(user);
      assert.equal(usage.calendar_id, id);
      assert.equal(new Date(usage.approved_at).toISOString(), res.body.approvedAt);
      assert.equal(usage.reset_at, null);
      const pending = await me(user);
      assert.equal(pending.canCreateCalendar, false);
      assert.equal(pending.createBlockedReason, "free_calendar_pending");
      assert.equal(pending.nextEligibleGenerationAt, null);
      assertPending(await start(user, 12));

      // A double click or a retried request: same calendar, no second charge.
      const twice = await Promise.all([
        api("POST", `/previews/${id}/approve`, { cookie: user, body: { previewVersion: preview.updatedAt } }),
        api("POST", `/previews/${id}/approve`, { cookie: user, body: { previewVersion: preview.updatedAt } }),
      ]);
      assert.deepEqual(twice.map((r) => r.status), [200, 200]);
      assert.ok(twice.every((r) => r.body.id === id));
      // No reset or restart once approved.
      const retry = await api("POST", `/previews/${id}/retry`, { cookie: user });
      assert.equal(retry.status, 409, retry.text);
      assert.equal(retry.body.error, "preview_approved");
      assert.equal((await api("DELETE", `/previews/${id}`, { cookie: user })).status, 409);
      assert.equal((await api("GET", `/previews/${id}`, { cookie: user })).body.error, "preview_approved");
    } finally {
      release();
      await waitForGeneration(id);
      setGenerationClient(fakeAi);
    }

    const done = (await api("GET", `/calendars/${id}`, { cookie: user })).body;
    assert.equal(done.generationStatus, "complete");
    assert.deepEqual(done.days[0], preview.days[0], "Day 1 is still the approved one");
    assert.equal(done.days.length, 24);
    assert.ok(done.days.every((d: Json) => d.title));
    const list = await api("GET", "/calendars", { cookie: user });
    assert.deepEqual(list.body.map((c: Json) => c.id), [id]);

    // Completion stores the reset date, computed from the approval time.
    const [usage] = await usages(user);
    assert.equal(usages.length, 1);
    const reset = resetFor(new Date(usage.approved_at));
    assert.equal(new Date(usage.reset_at!).toISOString(), reset.toISOString());
    assert.equal(usage.finalized_by, "completed");
    const after = await me(user);
    assert.equal(after.canCreateCalendar, false);
    assert.equal(after.createBlockedReason, "generation_interval");
    assert.equal(after.nextEligibleGenerationAt, reset.toISOString());
    assertBlocked(await start(user, 12), reset);
    assertBlocked(await start(user, 24), reset);
    assert.equal((await usages(user)).length, 1);
  });

  it("can't change what an approved calendar is made from, or rewrite it", async () => {
    const user = await signIn("nodraft-locked");
    const id = await previewed(user, 12);
    await approved(user, id);
    const before = (await api("GET", `/calendars/${id}`, { cookie: user })).body;
    const goal = await api("PATCH", `/calendars/${id}`, { cookie: user, body: { goal: "Something else" } });
    assert.equal(goal.status, 409, goal.text);
    assert.equal(goal.body.error, "calendar_approved");
    const rename = await api("PATCH", `/calendars/${id}`, { cookie: user, body: { title: "Renamed" } });
    assert.equal(rename.status, 200, rename.text);
    // "Finish" on a finished calendar rewrites nothing and charges nothing.
    const prompts = aiPrompts.length;
    const finish = await api("POST", `/calendars/${id}/generate`, { cookie: user });
    assert.equal(finish.status, 202, finish.text);
    await waitForGeneration(id);
    assert.equal(aiPrompts.length, prompts, "no day is written again");
    const after = (await api("GET", `/calendars/${id}`, { cookie: user })).body;
    assert.deepEqual(after.days, before.days);
    const [usage] = await usages(user);
    assert.equal((await usages(user)).length, 1);
    assert.equal(usage.finalized_by, "completed");
  });

  it("finishes a failed calendar on the same calendar, without charging again, then sets the reset from approval", async () => {
    const user = await signIn("nodraft-retry");
    const id = await previewed(user, 24);
    setGenerationClient(failingDayAi(5));
    let approvedAt: string;
    try {
      approvedAt = (await approved(user, id)).body.approvedAt;
    } finally {
      setGenerationClient(fakeAi);
    }
    const failed = (await api("GET", `/calendars/${id}`, { cookie: user })).body;
    assert.equal(failed.generationStatus, "failed");
    assert.equal(failed.days[4].title, null);
    // Failed is still pending: no reset date, no other free calendar.
    assert.equal((await usages(user))[0].reset_at, null);
    assert.equal((await me(user)).createBlockedReason, "free_calendar_pending");
    assertPending(await start(user, 12));

    const before = aiPrompts.length;
    const finish = await api("POST", `/calendars/${id}/generate`, { cookie: user });
    assert.equal(finish.status, 202, finish.text);
    await waitForGeneration(id);
    const written = aiPrompts.slice(before);
    assert.equal(written.length, 1, "only the missing day");
    assert.match(written[0], /Day to generate: Day 5 of 24/);
    const done = (await api("GET", `/calendars/${id}`, { cookie: user })).body;
    assert.equal(done.generationStatus, "complete");
    for (const d of done.days) {
      if (d.dayNumber !== 5) assert.deepEqual(d, failed.days[d.dayNumber - 1], `Day ${d.dayNumber} unchanged`);
    }
    const all = await usages(user);
    assert.equal(all.length, 1, "no second charge");
    assert.equal(new Date(all[0].reset_at!).toISOString(), resetFor(new Date(approvedAt!)).toISOString());
  });

  it("keeps the used free calendar and its reset date when calendars are deleted", async () => {
    const user = await signIn("nodraft-delete");
    const id = await previewed(user, 12);
    await approved(user, id);
    const [usage] = await usages(user);
    assert.equal((await api("DELETE", `/calendars/${id}`, { cookie: user })).status, 204);
    assert.deepEqual(await usages(user), [usage], "deleting changes nothing");
    assert.equal((await me(user)).nextEligibleGenerationAt, new Date(usage.reset_at!).toISOString());
    assertBlocked(await start(user, 24), new Date(usage.reset_at!));

    // Deleting one that never finished stores its reset date from approval.
    const other = await signIn("nodraft-delete-pending");
    const pendingId = await previewed(other, 24);
    setGenerationClient(failingDayAi(3));
    try {
      await approved(other, pendingId);
    } finally {
      setGenerationClient(fakeAi);
    }
    const [pending] = await usages(other);
    assert.equal(pending.reset_at, null);
    assert.equal((await api("DELETE", `/calendars/${pendingId}`, { cookie: other })).status, 204);
    const [after] = await usages(other);
    assert.equal(after.finalized_by, "deleted_unfinished");
    assert.equal(new Date(after.reset_at!).toISOString(), resetFor(new Date(pending.approved_at)).toISOString());
    assert.equal((await me(other)).createBlockedReason, "generation_interval");
  });

  it("unlocks at exactly one calendar month after approval, not a millisecond before, for both lengths", async () => {
    const user = await signIn("nodraft-boundary");
    // Approved Jan 31, 2027 (not a leap year): unlocks March 1 at the same time.
    const t0 = new Date("2027-01-31T21:15:30.000Z");
    const boundary = new Date("2027-03-01T21:15:30.000Z");
    mock.timers.enable({ apis: ["Date"], now: t0 });
    try {
      const first = await previewed(user, 12);
      mock.timers.setTime(t0.getTime());
      await approved(user, first);
      assert.equal((await me(user)).nextEligibleGenerationAt, boundary.toISOString());

      mock.timers.setTime(boundary.getTime() - 1);
      assertBlocked(await start(user, 24), boundary);
      assert.equal((await me(user)).canCreateCalendar, false);

      mock.timers.setTime(boundary.getTime());
      assert.equal((await me(user)).canCreateCalendar, true);
      const second = await previewed(user, 24);
      mock.timers.setTime(boundary.getTime());
      await approved(user, second);
      // Recalculated from the new approval: March 1 -> April 1.
      assert.equal((await me(user)).nextEligibleGenerationAt, "2027-04-01T21:15:30.000Z");
      assert.equal((await usages(user)).length, 2);
    } finally {
      mock.timers.reset();
    }
  });

  it("crosses the year: approved Dec 20 unlocks Jan 20", async () => {
    const user = await signIn("nodraft-year");
    const t0 = new Date("2026-12-20T08:00:00.000Z");
    mock.timers.enable({ apis: ["Date"], now: t0 });
    try {
      await approved(user, await previewed(user, 24));
      assert.equal((await me(user)).nextEligibleGenerationAt, "2027-01-20T08:00:00.000Z");
    } finally {
      mock.timers.reset();
    }
  });

  it("lets only one of many concurrent approvals use the free calendar", async () => {
    const user = await signIn("nodraft-concurrent");
    const previews = [await previewed(user, 24), await previewed(user, 12), await previewed(user, 24)];
    const results = await Promise.all(previews.flatMap((id) => [approve(id, user), approve(id, user)]));
    const statuses = results.map((r) => r.status);
    const winners = new Set(results.flatMap((r, i) => ([200, 201].includes(r.status) ? [previews[Math.floor(i / 2)]] : [])));
    assert.equal(winners.size, 1, statuses.join(","));
    assert.equal(statuses.filter((s) => s === 201).length, 1, statuses.join(","));
    for (const r of results) if (r.status === 403) assert.equal(r.body.error, "free_calendar_pending");
    for (const id of previews) await waitForGeneration(id);
    assert.equal((await usages(user)).length, 1);
    assert.equal((await api("GET", "/calendars", { cookie: user })).body.length, 1);
  });

  it("keeps each account's previews and allowance separate", async () => {
    const a = await signIn("nodraft-iso-a");
    const b = await signIn("nodraft-iso-b");
    const theirs = await previewed(b, 24);
    assert.equal((await api("GET", `/previews/${theirs}`, { cookie: a })).status, 404);
    assert.equal((await approve(theirs, a)).status, 404);
    assert.equal((await api("POST", `/previews/${theirs}/retry`, { cookie: a })).status, 404);
    assert.equal((await api("DELETE", `/previews/${theirs}`, { cookie: a })).status, 404);
    assert.equal((await fetchImage(`/calendars/${theirs}/days/1/image`, a)).status, 404);
    await approved(b, theirs);
    assert.equal((await me(a)).canCreateCalendar, true);
    assert.deepEqual(await usages(a), []);
    assert.equal((await usages(b)).length, 1);
  });

  it("classifies older records without rewriting them", async () => {
    const user = await signIn("nodraft-legacy");
    await me(user); // creates the account row
    const insert = async (fields: string, values: string, extra: unknown[] = []) => {
      const { rows } = await pglite.query<{ id: string }>(
        `insert into calendars (owner_id, title, goal, type, theme, day_count${fields})
         values ($1, 'Old', 'Old goal', 'challenge', '{"name":"Pine"}', 12${values}) returning id`,
        [user, ...extra],
      );
      const id = rows[0].id;
      for (let n = 1; n <= 12; n++) {
        await pglite.query(
          "insert into calendar_days (calendar_id, day_number, title, body) values ($1, $2, $3, $4)",
          [id, n, n === 1 ? "Old Day 1" : null, n === 1 ? "Old body" : null],
        );
      }
      return id;
    };
    const event = (id: string, at: string) =>
      pglite.query("insert into generation_events (user_id, calendar_id, created_at) values ($1, $2, $3)", [user, id, at]);
    const old = "2026-11-25T10:00:00.000Z";

    // An abandoned old draft (counted at creation by the oldest code): hidden, not charged.
    const draft = await insert(", generation_status", ", 'preview_ready'");
    await event(draft, old);
    // An old failed preview: hidden, not charged.
    const failedPreview = await insert(", generation_status, generation_error", ", 'failed', 'Day 1 couldn’t be written. Select “Try a different Day 1” for a new preview.'");
    await event(failedPreview, old);
    const listed = async () => (await api("GET", "/calendars", { cookie: user })).body.map((c: Json) => c.id).sort();
    assert.deepEqual(await listed(), []);
    assert.equal((await me(user)).canCreateCalendar, true, "abandoned old drafts never count");

    // An ambiguous old failure that the old flow counted: a calendar, finishable for free.
    const ambiguous = await insert(", generation_status, generation_error", ", 'failed', 'Generation stopped unexpectedly. Please try again.'");
    await event(ambiguous, old);
    assert.deepEqual(await listed(), [ambiguous]);
    const fallback = resetFor(new Date(old));
    const blocked = await me(user);
    assert.equal(blocked.canCreateCalendar, now() < fallback ? false : true);
    if (now() < fallback) assert.equal(blocked.nextEligibleGenerationAt, fallback.toISOString());
    const finish = await api("POST", `/calendars/${ambiguous}/generate`, { cookie: user });
    assert.equal(finish.status, 202, finish.text);
    await waitForGeneration(ambiguous);
    const done = (await api("GET", `/calendars/${ambiguous}`, { cookie: user })).body;
    assert.equal(done.generationStatus, "complete");
    assert.equal(done.days[0].title, "Old Day 1", "the written Day 1 is kept");
    assert.deepEqual(await usages(user), [], "finishing an older calendar charges nothing");

    // An old complete calendar that was published keeps its share link.
    const published = await insert(", generation_status, status, start_date, share_token, published_at", ", 'complete', 'published', '2026-12-01', 'legacy-share-token', now()");
    assert.equal((await api("GET", "/shared/legacy-share-token")).status, 200);
    assert.deepEqual(await listed(), [ambiguous, published].sort());
    // The older rows are untouched: no approved_at was written.
    const { rows } = await pglite.query<{ n: number }>("select count(*)::int as n from calendars where owner_id = $1 and approved_at is not null", [user]);
    assert.equal(rows[0].n, 0);
  });
});

function now(): Date {
  return new Date();
}
