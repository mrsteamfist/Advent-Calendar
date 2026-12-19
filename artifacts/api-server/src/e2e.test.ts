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
 * restarts, rewrites, publish completeness and share privacy).
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const SESSION_SECRET = "e2e-test-session-secret";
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
    headers: cookie ? { cookie } : {},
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

/** A signed-in session, made the way express-session would store it. */
async function signIn(userId: string): Promise<string> {
  await pglite.query(
    `insert into users (id, display_name, email) values ($1, $2, $3)`,
    [userId, "Test User", `${userId}@example.com`],
  );
  const sid = randomUUID();
  const expires = new Date(Date.now() + 60 * 60 * 1000);
  await pglite.query(
    `insert into sessions (sid, sess, expire) values ($1, $2, $3)`,
    [
      sid,
      JSON.stringify({
        cookie: {
          originalMaxAge: 3_600_000,
          expires: expires.toISOString(),
          httpOnly: true,
          path: "/",
          sameSite: "lax",
        },
        userId,
      }),
      expires,
    ],
  );
  const signature = createHmac("sha256", SESSION_SECRET)
    .update(sid)
    .digest("base64")
    .replace(/=+$/, "");
  return `dbd.sid=${encodeURIComponent(`s:${sid}.${signature}`)}`;
}

async function api(
  method: string,
  path: string,
  options: { cookie?: string; body?: unknown } = {},
): Promise<{ status: number; body: Json; text: string }> {
  const res = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: {
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...(options.body !== undefined
        ? { "content-type": "application/json" }
        : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : {}, text };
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
  process.env["SESSION_SECRET"] = SESSION_SECRET;
  process.env["LOG_LEVEL"] = "silent";
  // PGlite has one session; concurrent pooled connections would interleave.
  process.env["DATABASE_POOL_MAX"] = "1";
  delete process.env["AI_INTEGRATIONS_OPENAI_BASE_URL"];
  delete process.env["AI_INTEGRATIONS_OPENAI_API_KEY"];

  // Import only after the env is set: the db and session modules read it on load.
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
  let other: string;
  let calendarId: string;
  let shareToken: string;

  const getCalendar = async (id = calendarId) =>
    (await api("GET", `/calendars/${id}`, { cookie: owner })).body;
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
      (await api("POST", "/calendars", { body: newCalendar })).status,
      401,
    );
  });

  it("creates a calendar and writes only a Day 1 preview, with an image", async () => {
    owner = await signIn("e2e-owner");
    const me = await api("GET", "/me", { cookie: owner });
    assert.equal(me.status, 200);
    assert.equal(me.body.canCreateCalendar, true);

    const res = await api("POST", "/calendars", {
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

    // The calendar limit is off while testing (see ACTIVE_PLAN_LIMITS).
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
    const res = await api("POST", `/calendars/${calendarId}/preview`, {
      cookie: owner,
    });
    assert.equal(res.status, 202, res.text);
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

  it("refuses to accept, retry or regenerate days while a preview is being written", async () => {
    const { client, release } = gatedAi();
    setGenerationClient(client);
    try {
      const res = await api("POST", `/calendars/${calendarId}/preview`, {
        cookie: owner,
      });
      assert.equal(res.status, 202, res.text);
      for (const path of ["generate", "preview", "days/2/generate"]) {
        const busy = await api("POST", `/calendars/${calendarId}/${path}`, {
          cookie: owner,
          body: {},
        });
        assert.equal(busy.status, 409, `${path}: ${busy.text}`);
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
      const res = await api("POST", `/calendars/${calendarId}/preview`, {
        cookie: owner,
      });
      assert.equal(res.status, 202, res.text);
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
      await api("POST", `/calendars/${calendarId}/preview`, { cookie: owner });
      await waitForGeneration(calendarId);
    } finally {
      setGenerationClient(fakeAi);
    }
    const failed = await getCalendar();
    assert.equal(failed.generationStatus, "failed");
    assert.match(failed.generationError, /Try a different Day 1/);
    assert.equal(day(failed, 1).title, null);

    const res = await api("POST", `/calendars/${calendarId}/preview`, {
      cookie: owner,
    });
    assert.equal(res.status, 202, res.text);
    await waitForGeneration(calendarId);
    const detail = await getCalendar();
    assert.equal(detail.generationStatus, "preview_ready");
    assert.equal(detail.generationError, null);
    assert.ok(day(detail, 1).imageKey);
  });

  it("refuses to publish until every day has content", async () => {
    const res = await api("POST", `/calendars/${calendarId}/publish`, {
      cookie: owner,
      body: { startDate: todayUtc(), timeZone: "UTC" },
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, "incomplete_days");
  });

  it("keeps the accepted preview as Day 1 and writes the rest on the server", async () => {
    const preview = day(await getCalendar(), 1);
    const day1Prompts = promptsForDay(1);
    // Day 7 fails on every try, so this run ends with one empty day.
    setGenerationClient(failingDayAi(7));
    try {
      const res = await api("POST", `/calendars/${calendarId}/generate`, {
        cookie: owner,
      });
      assert.equal(res.status, 202, res.text);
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
    const res = await api("POST", `/calendars/${calendarId}/preview`, {
      cookie: owner,
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error, "preview_not_available");
  });

  it("blocks unsafe generation instructions before calling the AI", async () => {
    const before = aiPrompts.length;
    const res = await api("POST", `/calendars/${calendarId}/days/1/generate`, {
      cookie: owner,
      body: { instructions: `Teach ${BLOCKED_TOPIC}` },
    });
    assert.equal(res.status, 422);
    assert.equal(res.body.error, "content_blocked");
    assert.equal(aiPrompts.length, before);
  });

  it("explains when Replit's AI integration is not set up", async () => {
    setGenerationClient(null);
    try {
      const res = await api("POST", `/calendars/${calendarId}/days/7/generate`, {
        cookie: owner,
        body: {},
      });
      assert.equal(res.status, 503);
      assert.equal(res.body.error, "generation_failed");
      assert.match(res.body.message, /Replit's OpenAI AI Integration/);
    } finally {
      setGenerationClient(fakeAi);
    }
  });

  it("finishes the remaining days on the server when asked", async () => {
    const res = await api("POST", `/calendars/${calendarId}/generate`, {
      cookie: owner,
    });
    assert.equal(res.status, 202, res.text);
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

  it("regenerates a single day with extra guidance", async () => {
    const res = await api("POST", `/calendars/${calendarId}/days/5/generate`, {
      cookie: owner,
      body: { instructions: "Use only circles" },
    });
    assert.equal(res.status, 200, res.text);
    const day5 = aiPrompts[aiPrompts.length - 1];
    assert.match(day5, /Day to generate: Day 5 of/);
    assert.match(day5, /Extra guidance for this day: Use only circles/);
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

  it("shows the same shared calendar to another signed-in user", async () => {
    const shared = await api("GET", `/shared/${shareToken}`, { cookie: other });
    assert.equal(shared.status, 200);
    assert.equal(shared.body.days[0].title, "Generated title for day 1");
    // ...but they cannot open or change it as an owner.
    const owned = await api("GET", `/calendars/${calendarId}`, {
      cookie: other,
    });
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
    for (const path of ["days/1/generate", "generate", "preview", "publish"]) {
      const res = await api("POST", `/calendars/${calendarId}/${path}`, {
        cookie: owner,
        body:
          path === "publish" ? { startDate: todayUtc(), timeZone: "UTC" } : {},
      });
      assert.equal(res.status, 409, `${path}: ${res.text}`);
    }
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
      (await api("GET", `/calendars/${calendarId}`, { cookie: owner })).status,
      404,
    );
  });

  it("deletes a calendar while its preview is being written", async () => {
    const { client, release } = gatedAi();
    setGenerationClient(client);
    try {
      const res = await api("POST", "/calendars", {
        cookie: owner,
        body: { ...newCalendar, title: "Deleted mid-preview" },
      });
      assert.equal(res.status, 201, res.text);
      assert.equal(res.body.generationStatus, "previewing");
      const id = res.body.id;

      const del = await api("DELETE", `/calendars/${id}`, { cookie: owner });
      assert.equal(del.status, 204);
      release();
      await waitForGeneration(id);

      assert.equal(
        (await api("GET", `/calendars/${id}`, { cookie: owner })).status,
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
    const res = await api("POST", "/calendars", {
      cookie: owner,
      body: { ...newCalendar, title: "Deleted mid-generation" },
    });
    const id = res.body.id;
    await waitForGeneration(id);
    const { client, release } = gatedAi();
    setGenerationClient(client);
    try {
      const gen = await api("POST", `/calendars/${id}/generate`, {
        cookie: owner,
      });
      assert.equal(gen.status, 202, gen.text);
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

  it("drops a day's old image when that day is regenerated", async () => {
    const res = await api("POST", "/calendars", {
      cookie: owner,
      body: { ...newCalendar, title: "Regenerated Day 1" },
    });
    const id = res.body.id;
    await waitForGeneration(id);
    assert.ok(day(await getCalendar(id), 1).imageKey);

    const regen = await api("POST", `/calendars/${id}/days/1/generate`, {
      cookie: owner,
      body: { instructions: "Make it about stars" },
    });
    assert.equal(regen.status, 200, regen.text);
    assert.equal(day(regen.body, 1).imageKey, null);
    assert.equal(
      (await fetchImage(`/calendars/${id}/days/1/image`, owner)).status,
      404,
    );
    assert.equal((await api("DELETE", `/calendars/${id}`, { cookie: owner })).status, 204);
  });

  it("opens every day once the start date is 24+ days ago", async () => {
    const res = await api("POST", "/calendars", {
      cookie: owner,
      body: { ...newCalendar, title: "Started long ago" },
    });
    assert.equal(res.status, 201, res.text);
    const id = res.body.id;
    await waitForGeneration(id);
    const patch = await api("PATCH", `/calendars/${id}`, {
      cookie: owner,
      body: {
        days: Array.from({ length: 24 }, (_, i) => ({
          dayNumber: i + 1,
          title: `Hand-written day ${i + 1}`,
          body: "Written by hand.",
        })),
      },
    });
    assert.equal(patch.status, 200, patch.text);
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
    assert.equal(shared.body.days[23].title, "Hand-written day 24");
  });

  it("returns 404 for an unknown share link", async () => {
    assert.equal((await api("GET", "/shared/not-a-real-token")).status, 404);
  });
});

describe("calendar length: 12 or 24 days", () => {
  let owner: string;
  let twelveId: string;
  const day = (detail: Json, n: number) =>
    detail.days.find((d: Json) => d.dayNumber === n);
  const getCalendar = async (id: string) =>
    (await api("GET", `/calendars/${id}`, { cookie: owner })).body;

  before(async () => {
    owner = await signIn("e2e-length-owner");
  });

  it("accepts only 12 or 24", async () => {
    for (const dayCount of [0, 10, 13, 23, 25, 30, "12", null]) {
      const res = await api("POST", "/calendars", {
        cookie: owner,
        body: { ...newCalendar, dayCount },
      });
      assert.equal(res.status, 400, `${JSON.stringify(dayCount)}: ${res.text}`);
      assert.equal(res.body.error, "validation_error");
    }
  });

  it("makes a 12-day calendar whose Day 1 preview says 12", async () => {
    const before = aiPrompts.length;
    const res = await api("POST", "/calendars", {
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

    const list = await api("GET", "/calendars", { cookie: owner });
    assert.equal(list.body.find((c: Json) => c.id === twelveId).dayCount, 12);
  });

  it("keeps the same Day 1 and writes exactly 12 days when accepted", async () => {
    const preview = day(await getCalendar(twelveId), 1);
    const before = aiPrompts.length;
    const res = await api("POST", `/calendars/${twelveId}/generate`, {
      cookie: owner,
    });
    assert.equal(res.status, 202, res.text);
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

  it("has no days past 12 to edit, generate or show", async () => {
    const gen = await api("POST", `/calendars/${twelveId}/days/13/generate`, {
      cookie: owner,
      body: {},
    });
    assert.equal(gen.status, 404, gen.text);
    assert.match(gen.body.message, /has 12 days/);
    const patch = await api("PATCH", `/calendars/${twelveId}`, {
      cookie: owner,
      body: { days: [{ dayNumber: 13, title: "Extra" }] },
    });
    assert.equal(patch.status, 400, patch.text);
    assert.match(patch.body.message, /has 12 days/);
    const image = await fetch(`${baseUrl}/api/calendars/${twelveId}/days/13/image`, {
      headers: { cookie: owner },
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
    const res = await api("POST", "/calendars", {
      cookie: owner,
      body: { ...newCalendar, title: "Twelve, starting today", dayCount: 12 },
    });
    const id = res.body.id;
    await waitForGeneration(id);
    await api("POST", `/calendars/${id}/generate`, { cookie: owner });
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

    const gen = await api("POST", `/calendars/${legacyId}/generate`, {
      cookie: owner,
    });
    assert.equal(gen.status, 202, gen.text);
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
      const res = await api("POST", "/calendars", {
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

      const preview = (await api("GET", `/calendars/${id}`, { cookie: owner })).body;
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

      await api("POST", `/calendars/${id}/generate`, { cookie: owner });
      await waitForGeneration(id);
      const done = (await api("GET", `/calendars/${id}`, { cookie: owner })).body;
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
      const res = await api("POST", "/calendars", {
        cookie: owner,
        body: { ...newCalendar, title: "Incomplete recipes", type: "recipe", dayCount: 12 },
      });
      const id = res.body.id;
      await waitForGeneration(id);
      const detail = (await api("GET", `/calendars/${id}`, { cookie: owner })).body;
      assert.equal(detail.generationStatus, "failed");
      assert.match(detail.generationError, /left out ingredients for Day 1/);
      assert.equal(detail.days[0].title, null, "nothing half-made is saved");
    } finally {
      setGenerationClient(fakeAi);
    }
  });
});

describe("Art and Build pictures for every day", () => {
  let owner: string;
  const get = async (id: string) =>
    (await api("GET", `/calendars/${id}`, { cookie: owner })).body;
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
    const res = await api("POST", "/calendars", {
      cookie: owner,
      body: { ...newCalendar, ...body },
    });
    assert.equal(res.status, 201, res.text);
    await waitForGeneration(res.body.id);
    return res.body.id as string;
  }

  /** Accept the preview and wait for the rest. */
  async function accepted(id: string) {
    const res = await api("POST", `/calendars/${id}/generate`, { cookie: owner });
    assert.equal(res.status, 202, res.text);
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
      headers: { cookie: owner },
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

  it("rewrites a single Art day with a new picture from the new text", async () => {
    const id = await previewed({ title: "Rewrite me", type: "art", dayCount: 12 });
    const before = await accepted(id);
    const oldKey = day(before, 3).imageKey;
    const from = imagePrompts.length;
    const res = await api("POST", `/calendars/${id}/days/3/generate`, {
      cookie: owner,
      body: { instructions: "A snowy owl" },
    });
    assert.equal(res.status, 200, res.text);
    assert.ok(day(res.body, 3).imageKey);
    assert.notEqual(day(res.body, 3).imageKey, oldKey);
    assert.equal(imagePrompts.length - from, 1);
    assert.match(imagePrompts[imagePrompts.length - 1], /Day 3 of a 12-day/);
    assert.equal(day(res.body, 4).imageKey, day(before, 4).imageKey, "other days untouched");
    assert.equal(res.body.generationStatus, "complete");
  });

  it("keeps a rewritten day's text if its picture fails, then makes just that picture", async () => {
    const id = await previewed({ title: "Rewrite, no picture", type: "build", dayCount: 12 });
    await accepted(id);
    setGenerationClient(failingImagesAi([7]));
    let res;
    try {
      res = await api("POST", `/calendars/${id}/days/7/generate`, {
        cookie: owner,
        body: {},
      });
    } finally {
      setGenerationClient(fakeAi);
    }
    assert.equal(res.status, 200, res.text);
    assert.ok(day(res.body, 7).title);
    assert.equal(day(res.body, 7).imageKey, null, "no stale picture is kept");
    const publish = await api("POST", `/calendars/${id}/publish`, {
      cookie: owner,
      body: { startDate: todayUtc(), timeZone: "UTC" },
    });
    assert.equal(publish.body.error, "missing_images");
    assert.match(publish.body.message, /Missing pictures: 7\./);

    const textBefore = aiPrompts.length;
    const from = imagePrompts.length;
    const done = await accepted(id);
    assert.equal(done.generationStatus, "complete");
    assert.equal(aiPrompts.length, textBefore);
    assert.equal(imagePrompts.length - from, 1);
    assert.ok(day(done, 7).imageKey);
  });

  it("rewrites Day 1 during the preview with a new picture, without writing other days", async () => {
    const id = await previewed({ title: "Preview rewrite", type: "art", dayCount: 12 });
    const oldKey = day(await get(id), 1).imageKey;
    const textBefore = aiPrompts.length;
    const res = await api("POST", `/calendars/${id}/days/1/generate`, {
      cookie: owner,
      body: { instructions: "Make it a lighthouse" },
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.generationStatus, "preview_ready");
    assert.ok(day(res.body, 1).imageKey);
    assert.notEqual(day(res.body, 1).imageKey, oldKey);
    assert.equal(aiPrompts.length, textBefore + 1, "only Day 1 was written");
    assert.ok(res.body.days.slice(1).every((d: Json) => !d.title));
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

  it("never attaches a picture made from text that was rewritten meanwhile", async () => {
    const id = await previewed({ title: "Race", type: "art", dayCount: 12 });
    await accepted(id);
    await pglite.query(
      "update calendar_days set image_key = null where calendar_id = $1 and day_number = 2",
      [id],
    );
    // The background run's picture for Day 2 waits; the rewrite's goes through.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let calls = 0;
    setGenerationClient({
      chat: fakeAi.chat,
      images: {
        async generate() {
          calls++;
          if (calls === 1) {
            await gate;
            return { data: [{ b64_json: Buffer.from("stale-picture").toString("base64") }] };
          }
          return { data: [{ b64_json: Buffer.from("fresh-picture").toString("base64") }] };
        },
      },
    });
    try {
      const run = await api("POST", `/calendars/${id}/generate`, { cookie: owner });
      assert.equal(run.status, 202);
      while (calls === 0) await new Promise((resolve) => setTimeout(resolve, 2));
      const rewrite = await api("POST", `/calendars/${id}/days/2/generate`, {
        cookie: owner,
        body: { instructions: "Something new" },
      });
      assert.equal(rewrite.status, 200, rewrite.text);
      release();
      await waitForGeneration(id);
    } finally {
      release();
      setGenerationClient(fakeAi);
    }
    const image = await fetch(`${baseUrl}/api/calendars/${id}/days/2/image`, {
      headers: { cookie: owner },
    });
    assert.equal(Buffer.from(await image.arrayBuffer()).toString(), "fresh-picture");
    assert.equal((await get(id)).generationStatus, "complete");
  });
});
